import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { SessionRef } from '../../types.js';
import { claudeCodeAdapter } from './index.js';
import { decodeProjectDirName, normalizeFilePath, projectNameFromPath } from './paths.js';
import { discoverClaudeCodeSessions, peekCwdFromFile, type DiscoveryFsOps } from './discover.js';

async function collectRefs(iter: AsyncIterable<SessionRef>): Promise<SessionRef[]> {
  const out: SessionRef[] = [];
  for await (const ref of iter) {
    out.push(ref);
  }
  return out;
}

describe('cross-platform path helpers', () => {
  it('normalizes POSIX, Windows drive, and UNC paths', () => {
    expect(normalizeFilePath('/home/dev/app/')).toBe('/home/dev/app');
    expect(normalizeFilePath('C:\\Users\\dev\\my-app\\')).toBe('C:/Users/dev/my-app');
    expect(normalizeFilePath('\\\\server\\share\\repo\\')).toBe('//server/share/repo');
    expect(normalizeFilePath('/')).toBe('/');
  });

  it('extracts project basename on POSIX and Windows paths', () => {
    expect(projectNameFromPath('/')).toBe('/');
    expect(projectNameFromPath('')).toBe('unknown');
    expect(projectNameFromPath('/Users/dev/projects/replaylens')).toBe('replaylens');
    expect(projectNameFromPath('C:\\Users\\dev\\projects\\replaylens\\')).toBe('replaylens');
    expect(projectNameFromPath('solo')).toBe('solo');
  });

  it('decodes encoded project directory names as fallback', () => {
    expect(decodeProjectDirName('-home-dev-app')).toBe('/home/dev/app');
    expect(decodeProjectDirName('C--Users-dev-app')).toBe('C:/Users/dev/app');
    expect(decodeProjectDirName('custom-dir')).toBe('custom-dir');
  });
});

