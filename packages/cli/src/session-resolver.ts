import { open, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  getAdapter,
  listAdapters,
  peekCwdFromFile,
  type AgentAdapter,
  type ParsedSessionMetadata,
  type PricingTable,
  type SessionRef,
  type Step,
  type StreamOptions,
} from '@replaylens/core';

const SNIFF_PEEK_BYTES = 16 * 1024;
const CODEX_RECORD_TYPES = new Set<string>([
  'session_meta',
  'response_item',
  'event_msg',
  'turn_context',
  'compacted',
]);

const CLAUDE_RECORD_TYPES = new Set<string>([
  'user',
  'assistant',
  'system',
  'summary',
  'progress',
  'ai-title',
  'custom-title',
  'file-history-snapshot',
  'queue-operation',
  'attachment',
]);

/** Options for multi-adapter session discovery. */
export interface MultiAdapterDiscoverOptions {
  dir?: string;
  filePath?: string;
  adapter?: string;
  includeSidechains?: boolean;
}

type MetadataStreamOptions = StreamOptions & {
  onMetadata?: (meta: Partial<ParsedSessionMetadata>) => void;
};

interface HeadSniffResult {
  looksLikeCodex: boolean;
  looksLikeClaudeCode: boolean;
  cwd?: string;
}

async function sniffFileHead(filePath: string): Promise<HeadSniffResult> {
  let text = '';
  try {
    const handle = await open(filePath, 'r');
    try {
      const buf = Buffer.allocUnsafe(SNIFF_PEEK_BYTES);
      const { bytesRead } = await handle.read(buf, 0, SNIFF_PEEK_BYTES, 0);
      text = buf.subarray(0, bytesRead).toString('utf8');
    } finally {
      await handle.close();
    }
  } catch {
    return { looksLikeCodex: false, looksLikeClaudeCode: false };
  }

  let looksLikeCodex = false;
  let looksLikeClaudeCode = false;
  let cwd: string | undefined;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith('{')) continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) continue;
      const obj = parsed as Record<string, unknown>;
      const recType = typeof obj['type'] === 'string' ? obj['type'] : undefined;
      if (recType && CODEX_RECORD_TYPES.has(recType)) {
        looksLikeCodex = true;
        const payload = obj['payload'];
        if (
          !cwd &&
          typeof payload === 'object' &&
          payload !== null &&
          !Array.isArray(payload) &&
          typeof (payload as Record<string, unknown>)['cwd'] === 'string'
        ) {
          const payloadCwd = (payload as Record<string, unknown>)['cwd'] as string;
          if (payloadCwd.length > 0) {
            cwd = payloadCwd;
          }
        }
      } else if (recType && CLAUDE_RECORD_TYPES.has(recType)) {
        looksLikeClaudeCode = true;
      }
      if (!cwd && typeof obj['cwd'] === 'string' && obj['cwd'].length > 0) {
        cwd = obj['cwd'];
      }
      if ((looksLikeCodex || looksLikeClaudeCode) && cwd) break;
    } catch {
      // Partial trailing line in peek buffer is expected
    }
  }

  return { looksLikeCodex, looksLikeClaudeCode, cwd };
}

/**
 * Resolves the list of registered adapters matching an optional `--adapter` filter.
 * Throws a descriptive error if a specific adapter ID is requested but not registered.
 */
export function selectAdapters(adapterFilter?: string): AgentAdapter[] {
  const registered = listAdapters();
  if (!adapterFilter || adapterFilter === 'all') {
    return registered;
  }
  const found = getAdapter(adapterFilter);
  if (!found) {
    const available = registered.map((a) => a.id).join(', ');
    throw new Error(
      `Unknown adapter "${adapterFilter}". Available adapters: all${available ? `, ${available}` : ''}.`,
    );
  }
  return [found];
}

/**
 * Validates that an optional `--adapter` value matches `'all'` or a registered adapter ID.
 */
export function validateAdapterFilter(adapterFilter?: string): void {
  selectAdapters(adapterFilter);
}

/**
 * Looks up the registered {@link AgentAdapter} for a {@link SessionRef} and streams its steps.
 */
export function streamSessionWithAdapter(
  ref: SessionRef,
  opts: {
    pricingTable?: PricingTable;
    onMetadata?: (meta: Partial<ParsedSessionMetadata>) => void;
  } = {},
): AsyncIterable<Step> {
  const adapter = getAdapter(ref.adapter);
  if (!adapter) {
    const available = listAdapters()
      .map((a) => a.id)
      .join(', ');
    throw new Error(
      `No registered adapter found for "${ref.adapter}". Available adapters: ${available || '(none)'}.`,
    );
  }

  const streamOpts: MetadataStreamOptions = {
    pricingTable: opts.pricingTable,
    onMetadata: opts.onMetadata,
  };
  return adapter.stream(ref, streamOpts);
}

