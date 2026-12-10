import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { registerAdapter, type AgentAdapter, type SessionRef, type Step } from '@replaylens/core';
import { afterEach, describe, expect, it } from 'vitest';
import { analyzeSession, discoverSessions, exportSessionHtml, inspectSession } from './api.js';
import { SessionStore } from './session-store.js';

const fixturesDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../core/src/adapters/claude-code/fixtures',
);

describe('Programmatic API & multi-adapter discovery', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const d of tempDirs.splice(0)) {
      await rm(d, { recursive: true, force: true });
    }
  });

  it('discovers, inspects, analyzes, and exports sessions programmatically', async () => {
    const refs = await discoverSessions({ dir: fixturesDir });
    expect(refs.length).toBeGreaterThanOrEqual(3);

    const smallRef = refs.find((r) => r.id === 'small-session');
    expect(smallRef).toBeDefined();

    const inspected = await inspectSession('small-session', { dir: fixturesDir });
    expect(inspected.session.id).toBe('small-session');
    expect(inspected.session.title).toBe('Fix greeting helper');
    expect(inspected.steps).toHaveLength(8);
    expect(inspected.files).toContain('/workspace/demo-app/src/greet.ts');

    const analysis = await analyzeSession(path.join(fixturesDir, 'medium-session.jsonl'), {
      failOn: 'info',
    });
    expect(analysis.findings.length).toBeGreaterThan(0);
    expect(analysis.passed).toBe(false);
    expect(analysis.matchedFindings).toBe(analysis.findings.length);

    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-api-export-'));
    tempDirs.push(tmpDir);
    const outPath = path.join(tmpDir, 'out.html');

    const exported = await exportSessionHtml(smallRef as SessionRef, {
      redactPaths: true,
      outPath,
    });
    expect(exported.filename).toBe('small-session-replay.html');
    expect(exported.html).toContain('<!doctype html>');
    expect(exported.html).not.toContain('/workspace/demo-app');
    const diskHtml = await readFile(outPath, 'utf8');
    expect(diskHtml).toBe(exported.html);
  });

  it('discovers and streams sessions from multiple registered adapters and filters by --adapter', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-multi-adapter-'));
    tempDirs.push(tmpDir);
    const mockLogPath = path.join(tmpDir, 'mock-agent-session.log');
    await writeFile(mockLogPath, '{"mock":true}\n', 'utf8');

    const mockRef: SessionRef = {
      id: 'mock-adapter-session-1',
      adapter: 'mock-agent',
      sourcePath: mockLogPath,
      projectPath: '/workspace/mock-project',
      projectName: 'mock-project',
      fileSizeBytes: 15,
      mtimeMs: Date.now() + 10_000,
    };

    const mockSteps: Step[] = [
      {
        id: 'mock-step-0',
        index: 0,
        kind: 'user_message',
        timestamp: '2026-12-01T10:00:00.000Z',
        durationMs: null,
        usage: null,
        costUsd: null,
        summary: 'Run mock agent task',
        text: 'Run mock agent task',
        isError: false,
        raw: null,
      },
      {
        id: 'mock-step-1',
        index: 1,
        kind: 'assistant_message',
        timestamp: '2026-12-01T10:00:02.000Z',
        durationMs: 2000,
        usage: { inputTokens: 500, outputTokens: 120, cacheReadTokens: 0, cacheWriteTokens: 0 },
        costUsd: 0.002,
        summary: 'Completed mock task',
        text: 'Completed mock task',
        isError: false,
        raw: null,
      },
    ];

    let mockActive = true;
    const mockAdapter: AgentAdapter = {
      id: 'mock-agent',
      name: 'Mock Agent',
      async *discover(opts) {
        if (mockActive && opts?.dir === fixturesDir) {
          yield mockRef;
        }
      },
      async *stream(ref) {
        if (mockActive && ref.id === mockRef.id) {
          for (const step of mockSteps) {
            yield step;
          }
        }
      },
    };

    registerAdapter(mockAdapter);
    try {
      // Discovering with adapter='all' returns sessions from BOTH claude-code and mock-agent
      const allRefs = await discoverSessions({ dir: fixturesDir, adapter: 'all' });
      expect(allRefs.some((r) => r.adapter === 'claude-code')).toBe(true);
      expect(allRefs.some((r) => r.adapter === 'mock-agent')).toBe(true);

      // Filtering by adapter='mock-agent' returns only mock-agent sessions
      const mockOnlyRefs = await discoverSessions({ dir: fixturesDir, adapter: 'mock-agent' });
      expect(mockOnlyRefs.map((r) => r.id)).toEqual(['mock-adapter-session-1']);

      // Filtering by adapter='claude-code' excludes mock-agent sessions
      const claudeOnlyRefs = await discoverSessions({ dir: fixturesDir, adapter: 'claude-code' });
      expect(claudeOnlyRefs.every((r) => r.adapter === 'claude-code')).toBe(true);

      // SessionStore streams from the matching adapter via ref.adapter
      const store = new SessionStore({ dir: fixturesDir, adapter: 'all' });
      const list = await store.listSessions();
      expect(
        list.some((s) => s.id === 'mock-adapter-session-1' && s.adapter === 'mock-agent'),
      ).toBe(true);
      const summary = await store.getSessionSummary('mock-adapter-session-1');
      expect(summary?.session.adapter).toBe('mock-agent');
      expect(summary?.session.totals.steps).toBe(2);
      expect(summary?.session.title).toBe('Run mock agent task');
    } finally {
      mockActive = false;
    }
  });
});
