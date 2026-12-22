import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { claudeCodeAdapter } from '../adapters/claude-code/index.js';
import type { SessionRef, Step } from '../types.js';
import { summarizeSession } from './summarize.js';

const fixturesDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../adapters/claude-code/fixtures',
);

describe('summarizeSession', () => {
  it('computes deduplicated usage, cost, duration, and per-model breakdown on small-session.jsonl', async () => {
    const ref: SessionRef = {
      id: 'sess-small-001',
      adapter: 'claude-code',
      sourcePath: path.join(fixturesDir, 'small-session.jsonl'),
      projectPath: '/workspace/demo-app',
      projectName: 'demo-app',
      fileSizeBytes: 1000,
      mtimeMs: 1000,
    };

    const steps: Step[] = [];
    for await (const step of claudeCodeAdapter.stream(ref)) {
      steps.push(step);
    }

    const session = summarizeSession(ref, steps, {
      title: 'Fix greeting helper',
      gitBranch: 'main',
    });

    expect(session.id).toBe('sess-small-001');
    expect(session.title).toBe('Fix greeting helper');
    expect(session.totals.steps).toBe(8);
    expect(session.totals.unknownSteps).toBe(0);
    expect(session.totals.hasUnknownModelCost).toBe(false);
    // 6 unique assistant messages (msg-001 deduplicated once!):
    // input: 1000 + 1200 + 1300 + 1400 + 1450 + 1500 = 7850
    expect(session.totals.usage.inputTokens).toBe(7850);
    expect(session.totals.usage.outputTokens).toBe(640);
    expect(session.totals.costUsd).not.toBeNull();
    expect(session.totals.costUsd ?? 0).toBeGreaterThan(0);
    expect(session.durationMs).toBe(7000);
    expect(session.models).toHaveLength(1);
    expect(session.models?.[0]?.model).toBe('claude-sonnet-4-20250514');
  });

  it('returns costUsd: null and hasUnknownModelCost: true when only unknown models appear', () => {
    const ref: SessionRef = {
      id: 'unknown-only',
      adapter: 'claude-code',
      sourcePath: '/tmp/u.jsonl',
      projectPath: '/workspace/u',
      projectName: 'u',
      fileSizeBytes: 100,
      mtimeMs: 100,
    };
    const steps: Step[] = [
      {
        id: 's1',
        index: 0,
        kind: 'assistant_message',
        timestamp: '2026-11-10T10:00:00.000Z',
        durationMs: null,
        usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0 },
        costUsd: null,
        model: 'mystery-llm-9000',
        summary: 'hi',
        isError: false,
        raw: {},
      },
    ];

    const session = summarizeSession(ref, steps);
    expect(session.totals.costUsd).toBeNull();
    expect(session.totals.hasUnknownModelCost).toBe(true);
  });

  it('flags hasUnknownModelCost on mixed known + unknown models while preserving known cost sum', async () => {
    const ref: SessionRef = {
      id: 'sess-med-002',
      adapter: 'claude-code',
      sourcePath: path.join(fixturesDir, 'medium-session.jsonl'),
      projectPath: '/workspace/parser-lab',
      projectName: 'parser-lab',
      fileSizeBytes: 2000,
      mtimeMs: 2000,
    };
    const steps: Step[] = [];
    for await (const step of claudeCodeAdapter.stream(ref)) {
      steps.push(step);
    }

    const session = summarizeSession(ref, steps);
    expect(session.totals.hasUnknownModelCost).toBe(true);
    expect(session.totals.costUsd).not.toBeNull();
    expect(session.totals.unknownSteps).toBe(1);
  });

  it('derives a fallback title from the first user_message when metadata.title is missing', () => {
    const ref: SessionRef = {
      id: 'fallback-title',
      adapter: 'claude-code',
      sourcePath: '/tmp/f.jsonl',
      projectPath: '/workspace/f',
      projectName: 'f',
      fileSizeBytes: 100,
      mtimeMs: 100,
    };
    const longPrompt =
      'Refactor the authentication middleware to support refresh token rotation and add comprehensive unit tests for expiry';
    const steps: Step[] = [
      {
        id: 'u1',
        index: 0,
        kind: 'user_message',
        timestamp: '2026-11-10T10:00:00.000Z',
        durationMs: null,
        usage: null,
        costUsd: null,
        summary: longPrompt,
        text: longPrompt,
        isError: false,
        raw: {},
      },
    ];

    const session = summarizeSession(ref, steps);
    expect(session.title).toBeDefined();
    expect((session.title ?? '').length).toBeLessThanOrEqual(72);
    expect(session.title).toContain('Refactor the authentication middleware');
  });

  it('handles out-of-order timestamps, a missing model and a Unicode fallback title', () => {
    const ref: SessionRef = {
      id: 'mixed',
      adapter: 'codex',
      sourcePath: 'demo.jsonl',
      projectName: 'demo',
      projectPath: '/demo',
      fileSizeBytes: 500,
      mtimeMs: 1,
    };
    const base: Step = {
      id: 'u0',
      index: 0,
      kind: 'user_message',
      timestamp: 'invalid',
      durationMs: null,
      usage: null,
      costUsd: null,
      summary: 'User message',
      isError: false,
      raw: {},
    };
    const prefix = 'a'.repeat(70);
    const steps: Step[] = [
      base,
      {
        ...base,
        index: 1,
        id: 'u1',
        summary: prefix + '🔧 repair',
        timestamp: '2026-01-01T00:00:03Z',
      },
      {
        ...base,
        index: 2,
        id: 'a1',
        kind: 'assistant_message',
        timestamp: '2026-01-01T00:00:01Z',
        usage: { inputTokens: 15, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 },
      },
    ];
    const summary = summarizeSession(ref, steps);
    expect(summary.title).toBe(prefix + '…');
    expect(summary.durationMs).toBe(2000);
    expect(summary.models).toMatchObject([{ model: 'unknown', stepCount: 1, costUsd: null }]);
    expect(summary.totals).toMatchObject({ costUsd: null, hasUnknownModelCost: true });
    expect(summarizeSession(ref, [base]).title).toBeUndefined();
  });
});
