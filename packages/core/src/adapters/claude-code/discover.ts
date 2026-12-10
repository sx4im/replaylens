import { open, readdir, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { DiscoverOptions, SessionRef } from '../../types.js';
import { decodeProjectDirName, normalizeFilePath, projectNameFromPath } from './paths.js';

/** Minimal directory entry returned by {@link DiscoveryFsOps.readDir}. */
export interface DiscoveryDirEntry {
  name: string;
  isDirectory: boolean;
  isFile: boolean;
}

/** Injectable filesystem seam keeping discovery logic pure and testable. */
export interface DiscoveryFsOps {
  defaultProjectsDir(): string;
  readDir(dirPath: string): Promise<DiscoveryDirEntry[]>;
  stat(filePath: string): Promise<{ size: number; mtimeMs: number }>;
  readHeadText(filePath: string, maxBytes: number): Promise<string>;
  joinPath(...segments: string[]): string;
}

const HEAD_PEEK_BYTES = 64 * 1024;

/** Default Node.js read-only filesystem implementation for session discovery. */
export const nodeDiscoveryFsOps: DiscoveryFsOps = {
  defaultProjectsDir: () => {
    const configDir = process.env['CLAUDE_CONFIG_DIR']?.trim();
    return configDir
      ? path.join(configDir, 'projects')
      : path.join(os.homedir(), '.claude', 'projects');
  },
  readDir: async (dirPath: string): Promise<DiscoveryDirEntry[]> => {
    const entries = await readdir(dirPath, { withFileTypes: true });
    const resolved: DiscoveryDirEntry[] = [];
    for (const e of entries) {
      if (e.isSymbolicLink()) {
        try {
          const target = await stat(path.join(dirPath, e.name));
          resolved.push({
            name: e.name,
            isDirectory: target.isDirectory(),
            isFile: target.isFile(),
          });
        } catch {
          // Ignore broken symlinks cleanly
        }
      } else {
        resolved.push({
          name: e.name,
          isDirectory: e.isDirectory(),
          isFile: e.isFile(),
        });
      }
    }
    return resolved;
  },
  stat: async (filePath: string) => {
    const info = await stat(filePath);
    return { size: info.size, mtimeMs: info.mtimeMs };
  },
  readHeadText: async (filePath: string, maxBytes: number): Promise<string> => {
    const handle = await open(filePath, 'r');
    try {
      const buf = Buffer.allocUnsafe(maxBytes);
      const { bytesRead } = await handle.read(buf, 0, maxBytes, 0);
      return buf.subarray(0, bytesRead).toString('utf8');
    } finally {
      await handle.close();
    }
  },
  joinPath: (...segments: string[]) => path.join(...segments),
};

function peekCwdFromHead(headText: string): string | undefined {
  const lines = headText.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        'cwd' in parsed &&
        typeof (parsed as { cwd: unknown }).cwd === 'string'
      ) {
        const cwd = (parsed as { cwd: string }).cwd;
        if (cwd.length > 0) {
          return cwd;
        }
      }
    } catch {
      // Partial trailing line in peek buffer is expected; stop scanning cleanly.
    }
  }
  return undefined;
}

/**
 * Peeks the first 64 KB of a Claude Code `.jsonl` transcript to extract its
 * recorded `cwd` (project path) without parsing the entire file.
 */
export async function peekCwdFromFile(
  filePath: string,
  fsOps: Pick<DiscoveryFsOps, 'readHeadText'> = nodeDiscoveryFsOps,
): Promise<string | undefined> {
  try {
    const head = await fsOps.readHeadText(filePath, HEAD_PEEK_BYTES);
    const cwd = peekCwdFromHead(head);
    return cwd ? normalizeFilePath(cwd) : undefined;
  } catch {
    return undefined;
  }
}

async function buildSessionRef(
  fsOps: DiscoveryFsOps,
  filePath: string,
  id: string,
  fallbackProjectDir: string,
  sidechain?: { parentSessionId: string },
): Promise<SessionRef | null> {
  try {
    const [fileStat, head] = await Promise.all([
      fsOps.stat(filePath),
      fsOps.readHeadText(filePath, HEAD_PEEK_BYTES).catch(() => ''),
    ]);
    const rawProjectPath = peekCwdFromHead(head) ?? decodeProjectDirName(fallbackProjectDir);
    const projectPath = normalizeFilePath(rawProjectPath);
    return {
      id,
      adapter: 'claude-code',
      sourcePath: filePath,
      projectPath,
      projectName: projectNameFromPath(projectPath),
      fileSizeBytes: fileStat.size,
      mtimeMs: fileStat.mtimeMs,
      ...(sidechain ? { isSidechain: true, parentSessionId: sidechain.parentSessionId } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * Discovers Claude Code JSONL sessions from `$CLAUDE_CONFIG_DIR/projects`,
 * `~/.claude/projects`, or a custom `--dir`.
 * Supports nested `<projects>/<encoded-cwd>/<session>.jsonl` trees, flat `.jsonl`
 * folders, and symlinked directories/files.
 */
export async function* discoverClaudeCodeSessions(
  opts: DiscoverOptions = {},
  fsOps: DiscoveryFsOps = nodeDiscoveryFsOps,
): AsyncGenerator<SessionRef> {
  const rootDir = opts.dir ?? fsOps.defaultProjectsDir();
  const includeSidechains = opts.includeSidechains === true;

  let rootEntries: DiscoveryDirEntry[];
  try {
    rootEntries = await fsOps.readDir(rootDir);
  } catch {
    return;
  }

  rootEntries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of rootEntries) {
    if (entry.isFile && entry.name.endsWith('.jsonl')) {
      const id = entry.name.slice(0, -'.jsonl'.length);
      const filePath = fsOps.joinPath(rootDir, entry.name);
      const ref = await buildSessionRef(fsOps, filePath, id, projectNameFromPath(rootDir));
      if (ref) yield ref;
      continue;
    }

    if (!entry.isDirectory) {
      continue;
    }

    const projectDirPath = fsOps.joinPath(rootDir, entry.name);
    let projectEntries: DiscoveryDirEntry[];
    try {
      projectEntries = await fsOps.readDir(projectDirPath);
    } catch {
      continue;
    }
    projectEntries.sort((a, b) => a.name.localeCompare(b.name));

    for (const child of projectEntries) {
      if (child.isFile && child.name.endsWith('.jsonl')) {
        const id = child.name.slice(0, -'.jsonl'.length);
        const filePath = fsOps.joinPath(projectDirPath, child.name);
        const ref = await buildSessionRef(fsOps, filePath, id, entry.name);
        if (ref) yield ref;
      } else if (includeSidechains && child.isDirectory) {
        const subagentsDir = fsOps.joinPath(projectDirPath, child.name, 'subagents');
        let subEntries: DiscoveryDirEntry[];
        try {
          subEntries = await fsOps.readDir(subagentsDir);
        } catch {
          continue;
        }
        subEntries.sort((a, b) => a.name.localeCompare(b.name));
        for (const sub of subEntries) {
          if (sub.isFile && sub.name.endsWith('.jsonl')) {
            const subId = sub.name.slice(0, -'.jsonl'.length);
            const filePath = fsOps.joinPath(subagentsDir, sub.name);
            const ref = await buildSessionRef(
              fsOps,
              filePath,
              `${child.name}/${subId}`,
              entry.name,
              { parentSessionId: child.name },
            );
            if (ref) yield ref;
          }
        }
      }
    }
  }
}
