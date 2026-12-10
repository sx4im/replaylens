import { CORE_VERSION } from '@replaylens/core';
import { describe, expect, it } from 'vitest';
import { CLI_VERSION } from './index.js';

describe('replaylens cli', () => {
  it('re-exports version from core', () => {
    expect(CLI_VERSION).toBe(CORE_VERSION);
  });
});
