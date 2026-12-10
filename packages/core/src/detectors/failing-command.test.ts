import { describe, expect, it } from 'vitest';
import type { Step } from '../types.js';
import {
  failingCommandRetryDetector,
  jaccardSimilarity,
  normalizeShellCommand,
} from './failing-command.js';

function shellStep(
  index: number,
  command: string,
  exitCode: number | null,
  isError = exitCode !== 0,
): Step {
  return {
    id: `sh-${index}`,
    index,
    kind: 'shell',
    timestamp: null,
    durationMs: null,
    usage: null,
    costUsd: null,
    summary: `$ ${command}`,
    command,
    exitCode,
    isError,
    raw: {},
  };
}

describe('failingCommandRetryDetector (T-052)', () => {
  it('flags 3+ similar failing commands and classifies 5+ as high severity', () => {
    const steps: Step[] = [
      shellStep(0, 'pnpm test src/parser.test.ts', 1),
      shellStep(1, 'pnpm test src/parser.test.ts', 1),
      shellStep(2, 'CI=1 pnpm test src/parser.test.ts', 1),
      shellStep(3, 'pnpm test src/parser.test.ts', 0, false),
      shellStep(4, 'vitest run src/a.ts --bail', 1),
      shellStep(5, 'vitest run src/a.ts --bail', 1),
      shellStep(6, 'vitest run src/a.ts --bail', 2),
      shellStep(7, 'vitest run src/a.ts --bail', 1),
      shellStep(8, 'vitest run src/a.ts --bail', 1),
    ];

    const findings = failingCommandRetryDetector.detect(steps);
    expect(findings).toHaveLength(2);
    expect(findings[0]?.severity).toBe('warning');
    expect(findings[0]?.stepIds).toEqual(['sh-0', 'sh-1', 'sh-2']);
    expect(findings[0]?.evidence['executable']).toBe('pnpm');

    expect(findings[1]?.severity).toBe('high');
    expect(findings[1]?.stepIds).toEqual(['sh-4', 'sh-5', 'sh-6', 'sh-7', 'sh-8']);
    expect(findings[1]?.evidence['attempts']).toBe(5);
  });

  it('does NOT flag when a passing run breaks the retry streak before 3 attempts or commands differ', () => {
    const steps: Step[] = [
      shellStep(0, 'pnpm test a.test.ts', 1),
      shellStep(1, 'pnpm test a.test.ts', 1),
      shellStep(2, 'pnpm test a.test.ts', 0, false),
      shellStep(3, 'pnpm test a.test.ts', 1),
      shellStep(4, 'git status', 1),
      shellStep(5, 'eslint src/', 1),
    ];

    expect(failingCommandRetryDetector.detect(steps)).toEqual([]);
  });

  it('normalizes executable paths and computes Jaccard similarity accurately', () => {
    const a = normalizeShellCommand('NODE_ENV=test ./node_modules/.bin/vitest run foo.test.ts');
    const b = normalizeShellCommand('vitest run foo.test.ts');
    expect(a?.executable).toBe('vitest');
    expect(b?.executable).toBe('vitest');
    expect(a && b ? jaccardSimilarity(a.tokens, b.tokens) : 0).toBe(1);
    expect(jaccardSimilarity(new Set(), new Set())).toBe(1);
    expect(normalizeShellCommand('   ')).toBeNull();

    // Also verifies isError:true with null exitCode and non-shell steps skipped
    const mixed: Step[] = [
      {
        id: 'non-shell',
        index: 0,
        kind: 'file_read',
        timestamp: null,
        durationMs: null,
        usage: null,
        costUsd: null,
        summary: 'Read',
        isError: false,
        raw: {},
      },
      shellStep(1, '   ', 1, true),
      shellStep(2, 'cargo check --all', null, true),
      shellStep(3, 'cargo check --all', null, true),
      shellStep(4, 'cargo check --all', null, true),
    ];
    const detected = failingCommandRetryDetector.detect(mixed);
    expect(detected).toHaveLength(1);
    expect(detected[0]?.evidence['exitCodes']).toEqual([null, null, null]);
  });
});
