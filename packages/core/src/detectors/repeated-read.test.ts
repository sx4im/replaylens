import { describe, expect, it } from 'vitest';
import type { Step } from '../types.js';
import { repeatedReadDetector } from './repeated-read.js';

function readStep(
  index: number,
  filePath: string,
  slice?: { startLine: number; numLines: number },
): Step {
  return {
    id: `read-${index}`,
    index,
    kind: 'file_read',
    timestamp: null,
    durationMs: null,
    usage: null,
    costUsd: null,
    summary: `Read ${filePath}`,
    filePath,
    isError: false,
    raw: {},
    fileRead: {
      filePath,
      ...(slice ? { startLine: slice.startLine, numLines: slice.numLines } : {}),
    },
  };
}

function editStep(index: number, filePath: string): Step {
  return {
    id: `edit-${index}`,
    index,
    kind: 'file_edit',
    timestamp: null,
    durationMs: null,
    usage: null,
    costUsd: null,
    summary: `Edit ${filePath}`,
    filePath,
    isError: false,
    raw: {},
    fileChange: { kind: 'edit', filePath },
  };
}

describe('repeatedReadDetector (T-051)', () => {
  it('flags 3+ full reads of the same file without intervening edits (warning 3-4, high >=5)', () => {
    const steps: Step[] = [
      readStep(0, '/repo/src/app.ts'),
      readStep(1, '/repo/src/app.ts'),
      readStep(2, '/repo/src/app.ts'),
      editStep(3, '/repo/src/app.ts'),
      readStep(4, '/repo/src/app.ts'),
      readStep(5, '/repo/src/app.ts'),
      readStep(6, '/repo/src/app.ts'),
      readStep(7, '/repo/src/app.ts'),
      readStep(8, '/repo/src/app.ts'),
    ];

    const findings = repeatedReadDetector.detect(steps);
    expect(findings).toHaveLength(2);
    expect(findings[0]?.severity).toBe('warning');
    expect(findings[0]?.stepIds).toEqual(['read-0', 'read-1', 'read-2']);
    expect(findings[0]?.evidence['readCount']).toBe(3);

    expect(findings[1]?.severity).toBe('high');
    expect(findings[1]?.stepIds).toEqual(['read-4', 'read-5', 'read-6', 'read-7', 'read-8']);
    expect(findings[1]?.evidence['readCount']).toBe(5);
  });

  it('does NOT flag non-overlapping paginated slices of the same file', () => {
    const steps: Step[] = [
      readStep(0, '/repo/big.ts', { startLine: 1, numLines: 100 }),
      readStep(1, '/repo/big.ts', { startLine: 101, numLines: 100 }),
      readStep(2, '/repo/big.ts', { startLine: 201, numLines: 100 }),
      readStep(3, '/repo/big.ts', { startLine: 301, numLines: 100 }),
    ];

    expect(repeatedReadDetector.detect(steps)).toEqual([]);
  });

  it('flags overlapping paginated slices and resets streak on intervening edit/write', () => {
    const steps: Step[] = [
      readStep(0, '/repo/a.ts', { startLine: 10, numLines: 50 }),
      readStep(1, '/repo/a.ts', { startLine: 30, numLines: 50 }),
      editStep(2, '/repo/a.ts'),
      readStep(3, '/repo/a.ts', { startLine: 10, numLines: 50 }),
      readStep(4, '/repo/a.ts', { startLine: 20, numLines: 50 }),
      readStep(5, '/repo/a.ts', { startLine: 25, numLines: 50 }),
    ];

    const findings = repeatedReadDetector.detect(steps);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.stepIds).toEqual(['read-3', 'read-4', 'read-5']);
  });

  it('merges reads bridged by a later range and keeps step order', () => {
    const steps = [
      readStep(0, 'a.ts', { startLine: 10, numLines: 3 }),
      readStep(1, 'a.ts', { startLine: 1, numLines: 3 }),
      readStep(2, 'a.ts', { startLine: 3, numLines: 8 }),
      readStep(3, 'a.ts', { startLine: 13, numLines: 1 }),
    ];
    expect(repeatedReadDetector.detect(steps).map((f) => f.stepIds)).toEqual([
      ['read-0', 'read-1', 'read-2'],
    ]);
    expect(repeatedReadDetector.detect([...steps, readStep(4, 'a.ts')])[0]?.stepIds).toEqual([
      'read-0',
      'read-1',
      'read-2',
      'read-3',
      'read-4',
    ]);
  });

  it('ends read groups for both names of a moved file, only on success', () => {
    const move = editStep(4, 'new.ts');
    move.fileChange = { kind: 'edit', filePath: 'new.ts', renamedFrom: 'old.ts' };
    const steps = [
      readStep(0, 'old.ts'),
      readStep(1, 'old.ts'),
      readStep(2, 'new.ts'),
      readStep(3, 'new.ts'),
      move,
      readStep(5, 'old.ts'),
      readStep(6, 'new.ts'),
    ];
    expect(repeatedReadDetector.detect(steps)).toHaveLength(0);
    move.isError = true;
    expect(repeatedReadDetector.detect(steps)).toHaveLength(2);
  });
});
