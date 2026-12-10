import { describe, expect, it } from 'vitest';
import { CORE_VERSION, emptyUsage } from './index.js';

describe('@replaylens/core', () => {
  it('exports the package version as semver', () => {
    expect(CORE_VERSION).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('creates zero-initialized Usage via emptyUsage()', () => {
    expect(emptyUsage()).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });
  });
});
