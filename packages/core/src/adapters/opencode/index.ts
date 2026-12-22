import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { AgentAdapter, DiscoverOptions, SessionRef, Step } from '../../types.js';
import { projectNameFromPath } from '../claude-code/paths.js';
import {
  checkExportSize,
  decodeOpenCodeExport,
  getOpenCodeMetadata,
  MAX_OPENCODE_EXPORT_BYTES,
  parseOpenCodeExport,
  type OpenCodeParseOptions,
} from './parse.js';

export {
  MAX_OPENCODE_EXPORT_BYTES,
  decodeOpenCodeExport,
  getOpenCodeMetadata,
  parseOpenCodeExport,
  type OpenCodeParseOptions,
  type OpenCodeSessionMetadata,
} from './parse.js';

// Attach the already decoded snapshot to its ref without serializing any transcript data.
const snapshots = new WeakMap<SessionRef, unknown>();

/** Decode one size-limited UTF-8 document from a file stream or standard input. */
export async function decodeOpenCodeStream(
  input: AsyncIterable<Uint8Array | string>,
): Promise<{ document: unknown; fileSizeBytes: number }> {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '';
  let fileSizeBytes = 0;
  try {
    for await (const chunk of input) {
      const bytes = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      fileSizeBytes += bytes.byteLength;
      if (fileSizeBytes > MAX_OPENCODE_EXPORT_BYTES) break;
      text += decoder.decode(bytes, { stream: true });
    }
    if (fileSizeBytes <= MAX_OPENCODE_EXPORT_BYTES) text += decoder.decode();
  } catch {
    throw new Error('Invalid OpenCode session export. Expected UTF-8 JSON.');
  }
  checkExportSize(fileSizeBytes);
  return { document: decodeOpenCodeExport(text), fileSizeBytes };
}

/** Read a single explicitly selected export. Never search OpenCode's private storage. */
export async function readOpenCodeExport(filePath: string): Promise<unknown> {
  const info = await stat(filePath);
  if (!info.isFile()) throw new Error('Expected an OpenCode session export file.');
  checkExportSize(info.size);
  // The inclusive end permits one extra byte to detect a file growing after stat.
  const { document } = await decodeOpenCodeStream(
    createReadStream(filePath, { end: MAX_OPENCODE_EXPORT_BYTES }),
  );
  return document;
}

/** Create a ref that can replay the same snapshot from a selected file or piped input. */
export function createOpenCodeSessionRef(
  document: unknown,
  sourcePath: string,
  fileSizeBytes: number,
  mtimeMs: number,
): SessionRef {
  checkExportSize(fileSizeBytes);
  const source = typeof document === 'string' ? decodeOpenCodeExport(document) : document;
  const { sessionId, cwd, parentSessionId } = getOpenCodeMetadata(source);
  const ref: SessionRef = {
    id: sessionId,
    adapter: 'opencode',
    sourcePath,
    projectPath: cwd,
    projectName: projectNameFromPath(cwd),
    fileSizeBytes,
    mtimeMs,
    ...(parentSessionId ? { isSidechain: true, parentSessionId } : {}),
  };
  snapshots.set(ref, source);
  return ref;
}

/** Import-only OpenCode adapter. Each export is one JSON object held in memory. */
export const openCodeAdapter = {
  id: 'opencode',
  name: 'OpenCode',
  /** OpenCode imports must be selected explicitly. */
  async *discover(_opts?: DiscoverOptions): AsyncIterable<SessionRef> {
    yield* [];
  },
  /** Replay the selected snapshot in export order. */
  async *stream(ref: SessionRef, options?: OpenCodeParseOptions): AsyncIterable<Step> {
    const source = snapshots.get(ref) ?? (await readOpenCodeExport(ref.sourcePath));
    yield* parseOpenCodeExport(source, options);
  },
} satisfies AgentAdapter;
