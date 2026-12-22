import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import type { SessionRef, Step } from '../../types.js';
import {
  discoverCodexSessions,
  peekCodexCwdFromFile,
  peekCodexHead,
  type CodexDiscoveryFsOps,
} from './discover.js';
import { codexAdapter } from './index.js';
import type { CodexSessionMetadata } from './parse.js';
import {
  defaultCodexSessionsDir,
  extractCodexSessionIdFromFilename,
  resolveCodexFilePath,
} from './paths.js';

const fixturesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

async function collectRefs(iter: AsyncIterable<SessionRef>): Promise<SessionRef[]> {
  const out: SessionRef[] = [];
  for await (const ref of iter) {
    out.push(ref);
  }
  return out;
}

describe('Codex path helpers', () => {
  it('resolves default sessions dir with and without CODEX_HOME', () => {
    expect(defaultCodexSessionsDir({}, '/home/dev')).toBe(
      path.join('/home/dev', '.codex', 'sessions'),
    );
    expect(defaultCodexSessionsDir({ CODEX_HOME: '  /opt/codex-home  ' }, '/home/dev')).toBe(
      path.join('/opt/codex-home', 'sessions'),
    );
  });

  it('resolves relative and absolute file paths across POSIX and Windows formats', () => {
    expect(resolveCodexFilePath('', '/workspace/app')).toBe('');
    expect(resolveCodexFilePath('/abs/path/file.ts', '/workspace/app')).toBe('/abs/path/file.ts');
    expect(resolveCodexFilePath('C:\\Users\\dev\\file.ts', '/workspace/app')).toBe(
      'C:/Users/dev/file.ts',
    );
    expect(resolveCodexFilePath('./src/index.ts', '/workspace/app')).toBe(
      '/workspace/app/src/index.ts',
    );
    expect(resolveCodexFilePath('src\\util.ts', 'C:\\repo\\')).toBe('C:/repo/src/util.ts');
    expect(resolveCodexFilePath('src/util.ts', '/')).toBe('/src/util.ts');
    expect(resolveCodexFilePath('src/util.ts')).toBe('src/util.ts');
  });

  it('extracts fallback session IDs from rollout filenames', () => {
    expect(
      extractCodexSessionIdFromFilename(
        'rollout-2026-04-12T10-00-00-01962a1b-4c2d-7e3f-8a9b-0c1d2e3f4a5b.jsonl',
      ),
    ).toBe('01962a1b-4c2d-7e3f-8a9b-0c1d2e3f4a5b');
    expect(extractCodexSessionIdFromFilename('custom-session.jsonl')).toBe('custom-session');
    expect(extractCodexSessionIdFromFilename('plain-stem')).toBe('plain-stem');
  });
});

describe('peekCodexHead', () => {
  it('extracts session_meta, turn_context fallback, and subagent sidechain metadata', () => {
    const head = [
      '{truncated-line',
      JSON.stringify({
        type: 'session_meta',
        payload: {
          id: 'sub-001',
          cwd: '/workspace/app',
          source: { subagent: { thread_spawn: { parent_thread_id: 'parent-001' } } },
        },
      }),
    ].join('\n');

    expect(peekCodexHead(head)).toEqual({
      sessionId: 'sub-001',
      cwd: '/workspace/app',
      isSidechain: true,
      parentSessionId: 'parent-001',
    });

    const turnContextOnly = JSON.stringify({
      type: 'turn_context',
      payload: { cwd: '/workspace/from-turn' },
    });
    expect(peekCodexHead(turnContextOnly)).toEqual({
      cwd: '/workspace/from-turn',
    });

    const legacyTopLevel = [
      '[1,2,3]',
      JSON.stringify({
        type: 'session_meta',
        payload: { session_id: 'legacy-1' },
      }),
      JSON.stringify({
        type: 'legacy',
        cwd: '/workspace/legacy',
      }),
    ].join('\n');
    expect(peekCodexHead(legacyTopLevel)).toEqual({
      sessionId: 'legacy-1',
      cwd: '/workspace/legacy',
    });
  });
});

