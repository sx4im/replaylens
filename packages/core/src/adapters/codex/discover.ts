import { open, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import type { DiscoverOptions, SessionRef } from '../../types.js';
import { normalizeFilePath, projectNameFromPath } from '../claude-code/paths.js';
import { defaultCodexSessionsDir, extractCodexSessionIdFromFilename } from './paths.js';

/** Minimal directory entry returned by {@link CodexDiscoveryFsOps.readDir}. */
export interface CodexDiscoveryDirEntry {
  name: string;
  isDirectory: boolean;
  isFile: boolean;
}

/** Injectable read-only filesystem seam keeping Codex discovery pure and testable. */
export interface CodexDiscoveryFsOps {
  defaultSessionsDir(): string;
  readDir(dirPath: string): Promise<CodexDiscoveryDirEntry[]>;
  stat(filePath: string): Promise<{ size: number; mtimeMs: number }>;
  readHeadText(filePath: string, maxBytes: number): Promise<string>;
  joinPath(...segments: string[]): string;
}

/** Lightweight session metadata extracted from the head of a Codex rollout JSONL file. */
export interface CodexHeadMetadata {
  sessionId?: string;
  cwd?: string;
  isSidechain?: boolean;
  parentSessionId?: string;
}

const HEAD_PEEK_BYTES = 64 * 1024;
const MAX_DISCOVERY_DEPTH = 4;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** Default Node.js read-only filesystem implementation for Codex session discovery. */
export const nodeCodexDiscoveryFsOps: CodexDiscoveryFsOps = {
  defaultSessionsDir: () => defaultCodexSessionsDir(),
  readDir: async (dirPath: string): Promise<CodexDiscoveryDirEntry[]> => {
    const entries = await readdir(dirPath, { withFileTypes: true });
    const resolved: CodexDiscoveryDirEntry[] = [];
    for (const entry of entries) {
      if (entry.isSymbolicLink()) {
        try {
          const target = await stat(path.join(dirPath, entry.name));
          resolved.push({
            name: entry.name,
            isDirectory: target.isDirectory(),
            isFile: target.isFile(),
          });
        } catch {
          // Ignore broken symlinks cleanly
        }
      } else {
        resolved.push({
          name: entry.name,
          isDirectory: entry.isDirectory(),
          isFile: entry.isFile(),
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

/**
 * Extracts session ID, working directory (`cwd`), and optional subagent sidechain
 * metadata from the head text of a Codex JSONL rollout file.
 */
export function peekCodexHead(headText: string): CodexHeadMetadata {
  const result: CodexHeadMetadata = {};
  const lines = headText.split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }
    if (!isRecord(parsed)) continue;

    const recordType = asNonEmptyString(parsed['type']);
    const payload = isRecord(parsed['payload']) ? parsed['payload'] : undefined;

    if (recordType === 'session_meta' && payload) {
      result.sessionId ??=
        asNonEmptyString(payload['id']) ?? asNonEmptyString(payload['session_id']);
      result.cwd ??= asNonEmptyString(payload['cwd']);

      const source = payload['source'];
      if (isRecord(source) && 'subagent' in source) {
        result.isSidechain = true;
        const subagent = source['subagent'];
        if (isRecord(subagent) && isRecord(subagent['thread_spawn'])) {
          result.parentSessionId ??= asNonEmptyString(subagent['thread_spawn']['parent_thread_id']);
        }
        result.parentSessionId ??= asNonEmptyString(payload['forked_from_id']);
      }
    } else if (recordType === 'turn_context' && payload) {
      result.cwd ??= asNonEmptyString(payload['cwd']);
    } else {
      result.cwd ??= asNonEmptyString(parsed['cwd']);
      result.sessionId ??= asNonEmptyString(parsed['session_id']);
    }

    if (result.sessionId !== undefined && result.cwd !== undefined) {
      break;
    }
  }

  return result;
}

/**
 * Peeks the first 64 KB of a Codex rollout `.jsonl` file to extract its normalized
 * `cwd` without parsing the entire transcript.
 */
export async function peekCodexCwdFromFile(
  filePath: string,
  fsOps: Pick<CodexDiscoveryFsOps, 'readHeadText'> = nodeCodexDiscoveryFsOps,
): Promise<string | undefined> {
  try {
    const head = await fsOps.readHeadText(filePath, HEAD_PEEK_BYTES);
    const { cwd } = peekCodexHead(head);
    return cwd ? normalizeFilePath(cwd) : undefined;
  } catch {
    return undefined;
  }
}

async function buildCodexSessionRef(
  fsOps: CodexDiscoveryFsOps,
  filePath: string,
  fileName: string,
  includeSidechains: boolean,
): Promise<SessionRef | null> {
  try {
    const [fileStat, head] = await Promise.all([
      fsOps.stat(filePath),
      fsOps.readHeadText(filePath, HEAD_PEEK_BYTES).catch(() => ''),
    ]);
    const meta = peekCodexHead(head);
    if (meta.isSidechain && !includeSidechains) {
      return null;
    }
    const id = meta.sessionId ?? extractCodexSessionIdFromFilename(fileName);
    const projectPath = meta.cwd ? normalizeFilePath(meta.cwd) : 'unknown';
    return {
      id,
      adapter: 'codex',
      sourcePath: filePath,
      projectPath,
      projectName: projectNameFromPath(projectPath),
      fileSizeBytes: fileStat.size,
      mtimeMs: fileStat.mtimeMs,
      ...(meta.isSidechain ? { isSidechain: true } : {}),
      ...(meta.parentSessionId ? { parentSessionId: meta.parentSessionId } : {}),
    };
  } catch {
    return null;
  }
}

async function* walkCodexDirectory(
  fsOps: CodexDiscoveryFsOps,
  dirPath: string,
  depth: number,
  includeSidechains: boolean,
): AsyncGenerator<SessionRef> {
  let entries: CodexDiscoveryDirEntry[];
  try {
    entries = await fsOps.readDir(dirPath);
  } catch {
    return;
  }

  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    const fullPath = fsOps.joinPath(dirPath, entry.name);
    if (entry.isFile && entry.name.endsWith('.jsonl')) {
      const ref = await buildCodexSessionRef(fsOps, fullPath, entry.name, includeSidechains);
      if (ref) yield ref;
    } else if (entry.isDirectory && depth < MAX_DISCOVERY_DEPTH) {
      yield* walkCodexDirectory(fsOps, fullPath, depth + 1, includeSidechains);
    }
  }
}

/**
 * Discovers OpenAI Codex CLI JSONL sessions from `$CODEX_HOME/sessions`,
 * `~/.codex/sessions`, or a custom `--dir` override.
 * Supports both nested `YYYY/MM/DD/rollout-*.jsonl` date trees and flat `.jsonl` folders.
 */
export async function* discoverCodexSessions(
  opts: DiscoverOptions = {},
  fsOps: CodexDiscoveryFsOps = nodeCodexDiscoveryFsOps,
): AsyncGenerator<SessionRef> {
  const rootDir = opts.dir ?? fsOps.defaultSessionsDir();
  const includeSidechains = opts.includeSidechains === true;
  yield* walkCodexDirectory(fsOps, rootDir, 0, includeSidechains);
}
