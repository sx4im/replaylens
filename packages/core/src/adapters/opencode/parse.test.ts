import { mkdtemp, readFile, rm, truncate, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  MAX_OPENCODE_EXPORT_BYTES,
  buildFileTimeline,
  createOpenCodeSessionRef,
  decodeOpenCodeExport,
  decodeOpenCodeStream,
  getAdapter,
  getFileStateAtStep,
  getOpenCodeMetadata,
  openCodeAdapter,
  parseOpenCodeExport,
  readOpenCodeExport,
  summarizeSession,
  type Step,
} from '../../index.js';

const fixture = (name: string) =>
  fileURLToPath(new URL('./fixtures/' + name + '-opencode.json', import.meta.url));
const info = { id: 'ses_example', directory: '/demo' };
const tokens = { input: 100, output: 17, reasoning: 3, cache: { read: 30, write: 5 } };
const usage = { inputTokens: 100, outputTokens: 20, cacheReadTokens: 30, cacheWriteTokens: 5 };

function message(parts: unknown[], extra = {}) {
  return {
    info,
    messages: [
      {
        info: { id: 'msg_1', role: 'assistant', modelID: 'gpt-5.4', ...extra },
        parts,
      },
    ],
  };
}

function tool(name: string, input = {}, state = {}) {
  return {
    id: 'prt_' + name,
    type: 'tool',
    tool: name,
    callID: 'call_' + name,
    state: { status: 'completed', input, output: 'OK', ...state },
  };
}

