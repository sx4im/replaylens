import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { claudeCodeAdapter } from '../adapters/claude-code/index.js';
import type { SessionRef, Step } from '../types.js';
import { buildFileTimeline, getFileStateAtStep } from './reconstruct.js';
import { computeUnifiedDiff } from './unified-diff.js';

const fixturesDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../adapters/claude-code/fixtures',
);

async function loadFixtureSteps(name: string): Promise<Step[]> {
  const ref: SessionRef = {
    id: name,
    adapter: 'claude-code',
    sourcePath: path.join(fixturesDir, name),
    projectPath: '/workspace',
    projectName: 'workspace',
    fileSizeBytes: 1000,
    mtimeMs: 1000,
  };
  const steps: Step[] = [];
  for await (const s of claudeCodeAdapter.stream(ref)) {
    steps.push(s);
  }
  return steps;
}

describe('computeUnifiedDiff', () => {
  it('computes accurate hunks, additions, and deletions', () => {
    const diff = computeUnifiedDiff('a\nb\nc\n', 'a\nB\nc\nd\n');
    expect(diff.additions).toBe(2);
    expect(diff.deletions).toBe(1);
    expect(diff.hunks.length).toBe(1);
  });

  it('handles file creation (before=null) and deletion (after=null)', () => {
    const created = computeUnifiedDiff(null, 'line1\nline2\n');
    expect(created.additions).toBe(2);
    expect(created.deletions).toBe(0);

    const deleted = computeUnifiedDiff('line1\nline2\n', null);
    expect(deleted.additions).toBe(0);
    expect(deleted.deletions).toBe(2);
  });
});

