import { copyFile, mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { analyzeSession, discoverSessions } from './api.js';
import type { CheckReportJson } from './check-cmd.js';
import { runCli } from './cli.js';
import { buildDirectFileRef } from './session-resolver.js';
import { SessionStore } from './session-store.js';

const thisDir = path.dirname(fileURLToPath(import.meta.url));
const claudeFixturesDir = path.resolve(thisDir, '../../core/src/adapters/claude-code/fixtures');
const codexFixturesDir = path.resolve(thisDir, '../../core/src/adapters/codex/fixtures');

describe('Dual-adapter end-to-end integration (Claude Code + OpenAI Codex CLI)', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const d of tempDirs.splice(0)) {
      await rm(d, { recursive: true, force: true });
    }
  });

  async function createSharedFixturesDir(): Promise<{
    dir: string;
    claudeSmallPath: string;
    claudeMediumPath: string;
    codexSmallPath: string;
    codexMediumPath: string;
  }> {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-dual-adapter-'));
    tempDirs.push(dir);

    const claudeSmallPath = path.join(dir, 'claude-small.jsonl');
    const claudeMediumPath = path.join(dir, 'claude-medium.jsonl');
    const codexSmallPath = path.join(dir, 'rollout-2026-04-12-small.jsonl');
    const codexMediumPath = path.join(dir, 'rollout-2026-04-12-medium.jsonl');

    await Promise.all([
      copyFile(path.join(claudeFixturesDir, 'small-session.jsonl'), claudeSmallPath),
      copyFile(path.join(claudeFixturesDir, 'medium-session.jsonl'), claudeMediumPath),
      copyFile(path.join(codexFixturesDir, 'small-codex.jsonl'), codexSmallPath),
      copyFile(path.join(codexFixturesDir, 'medium-codex.jsonl'), codexMediumPath),
    ]);

    // Deterministic mtimes so --latest ordering is predictable:
    // codexMedium (newest) > claudeMedium > codexSmall > claudeSmall (oldest)
    const baseSec = Math.floor(Date.now() / 1000) - 60;
    await Promise.all([
      utimes(claudeSmallPath, baseSec + 10, baseSec + 10),
      utimes(codexSmallPath, baseSec + 20, baseSec + 20),
      utimes(claudeMediumPath, baseSec + 30, baseSec + 30),
      utimes(codexMediumPath, baseSec + 40, baseSec + 40),
    ]);

    return { dir, claudeSmallPath, claudeMediumPath, codexSmallPath, codexMediumPath };
  }

  it('discovers, deduplicates, and filters sessions with --adapter all|claude-code|codex in a shared dir', async () => {
    const { dir } = await createSharedFixturesDir();

    const allRefs = await discoverSessions({ dir, adapter: 'all' });
    expect(allRefs).toHaveLength(4);
    expect(new Set(allRefs.map((r) => path.resolve(r.sourcePath))).size).toBe(4);
    expect(allRefs.filter((r) => r.adapter === 'claude-code')).toHaveLength(2);
    expect(allRefs.filter((r) => r.adapter === 'codex')).toHaveLength(2);
    // Newest first
    expect(allRefs[0]?.id).toBe('codex-sess-medium-002');
    expect(allRefs[0]?.adapter).toBe('codex');

    const claudeOnly = await discoverSessions({ dir, adapter: 'claude-code' });
    expect(claudeOnly).toHaveLength(2);
    expect(claudeOnly.every((r) => r.adapter === 'claude-code')).toBe(true);
    expect(claudeOnly[0]?.id).toBe('claude-medium');

    const codexOnly = await discoverSessions({ dir, adapter: 'codex' });
    expect(codexOnly).toHaveLength(2);
    expect(codexOnly.every((r) => r.adapter === 'codex')).toBe(true);
    expect(codexOnly[0]?.id).toBe('codex-sess-medium-002');
  });

  it('respects sidechain filtering in a shared tree even when another adapter claims the file', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-shared-children-'));
    tempDirs.push(dir);
    const subDir = path.join(dir, 'project', 'parent', 'subagents');
    await mkdir(subDir, { recursive: true });
    await copyFile(
      path.join(claudeFixturesDir, 'small-session.jsonl'),
      path.join(subDir, 'child.jsonl'),
    );
    const codex = path.join(dir, 'rollout.jsonl');
    const meta = {
      type: 'session_meta',
      payload: {
        id: 'codex-child',
        cwd: '/demo/codex',
        source: { subagent: { thread_spawn: { parent_thread_id: 'codex-parent' } } },
      },
    };
    await writeFile(codex, JSON.stringify(meta));
    for (const adapter of ['all', 'codex', 'claude-code']) {
      expect(await discoverSessions({ dir, adapter })).toEqual([]);
    }
    const included = await discoverSessions({ dir, includeSidechains: true });
    expect(included).toHaveLength(2);
    expect(included).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'parent/child',
          adapter: 'claude-code',
          isSidechain: true,
          parentSessionId: 'parent',
        }),
        expect.objectContaining({
          id: 'codex-child',
          adapter: 'codex',
          isSidechain: true,
          parentSessionId: 'codex-parent',
        }),
      ]),
    );
  });

  it('chooses Codex when a session header is larger than the initial read', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-shared-large-'));
    tempDirs.push(dir);
    const file = path.join(dir, 'large.jsonl');
    const meta = {
      type: 'session_meta',
      payload: {
        id: 'long-header',
        cwd: '/demo/large',
        base_instructions: { text: 'x'.repeat(100_000) },
      },
    };
    await writeFile(file, JSON.stringify(meta) + '\n');
    const ref = { adapter: 'codex', projectPath: '/demo/large' };
    expect(await buildDirectFileRef(file)).toMatchObject(ref);
    expect(await discoverSessions({ dir })).toMatchObject([{ ...ref, id: 'long-header' }]);
    expect(await discoverSessions({ dir, adapter: 'claude-code' })).toEqual([]);
  });

  it('keeps duplicate basenames addressable across mtime changes without shadowing existing IDs', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-colliding-ids-'));
    tempDirs.push(dir);
    const paths = ['a/same.jsonl', 'b/same.jsonl', 'c/same~2.jsonl'];
    for (const relative of paths) {
      const file = path.join(dir, relative);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(
        file,
        JSON.stringify({ type: 'user', message: { role: 'user', content: relative[0] } }),
      );
      await utimes(file, 1000, 1000);
    }
    const store = new SessionStore({ dir });
    const list = await store.listSessions();
    expect(list).toHaveLength(3);
    expect(new Set(list.map((session) => session.id)).size).toBe(3);
    expect(list.map((session) => session.title).sort()).toEqual(['a', 'b', 'c']);
    expect(list.find((session) => session.id === 'same~2')?.title).toBe('c');
    await utimes(path.join(dir, 'b', 'same.jsonl'), 2000, 2000);
    for (const item of list) {
      const detail = await store.getSessionSummary(item.id, { refresh: true });
      expect(detail?.session.title).toBe(item.title);
    }
  });

  it('auto-discovers Claude Code and Codex native stores via CLAUDE_CONFIG_DIR and CODEX_HOME', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'replaylens-native-stores-'));
    tempDirs.push(root);

    const claudeConfigDir = path.join(root, 'claude-home');
    const claudeProjectDir = path.join(claudeConfigDir, 'projects', '-workspace-demo-app');
    const codexHomeDir = path.join(root, 'codex-home');
    const codexDateDir = path.join(codexHomeDir, 'sessions', '2026', '04', '12');

    await mkdir(claudeProjectDir, { recursive: true });
    await mkdir(codexDateDir, { recursive: true });

    await copyFile(
      path.join(claudeFixturesDir, 'small-session.jsonl'),
      path.join(claudeProjectDir, 'native-claude-1.jsonl'),
    );
    await copyFile(
      path.join(codexFixturesDir, 'small-codex.jsonl'),
      path.join(codexDateDir, 'rollout-2026-04-12T10-00-00-codex-sess-small-001.jsonl'),
    );

    const prevClaude = process.env['CLAUDE_CONFIG_DIR'];
    const prevCodex = process.env['CODEX_HOME'];
    process.env['CLAUDE_CONFIG_DIR'] = claudeConfigDir;
    process.env['CODEX_HOME'] = codexHomeDir;

    try {
      const all = await discoverSessions({ adapter: 'all' });
      expect(all.map((r) => r.adapter).sort()).toEqual(['claude-code', 'codex']);
      expect(all.some((r) => r.id === 'native-claude-1' && r.adapter === 'claude-code')).toBe(true);
      expect(all.some((r) => r.id === 'codex-sess-small-001' && r.adapter === 'codex')).toBe(true);

      const onlyClaude = await discoverSessions({ adapter: 'claude-code' });
      expect(onlyClaude.map((r) => r.id)).toEqual(['native-claude-1']);

      const onlyCodex = await discoverSessions({ adapter: 'codex' });
      expect(onlyCodex.map((r) => r.id)).toEqual(['codex-sess-small-001']);
    } finally {
      if (prevClaude === undefined) {
        delete process.env['CLAUDE_CONFIG_DIR'];
      } else {
        process.env['CLAUDE_CONFIG_DIR'] = prevClaude;
      }
      if (prevCodex === undefined) {
        delete process.env['CODEX_HOME'];
      } else {
        process.env['CODEX_HOME'] = prevCodex;
      }
    }
  });

  it('runs analyzeSession and replaylens check across Claude Code and Codex fixtures', async () => {
    const { dir, codexSmallPath, codexMediumPath } = await createSharedFixturesDir();

    // Programmatic analyzeSession on both adapters
    const claudeAnalysis = await analyzeSession('claude-medium', { dir, failOn: 'info' });
    expect(claudeAnalysis.session.adapter).toBe('claude-code');
    expect(claudeAnalysis.findings.length).toBeGreaterThan(0);
    expect(claudeAnalysis.passed).toBe(false);

    const codexAnalysis = await analyzeSession(codexMediumPath, { failOn: 'info' });
    expect(codexAnalysis.session.adapter).toBe('codex');
    expect(codexAnalysis.findings.some((f) => f.detectorId === 'repeated-read')).toBe(true);
    expect(codexAnalysis.passed).toBe(false);

    const codexClean = await analyzeSession(codexSmallPath, { failOn: 'info' });
    expect(codexClean.session.adapter).toBe('codex');
    expect(codexClean.session.totals.costUsd).toBeGreaterThan(0);
    expect(codexClean.passed).toBe(true);

    // replaylens check --adapter all --latest --json picks newest (codex-sess-medium-002)
    let allOut = '';
    const allCode = await runCli(
      ['check', '--dir', dir, '--adapter', 'all', '--latest', '--json'],
      {
        stdout: (s) => {
          allOut += s;
        },
        stderr: () => {},
      },
    );
    expect(allCode).toBe(0);
    const allReport = JSON.parse(allOut) as CheckReportJson;
    expect(allReport.session.id).toBe('codex-sess-medium-002');
    expect(allReport.session.adapter).toBe('codex');
    expect(allReport.findings.length).toBeGreaterThan(0);

    // replaylens check --adapter claude-code --latest --json picks newest Claude Code session
    let claudeOut = '';
    const claudeCode = await runCli(
      [
        'check',
        '--dir',
        dir,
        '--adapter',
        'claude-code',
        '--latest',
        '--json',
        '--fail-on',
        'info',
      ],
      {
        stdout: (s) => {
          claudeOut += s;
        },
        stderr: () => {},
      },
    );
    expect(claudeCode).toBe(2);
    const claudeReport = JSON.parse(claudeOut) as CheckReportJson;
    expect(claudeReport.session.id).toBe('claude-medium');
    expect(claudeReport.session.adapter).toBe('claude-code');
    expect(claudeReport.gate.passed).toBe(false);

    // replaylens check --adapter codex --latest --fail-on info exits 2 on medium-codex
    let codexOut = '';
    const codexCode = await runCli(
      ['check', '--dir', dir, '--adapter', 'codex', '--latest', '--fail-on', 'info'],
      {
        stdout: (s) => {
          codexOut += s;
        },
        stderr: () => {},
      },
    );
    expect(codexCode).toBe(2);
    expect(codexOut).toContain('OpenAI Codex CLI');
    expect(codexOut).toContain('Gate:     FAILED (--fail-on info:');
  });

  it('serves both Claude Code and Codex sessions through SessionStore including diffs and raw hydration', async () => {
    const { dir } = await createSharedFixturesDir();

    const storeAll = new SessionStore({ dir, adapter: 'all' });
    const sessions = await storeAll.listSessions();
    expect(sessions).toHaveLength(4);
    expect(sessions.some((s) => s.id === 'claude-small' && s.adapter === 'claude-code')).toBe(true);
    expect(sessions.some((s) => s.id === 'codex-sess-small-001' && s.adapter === 'codex')).toBe(
      true,
    );

    // Inspect Codex session through SessionStore
    const codexSummary = await storeAll.getSessionSummary('codex-sess-small-001');
    expect(codexSummary).not.toBeNull();
    expect(codexSummary?.session.adapter).toBe('codex');
    expect(codexSummary?.session.title).toBe('Trim whitespace in greet helper');
    expect(codexSummary?.session.totals.costUsd).toBeGreaterThan(0);

    const codexSteps = await storeAll.querySteps('codex-sess-small-001', { limit: 100 });
    expect(codexSteps).not.toBeNull();
    expect(codexSteps?.total).toBeGreaterThan(0);

    const firstStep = codexSteps?.steps[0];
    expect(firstStep).toBeDefined();
    if (firstStep) {
      const detail = await storeAll.getStepDetail('codex-sess-small-001', firstStep.id);
      expect(detail?.raw).not.toBeNull();
    }

    // Diff Scrubber timeline reconstruction works on Codex apply_patch mutations
    const codexFiles = await storeAll.getFilesOverview('codex-sess-small-001');
    expect(codexFiles).not.toBeNull();
    expect(codexFiles?.files).toContain('/workspace/demo-app/src/greet.ts');
    const lastMutation = codexFiles?.mutations.find(
      (m) => m.filePath === '/workspace/demo-app/src/greet.ts',
    );
    expect(lastMutation).toBeDefined();
    if (lastMutation) {
      const fileState = await storeAll.getFileState(
        'codex-sess-small-001',
        '/workspace/demo-app/src/greet.ts',
        lastMutation.stepIndex,
      );
      expect(fileState).not.toBeNull();
      expect(fileState?.content).toContain('.trim()');
    }

    // Adapter-filtered SessionStore returns only matching adapter sessions
    const storeCodex = new SessionStore({ dir, adapter: 'codex' });
    const codexList = await storeCodex.listSessions();
    expect(codexList).toHaveLength(2);
    expect(codexList.every((s) => s.adapter === 'codex')).toBe(true);

    const storeClaude = new SessionStore({ dir, adapter: 'claude-code' });
    const claudeList = await storeClaude.listSessions();
    expect(claudeList).toHaveLength(2);
    expect(claudeList.every((s) => s.adapter === 'claude-code')).toBe(true);
  });
});