describe('OpenCode session export', () => {
  it('reads a single JSON document with a BOM, preserving native IDs and charging once', async () => {
    const input = '\uFEFF' + (await readFile(fixture('small'), 'utf8'));
    const doc = decodeOpenCodeExport(input);
    expect(getOpenCodeMetadata(doc)).toEqual({
      sessionId: 'ses_small',
      cwd: '/workspace/demo',
      title: 'Sample small session',
    });
    const steps = [...parseOpenCodeExport(input)];
    expect(steps).toEqual([...parseOpenCodeExport(doc)]);
    expect(
      steps.map(({ id, kind, index, text, usage, timestamp }) => ({
        id,
        kind,
        index,
        text,
        usage,
        timestamp,
      })),
    ).toEqual([
      {
        id: 'prt_1_0',
        kind: 'user_message',
        index: 0,
        text: 'Check the demo.',
        usage: null,
        timestamp: '2023-11-14T22:13:20.100Z',
      },
      {
        id: 'prt_2_1',
        kind: 'assistant_message',
        index: 1,
        text: 'Done.',
        usage,
        timestamp: '2023-11-14T22:13:20.200Z',
      },
    ]);
    expect(steps[1]?.costUsd).toBeGreaterThan(0);
  });

  it('supports import-only refs, reuses the decoded source and falls back to the selected file', async () => {
    expect(getAdapter('opencode')).toBe(openCodeAdapter);
    const found = [];
    for await (const ref of openCodeAdapter.discover()) found.push(ref);
    expect(found).toEqual([]);
    const file = fixture('medium');
    const ref = createOpenCodeSessionRef(await readOpenCodeExport(file), '-', 1000, 1);
    expect(ref).toMatchObject({
      id: 'ses_medium',
      adapter: 'opencode',
      projectName: 'demo',
      isSidechain: true,
      parentSessionId: 'ses_parent',
    });
    expect(JSON.stringify(ref)).not.toContain('rates.ts');
    const steps: Step[] = [];
    const meta = {};
    for await (const step of openCodeAdapter.stream(ref, {
      onMetadata: (m) => Object.assign(meta, m),
    }))
      steps.push(step);
    expect(meta).toMatchObject({ title: 'Sample medium session' });
    expect(summarizeSession(ref, steps, meta).title).toBe('Sample medium session');
    const fromFile: Step[] = [];
    for await (const step of openCodeAdapter.stream({ ...ref, sourcePath: file }))
      fromFile.push(step);
    expect(fromFile).toEqual(steps);
    expect(steps.map((s) => s.kind)).toEqual([
      'user_message',
      'file_read',
      'file_edit',
      'file_write',
      'shell',
      'file_read',
    ]);
    expect(steps[1]).toMatchObject({
      usage,
      fileRead: { content: 'rate = 12', numLines: 1 },
      durationMs: 29,
    });
    expect(steps[4]).toMatchObject({
      command: 'npm test',
      isError: true,
      exitCode: 1,
      output: 'One test failed',
    });
    expect(steps[5]).toMatchObject({ output: 'File missing', isError: true, usage, costUsd: null });
    const history = buildFileTimeline(steps);
    expect(getFileStateAtStep(history, '/workspace/demo/rates.ts', 2)).toMatchObject({
      partial: false,
      content: 'rate = 15',
    });
    expect(getFileStateAtStep(history, '/workspace/demo/summary.txt', 3).status).toBe('created');
  });

  it('keeps malformed and unfamiliar parts as unknown and resumes at the next part', async () => {
    const steps = [...parseOpenCodeExport(await readOpenCodeExport(fixture('malformed')))];
    expect(steps.map((s) => s.kind)).toEqual([
      'unknown',
      'unknown',
      'unknown',
      'unknown',
      'unknown',
      'assistant_message',
    ]);
    expect(steps[1]?.raw).toBeNull();
    expect(steps[2]?.raw).toMatchObject({ type: 'future-part', detail: 'kept' });
    expect(steps[5]?.index).toBe(5);
  });

  it('rejects invalid top-level documents without including their contents', () => {
    for (const input of [
      '{"private-value":',
      null,
      [],
      { info },
      { info: { ...info, id: 'other' }, messages: [] },
      { info: { id: 'ses_1' }, messages: [] },
    ]) {
      expect(() => [...parseOpenCodeExport(input)]).toThrow(
        /^Invalid OpenCode session export[.](?!.*private-value)/,
      );
    }
  });

  it('rejects directories, invalid UTF-8 in string values and oversized files', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-oc-'));
    try {
      const file = path.join(dir, 'big.json');
      await expect(readOpenCodeExport(dir)).rejects.toThrow(/export file/);
      const bytes = Buffer.from(JSON.stringify({ ...message([]), private: 'sensitive' }));
      bytes[bytes.indexOf('sensitive')] = 0xff;
      await writeFile(file, bytes);
      await expect(readOpenCodeExport(file)).rejects.toThrow(
        /^Invalid OpenCode session export. Expected UTF-8 JSON[.]$/,
      );
      await truncate(file, MAX_OPENCODE_EXPORT_BYTES + 1);
      await expect(readOpenCodeExport(file)).rejects.toThrow(/128 MiB/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('decodes split Unicode sequences and counts raw bytes across chunks', async () => {
    const doc = { ...message([]), info: { ...info, title: '新🎉' } };
    const text = JSON.stringify(doc);
    const bytes = Buffer.from(text);
    const split = bytes.indexOf('🎉') + 1;
    async function* chunks() {
      yield '{';
      yield bytes.subarray(1, split);
      yield bytes.subarray(split);
    }
    expect(await decodeOpenCodeStream(chunks())).toEqual({
      document: doc,
      fileSizeBytes: bytes.length,
    });
    const ref = createOpenCodeSessionRef(text, '-', bytes.length, 0);
    expect(ref.isSidechain).toBeUndefined();
  });

  it('keeps clipped, partial and directory reads out of the file base', () => {
    for (const display of [
      {
        type: 'file',
        lineStart: 1,
        lineEnd: 3,
        totalLines: 4,
        text: 'first three',
        truncated: true,
      },
      { type: 'file', lineStart: 2, lineEnd: 2, totalLines: 2, text: 'second', truncated: false },
      {
        type: 'file',
        lineStart: 1,
        lineEnd: 1,
        totalLines: 1,
        text: '... (line truncated to 2000 chars)',
        truncated: false,
      },
      { type: 'directory' },
    ]) {
      const read = tool('read', { filePath: 'example.ts' }, { metadata: { display } });
      const [step] = [...parseOpenCodeExport(message([read]))];
      expect(step?.kind).toBe(display.type === 'directory' ? 'tool_call' : 'file_read');
      expect(step?.fileRead?.content).toBeUndefined();
    }
  });

  it('only records completed writes and preserves unfinished, redacted and failed tool evidence', () => {
    const write = { filePath: 'new.ts', content: 'hello' };
    const steps = [
      ...parseOpenCodeExport(
        message([
          tool('write', write, { status: 'pending' }),
          tool('edit', write, { status: 'running' }),
          tool('write', { redacted: 'tool-input' }),
          tool('bash', {}, { metadata: { exit: null } }),
          tool('edit', { filePath: 'new.ts', oldString: '', newString: 'new content' }),
          tool('write', write, { metadata: { exists: true } }),
          tool('grep', { pattern: 'test' }),
          tool('websearch', { query: 'q' }),
          tool('skill', { name: 'replaylens' }),
        ]),
      ),
    ];
    expect(steps.map((s) => s.kind)).toEqual([
      'tool_call',
      'tool_call',
      'tool_call',
      'shell',
      'file_write',
      'file_write',
      'search',
      'search',
      'tool_call',
    ]);
    expect(steps[3]?.isError).toBe(true);
    expect(steps[4]?.fileChange).toMatchObject({ writeType: 'create', content: 'new content' });
    expect(steps[5]?.fileChange).toMatchObject({ writeType: 'update', content: 'hello' });
    expect(buildFileTimeline(steps).mutations).toHaveLength(2);
    expect(steps[8]).toMatchObject({
      input: { name: 'replaylens' },
      summary: 'skill replaylens · completed',
    });
  });

  it('preserves errors, accounting without text, and malformed parts', () => {
    const [accounting] = [...parseOpenCodeExport(message([], { tokens: { input: 1, output: 2 } }))];
    expect(accounting).toMatchObject({
      kind: 'system',
      usage: { inputTokens: 1, outputTokens: 2 },
    });
    const invalid = message(
      [
        { id: 'prt_retry', type: 'retry', attempt: 1 },
        { id: 'prt_patch', type: 'patch', files: ['file.ts'] },
        { id: 'prt_other', type: 'text', text: 'wrong', sessionID: 'ses_unrelated' },
        { id: 'prt_finish', type: 'step-finish', tokens: { ...tokens, input: -1 } },
        tool('read', {}, { status: 'invalid' }),
        { id: 'prt_long', type: 'text', text: 'a'.repeat(600) },
      ],
      { error: { data: { message: 'Model unavailable' } } },
    );
    const steps = [...parseOpenCodeExport(invalid)];
    expect(steps.map((s) => s.kind)).toEqual([
      'system',
      'system',
      'unknown',
      'unknown',
      'unknown',
      'assistant_message',
      'system',
    ]);
    expect(steps[0]?.isError).toBe(true);
    expect(steps[5]?.summary).toHaveLength(120);
    expect(steps[6]).toMatchObject({ isError: true, summary: 'Model unavailable' });
  });

  it('retains incomplete records without inventing file contents or charges', () => {
    const doc = message([
      tool('write', { filePath: 'missing.ts' }),
      tool('edit', { filePath: 'missing.ts', oldString: '' }),
      tool('apply_patch', { patchText: '*** Delete File: missing.ts' }),
      { id: 'prt_invalid', type: 'step-start', snapshot: 1 },
      {
        id: 'prt_overflow',
        type: 'step-finish',
        tokens: { ...tokens, output: Number.MAX_SAFE_INTEGER },
      },
      { id: 'prt_snapshot', type: 'snapshot', snapshot: 'example' },
      { id: 'prt_compaction', type: 'compaction', auto: true },
    ]);
    const steps = [...parseOpenCodeExport(doc)];
    expect(steps.map((s) => s.kind)).toEqual([
      'unknown',
      'unknown',
      'tool_call',
      'unknown',
      'unknown',
      'system',
      'system',
    ]);
    expect(steps.every((s) => s.usage === null)).toBe(true);
    expect(buildFileTimeline(steps).mutations).toEqual([]);
  });

  it('uses one tool result for a successful multi-file patch and keeps sanitized and failed calls opaque', () => {
    const input = {
      patchText: [
        '*** Begin Patch',
        '*** Update File: rates.ts',
        '@@',
        '-rate = 12',
        '+rate = 15',
        '*** Add File: tax.ts',
        '+tax = 2',
        '*** Update File: a.ts',
        '*** Move to: b.ts',
        '*** Delete File: old.ts',
        '*** End Patch',
      ].join('\n'),
    };
    const files = [
      { type: 'update', filePath: '/demo/rates.ts' },
      { type: 'add', filePath: '/demo/tax.ts' },
      { type: 'move', filePath: '/demo/a.ts', movePath: '/demo/b.ts' },
      { type: 'delete', filePath: '/demo/old.ts' },
    ];
    const part = tool('apply_patch', input, { metadata: { files }, time: { start: 10, end: 14 } });
    const steps = [
      ...parseOpenCodeExport(
        message([part, { id: 'prt_finish', type: 'step-finish', tokens }], { tokens }),
      ),
    ];
    expect(steps.map((s) => s.kind)).toEqual(['file_edit', 'file_write', 'file_edit', 'file_edit']);
    expect(steps.map((s) => s.usage)).toEqual([usage, null, null, null]);
    expect(steps.map((s) => s.output)).toEqual(['OK', undefined, undefined, undefined]);
    expect(steps.map((s) => s.durationMs)).toEqual([4, null, null, null]);
    expect(steps[0]).toMatchObject({
      id: part.id,
      raw: part,
      fileChange: { oldString: 'rate = 12', newString: 'rate = 15' },
    });
    expect(steps[1]).toMatchObject({
      id: part.id + '#1',
      raw: files[1],
      fileChange: { filePath: '/demo/tax.ts', content: 'tax = 2\n' },
    });
    expect(steps[2]?.fileChange).toMatchObject({
      filePath: '/demo/b.ts',
      renamedFrom: '/demo/a.ts',
    });
    expect(steps[3]?.fileChange).toMatchObject({ filePath: '/demo/old.ts', deleted: true });
    for (const call of [
      tool('apply_patch', input, { status: 'error', error: 'Edit denied' }),
      tool('apply_patch', { redacted: 'tool-input:prt_patch' }),
      tool('apply_patch', { patchText: 'incomplete' }),
    ]) {
      const result = [...parseOpenCodeExport(message([call]))];
      expect(result).toHaveLength(1);
      expect(buildFileTimeline(result).mutations).toEqual([]);
    }
  });

  it('counts each step-finish, with message counts only as fallback', () => {
    const doc = message(
      [
        { id: 'prt_a', type: 'reasoning', text: 'Plan' },
        { id: 'prt_b', type: 'step-finish', reason: 'tool-calls', tokens },
        { id: 'prt_c', type: 'text', text: 'OK' },
        { id: 'prt_d', type: 'step-finish', reason: 'stop', tokens },
      ],
      { tokens },
    );
    const steps = [
      ...parseOpenCodeExport(doc, {
        pricingTable: {
          currency: 'USD',
          models: {
            'gpt-5.4': {
              inputPerMillion: 1,
              outputPerMillion: 0,
              cacheReadPerMillion: 0,
              cacheWritePerMillion: 0,
            },
          },
        },
      }),
    ];
    expect(steps.map((s) => s.kind)).toEqual(['thinking', 'assistant_message']);
    expect(steps.reduce((n, s) => n + (s.usage?.inputTokens ?? 0), 0)).toBe(200);
    expect(steps.reduce((n, s) => n + (s.costUsd ?? 0), 0)).toBeCloseTo(0.0002);
  });
});
