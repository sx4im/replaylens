import { readFile } from 'node:fs/promises';
import type { ModelPricing, PricingTable, Usage } from '../types.js';
import defaultPricingRaw from './pricing.json' with { type: 'json' };

/** Typed error thrown when a user-supplied pricing JSON file is invalid. */
export class PricingConfigError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'PricingConfigError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function validateRates(modelKey: string, raw: Record<string, unknown>): ModelPricing {
  const fields = [
    'inputPerMillion',
    'outputPerMillion',
    'cacheReadPerMillion',
    'cacheWritePerMillion',
  ] as const;

  for (const field of fields) {
    if (!isNonNegativeNumber(raw[field])) {
      throw new PricingConfigError(
        `Pricing entry "${modelKey}.${field}" must be a non-negative finite number.`,
      );
    }
  }

  return {
    inputPerMillion: raw['inputPerMillion'] as number,
    outputPerMillion: raw['outputPerMillion'] as number,
    cacheReadPerMillion: raw['cacheReadPerMillion'] as number,
    cacheWritePerMillion: raw['cacheWritePerMillion'] as number,
  };
}

function validateModelPricing(modelKey: string, raw: unknown): ModelPricing {
  if (!isRecord(raw)) {
    throw new PricingConfigError(`Pricing entry for "${modelKey}" must be an object.`);
  }
  const rates = validateRates(modelKey, raw);
  const tier = raw['longContext'];
  if (tier !== undefined) {
    const threshold = isRecord(tier) ? tier['aboveInputTokens'] : undefined;
    if (!isRecord(tier) || !isNonNegativeNumber(threshold) || !Number.isSafeInteger(threshold)) {
      throw new PricingConfigError(
        `Expected a non-negative integer for "${modelKey}.longContext.aboveInputTokens".`,
      );
    }
    rates.longContext = {
      aboveInputTokens: threshold,
      ...validateRates(`${modelKey}.longContext`, tier),
    };
  }
  return rates;
}

/**
 * Parses and validates a pricing JSON string.
 * Throws {@link PricingConfigError} on malformed JSON or invalid rates.
 */
export function parsePricingTable(jsonText: string): PricingTable {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText.replace(/^\uFEFF/, ''));
  } catch (err: unknown) {
    throw new PricingConfigError(
      `Invalid pricing JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!isRecord(parsed)) {
    throw new PricingConfigError('Pricing config root must be a JSON object.');
  }
  if (parsed['currency'] !== 'USD') {
    throw new PricingConfigError('Pricing config "currency" must be "USD".');
  }
  if (!isRecord(parsed['models'])) {
    throw new PricingConfigError('Pricing config "models" must be an object.');
  }

  const models = Object.fromEntries(
    Object.entries(parsed['models']).map(([key, val]) => [key, validateModelPricing(key, val)]),
  );

  return {
    currency: 'USD',
    updatedAt: typeof parsed['updatedAt'] === 'string' ? parsed['updatedAt'] : undefined,
    models,
  };
}

const DEFAULT_PRICING_TABLE: PricingTable = parsePricingTable(JSON.stringify(defaultPricingRaw));

/**
 * Returns a fresh copy of the built-in default pricing table loaded from `pricing.json`.
 */
export function getDefaultPricingTable(): PricingTable {
  return structuredClone(DEFAULT_PRICING_TABLE);
}

/**
 * Loads an optional user-supplied pricing JSON file and merges its model entries
 * on top of the built-in default pricing table.
 */
export async function loadPricingTable(customPath?: string): Promise<PricingTable> {
  const base = getDefaultPricingTable();
  if (!customPath) {
    return base;
  }
  let text: string;
  try {
    text = await readFile(customPath, 'utf8');
  } catch (err: unknown) {
    throw new PricingConfigError(
      `Failed to read pricing file "${customPath}": ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const custom = parsePricingTable(text);
  return {
    currency: 'USD',
    updatedAt: custom.updatedAt ?? base.updatedAt,
    models: { ...base.models, ...custom.models },
  };
}

function normalizeModelName(model: string): string {
  // Strip optional provider prefix (e.g., "anthropic/claude-sonnet-4-20250514"),
  // Bedrock/Vertex region prefixes (e.g., "us.anthropic.claude-sonnet-4-5-v1:0"),
  // and context window / effort tags (e.g., "[1m]").
  const withoutProvider = model.includes('/') ? (model.split('/').pop() ?? model) : model;
  return withoutProvider
    .replace(/^(?:us|eu|ap|global)\.anthropic\./i, '')
    .replace(/^anthropic\./i, '')
    .replace(/\[[^\]]+\]$/, '')
    .trim();
}

/**
 * Resolves exact model IDs, dated snapshots and provider version suffixes.
 * Custom model families also support a longest hyphen-delimited prefix match.
 * Returns `null` for an unrecognized model or built-in variant.
 */
export function resolveModelPricing(
  model: string | undefined,
  table: PricingTable = DEFAULT_PRICING_TABLE,
): ModelPricing | null {
  if (!model || model === '<synthetic>') {
    return null;
  }

  if (Object.hasOwn(table.models, model)) {
    return table.models[model] ?? null;
  }

  const normalized = normalizeModelName(model);
  if (Object.hasOwn(table.models, normalized)) {
    return table.models[normalized] ?? null;
  }

  // Don't bill a new model variant at an older base model's rate.
  const snapshot = normalized.replace(
    /-(?:(?:\d{8}|\d{4}-\d{2}-\d{2})(?:-v\d+:\d+)?|v\d+:\d+)$/,
    '',
  );
  if (Object.hasOwn(table.models, snapshot)) return table.models[snapshot] ?? null;

  let bestKey: string | null = null;
  for (const key of Object.keys(table.models)) {
    if (Object.hasOwn(DEFAULT_PRICING_TABLE.models, key)) continue;
    if (normalized.startsWith(`${key}-`) && (bestKey === null || key.length > bestKey.length)) {
      bestKey = key;
    }
  }

  return bestKey !== null ? (table.models[bestKey] ?? null) : null;
}

const TOKENS_PER_MILLION = 1_000_000;

/**
 * Computes the estimated USD cost for a single step's token {@link Usage}.
 * Returns `null` (never `0`) when the model is missing from the pricing table.
 */
export function calculateStepCost(
  usage: Usage,
  model: string | undefined,
  table: PricingTable = DEFAULT_PRICING_TABLE,
): number | null {
  const base = resolveModelPricing(model, table);
  if (!base) {
    return null;
  }
  const input = usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
  const pricing =
    base.longContext && input > base.longContext.aboveInputTokens ? base.longContext : base;

  const total =
    (usage.inputTokens * pricing.inputPerMillion +
      usage.outputTokens * pricing.outputPerMillion +
      usage.cacheReadTokens * pricing.cacheReadPerMillion +
      usage.cacheWriteTokens * pricing.cacheWritePerMillion) /
    TOKENS_PER_MILLION;

  return Math.round(total * 1e10) / 1e10;
}
