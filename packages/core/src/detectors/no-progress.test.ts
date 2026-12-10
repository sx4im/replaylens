import { describe, expect, it } from 'vitest';
import type { Step, StepKind } from '../types.js';
import { noProgressStretchDetector } from './no-progress.js';

function stepOf(index: number, kind: StepKind): Step {
  return {
    id: `s-${index}`,
    index,
    kind,
    timestamp: null,
    durationMs: null,
    usage: null,
    costUsd: null,
    summary: `${kind} #${index}`,
    isError: false,
    raw: {},
  };
}

describe('noProgressStretchDetector (T-053)', () => {
  it('flags 15-29 consecutive non-mutating steps as warning and >=30 as high', () => {
    const steps: Step[] = [];
    // 16 non-mutating steps (plus a system step which is ignored)
    for (let i = 0; i < 16; i += 1) {
      steps.push(stepOf(i, i % 2 === 0 ? 'file_read' : 'search'));
    }
    steps.push(stepOf(16, 'system'));
    steps.push(stepOf(17, 'file_edit')); // resets streak

    // 30 non-mutating steps
    for (let i = 18; i < 48; i += 1) {
      steps.push(stepOf(i, 'thinking'));
    }

    const findings = noProgressStretchDetector.detect(steps);
    expect(findings).toHaveLength(2);
    expect(findings[0]?.severity).toBe('warning');
    expect(findings[0]?.stepIds).toHaveLength(16);
    expect(findings[0]?.evidence['startIndex']).toBe(0);

    expect(findings[1]?.severity).toBe('high');
    expect(findings[1]?.stepIds).toHaveLength(30);
    expect(findings[1]?.evidence['startIndex']).toBe(18);
  });

  it('resets streak on user_message, file_edit, and file_write so short stretches do not trigger', () => {
    const steps: Step[] = [];
    for (let i = 0; i < 14; i += 1) steps.push(stepOf(i, 'file_read'));
    steps.push(stepOf(14, 'user_message'));
    for (let i = 15; i < 29; i += 1) steps.push(stepOf(i, 'search'));
    steps.push(stepOf(29, 'file_write'));

    expect(noProgressStretchDetector.detect(steps)).toEqual([]);
  });
});
