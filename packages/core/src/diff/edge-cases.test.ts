import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import type { Step } from '../types.js';
import { buildFileTimeline, getFileStateAtStep } from './reconstruct.js';
import { extractShellFsOps } from './shell-fs-ops.js';
import { computeUnifiedDiff } from './unified-diff.js';

function makeStep(partial: Partial<Step> & { index: number; kind: Step['kind'] }): Step {
  return {
    id: `step-${partial.index}`,
    timestamp: null,
    durationMs: null,
    usage: null,
    costUsd: null,
    summary: partial.kind,
    isError: false,
    raw: {},
    ...partial,
  };
}

describe('diff reconstruction edge cases: rename, delete, binary, huge files (T-042)', () => {
  it('uses recorded replacement text literally, including JavaScript dollar sequences', () => {
    const replacement = "price $$5 $& $` $'";
    const timeline = buildFileTimeline([
      makeStep({
        index: 0,
        kind: 'file_edit',
        fileChange: {
          kind: 'edit',
          filePath: 'app.ts',
          originalFile: 'a old b old',
          oldString: 'old',
          newString: replacement,
        },
      }),
    ]);
    expect(getFileStateAtStep(timeline, 'app.ts', 0).content).toBe(`a ${replacement} b old`);
  });

  it('treats quoted or escaped shell separators as text', () => {
    expect(extractShellFsOps('echo "logs; rm src/real.ts; done"')).toEqual([]);
    expect(extractShellFsOps("printf 'build && git mv a b || rm c'")).toEqual([]);
    expect(extractShellFsOps('mv "a;b" "c&&d" && rm e\\;f')).toEqual([
      { kind: 'rename', sourcePath: 'a;b', targetPath: 'c&&d' },
      { kind: 'delete', sourcePath: 'e;f' },
    ]);
    expect(extractShellFsOps('rm "unterminated')).toEqual([]);
    expect(extractShellFsOps("cat <<'EOF'\nrm example.txt\nEOF")).toEqual([]);
    expect(extractShellFsOps('echo ok # ; rm ignored.ts\nrm "C:\\Users\\Me\\a.ts"')).toEqual([
      { kind: 'delete', sourcePath: 'C:/Users/Me/a.ts' },
    ]);
    expect(extractShellFsOps('git rm --cached keep.ts && git mv -n a.ts b.ts')).toEqual([]);
  });

  it('ignores a shell command with a known failing exit code', () => {
    const timeline = buildFileTimeline([
      makeStep({ index: 0, kind: 'shell', command: 'rm missing.ts', exitCode: 1 }),
    ]);
    expect(timeline.mutations).toEqual([]);
  });

  it('parses mv, git mv (with quoted paths), rm, and git rm commands', () => {
    const known = new Set(['/repo/src/old name.ts', '/repo/src/temp.ts']);
    expect(extractShellFsOps('git mv "src/old name.ts" "src/new name.ts"', known)).toEqual([
      {
        kind: 'rename',
        sourcePath: '/repo/src/old name.ts',
        targetPath: '/repo/src/new name.ts',
      },
    ]);
    expect(extractShellFsOps('rm -rf /repo/src/temp.ts && git rm -- /repo/a.ts', known)).toEqual([
      { kind: 'delete', sourcePath: '/repo/src/temp.ts' },
      { kind: 'delete', sourcePath: '/repo/a.ts' },
    ]);
  });

  it('tracks file rename and delete across shell steps while preserving content & deletion diff', () => {
    const steps: Step[] = [
      makeStep({
        index: 0,
        kind: 'file_write',
        filePath: '/repo/src/a.ts',
        fileChange: {
          kind: 'write',
          writeType: 'create',
          filePath: '/repo/src/a.ts',
          originalFile: null,
          content: 'export const x = 1;\n',
        },
      }),
      makeStep({
        index: 1,
        kind: 'shell',
        command: 'git mv /repo/src/a.ts /repo/src/b.ts',
        exitCode: 0,
      }),
      makeStep({
        index: 2,
        kind: 'shell',
        command: 'rm -f /repo/src/b.ts',
        exitCode: 0,
      }),
    ];

    const timeline = buildFileTimeline(steps);

    // At step 1: a.ts deleted, b.ts renamed from a.ts carrying exact content
    const aAfterMove = getFileStateAtStep(timeline, '/repo/src/a.ts', 1);
    expect(aAfterMove.status).toBe('deleted');
    expect(aAfterMove.content).toBeNull();

    const bAfterMove = getFileStateAtStep(timeline, '/repo/src/b.ts', 1);
    expect(bAfterMove.status).toBe('renamed');
    expect(bAfterMove.renamedFrom).toBe('/repo/src/a.ts');
    expect(bAfterMove.content).toBe('export const x = 1;\n');

    // At step 2: b.ts deleted with deletion diff
    const bAfterDelete = getFileStateAtStep(timeline, '/repo/src/b.ts', 2);
    expect(bAfterDelete.status).toBe('deleted');
    expect(bAfterDelete.content).toBeNull();
    expect(bAfterDelete.diffVsPrevious?.deletions).toBe(1);
  });

  it('detects binary files by metadata, extension, and NUL bytes without running text diffs', () => {
    const steps: Step[] = [
      makeStep({
        index: 0,
        kind: 'file_read',
        filePath: '/repo/assets/logo.png',
        fileRead: {
          filePath: '/repo/assets/logo.png',
          isBinary: true,
          originalSize: 8192,
        },
      }),
      makeStep({
        index: 1,
        kind: 'file_write',
        filePath: '/repo/data/blob.dat',
        fileChange: {
          kind: 'write',
          writeType: 'create',
          filePath: '/repo/data/blob.dat',
          originalFile: null,
          content: 'ELF\0\0\x01binary',
        },
      }),
    ];

    const timeline = buildFileTimeline(steps);

    const pngState = getFileStateAtStep(timeline, '/repo/assets/logo.png', 0);
    expect(pngState.isBinary).toBe(true);
    expect(pngState.binaryByteSize).toBe(8192);
    expect(pngState.diffVsPrevious).toBeNull();

    const datState = getFileStateAtStep(timeline, '/repo/data/blob.dat', 1);
    expect(datState.isBinary).toBe(true);
    expect(datState.diffVsPrevious).toBeNull();
  });

  it('handles huge files (> 2 MB) quickly with isTruncated flag and never hangs', () => {
    const line = 'const value = "0123456789abcdef0123456789abcdef";\n';
    const hugeBefore = line.repeat(42_000); // ~2.1 MB
    const hugeAfter = `// header changed\n${hugeBefore}`;

    const steps: Step[] = [
      makeStep({
        index: 0,
        kind: 'file_write',
        filePath: '/repo/generated/huge.ts',
        fileChange: {
          kind: 'write',
          writeType: 'update',
          filePath: '/repo/generated/huge.ts',
          originalFile: hugeBefore,
          content: hugeAfter,
        },
      }),
    ];

    const t0 = performance.now();
    const timeline = buildFileTimeline(steps);
    const state = getFileStateAtStep(timeline, '/repo/generated/huge.ts', 0);
    const elapsedMs = performance.now() - t0;

    expect(state.isTruncated).toBe(true);
    expect(state.diffVsPrevious?.isTruncated).toBe(true);
    expect(elapsedMs).toBeLessThan(500);
  });

  it('covers partial writes, mismatched edits, binary edits, unknown rm/mv, pre-creation queries, and LCS guard', () => {
    const steps: Step[] = [
      // Error step is skipped
      makeStep({ index: 0, kind: 'file_edit', isError: true, filePath: '/repo/ignored.ts' }),
      // File read seeding string baseContent at step 2
      makeStep({
        index: 2,
        kind: 'file_read',
        filePath: '/repo/known.ts',
        fileRead: {
          filePath: '/repo/known.ts',
          content: 'const a = 1;\n',
          startLine: 1,
          numLines: 1,
          totalLines: 1,
        },
      }),
      // Mismatched edit on known file -> partial with synthesized patch
      makeStep({
        index: 3,
        kind: 'file_edit',
        filePath: '/repo/known.ts',
        fileChange: {
          kind: 'edit',
          filePath: '/repo/known.ts',
          oldString: 'const DOES_NOT_EXIST = 999;',
          newString: 'const a = 2;',
        },
      }),
      // Partial write with missing content
      makeStep({
        index: 4,
        kind: 'file_write',
        filePath: '/repo/partial-write.ts',
        fileChange: {
          kind: 'write',
          writeType: 'update',
          filePath: '/repo/partial-write.ts',
        },
      }),
      // Binary edit
      makeStep({
        index: 5,
        kind: 'file_edit',
        filePath: '/repo/icon.png',
        fileChange: { kind: 'edit', filePath: '/repo/icon.png' },
      }),
      // Unknown delete & unknown rename via shell
      makeStep({ index: 6, kind: 'shell', command: 'rm /repo/ghost.ts', exitCode: 0 }),
      makeStep({
        index: 7,
        kind: 'shell',
        command: 'mv /repo/unknown-src.ts /repo/unknown-dst.ts',
        exitCode: 0,
      }),
      // Created file at step 8 (baseContent === null)
      makeStep({
        index: 8,
        kind: 'file_write',
        filePath: '/repo/created-late.ts',
        fileChange: {
          kind: 'write',
          writeType: 'create',
          filePath: '/repo/created-late.ts',
          originalFile: null,
          content: 'export const late = true;\n',
        },
      }),
    ];

    const timeline = buildFileTimeline(steps);

    // Pre-step queries for baseContent string vs null vs undefined
    expect(getFileStateAtStep(timeline, '/repo/known.ts', 1).status).toBe('unchanged');
    expect(getFileStateAtStep(timeline, '/repo/created-late.ts', 1).status).toBe('missing');
    expect(getFileStateAtStep(timeline, '/repo/partial-write.ts', 1).status).toBe('missing');
    expect(getFileStateAtStep(timeline, '/repo/never-seen.ts', 1).status).toBe('missing');

    // Mismatched edit -> partial with synthesized patch
    const knownAfterMismatch = getFileStateAtStep(timeline, '/repo/known.ts', 3);
    expect(knownAfterMismatch.partial).toBe(true);
    expect(knownAfterMismatch.recordedPatch).toHaveLength(1);

    // Partial write
    expect(getFileStateAtStep(timeline, '/repo/partial-write.ts', 4).partial).toBe(true);

    // Binary edit
    expect(getFileStateAtStep(timeline, '/repo/icon.png', 5).isBinary).toBe(true);

    // Unknown rm & mv -> partial
    expect(getFileStateAtStep(timeline, '/repo/ghost.ts', 6).partial).toBe(true);
    expect(getFileStateAtStep(timeline, '/repo/unknown-dst.ts', 7).partial).toBe(true);

    // Unified diff: pure insertion, pure deletion, identical, and MAX_LCS_CELLS guard
    expect(computeUnifiedDiff('', 'line1\nline2\n').additions).toBe(2);
    expect(computeUnifiedDiff('line1\nline2\n', '').deletions).toBe(2);
    expect(computeUnifiedDiff('same\n', 'same\n').hunks).toEqual([]);

    const divA = Array.from({ length: 2100 }, (_, i) => `a-${i}`).join('\n');
    const divB = Array.from({ length: 2100 }, (_, i) => `b-${i}`).join('\n');
    const guarded = computeUnifiedDiff(divA, divB, { maxLines: 5000, maxBytes: 1_000_000 });
    expect(guarded.isTruncated).toBe(true);
  });

  it('ignores partial reads without registering empty files and marks unknown-base writes as write', () => {
    const steps: Step[] = [
      makeStep({
        index: 0,
        kind: 'file_read',
        filePath: '/repo/no-total.ts',
        fileRead: {
          filePath: '/repo/no-total.ts',
          content: 'line 2\n',
          startLine: 2,
          numLines: 1,
        },
      }),
      makeStep({
        index: 1,
        kind: 'file_read',
        filePath: '/repo/partial-only.ts',
        fileRead: {
          filePath: '/repo/partial-only.ts',
          content: 'line 10\n',
          startLine: 10,
          numLines: 1,
          totalLines: 100,
        },
      }),
      makeStep({
        index: 2,
        kind: 'file_write',
        filePath: '/repo/overwrite-unknown.ts',
        fileChange: {
          kind: 'write',
          writeType: 'update',
          filePath: '/repo/overwrite-unknown.ts',
          content: 'export const v = 2;\n',
        },
      }),
    ];

    const timeline = buildFileTimeline(steps);
    expect(timeline.files).not.toContain('/repo/partial-only.ts');
    expect(timeline.files).not.toContain('/repo/no-total.ts');
    const mut = timeline.mutations.find((m) => m.filePath === '/repo/overwrite-unknown.ts');
    expect(mut?.kind).toBe('write');
  });
});
