import { describe, expect, it } from 'vitest';
import type { Step } from '../types.js';
import { compareSeverity, runDetectors } from './runner.js';
import type { WasteDetector } from './types.js';

function makeStep(index: number, partial: Partial<Step> = {}): Step {
  return {
    id: `s-${index}`,
    index,
    kind: 'tool_call',
    timestamp: null,
    durationMs: null,
    usage: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0 },
    costUsd: 0.01,
    summary: `Step ${index}`,
    isError: false,
    raw: {},
    ...partial,
  };
}

describe('runDetectors framework (T-050)', () => {
  it('isolates failing detectors, sorts findings by severity then earliest step, and aggregates summary', () => {
    const steps = [makeStep(0), makeStep(1), makeStep(2), makeStep(3)];

    const dWarn: WasteDetector = {
      id: 'warn-det',
      name: 'Warn',
      description: 'Emits warning and info',
      detect: () => [
        {
          id: 'f-info',
          detectorId: 'warn-det',
          severity: 'info',
          title: 'Info finding',
          description: 'Minor note',
          stepIds: ['s-0'],
          evidence: {},
        },
        {
          id: 'f-warn-late',
          detectorId: 'warn-det',
          severity: 'warning',
          title: 'Late warning',
          description: 'Later warning',
          stepIds: ['s-3'],
          evidence: {},
        },
        {
          id: 'f-warn-early',
          detectorId: '',
          severity: 'warning',
          title: 'Early warning',
          description: 'Earlier warning',
          stepIds: ['s-1'],
          evidence: {},
        },
      ],
    };

    const dBroken: WasteDetector = {
      id: 'broken-det',
      name: 'Broken',
      description: 'Throws error',
      detect: () => {
        throw new Error('boom');
      },
    };

    const dHigh: WasteDetector = {
      id: 'high-det',
      name: 'High',
      description: 'Emits high severity',
      detect: () => [
        {
          id: 'f-high',
          detectorId: 'high-det',
          severity: 'high',
          title: 'High finding',
          description: 'Severe waste',
          stepIds: ['s-2'],
          evidence: {},
        },
      ],
    };

    const report = runDetectors(steps, [dWarn, dBroken, dHigh]);

    expect(report.errors).toEqual([{ detectorId: 'broken-det', message: 'boom' }]);
    expect(report.findings.map((f) => f.id)).toEqual([
      'f-high',
      'f-warn-early',
      'f-warn-late',
      'f-info',
    ]);
    expect(report.findings[1]?.detectorId).toBe('warn-det');
    expect(report.summary.totalFindings).toBe(4);
    expect(report.summary.bySeverity).toEqual({ high: 1, warning: 2, info: 1 });
    expect(report.summary.wastedCostUsd).toBe(0.04);
    expect(compareSeverity('high', 'warning')).toBeGreaterThan(0);
    expect(compareSeverity('info', 'warning')).toBeLessThan(0);
  });

  it('returns empty report with null wastedCostUsd when no findings exist', () => {
    const report = runDetectors([makeStep(0)], []);
    expect(report.findings).toEqual([]);
    expect(report.errors).toEqual([]);
    expect(report.summary.totalFindings).toBe(0);
    expect(report.summary.wastedCostUsd).toBeNull();
  });
});
