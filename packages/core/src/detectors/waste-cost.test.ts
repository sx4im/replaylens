import { describe, expect, it } from 'vitest';
import type { Step } from '../types.js';
import type { Finding } from './types.js';
import { computeFindingsWaste } from './waste-cost.js';

function makeBillableStep(
  id: string,
  index: number,
  costUsd: number | null,
  model: string,
  messageId?: string,
): Step {
  return {
    id,
    index,
    kind: 'file_read',
    timestamp: null,
    durationMs: null,
    usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 500, cacheWriteTokens: 0 },
    costUsd,
    model,
    messageId,
    summary: `Step ${index}`,
    isError: false,
    raw: {},
  };
}

describe('computeFindingsWaste (T-055)', () => {
  it('deduplicates overlapping findings and shared messageIds so wasted cost is never double-counted', () => {
    const steps: Step[] = [
      makeBillableStep('s-1', 0, 0.05, 'claude-sonnet-4-20250514', 'msg-a'),
      makeBillableStep('s-2', 1, 0.05, 'claude-sonnet-4-20250514', 'msg-a'), // same messageId
      makeBillableStep('s-3', 2, 0.03, 'claude-sonnet-4-20250514', 'msg-b'),
    ];

    const findings: Finding[] = [
      {
        id: 'f-1',
        detectorId: 'repeated-read',
        severity: 'warning',
        title: 'F1',
        description: 'D1',
        stepIds: ['s-1', 's-2', 's-3'],
        evidence: {},
      },
      {
        id: 'f-2',
        detectorId: 'oversized-output',
        severity: 'high',
        title: 'F2',
        description: 'D2',
        stepIds: ['s-3'], // overlaps with f-1
        evidence: {},
      },
    ];

    const { findings: enriched, sessionWaste } = computeFindingsWaste(steps, findings);

    // f-1 deduplicates msg-a (s-1 & s-2) -> 0.05 + 0.03 = 0.08
    expect(enriched[0]?.wastedCostUsd).toBe(0.08);
    expect(enriched[0]?.wastedTokens?.inputTokens).toBe(2000);

    // f-2 references only s-3 -> 0.03
    expect(enriched[1]?.wastedCostUsd).toBe(0.03);

    // Session union deduplicates overlap between f-1 and f-2 -> still 0.08 (NOT 0.11!)
    expect(sessionWaste.wastedCostUsd).toBe(0.08);
    expect(sessionWaste.wastedTokens.inputTokens).toBe(2000);
    expect(sessionWaste.hasUnknownModelCost).toBe(false);
  });

  it('returns null wastedCostUsd (never 0) when only unknown models are present', () => {
    const steps: Step[] = [makeBillableStep('s-1', 0, null, 'future-unknown-model-99')];
    const findings: Finding[] = [
      {
        id: 'f-1',
        detectorId: 'oversized-output',
        severity: 'warning',
        title: 'Big',
        description: 'Big',
        stepIds: ['s-1'],
        evidence: {},
      },
    ];

    const { findings: enriched, sessionWaste } = computeFindingsWaste(steps, findings);
    expect(enriched[0]?.wastedCostUsd).toBeNull();
    expect(sessionWaste.wastedCostUsd).toBeNull();
    expect(sessionWaste.hasUnknownModelCost).toBe(true);
  });

  it('uses custom pricingTable when step.costUsd is null and returns 0 when flagged steps have no usage', () => {
    const pricedByTable = makeBillableStep('s-custom', 0, null, 'my-custom-model');
    const noUsageStep: Step = {
      id: 's-empty',
      index: 1,
      kind: 'file_read',
      timestamp: null,
      durationMs: null,
      usage: null,
      costUsd: null,
      summary: 'Read without usage',
      isError: false,
      raw: {},
    };

    const customTable = {
      currency: 'USD' as const,
      models: {
        'my-custom-model': {
          inputPerMillion: 10,
          outputPerMillion: 20,
          cacheReadPerMillion: 0,
          cacheWritePerMillion: 0,
        },
      },
    };

    const { findings, sessionWaste } = computeFindingsWaste(
      [pricedByTable, noUsageStep],
      [
        {
          id: 'f-custom',
          detectorId: 'repeated-read',
          severity: 'warning',
          title: 'Custom',
          description: 'Custom',
          stepIds: ['s-custom'],
          evidence: {},
        },
        {
          id: 'f-empty',
          detectorId: 'oversized-output',
          severity: 'info',
          title: 'No usage',
          description: 'No usage',
          stepIds: ['s-empty'],
          evidence: {},
        },
      ],
      customTable,
    );

    expect(findings[0]?.wastedCostUsd).toBe(0.014);
    expect(findings[1]?.wastedCostUsd).toBe(0);
    expect(sessionWaste.wastedCostUsd).toBe(0.014);
    expect(sessionWaste.hasUnknownModelCost).toBe(false);
  });
});
