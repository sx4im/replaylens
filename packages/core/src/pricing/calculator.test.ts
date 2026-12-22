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

  it('distinguishes model variants and preserves unknown prices for unlisted variants', () => {
    const table = getDefaultPricingTable();
    expect(resolveModelPricing('global.anthropic.claude-opus-4-8', table)?.inputPerMillion).toBe(5);
    expect(resolveModelPricing('claude-sonnet-5-6[1m]', table)?.cacheReadPerMillion).toBe(0.1);
    expect(resolveModelPricing('gpt-5.3-codex', table)?.outputPerMillion).toBe(14);
    expect(resolveModelPricing('gpt-5.4-mini-2026-03-17', table)?.inputPerMillion).toBe(0.75);
    expect(resolveModelPricing('gpt-5.4-unknown', table)).toBeNull();
    expect(resolveModelPricing('claude-opus-4-99', table)).toBeNull();
    expect(resolveModelPricing('gpt-5-unknown', table)).toBeNull();
    expect(resolveModelPricing('us.anthropic.claude-opus-4-7-v1:0', table)?.outputPerMillion).toBe(
      25,
    );
  });

  it('counts cached input toward the long-context threshold and applies it to the full request', () => {
    const usage = {
      inputTokens: 72000,
      cacheReadTokens: 200000,
      cacheWriteTokens: 0,
      outputTokens: 1000,
    };
    expect(calculateStepCost(usage, 'gpt-6.3-astra')).toBeCloseTo(0.576 + 0.08 + 0.04);
    expect(calculateStepCost({ ...usage, cacheWriteTokens: 1 }, 'gpt-6.3-astra')).toBeCloseTo(
      1.152 + 0.16 + 0.06 + 0.00002,
      8,
    );
    expect(calculateStepCost(usage, 'claude-haiku-5-5')).toBeCloseTo(0.036 + 0.01 + 0.0025, 8);
  });

  it('returns independent pricing tables and validates optional tier rates', () => {
    const table = getDefaultPricingTable();
    const prices = table.models['gpt-6.3-astra'];
    if (!prices?.longContext) throw new Error('Missing long-context rates');
    prices.inputPerMillion = 0;
    prices.longContext.inputPerMillion = 0;
    expect(getDefaultPricingTable().models['gpt-6.3-astra']).toMatchObject({
      inputPerMillion: 8,
      longContext: { inputPerMillion: 16 },
    });
    expect(parsePricingTable(JSON.stringify(table))).toEqual(table);
    for (const longContext of [null, {}, { aboveInputTokens: -1 }, { aboveInputTokens: 100 }]) {
      const models = { custom: { ...prices, longContext } };
      expect(() => parsePricingTable(JSON.stringify({ currency: 'USD', models }))).toThrow(
        PricingConfigError,
      );
    }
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
    expect(calculateStepCost(usage, 'constructor', table)).toBeNull();
    expect(calculateStepCost(usage, 'provider/toString', table)).toBeNull();
    expect(calculateStepCost(usage, '__proto__', table)).toBeNull();
  });

  it('accepts custom pricing keys that coincide with object properties', () => {
    const rates = getDefaultPricingTable().models['claude-sonnet-4'];
    const custom = parsePricingTable(
      JSON.stringify({ currency: 'USD', models: { ['__proto__']: rates } }),
    );
    expect(Object.keys(custom.models)).toEqual(['__proto__']);
    expect(resolveModelPricing('__proto__', custom)).toEqual(rates);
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

  it('accepts UTF-8 files with a BOM and selects the longest custom model prefix', () => {
    const rates = {
      inputPerMillion: 1,
      outputPerMillion: 2,
      cacheReadPerMillion: 0.1,
      cacheWritePerMillion: 0,
    };
    const models = { local: rates, 'local-mini': { ...rates, inputPerMillion: 0.5 } };
    const pricing = parsePricingTable('\uFEFF' + JSON.stringify({ currency: 'USD', models }));
    expect(resolveModelPricing('local-mini-tuned', pricing)?.inputPerMillion).toBe(0.5);
    expect(resolveModelPricing('vendor/local', pricing)?.inputPerMillion).toBe(1);
    expect(resolveModelPricing('locality', pricing)).toBeNull();
  });

  it('throws PricingConfigError on invalid pricing JSON', () => {
    for (const value of [
      null,
      [],
      { currency: 'USD', models: [] },
      { currency: 'USD', models: { invalid: null } },
    ]) {
      expect(() => parsePricingTable(JSON.stringify(value))).toThrow(PricingConfigError);
    }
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
