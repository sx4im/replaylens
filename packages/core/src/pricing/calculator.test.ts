import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  PricingConfigError,
  calculateStepCost,
  getDefaultPricingTable,
  loadPricingTable,
  parsePricingTable,
  resolveModelPricing,
} from './calculator.js';

describe('pricing calculator', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('loads built-in default pricing table from pricing.json', () => {
    const table = getDefaultPricingTable();
    expect(table.currency).toBe('USD');
    expect(table.models['claude-sonnet-4']).toBeDefined();
    expect(table.models['claude-opus-4']).toBeDefined();
    expect(table.models['claude-3-5-haiku']).toBeDefined();
  });

  it('calculates exact USD cost for known models including cache tokens', () => {
    const table = getDefaultPricingTable();
    // claude-sonnet-4: $3/M input, $15/M output, $0.30/M cacheRead, $3.75/M cacheWrite
    const cost = calculateStepCost(
      {
        inputTokens: 1_000_000,
        outputTokens: 100_000,
        cacheReadTokens: 1_000_000,
        cacheWriteTokens: 1_000_000,
      },
      'claude-sonnet-4-20250514',
      table,
    );
    expect(cost).toBeCloseTo(3 + 1.5 + 0.3 + 3.75, 6);
  });

  it('matches dated snapshots, 4.6 models, and Bedrock/Vertex prefixes to base model pricing', () => {
    const table = getDefaultPricingTable();
    expect(resolveModelPricing('anthropic/claude-sonnet-4-20250514', table)).not.toBeNull();
    expect(resolveModelPricing('claude-opus-4-5-20260115', table)?.inputPerMillion).toBe(5);
    expect(resolveModelPricing('claude-opus-4-6-20260205', table)?.inputPerMillion).toBe(5);
    expect(resolveModelPricing('claude-sonnet-4-6', table)?.inputPerMillion).toBe(3);
    expect(
      resolveModelPricing('us.anthropic.claude-sonnet-4-6-20260217-v1:0', table)?.inputPerMillion,
    ).toBe(3);
    expect(resolveModelPricing('claude-haiku-4-5-20251001', table)).not.toBeNull();
  });

  it('returns null (never 0) for unknown or synthetic models', () => {
    const table = getDefaultPricingTable();
    const usage = {
      inputTokens: 5000,
      outputTokens: 500,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    };
    expect(calculateStepCost(usage, 'custom-unknown-model-v9', table)).toBeNull();
    expect(calculateStepCost(usage, '<synthetic>', table)).toBeNull();
    expect(calculateStepCost(usage, undefined, table)).toBeNull();
  });

  it('returns 0 for a known model with zero tokens', () => {
    const table = getDefaultPricingTable();
    const cost = calculateStepCost(
      { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      'claude-sonnet-4-20250514',
      table,
    );
    expect(cost).toBe(0);
  });

  it('loads and validates user-editable pricing JSON overrides', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-pricing-'));
    tempDirs.push(dir);
    const customFile = path.join(dir, 'pricing.json');
    await writeFile(
      customFile,
      JSON.stringify({
        currency: 'USD',
        models: {
          'my-local-model': {
            inputPerMillion: 1,
            outputPerMillion: 2,
            cacheReadPerMillion: 0.1,
            cacheWritePerMillion: 1.25,
          },
        },
      }),
    );

    const loaded = await loadPricingTable(customFile);
    const cost = calculateStepCost(
      { inputTokens: 500_000, outputTokens: 500_000, cacheReadTokens: 0, cacheWriteTokens: 0 },
      'my-local-model',
      loaded,
    );
    expect(cost).toBeCloseTo(1.5, 6);
    // Built-in models remain available when merged
    expect(resolveModelPricing('claude-sonnet-4', loaded)).not.toBeNull();
  });

  it('throws PricingConfigError on invalid pricing JSON', () => {
    expect(() => parsePricingTable('{invalid')).toThrow(PricingConfigError);
    expect(() => parsePricingTable(JSON.stringify({ currency: 'EUR', models: {} }))).toThrow(
      PricingConfigError,
    );
    expect(() =>
      parsePricingTable(
        JSON.stringify({
          currency: 'USD',
          models: {
            bad: {
              inputPerMillion: -1,
              outputPerMillion: 1,
              cacheReadPerMillion: 0,
              cacheWritePerMillion: 0,
            },
          },
        }),
      ),
    ).toThrow(PricingConfigError);
  });
});
