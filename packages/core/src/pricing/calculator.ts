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

function validateModelPricing(modelKey: string, raw: unknown): ModelPricing {
  if (!isRecord(raw)) {
    throw new PricingConfigError(`Pricing entry for "${modelKey}" must be an object.`);
  }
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

/**
 * Parses and validates a pricing JSON string.
 * Throws {@link PricingConfigError} on malformed JSON or invalid rates.
 */
export function parsePricingTable(jsonText: string): PricingTable {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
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

  const models: Record<string, ModelPricing> = {};
  for (const [key, val] of Object.entries(parsed['models'])) {
    models[key] = validateModelPricing(key, val);
  }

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
  return {
    currency: DEFAULT_PRICING_TABLE.currency,
    updatedAt: DEFAULT_PRICING_TABLE.updatedAt,
    models: { ...DEFAULT_PRICING_TABLE.models },
  };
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
 * Resolves pricing for a model string using exact match first, then longest
 * hyphen-delimited prefix match (so dated snapshots like `claude-sonnet-4-20250514`
 * match `claude-sonnet-4`). Returns `null` if the model is unknown.
 */
export function resolveModelPricing(
  model: string | undefined,
  table: PricingTable = DEFAULT_PRICING_TABLE,
): ModelPricing | null {
  if (!model || model === '<synthetic>') {
    return null;
  }

  const exact = table.models[model];
  if (exact) {
    return exact;
  }

  const normalized = normalizeModelName(model);
  const normalizedExact = table.models[normalized];
  if (normalizedExact) {
    return normalizedExact;
  }

  // Longest prefix match on hyphen boundary so claude-sonnet-4-5-* prefers
  // claude-sonnet-4-5 over claude-sonnet-4.
  let bestKey: string | null = null;
  for (const key of Object.keys(table.models)) {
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
  const pricing = resolveModelPricing(model, table);
  if (!pricing) {
    return null;
  }

  const total =
    (usage.inputTokens * pricing.inputPerMillion +
      usage.outputTokens * pricing.outputPerMillion +
      usage.cacheReadTokens * pricing.cacheReadPerMillion +
      usage.cacheWriteTokens * pricing.cacheWritePerMillion) /
    TOKENS_PER_MILLION;

  return Math.round(total * 1e10) / 1e10;
}
