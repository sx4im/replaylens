import { describe, expect, it } from 'vitest';
import { emptyUsage, type Session, type Step } from '../types.js';
import { exportSessionToHtml } from './html-export.js';
import { truncateUtf8String } from './truncate.js';

function buildHugeSession(): { session: Session; steps: Step[] } {
  const bigChunk = 'A'.repeat(250 * 1024); // 250 KB per step
  const steps: Step[] = [];

  // 64 steps * 250 KB = ~16 MB of raw outputs + raw JSON payloads
  for (let i = 0; i < 64; i += 1) {
    steps.push({
      id: `step-${i}`,
      index: i,
      kind: 'shell',
      timestamp: '2026-11-10T10:00:00.000Z',
      durationMs: 10,
      usage: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0 },
      costUsd: 0.001,
      summary: `$ dump-log-${i}`,
      command: `dump-log-${i}`,
      output: bigChunk,
      outputBytes: bigChunk.length,
      isError: false,
      raw: { type: 'user', hugePayload: bigChunk },
    });
  }

  const session: Session = {
    id: 'huge-15mb-session',
    adapter: 'claude-code',
    projectPath: '/workspace/huge',
    projectName: 'huge',
    startedAt: '2026-11-10T10:00:00.000Z',
    endedAt: '2026-11-10T10:05:00.000Z',
    durationMs: 300_000,
    totals: {
      steps: steps.length,
      usage: emptyUsage(),
      costUsd: 0.064,
      hasUnknownModelCost: false,
      unknownSteps: 0,
    },
  };

  return { session, steps };
}

describe('large-session export truncation policy (T-062)', () => {
  it('truncates UTF-8 strings cleanly with exact byte markers', () => {
    const res = truncateUtf8String('hello 😀 world', 8);
    expect(res.truncated).toBe(true);
    expect(res.text).toContain('[truncated by ReplayLens export: showing');
    expect(truncateUtf8String('hello 😀 world', 9).text).toBe(
      'hello \n[truncated by ReplayLens export: showing 6 of 16 bytes]',
    );
    expect(truncateUtf8String('😀😀', 4).text).toBe(
      '😀\n[truncated by ReplayLens export: showing 4 of 8 bytes]',
    );
  });

  it('includes escaping in the HTML byte budget before deciding to retain raw data', () => {
    const { session } = buildHugeSession();
    session.totals.steps = 1;
    const step: Step = {
      id: 'html',
      index: 0,
      kind: 'shell',
      timestamp: null,
      durationMs: null,
      usage: null,
      costUsd: null,
      summary: 'Read markup',
      isError: false,
      raw: { markup: '<&>\u2028\u2029'.repeat(6500) },
    };
    const result = exportSessionToHtml(session, [step], undefined, { maxExportMb: 0.125 });
    expect(result.byteLength).toBeLessThanOrEqual(128 * 1024);
    expect(result.bundle.exportMeta.strippedRawCount).toBe(1);
  });

  it('keeps a synthetic >15 MB session strictly <= 5 MB with transparent markers', () => {
    const { session, steps } = buildHugeSession();
    const budgetBytes = 5 * 1024 * 1024;

    const result = exportSessionToHtml(session, steps, undefined, {
      maxOutputBytes: 16 * 1024,
      maxExportMb: 5,
    });

    expect(result.byteLength).toBeLessThanOrEqual(budgetBytes);
    expect(result.bundle.exportMeta.truncatedStepsCount).toBe(64);
    expect(result.html).toContain('[truncated by ReplayLens export:');
  });

  it('escalates to stripping raw payloads when total budget is tight (e.g. 0.5 MB)', () => {
    const { session, steps } = buildHugeSession();
    const tightBudgetBytes = Math.floor(0.5 * 1024 * 1024);

    const result = exportSessionToHtml(session, steps, undefined, {
      maxOutputBytes: 16 * 1024,
      maxExportMb: 0.5,
    });

    expect(result.byteLength).toBeLessThanOrEqual(tightBudgetBytes);
    expect(result.bundle.exportMeta.budgetEnforced).toBe(true);
    expect(result.bundle.exportMeta.strippedRawCount).toBeGreaterThan(0);
  });

  it('exercises Stage 3/4 diff hunk capping, fileRead/fileChange/input compaction, and final safety valve', () => {
    const bigText = 'line\n'.repeat(15_000);
    // Construct a file with 25 separated single-line hunks + a 60-line added block
    const beforeLines: string[] = [];
    const afterLines: string[] = [];
    for (let h = 0; h < 25; h += 1) {
      for (let c = 0; c < 10; c += 1) {
        const ctx = `ctx-${h}-${c}`;
        beforeLines.push(ctx);
        afterLines.push(ctx);
      }
      beforeLines.push(`old-${h}`);
      afterLines.push(`new-${h}`);
      if (h === 0) {
        for (let extra = 0; extra < 60; extra += 1) {
          afterLines.push(`extra-added-line-${extra}-${'Z'.repeat(80)}`);
        }
      }
    }

    const steps: Step[] = [
      {
        id: 'read-big',
        index: 0,
        kind: 'file_read',
        timestamp: null,
        durationMs: null,
        usage: null,
        costUsd: null,
        summary: 'Read /workspace/big.ts',
        filePath: '/workspace/big.ts',
        text: bigText,
        input: { payload: 'I'.repeat(5_000) },
        fileRead: { filePath: '/workspace/big.ts', content: beforeLines.join('\n') },
        isError: false,
        raw: { data: bigText },
      },
      {
        id: 'write-big',
        index: 1,
        kind: 'file_write',
        timestamp: null,
        durationMs: null,
        usage: null,
        costUsd: null,
        summary: 'Write /workspace/big.ts',
        filePath: '/workspace/big.ts',
        input: { content: 'W'.repeat(4_000) },
        fileChange: {
          kind: 'write',
          filePath: '/workspace/big.ts',
          originalFile: beforeLines.join('\n'),
          content: afterLines.join('\n'),
        },
        isError: false,
        raw: { data: bigText },
      },
    ];
    // Add 350 steps with sizable text/output to trigger Stage 4 safety valve under 0.15 MB budget
    for (let i = 2; i < 352; i += 1) {
      steps.push({
        id: `bulk-${i}`,
        index: i,
        kind: 'shell',
        timestamp: null,
        durationMs: null,
        usage: null,
        costUsd: null,
        summary: `$ bulk-${i}`,
        command: `bulk-${i}`,
        text: 'T'.repeat(2_000),
        output: 'O'.repeat(2_000),
        input: { arg: 'P'.repeat(2_000) },
        isError: false,
        raw: { blob: 'R'.repeat(2_000) },
      });
    }

    const session: Session = {
      id: 'extreme-budget',
      adapter: 'claude-code',
      projectPath: '/workspace',
      projectName: 'workspace',
      startedAt: null,
      endedAt: null,
      durationMs: null,
      totals: {
        steps: steps.length,
        usage: emptyUsage(),
        costUsd: 0,
        hasUnknownModelCost: false,
        unknownSteps: 0,
      },
    };

    const tight = exportSessionToHtml(session, steps, undefined, {
      maxOutputBytes: 4096,
      maxExportMb: 0.15,
    });
    expect(tight.bundle.exportMeta.budgetEnforced).toBe(true);
    expect(tight.bundle.exportMeta.strippedRawCount).toBeGreaterThan(0);
    expect(tight.html).toContain('[truncated by ReplayLens export');
  });
});
