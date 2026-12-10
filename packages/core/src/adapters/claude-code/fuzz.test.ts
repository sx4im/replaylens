import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { readJsonlStream } from '../../jsonl/reader.js';
import type { Step } from '../../types.js';
import { parseClaudeCodeRecords } from './parse.js';

const fixturesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

async function parseBytes(bytes: Uint8Array, chunkSize: number): Promise<Step[]> {
  async function* chunks(): AsyncGenerator<Uint8Array> {
    const step = Math.max(1, chunkSize);
    for (let i = 0; i < bytes.byteLength; i += step) {
      yield bytes.subarray(i, i + step);
    }
  }
  const out: Step[] = [];
  for await (const s of parseClaudeCodeRecords(readJsonlStream(chunks()))) {
    out.push(s);
  }
  return out;
}

describe('Claude Code parser fuzz and property tests', () => {
  it('never throws on random byte truncations and arbitrary chunk boundaries', async () => {
    const smallBytes = await readFile(path.join(fixturesDir, 'small-session.jsonl'));
    const mediumBytes = await readFile(path.join(fixturesDir, 'medium-session.jsonl'));
    const corpus = [smallBytes, mediumBytes];

    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 0, max: corpus.length - 1 }),
        fc.integer({ min: 0, max: 10_000 }),
        fc.integer({ min: 1, max: 512 }),
        async (corpusIdx, cutRaw, chunkSize) => {
          const source = corpus[corpusIdx] ?? smallBytes;
          const cut = cutRaw % (source.byteLength + 1);
          const truncated = source.subarray(0, cut);
          const steps = await parseBytes(truncated, chunkSize);

          for (let i = 0; i < steps.length; i += 1) {
            expect(steps[i]?.index).toBe(i);
            if (steps[i]?.kind === 'unknown') {
              expect(steps[i]?.raw).toBeDefined();
            }
          }
        },
      ),
      { numRuns: 150, seed: 42014 },
    );
  });

  it('never throws on random byte corruptions including invalid UTF-8 sequences', async () => {
    const baseBytes = await readFile(path.join(fixturesDir, 'small-session.jsonl'));

    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.tuple(
            fc.integer({ min: 0, max: baseBytes.byteLength - 1 }),
            fc.integer({ min: 0, max: 255 }),
          ),
          { minLength: 1, maxLength: 16 },
        ),
        async (mutations) => {
          const copy = new Uint8Array(baseBytes);
          for (const [offset, byteVal] of mutations) {
            copy[offset] = byteVal;
          }
          const steps = await parseBytes(copy, 128);
          expect(steps.map((s) => s.index)).toEqual(steps.map((_, i) => i));
          for (const s of steps) {
            if (s.kind === 'unknown') {
              expect(s.raw).toBeDefined();
            }
          }
        },
      ),
      { numRuns: 100, seed: 42015 },
    );
  });

  it('counts unknown steps accurately on arbitrary JSONL streams and preserves raw', async () => {
    const unknownTypeArb = fc
      .string({ minLength: 1, maxLength: 20 })
      .filter(
        (s) =>
          ![
            'assistant',
            'user',
            'system',
            'api-request',
            'api-request-blob',
            'api-request-shape',
            'attachment',
            'last-prompt',
            'atis-latch',
            'mode',
            'permission-mode',
            'ai-title',
            'file-history-snapshot',
            'file-history-delta',
            'queue-operation',
            'tools-used',
            'pr-link',
            'cost-state',
          ].includes(s),
      );

    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.oneof(
            fc
              .record({ type: unknownTypeArb, payload: fc.jsonValue() })
              .map((o) => JSON.stringify(o)),
            fc.constant('{malformed'),
            fc.constant('[1,2,3]'),
          ),
          { minLength: 1, maxLength: 25 },
        ),
        fc.constantFrom('\n', '\r\n'),
        async (lines, eol) => {
          const bytes = new TextEncoder().encode(lines.join(eol));
          const steps = await parseBytes(bytes, 37);
          expect(steps).toHaveLength(lines.length);
          expect(steps.filter((s) => s.kind === 'unknown')).toHaveLength(lines.length);
          for (const s of steps) {
            expect(s.raw).toBeDefined();
          }
        },
      ),
      { numRuns: 100, seed: 42016 },
    );
  });

  it('never throws when assistant/user/system fields have corrupted types', async () => {
    const hostileEventArb = fc.record({
      type: fc.constantFrom('assistant', 'user', 'system'),
      subtype: fc.jsonValue(),
      uuid: fc.jsonValue(),
      timestamp: fc.jsonValue(),
      isMeta: fc.jsonValue(),
      isCompactSummary: fc.jsonValue(),
      isSidechain: fc.jsonValue(),
      toolUseResult: fc.jsonValue(),
      message: fc.jsonValue(),
    });

    await fc.assert(
      fc.asyncProperty(
        fc.array(hostileEventArb, { minLength: 1, maxLength: 20 }),
        async (events) => {
          const text = events.map((e) => JSON.stringify(e)).join('\n');
          const steps = await parseBytes(new TextEncoder().encode(text), 64);
          expect(steps.map((s) => s.index)).toEqual(steps.map((_, i) => i));
        },
      ),
      { numRuns: 50, seed: 42017 },
    );
  });
});
