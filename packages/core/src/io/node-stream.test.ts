import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readJsonlStream } from '../jsonl/reader.js';
import { openFileByteStream, readLineAtByteOffset, readSessionHead } from './node-stream.js';

describe('node-stream helpers', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('bounds metadata sampling and stops after the first chunk containing a newline', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-head-'));
    tempDirs.push(dir);
    const file = path.join(dir, 'sample.jsonl');
    await writeFile(file, '');
    expect(await readSessionHead(file)).toBe('');
    await writeFile(file, 'first\n' + 'x'.repeat(200_000));
    expect(await readSessionHead(file)).toHaveLength(64 * 1024);
    expect(await readSessionHead(file, 3)).toBe('fir');
    await writeFile(file, 'x'.repeat(1_200_000));
    expect(await readSessionHead(file)).toHaveLength(1024 * 1024);
  });

  it('streams a local file and reads lines back by exact byte offset', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-stream-'));
    tempDirs.push(dir);
    const file = path.join(dir, 'sample.jsonl');
    const content = '\uFEFF{"first":"αβγ"}\r\n{"second":42}\n{"third":true}';
    await writeFile(file, content, 'utf8');

    const records = [];
    for await (const rec of readJsonlStream(openFileByteStream(file, 8))) {
      records.push(rec);
    }

    expect(records).toHaveLength(3);
    const second = records[1];
    expect(second?.ok).toBe(true);
    if (second) {
      const hydrated = await readLineAtByteOffset(file, second.byteOffset);
      expect(hydrated).toBe('{"second":42}');
    }

    const first = records[0];
    if (first) {
      const hydratedFirst = await readLineAtByteOffset(file, first.byteOffset);
      expect(hydratedFirst).toBe('{"first":"αβγ"}');
    }

    const pastEof = await readLineAtByteOffset(file, 99_999);
    expect(pastEof).toBeNull();
  });
});
