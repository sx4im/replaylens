import { describe, expect, it } from 'vitest';
import { readJsonlStream, type JsonlRecord } from './reader.js';

async function collect(chunks: Iterable<Uint8Array | string>): Promise<JsonlRecord[]> {
  async function* gen(): AsyncGenerator<Uint8Array | string> {
    for (const chunk of chunks) {
      yield chunk;
    }
  }
  const out: JsonlRecord[] = [];
  for await (const rec of readJsonlStream(gen())) {
    out.push(rec);
  }
  return out;
}

describe('readJsonlStream', () => {
  it('parses LF-delimited JSON objects with accurate line numbers and byte offsets', async () => {
    const line1 = '{"a":1}';
    const line2 = '{"b":"two"}';
    const input = `${line1}\n${line2}\n`;
    const records = await collect([input]);

    expect(records).toEqual([
      {
        ok: true,
        lineNumber: 1,
        byteOffset: 0,
        byteLength: Buffer.byteLength(line1),
        value: { a: 1 },
      },
      {
        ok: true,
        lineNumber: 2,
        byteOffset: Buffer.byteLength(line1) + 1,
        byteLength: Buffer.byteLength(line2),
        value: { b: 'two' },
      },
    ]);
  });

  it('handles CRLF line endings and computes exact byte offsets', async () => {
    const input = '{"x":1}\r\n{"y":2}\r\n';
    const records = await collect([new TextEncoder().encode(input)]);

    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({ ok: true, lineNumber: 1, byteOffset: 0, value: { x: 1 } });
    expect(records[1]).toMatchObject({ ok: true, lineNumber: 2, byteOffset: 9, value: { y: 2 } });
  });

  it('handles an unterminated final line without trailing newline', async () => {
    const records = await collect(['{"first":true}\n{"last":true}']);
    expect(records).toHaveLength(2);
    expect(records[1]).toMatchObject({ ok: true, lineNumber: 2, value: { last: true } });
  });

  it('handles multi-byte UTF-8 sequences split across Uint8Array chunk boundaries', async () => {
    const full = new TextEncoder().encode('{"text":"hello 日本語 🚀"}\n{"ok":true}\n');
    // Split every 3 bytes to intentionally slice through multi-byte UTF-8 sequences
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < full.length; i += 3) {
      chunks.push(full.subarray(i, i + 3));
    }
    const records = await collect(chunks);
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({ ok: true, value: { text: 'hello 日本語 🚀' } });
    expect(records[1]).toMatchObject({ ok: true, value: { ok: true } });
  });

  it('skips blank and whitespace-only lines while preserving accurate line numbers', async () => {
    const records = await collect(['\n   \n{"a":1}\r\n\t\r\n{"b":2}\n']);
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({ ok: true, lineNumber: 3, value: { a: 1 } });
    expect(records[1]).toMatchObject({ ok: true, lineNumber: 5, value: { b: 2 } });
  });

  it('yields ok:false for malformed JSON lines without throwing and continues streaming', async () => {
    const records = await collect(['{"ok":1}\n{broken json\n{"ok":2}\n']);
    expect(records).toHaveLength(3);
    expect(records[0]).toMatchObject({ ok: true, lineNumber: 1, value: { ok: 1 } });
    expect(records[1]).toMatchObject({ ok: false, lineNumber: 2, raw: '{broken json' });
    if (records[1] && !records[1].ok) {
      expect(records[1].error.length).toBeGreaterThan(0);
    }
    expect(records[2]).toMatchObject({ ok: true, lineNumber: 3, value: { ok: 2 } });
  });

  it('handles non-object JSON primitives and arrays', async () => {
    const records = await collect(['[1,2,3]\n"hello"\n42\n']);
    expect(records.map((r) => (r.ok ? r.value : null))).toEqual([[1, 2, 3], 'hello', 42]);
  });

  it('strips a leading UTF-8 BOM on line 1 while parsing valid JSON', async () => {
    const records = await collect(['\uFEFF{"bom":true}\n{"second":2}\n']);
    expect(records).toHaveLength(2);
    expect(records[0]).toMatchObject({ ok: true, lineNumber: 1, value: { bom: true } });
    expect(records[1]).toMatchObject({ ok: true, lineNumber: 2, value: { second: 2 } });
  });

  it('streams huge single lines (>2 MB) across small 64 KB chunks', async () => {
    const payload = 'x'.repeat(2_200_000);
    const bytes = new TextEncoder().encode(`${JSON.stringify({ big: payload })}\n`);
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < bytes.length; i += 65_536) {
      chunks.push(bytes.subarray(i, i + 65_536));
    }
    const records = await collect(chunks);
    expect(records).toHaveLength(1);
    expect(records[0]?.ok).toBe(true);
    if (records[0]?.ok) {
      expect((records[0].value as { big: string }).big.length).toBe(2_200_000);
    }
  });
});
