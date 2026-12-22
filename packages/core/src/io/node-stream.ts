import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';

/**
 * Opens a local file as a constant-memory async iterable of UTF-8 byte chunks.
 * Read-only: never modifies the underlying file.
 */
export async function* openFileByteStream(
  filePath: string,
  highWaterMark = 256 * 1024,
): AsyncGenerator<Uint8Array> {
  const stream = createReadStream(filePath, { highWaterMark });
  for await (const chunk of stream) {
    if (typeof chunk === 'string') {
      yield new TextEncoder().encode(chunk);
    } else {
      yield chunk as Uint8Array;
    }
  }
}

/**
 * Reads a single JSONL line starting at an exact UTF-8 byte offset.
 * Strip the optional UTF-8 BOM at offset zero to match the streaming reader.
 * Used by the local server to hydrate full raw step payloads on demand without
 * keeping large session files in memory.
 */
export async function readLineAtByteOffset(
  filePath: string,
  byteOffset: number,
  maxBytes = 16 * 1024 * 1024,
): Promise<string | null> {
  return readRecordBytes(filePath, byteOffset, maxBytes, 'line');
}

/**
 * Reads a 64 KiB sample for format detection. Extend the sample only when the
 * first record spans multiple chunks, up to the byte limit (1 MiB by default).
 */
export async function readSessionHead(filePath: string, maxBytes = 1024 * 1024): Promise<string> {
  return (await readRecordBytes(filePath, 0, maxBytes, 'head')) ?? '';
}

async function readRecordBytes(
  filePath: string,
  byteOffset: number,
  maxBytes: number,
  mode: 'line' | 'head',
): Promise<string | null> {
  const handle = await open(filePath, 'r');
  try {
    const chunks: Buffer[] = [];
    const chunkSize = 64 * 1024;
    let position = byteOffset;
    let totalRead = 0;

    while (totalRead < maxBytes) {
      const buf = Buffer.allocUnsafe(Math.min(chunkSize, maxBytes - totalRead));
      const { bytesRead } = await handle.read(buf, 0, buf.length, position);
      if (bytesRead === 0) {
        break;
      }
      const slice = buf.subarray(0, bytesRead);
      const nlIdx = slice.indexOf(0x0a);
      if (nlIdx !== -1) {
        chunks.push(mode === 'line' ? slice.subarray(0, nlIdx) : slice);
        break;
      }
      chunks.push(slice);
      position += bytesRead;
      totalRead += bytesRead;
    }

    if (chunks.length === 0) {
      return null;
    }
    const combined = chunks.length === 1 && chunks[0] ? chunks[0] : Buffer.concat(chunks);
    const trimmed =
      combined.length > 0 && combined[combined.length - 1] === 0x0d
        ? combined.subarray(0, combined.length - 1)
        : combined;
    const text = trimmed.toString('utf8');
    return byteOffset === 0 && text.startsWith('\uFEFF') ? text.slice(1) : text;
  } finally {
    await handle.close();
  }
}