describe('discoverClaudeCodeSessions', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('discovers nested project sessions and peeks cwd from JSONL', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'replaylens-discover-'));
    tempDirs.push(root);

    const projDir = path.join(root, '-workspace-my-cool-app');
    await mkdir(projDir, { recursive: true });
    await writeFile(
      path.join(projDir, 'sess-1.jsonl'),
      '{"type":"mode","mode":"default"}\n{"type":"user","cwd":"/workspace/my-cool-app","sessionId":"sess-1","message":{"role":"user","content":"hi"}}\n',
    );
    await writeFile(path.join(projDir, 'notes.txt'), 'ignored');

    // Add a sidechain subagent transcript
    const subDir = path.join(projDir, 'sess-1', 'subagents');
    await mkdir(subDir, { recursive: true });
    await writeFile(
      path.join(subDir, 'agent-sub1.jsonl'),
      '{"type":"user","isSidechain":true,"cwd":"/workspace/my-cool-app","sessionId":"sess-1","message":{"role":"user","content":"sub"}}\n',
    );

    const refsDefault = await collectRefs(claudeCodeAdapter.discover({ dir: root }));
    expect(refsDefault).toHaveLength(1);
    expect(refsDefault[0]).toMatchObject({
      id: 'sess-1',
      adapter: 'claude-code',
      projectPath: '/workspace/my-cool-app',
      projectName: 'my-cool-app',
    });

    const refsWithSidechains = await collectRefs(
      claudeCodeAdapter.discover({ dir: root, includeSidechains: true }),
    );
    expect(refsWithSidechains).toHaveLength(2);
    const sub = refsWithSidechains.find((r) => r.isSidechain);
    expect(sub).toMatchObject({
      id: 'sess-1/agent-sub1',
      parentSessionId: 'sess-1',
      isSidechain: true,
    });
  });

  it('discovers flat .jsonl files directly inside --dir override', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'replaylens-flat-'));
    tempDirs.push(root);

    await writeFile(
      path.join(root, 'demo.jsonl'),
      '{"type":"user","cwd":"C:\\\\Users\\\\dev\\\\demo-repo","message":{"role":"user","content":"hello"}}\n',
    );

    const refs = await collectRefs(discoverClaudeCodeSessions({ dir: root }));
    expect(refs).toHaveLength(1);
    expect(refs[0]).toMatchObject({
      id: 'demo',
      projectPath: 'C:/Users/dev/demo-repo',
      projectName: 'demo-repo',
    });
  });

  it('keeps readable sessions during a rescan with missing or partial files', async () => {
    const unavailable = async () => {
      throw new Error('ENOENT');
    };
    const file = (name: string) => ({ name, isFile: true, isDirectory: false });
    const folder = (name: string) => ({ name, isFile: false, isDirectory: true });
    const fs: DiscoveryFsOps = {
      defaultProjectsDir: () => '/logs',
      joinPath: path.posix.join,
      readDir: async (dir) => {
        if (dir === '/logs') return [file('notes.txt'), folder('gone'), folder('-demo-app')];
        if (dir === '/logs/-demo-app') {
          return [file('new.jsonl'), file('busy.jsonl'), file('removed.jsonl'), folder('new')];
        }
        return unavailable();
      },
      stat: async (filePath) =>
        filePath.endsWith('removed.jsonl') ? unavailable() : { size: 42, mtimeMs: 1 },
      readHeadText: async (filePath) =>
        filePath.endsWith('busy.jsonl')
          ? unavailable()
          : '\uFEFF{"cwd":""}\n{invalid}\n{"cwd":"/other/project"}\n{"partial"',
    };
    const refs = await collectRefs(discoverClaudeCodeSessions({ includeSidechains: true }, fs));
    expect(refs.map(({ id, projectPath }) => [id, projectPath])).toEqual([
      ['busy', '/demo/app'],
      ['new', '/other/project'],
    ]);
    expect(await peekCwdFromFile('busy.jsonl', fs)).toBeUndefined();
  });

  it('follows a linked project and ignores a broken directory link', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'replaylens-links-'));
    tempDirs.push(root);
    const logs = path.join(root, 'logs');
    const target = path.join(root, 'target');
    await mkdir(logs);
    await mkdir(target);
    await writeFile(path.join(target, 'trace.jsonl'), '{"cwd":"/workspace/demo"}\n');
    await symlink(target, path.join(logs, 'linked'), 'junction');
    await symlink(path.join(root, 'missing'), path.join(logs, 'broken'), 'junction');
    const refs = await collectRefs(discoverClaudeCodeSessions({ dir: logs }));
    expect(refs.map((ref) => ref.id)).toEqual(['trace']);
  });

  it('handles missing or unreadable directories gracefully without throwing', async () => {
    const missing = path.join(os.tmpdir(), 'replaylens-does-not-exist-99999');
    expect(await collectRefs(discoverClaudeCodeSessions({ dir: missing }))).toEqual([]);

    const failingFs: DiscoveryFsOps = {
      defaultProjectsDir: () => '/fake/.claude/projects',
      readDir: async () => {
        throw new Error('EACCES');
      },
      stat: async () => {
        throw new Error('EACCES');
      },
      readHeadText: async () => '',
      joinPath: (...parts) => parts.join('/'),
    };
    expect(await collectRefs(discoverClaudeCodeSessions({}, failingFs))).toEqual([]);
  });

  it('respects CLAUDE_CONFIG_DIR and extracts cwd via peekCwdFromFile', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'replaylens-cfg-'));
    tempDirs.push(root);
    const projectsDir = path.join(root, 'projects', '-workspace-cfg-app');
    await mkdir(projectsDir, { recursive: true });
    const filePath = path.join(projectsDir, 'cfg-sess.jsonl');
    await writeFile(
      filePath,
      '{"type":"user","cwd":"/workspace/cfg-app","message":{"role":"user","content":"go"}}\n',
    );

    const prev = process.env['CLAUDE_CONFIG_DIR'];
    process.env['CLAUDE_CONFIG_DIR'] = root;
    try {
      const refs = await collectRefs(discoverClaudeCodeSessions());
      expect(refs).toHaveLength(1);
      expect(refs[0]?.id).toBe('cfg-sess');
      expect(refs[0]?.projectPath).toBe('/workspace/cfg-app');
    } finally {
      if (prev === undefined) {
        delete process.env['CLAUDE_CONFIG_DIR'];
      } else {
        process.env['CLAUDE_CONFIG_DIR'] = prev;
      }
    }

    expect(await peekCwdFromFile(filePath)).toBe('/workspace/cfg-app');
  });
});
