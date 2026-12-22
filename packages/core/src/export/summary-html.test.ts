import { describe, expect, it } from 'vitest';
import type { FindingsSummary } from '../detectors/types.js';
import type { SessionTotals } from '../types.js';
import { renderSummaryHtml } from './summary-html.js';

const totals: SessionTotals = {
  steps: 42,
  unknownSteps: 1,
  usage: { inputTokens: 1234, outputTokens: 100, cacheReadTokens: 20, cacheWriteTokens: 2 },
  costUsd: 0.012345,
  hasUnknownModelCost: true,
};
const summary: FindingsSummary = {
  totalFindings: 3,
  bySeverity: { high: 1, warning: 2, info: 0 },
  wastedTokens: { inputTokens: 90, outputTokens: 18, cacheReadTokens: 3, cacheWriteTokens: 0 },
  wastedCostUsd: null,
  hasUnknownModelCost: true,
};

describe('summary-only HTML', () => {
  it('includes aggregate usage, severity and partial costs without a script or data bundle', () => {
    const result = renderSummaryHtml(totals, summary, 1);
    expect(result.filename).toBe('replaylens-summary.html');
    expect(result.byteLength).toBe(Buffer.byteLength(result.html));
    expect(result.html).toContain('1,356');
    expect(result.html).toContain('111');
    expect(result.html).toContain('$0.012345 (partial)');
    expect(result.html).toContain('N/A');
    expect(result.html).toMatch(/High<\/dt><dd>1<\/dd>/);
    expect(result.html).toMatch(/Warning<\/dt><dd>2<\/dd>/);
    expect(result.html).toContain('incomplete');
    expect(result.html).toContain("default-src 'none'");
    expect(result.html).not.toMatch(/<script|replaylens-data|https?:|src=|href=/i);
  });

  it('never serializes extra keys or interpolates untrusted values passed by JS callers', () => {
    const text = '<img src=x onerror=private_marker>';
    const hostile = {
      ...totals,
      steps: text,
      costUsd: text,
      usage: { ...totals.usage, inputTokens: text },
      [text]: text,
    };
    const injected = {
      ...summary,
      bySeverity: { ...summary.bySeverity, high: text },
      wastedCostUsd: Number.NaN,
      title: text,
    };
    const result = renderSummaryHtml(
      hostile as unknown as SessionTotals,
      injected as unknown as FindingsSummary,
      0,
    );
    expect(JSON.stringify(result)).not.toMatch(/private_marker|<img|NaN|Infinity|incomplete/);
    expect(result.html).toContain('N/A');
  });

  it('distinguishes free activity from unknown pricing', () => {
    const known = renderSummaryHtml(
      { ...totals, hasUnknownModelCost: false, costUsd: 0 },
      { ...summary, hasUnknownModelCost: false, wastedCostUsd: 0 },
      0,
    );
    expect(known.html).toContain('$0.00');
    expect(known.html).not.toMatch(/partial|N\/A/);
  });
});
