import { describe, expect, it } from 'vitest';
import type { Step } from '../types.js';
import {
  OVERSIZED_OUTPUT_HIGH_BYTES,
  OVERSIZED_OUTPUT_WARNING_BYTES,
  oversizedOutputDetector,
} from './oversized-output.js';

function makeToolStep(index: number, partial: Partial<Step>): Step {
  return {
    id: `t-${index}`,
    index,
    kind: 'shell',
    timestamp: null,
    durationMs: null,
    usage: null,
    costUsd: null,
    summary: `tool #${index}`,
    isError: false,
    raw: {},
    ...partial,
  };
}

describe('oversizedOutputDetector (T-053)', () => {
  it('flags outputs >= 32 KB as warning and > 128 KB as high, ignoring small outputs and non-tools', () => {
    const steps: Step[] = [
      makeToolStep(0, { outputBytes: OVERSIZED_OUTPUT_WARNING_BYTES - 1, command: 'ls' }),
      makeToolStep(1, {
        kind: 'assistant_message',
        outputBytes: OVERSIZED_OUTPUT_HIGH_BYTES + 1024,
      }),
      makeToolStep(2, {
        kind: 'file_read',
        toolName: 'Read',
        filePath: '/repo/huge.json',
        outputBytes: OVERSIZED_OUTPUT_WARNING_BYTES,
      }),
      makeToolStep(3, {
        kind: 'shell',
        toolName: 'Bash',
        command: 'cat huge.log',
        output: 'x'.repeat(OVERSIZED_OUTPUT_HIGH_BYTES + 100),
      }),
    ];

    const findings = oversizedOutputDetector.detect(steps);
    expect(findings).toHaveLength(2);
    expect(findings[0]?.severity).toBe('warning');
    expect(findings[0]?.stepIds).toEqual(['t-2']);
    expect(findings[0]?.evidence['filePath']).toBe('/repo/huge.json');

    expect(findings[1]?.severity).toBe('high');
    expect(findings[1]?.stepIds).toEqual(['t-3']);
    expect(findings[1]?.evidence['command']).toBe('cat huge.log');
  });
});