describe('discoverCodexSessions', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('reads large first-line metadata without losing sidechain identity', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-codex-long-head-'));
    tempDirs.push(dir);
    const file = path.join(dir, 'rollout.jsonl');
    const meta = {
      type: 'session_meta',
      payload: {
        id: 'large-child',
        base_instructions: { text: 'α'.repeat(50_000) },
        cwd: '/workspace/test',
        source: { subagent: { thread_spawn: { parent_thread_id: 'parent' } } },
      },
    };
    await writeFile(file, JSON.stringify(meta) + '\n{}\n');
    expect(await peekCodexCwdFromFile(file)).toBe('/workspace/test');
    expect(await collectRefs(discoverCodexSessions({ dir }))).toEqual([]);
    const included = await collectRefs(discoverCodexSessions({ dir, includeSidechains: true }));
    expect(included).toHaveLength(1);
    expect(included[0]).toMatchObject({
      id: 'large-child',
      parentSessionId: 'parent',
      isSidechain: true,
    });
  });

  it('discovers nested YYYY/MM/DD/rollout-*.jsonl trees and filters subagent sidechains by default', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'replaylens-codex-nested-'));
    tempDirs.push(root);

    const dayDir = path.join(root, '2026', '04', '12');
    await mkdir(dayDir, { recursive: true });
    await writeFile(
      path.join(dayDir, 'rollout-2026-04-12T10-00-00-sess-main.jsonl'),
      `${JSON.stringify({
        timestamp: '2026-04-12T10:00:00.000Z',
        type: 'session_meta',
        payload: { id: 'sess-main', cwd: '/workspace/codex-repo' },
      })}\n`,
    );
    await writeFile(
      path.join(dayDir, 'rollout-2026-04-12T10-05-00-sess-sub.jsonl'),
      `${JSON.stringify({
        timestamp: '2026-04-12T10:05:00.000Z',
        type: 'session_meta',
        payload: {
          id: 'sess-sub',
          cwd: '/workspace/codex-repo',
          source: { subagent: { thread_spawn: { parent_thread_id: 'sess-main' } } },
        },
      })}\n`,
    );
    await writeFile(path.join(dayDir, 'notes.txt'), 'ignored');

    const defaultRefs = await collectRefs(codexAdapter.discover({ dir: root }));
    expect(defaultRefs).toHaveLength(1);
    expect(defaultRefs[0]).toMatchObject({
      id: 'sess-main',
      adapter: 'codex',
      projectPath: '/workspace/codex-repo',
      projectName: 'codex-repo',
    });

    const withSidechains = await collectRefs(
      codexAdapter.discover({ dir: root, includeSidechains: true }),
    );
    expect(withSidechains).toHaveLength(2);
    const subRef = withSidechains.find((r) => r.isSidechain);
    expect(subRef).toMatchObject({
      id: 'sess-sub',
      isSidechain: true,
      parentSessionId: 'sess-main',
    });
  });

  it('discovers flat .jsonl files directly inside --dir override and handles symlinks safely', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'replaylens-codex-flat-'));
    const targetDir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-codex-target-'));
    tempDirs.push(root, targetDir);

    await writeFile(
      path.join(root, 'flat-no-cwd.jsonl'),
      '{"type":"event_msg","payload":{"type":"user_message","message":"hi"}}\n',
    );
    const linkedFile = path.join(targetDir, 'rollout-2026-04-12T11-00-00-linked.jsonl');
    await writeFile(
      linkedFile,
      '{"type":"turn_context","payload":{"cwd":"C:\\\\Users\\\\dev\\\\win-app"}}\n',
    );
    await symlink(linkedFile, path.join(root, 'linked.jsonl'));
    await symlink(path.join(targetDir, 'does-not-exist.jsonl'), path.join(root, 'broken.jsonl'));

    const refs = await collectRefs(discoverCodexSessions({ dir: root }));
    expect(refs).toHaveLength(2);

    const flatRef = refs.find((r) => r.id === 'flat-no-cwd');
    expect(flatRef).toMatchObject({
      projectPath: 'unknown',
      projectName: 'unknown',
    });

    const linkedRef = refs.find((r) => r.id === 'linked');
    expect(linkedRef).toMatchObject({
      projectPath: 'C:/Users/dev/win-app',
      projectName: 'win-app',
    });
  });

  it('respects CODEX_HOME env var and peeks cwd via peekCodexCwdFromFile', async () => {
    const codexHome = await mkdtemp(path.join(os.tmpdir(), 'replaylens-codex-home-'));
    tempDirs.push(codexHome);

    const dayDir = path.join(codexHome, 'sessions', '2026', '04', '12');
    await mkdir(dayDir, { recursive: true });
    const filePath = path.join(dayDir, 'rollout-2026-04-12T12-00-00-env-sess.jsonl');
    await writeFile(
      filePath,
      '{"type":"session_meta","payload":{"id":"env-sess","cwd":"/workspace/env-project"}}\n',
    );

    const prev = process.env['CODEX_HOME'];
    process.env['CODEX_HOME'] = codexHome;
    try {
      const refs = await collectRefs(discoverCodexSessions());
      expect(refs).toHaveLength(1);
      expect(refs[0]).toMatchObject({
        id: 'env-sess',
        adapter: 'codex',
        projectPath: '/workspace/env-project',
        projectName: 'env-project',
      });
    } finally {
      if (prev === undefined) {
        delete process.env['CODEX_HOME'];
      } else {
        process.env['CODEX_HOME'] = prev;
      }
    }

    expect(await peekCodexCwdFromFile(filePath)).toBe('/workspace/env-project');
    const noCwdFile = path.join(codexHome, 'no-cwd.jsonl');
    await writeFile(noCwdFile, '{"type":"event_msg","payload":{"type":"task_started"}}\n');
    expect(await peekCodexCwdFromFile(noCwdFile)).toBeUndefined();
    expect(await peekCodexCwdFromFile(path.join(codexHome, 'missing.jsonl'))).toBeUndefined();
  });

  it('handles missing or unreadable directories gracefully without throwing', async () => {
    const missing = path.join(os.tmpdir(), 'replaylens-codex-missing-99999');
    expect(await collectRefs(discoverCodexSessions({ dir: missing }))).toEqual([]);

    const failingFs: CodexDiscoveryFsOps = {
      defaultSessionsDir: () => '/fake/.codex/sessions',
      readDir: async () => [{ name: 'bad.jsonl', isDirectory: false, isFile: true }],
      stat: async () => {
        throw new Error('EACCES');
      },
      readHeadText: async () => '',
      joinPath: (...parts) => parts.join('/'),
    };
    expect(await collectRefs(discoverCodexSessions({}, failingFs))).toEqual([]);
  });

  it('streams a discovered fixture end-to-end through codexAdapter.stream()', async () => {
    const refs = await collectRefs(codexAdapter.discover({ dir: fixturesDir }));
    const smallRef = refs.find((r) => r.id === 'codex-sess-small-001');
    expect(smallRef).toBeDefined();
    if (!smallRef) return;

    const meta: Partial<CodexSessionMetadata> = {};
    const steps: Step[] = [];
    for await (const step of codexAdapter.stream(smallRef, {
      onMetadata: (m) => Object.assign(meta, m),
    })) {
      steps.push(step);
    }

    expect(meta.gitBranch).toBe('main');
    expect(steps.length).toBeGreaterThan(0);
    expect(steps[0]?.kind).toBe('user_message');
  });
});
