import { describe, expect, it } from 'vitest';
import { WEB_APP_NAME } from './index.js';

describe('@replaylens/web', () => {
  it('exports app name', () => {
    expect(WEB_APP_NAME).toBe('ReplayLens');
  });
});
