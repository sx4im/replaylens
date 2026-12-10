/**
 * Pure, constant-memory streaming JSONL reader.
 * Operates on byte chunks so multi-byte UTF-8 characters split across chunks
 * and UTF-8 byte offsets are always exact.
 */

/** Parsed JSONL line record yielded by {@link readJsonlStream}. */
export type JsonlRecord =
  | {
      ok: true;
      lineNumber: number;
      byteOffset: number;
      byteLength: number;
      value: unknown;
    }
  | {
      ok: false;
      lineNumber: number;
      byteOffset: number;
      byteLength: number;
      raw: string;
      error: string;
    };

const NEWLINE_BYTE = 0x0a;
const CR_BYTE = 0x0d;

function concatChunks(chunks: readonly Uint8Array[], totalBytes: number): Uint8Array {
  if (chunks.length === 1 && chunks[0] !== undefined) {
    return chunks[0];
  }
  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const part of chunks) {
    combined.set(part, offset);
    offset += part.byteLength;
  }
  return combined;
}

function parseLineBytes(
  rawBytes: Uint8Array,
  decoder: { decode(input?: Uint8Array): string },
  lineNumber: number,
  byteOffset: number,
): JsonlRecord | null {
  const effectiveLength =
    rawBytes.byteLength > 0 && rawBytes[rawBytes.byteLength - 1] === CR_BYTE
      ? rawBytes.byteLength - 1
      : rawBytes.byteLength;

  if (effectiveLength === 0) {
    return null;
  }

  const slice =
    effectiveLength === rawBytes.byteLength ? rawBytes : rawBytes.subarray(0, effectiveLength);
  let text =
    typeof Buffer !== 'undefined' && Buffer.isBuffer(slice)
      ? slice.toString('utf8')
      : decoder.decode(slice);
  if (lineNumber === 1 && text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }
  if (text.charCodeAt(0) !== 0x7b && text.trim().length === 0) {
    return null;
  }

  try {
    const value: unknown = JSON.parse(text);
    return {
      ok: true,
      lineNumber,
      byteOffset,
      byteLength: effectiveLength,
      value,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      lineNumber,
      byteOffset,
      byteLength: effectiveLength,
      raw: text,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Streams JSONL records from an async iterable of byte chunks or strings.
 * Memory usage is bounded by the size of the longest single line.
 * Never throws on malformed JSON lines; yields `{ ok: false, raw, error }` instead.
 */
export async function* readJsonlStream(
  chunks: AsyncIterable<Uint8Array | string>,
): AsyncGenerator<JsonlRecord> {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8');

  let pendingChunks: Uint8Array[] = [];
  let pendingBytes = 0;
  let lineNumber = 0;
  let lineStartOffset = 0;
  let streamByteOffset = 0;

  for await (const rawChunk of chunks) {
    const chunk = typeof rawChunk === 'string' ? encoder.encode(rawChunk) : rawChunk;
    let cursor = 0;

    while (cursor < chunk.byteLength) {
      const nlIndex = chunk.indexOf(NEWLINE_BYTE, cursor);
      if (nlIndex === -1) {
        const tail = chunk.subarray(cursor);
        pendingChunks.push(tail);
        pendingBytes += tail.byteLength;
        streamByteOffset += tail.byteLength;
        break;
      }

      const segment = chunk.subarray(cursor, nlIndex);
      lineNumber += 1;

      let lineBytes: Uint8Array;
      if (pendingChunks.length === 0) {
        lineBytes = segment;
      } else {
        if (segment.byteLength > 0) {
          pendingChunks.push(segment);
          pendingBytes += segment.byteLength;
        }
        lineBytes = concatChunks(pendingChunks, pendingBytes);
        pendingChunks = [];
        pendingBytes = 0;
      }

      const record = parseLineBytes(lineBytes, decoder, lineNumber, lineStartOffset);
      streamByteOffset += segment.byteLength + 1;
      lineStartOffset = streamByteOffset;
      cursor = nlIndex + 1;

      if (record !== null) {
        yield record;
      }
    }
  }

  if (pendingBytes > 0) {
    lineNumber += 1;
    const lineBytes = concatChunks(pendingChunks, pendingBytes);
    const record = parseLineBytes(lineBytes, decoder, lineNumber, lineStartOffset);
    if (record !== null) {
      yield record;
    }
  }
}