/**
 * Builds a {@link SessionRef} for a direct `.jsonl` file path on disk, sniffing
 * the transcript header to choose the right registered adapter when none is forced.
 */
export async function buildDirectFileRef(
  filePath: string,
  requestedAdapter?: string,
): Promise<SessionRef | null> {
  const resolved = path.resolve(filePath);
  let info: Awaited<ReturnType<typeof stat>>;
  try {
    info = await stat(resolved);
  } catch {
    return null;
  }
  if (!info.isFile()) {
    return null;
  }

  const sniff = await sniffFileHead(resolved);
  let adapterId: string;
  if (requestedAdapter && requestedAdapter !== 'all') {
    selectAdapters(requestedAdapter);
    adapterId = requestedAdapter;
  } else if (sniff.looksLikeCodex && getAdapter('codex')) {
    adapterId = 'codex';
  } else if (getAdapter('claude-code')) {
    adapterId = 'claude-code';
  } else {
    adapterId = listAdapters()[0]?.id ?? 'claude-code';
  }

  const detectedCwd = sniff.cwd ?? (await peekCwdFromFile(resolved));
  const parentDir = path.dirname(resolved);
  const projectPath = detectedCwd ?? parentDir;

  return {
    id: path.basename(resolved, path.extname(resolved)),
    adapter: adapterId,
    sourcePath: resolved,
    projectPath,
    projectName: path.basename(projectPath) || 'session',
    fileSizeBytes: info.size,
    mtimeMs: info.mtimeMs,
  };
}

/**
 * Discovers sessions across all selected registered adapters, deduplicating
 * shared file paths and sorting newest-first.
 */
export async function discoverSessionRefs(
  opts: MultiAdapterDiscoverOptions = {},
): Promise<SessionRef[]> {
  if (opts.filePath) {
    const directRef = await buildDirectFileRef(opts.filePath, opts.adapter);
    return directRef ? [directRef] : [];
  }

  const adapters = selectAdapters(opts.adapter);
  const bySourcePath = new Map<string, SessionRef[]>();

  for (const adapter of adapters) {
    for await (const ref of adapter.discover({
      dir: opts.dir,
      includeSidechains: opts.includeSidechains,
    })) {
      const key = path.resolve(ref.sourcePath);
      const existing = bySourcePath.get(key);
      if (existing) {
        existing.push(ref);
      } else {
        bySourcePath.set(key, [ref]);
      }
    }
  }

  const useAllAdapters = !opts.adapter || opts.adapter === 'all';
  const hasCodexAdapter = getAdapter('codex') !== undefined;
  const refs: SessionRef[] = [];

  for (const [resolvedPath, candidates] of bySourcePath.entries()) {
    if (candidates.length === 1) {
      const only = candidates[0];
      if (!only) continue;
      if (useAllAdapters && hasCodexAdapter && only.adapter === 'claude-code') {
        const sniff = await sniffFileHead(resolvedPath);
        if (sniff.looksLikeCodex && !sniff.looksLikeClaudeCode) {
          refs.push({
            ...only,
            adapter: 'codex',
            ...(sniff.cwd
              ? {
                  projectPath: sniff.cwd,
                  projectName: path.basename(sniff.cwd) || only.projectName,
                }
              : {}),
          });
          continue;
        }
      } else if (!useAllAdapters && opts.dir) {
        const sniff = await sniffFileHead(resolvedPath);
        if (only.adapter === 'codex' && sniff.looksLikeClaudeCode && !sniff.looksLikeCodex) {
          continue;
        }
        if (only.adapter === 'claude-code' && sniff.looksLikeCodex && !sniff.looksLikeClaudeCode) {
          continue;
        }
      }
      refs.push(only);
      continue;
    }

    // Multiple adapters claimed the same file (e.g. shared --dir); sniff header to disambiguate
    const sniff = await sniffFileHead(resolvedPath);
    const preferred = sniff.looksLikeCodex
      ? (candidates.find((c) => c.adapter === 'codex') ?? candidates[0])
      : (candidates.find((c) => c.adapter === 'claude-code') ?? candidates[0]);
    if (preferred) {
      refs.push(preferred);
    }
  }

  refs.sort((a, b) => b.mtimeMs - a.mtimeMs || a.id.localeCompare(b.id));
  return refs;
}

/**
 * Resolves a session argument (either a direct `.jsonl` file path or a discovered
 * session ID) across selected adapters.
 */
export async function resolveSessionTarget(
  target: string,
  opts: { dir?: string; adapter?: string; includeSidechains?: boolean } = {},
): Promise<SessionRef | null> {
  const direct = await buildDirectFileRef(target, opts.adapter);
  if (direct) {
    return direct;
  }

  const refs = await discoverSessionRefs({
    dir: opts.dir,
    adapter: opts.adapter,
    includeSidechains: opts.includeSidechains ?? true,
  });
  return refs.find((r) => r.id === target) ?? null;
}