describe('file-state reconstruction (T-040)', () => {
  it('reconstructs exact intermediate and final states on small-session.jsonl', async () => {
    const steps = await loadFixtureSteps('small-session.jsonl');
    const timeline = buildFileTimeline(steps);

    expect(timeline.files).toContain('/workspace/demo-app/src/greet.ts');
    expect(timeline.files).toContain('/workspace/demo-app/src/greet.test.ts');

    // Before edit (step 2 = Read): original file, unchanged
    const beforeEdit = getFileStateAtStep(timeline, '/workspace/demo-app/src/greet.ts', 2);
    expect(beforeEdit.partial).toBe(false);
    expect(beforeEdit.status).toBe('unchanged');
    expect(beforeEdit.content).toContain('return `Hello, ${name}!`;');

    // At edit (step 3): modified with exact diff vs previous & session start
    const afterEdit = getFileStateAtStep(timeline, '/workspace/demo-app/src/greet.ts', 3);
    expect(afterEdit.partial).toBe(false);
    expect(afterEdit.status).toBe('modified');
    expect(afterEdit.content).toContain('return `Hello, ${name.trim()}!`;');
    expect(afterEdit.diffVsPrevious?.additions).toBe(1);
    expect(afterEdit.diffVsPrevious?.deletions).toBe(1);
    expect(afterEdit.diffVsSessionStart?.additions).toBe(1);

    // Created file at step 4
    const beforeCreate = getFileStateAtStep(timeline, '/workspace/demo-app/src/greet.test.ts', 3);
    expect(beforeCreate.status).toBe('missing');
    const afterCreate = getFileStateAtStep(timeline, '/workspace/demo-app/src/greet.test.ts', 4);
    expect(afterCreate.status).toBe('created');
    expect(afterCreate.partial).toBe(false);
    expect(afterCreate.content).toContain("import { greet } from './greet'");
  });

  it('marks state as partial (never fabricating wrong diff) when base content is unknown', async () => {
    const steps = await loadFixtureSteps('medium-session.jsonl');
    const timeline = buildFileTimeline(steps);

    const editStep = steps.find((s) => s.filePath === '/workspace/parser-lab/src/unknown-base.ts');
    expect(editStep).toBeDefined();

    const state = getFileStateAtStep(
      timeline,
      '/workspace/parser-lab/src/unknown-base.ts',
      editStep?.index ?? 0,
    );
    expect(state.partial).toBe(true);
    expect(state.content).toBeNull();
    expect(state.diffVsSessionStart).toBeNull();
    expect(state.partialReason).toBeTruthy();
  });

  it('property test: sequential edits and writes reconstruct exact ground-truth state at every step', () => {
    fc.assert(
      fc.property(
        fc.array(fc.stringMatching(/^[a-z0-9_]{3,12}$/), { minLength: 3, maxLength: 10 }),
        fc.array(
          fc.oneof(
            fc.record({
              op: fc.constant('edit' as const),
              lineIdx: fc.nat(9),
              replacement: fc.stringMatching(/^[a-z0-9_]{3,12}$/),
            }),
            fc.record({
              op: fc.constant('write' as const),
              lines: fc.array(fc.stringMatching(/^[a-z0-9_]{3,12}$/), {
                minLength: 2,
                maxLength: 8,
              }),
            }),
          ),
          { minLength: 1, maxLength: 8 },
        ),
        (initialLines, ops) => {
          const uniqueInitial = initialLines.map((l, i) => `L${i}_${l}`);
          let current = `${uniqueInitial.join('\n')}\n`;
          const expectedAtStep: string[] = [current];

          const steps: Step[] = [
            {
              id: 's-0',
              index: 0,
              kind: 'file_read',
              timestamp: null,
              durationMs: null,
              usage: null,
              costUsd: null,
              summary: 'Read /repo/a.ts',
              filePath: '/repo/a.ts',
              isError: false,
              raw: {},
              fileRead: {
                filePath: '/repo/a.ts',
                content: current,
                startLine: 1,
                numLines: uniqueInitial.length,
                totalLines: uniqueInitial.length,
              },
            },
          ];

          for (let i = 0; i < ops.length; i += 1) {
            const op = ops[i];
            if (!op) continue;
            const stepIndex = i + 1;
            if (op.op === 'write') {
              const nextContent = `${op.lines.map((l, idx) => `W${stepIndex}_${idx}_${l}`).join('\n')}\n`;
              steps.push({
                id: `s-${stepIndex}`,
                index: stepIndex,
                kind: 'file_write',
                timestamp: null,
                durationMs: null,
                usage: null,
                costUsd: null,
                summary: 'Write /repo/a.ts',
                filePath: '/repo/a.ts',
                isError: false,
                raw: {},
                fileChange: {
                  kind: 'write',
                  writeType: 'update',
                  filePath: '/repo/a.ts',
                  originalFile: current,
                  content: nextContent,
                },
              });
              current = nextContent;
            } else {
              const curLines = current.split('\n').filter((l) => l.length > 0);
              const idx = op.lineIdx % curLines.length;
              const oldLine = curLines[idx] ?? curLines[0] ?? '';
              const newLine = `E${stepIndex}_${op.replacement}`;
              const nextContent = current.replace(oldLine, newLine);
              steps.push({
                id: `s-${stepIndex}`,
                index: stepIndex,
                kind: 'file_edit',
                timestamp: null,
                durationMs: null,
                usage: null,
                costUsd: null,
                summary: 'Edit /repo/a.ts',
                filePath: '/repo/a.ts',
                isError: false,
                raw: {},
                fileChange: {
                  kind: 'edit',
                  filePath: '/repo/a.ts',
                  oldString: oldLine,
                  newString: newLine,
                  replaceAll: false,
                  originalFile: current,
                },
              });
              current = nextContent;
            }
            expectedAtStep.push(current);
          }

          const timeline = buildFileTimeline(steps);
          for (let k = 0; k < expectedAtStep.length; k += 1) {
            const state = getFileStateAtStep(timeline, '/repo/a.ts', k);
            expect(state.partial).toBe(false);
            expect(state.content).toBe(expectedAtStep[k]);
          }
        },
      ),
      { numRuns: 100, seed: 4040 },
    );
  });
});
