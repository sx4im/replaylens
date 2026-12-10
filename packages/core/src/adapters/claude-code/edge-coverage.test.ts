import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { readLineAtByteOffset } from '../../io/node-stream.js';
import { readJsonlStream } from '../../jsonl/reader.js';
import {
  PricingConfigError,
  getDefaultPricingTable,
  loadPricingTable,
  parsePricingTable,
} from '../../pricing/calculator.js';
import { summarizeSession } from '../../session/summarize.js';
import type { AgentAdapter, SessionRef, Step } from '../../types.js';
import { getAdapter, registerAdapter } from '../registry.js';
import { discoverClaudeCodeSessions, nodeDiscoveryFsOps } from './discover.js';
import { claudeCodeAdapter } from './index.js';
import { parseClaudeCodeRecords, type ParsedSessionMetadata } from './parse.js';
import { normalizeFilePath, projectNameFromPath } from './paths.js';

async function parseLines(
  lines: unknown[],
  onMeta?: (m: Partial<ParsedSessionMetadata>) => void,
): Promise<Step[]> {
  const text = `${lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n')}\n`;
  async function* chunks(): AsyncGenerator<string> {
    yield text;
  }
  const out: Step[] = [];
  for await (const s of parseClaudeCodeRecords(readJsonlStream(chunks()), { onMetadata: onMeta })) {
    out.push(s);
  }
  return out;
}

describe('core branch coverage edge cases', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const d of tempDirs.splice(0)) {
      await rm(d, { recursive: true, force: true });
    }
  });

  it('registers custom adapters in registry', () => {
    const dummy: AgentAdapter = {
      id: 'dummy-test-adapter',
      name: 'Dummy',
      discover: () => ({
        [Symbol.asyncIterator]: () => ({
          next: async () => ({ done: true as const, value: undefined }),
        }),
      }),
      stream: () => ({
        [Symbol.asyncIterator]: () => ({
          next: async () => ({ done: true as const, value: undefined }),
        }),
      }),
    };
    registerAdapter(dummy);
    expect(getAdapter('dummy-test-adapter')?.name).toBe('Dummy');
  });

  it('covers assistant string content, stop_hook_summary errors, interrupted bash, write update, and meta skip', async () => {
    const metas: Partial<ParsedSessionMetadata>[] = [];
    const steps = await parseLines(
      [
        { type: 'ai-title', aiTitle: 'Edge Session', sessionId: 's-edge' },
        {
          type: 'user',
          uuid: 'u-meta',
          isMeta: true,
          message: { role: 'user', content: 'hidden meta' },
        },
        {
          type: 'user',
          uuid: 'u-img',
          message: { role: 'user', content: [{ type: 'image' }, { type: 'text', text: 'Look' }] },
        },
        {
          type: 'assistant',
          uuid: 'a-str',
          timestamp: '2026-11-10T10:00:00Z',
          message: { id: 'm1', role: 'assistant', content: 'Plain string reply' },
        },
        {
          type: 'assistant',
          uuid: 'a-empty',
          message: { id: 'm2', role: 'assistant', content: [] },
        },
        {
          type: 'system',
          subtype: 'stop_hook_summary',
          uuid: 'sys-ok',
          hookErrors: [],
          preventedContinuation: false,
        },
        {
          type: 'system',
          subtype: 'stop_hook_summary',
          uuid: 'sys-block',
          hookErrors: ['lint failed'],
          preventedContinuation: true,
        },
        { type: 'system', subtype: 'informational', uuid: 'sys-info', content: 'Notice' },
        {
          type: 'assistant',
          uuid: 'a-bash',
          timestamp: '2026-11-10T10:00:01Z',
          message: {
            id: 'm3',
            role: 'assistant',
            content: [
              { type: 'tool_use', id: 'tb1', name: 'Bash', input: { command: 'sleep 100' } },
            ],
          },
        },
        {
          type: 'user',
          uuid: 'u-bash',
          timestamp: '2026-11-10T10:00:05Z',
          message: {
            role: 'user',
            content: [{ type: 'tool_result', tool_use_id: 'tb1', content: '', is_error: false }],
          },
          toolUseResult: { stdout: 'partial', stderr: 'killed', interrupted: true },
        },
        {
          type: 'assistant',
          uuid: 'a-write',
          message: {
            id: 'm4',
            role: 'assistant',
            content: [
              {
                type: 'tool_use',
                id: 'tw1',
                name: 'Write',
                input: { file_path: '/w/a.ts', content: 'new' },
              },
              {
                type: 'tool_use',
                id: 'ts1',
                name: 'mcp__tinyfish__search',
                input: { query: 'vitest' },
              },
            ],
          },
        },
        {
          type: 'user',
          uuid: 'u-write',
          message: {
            role: 'user',
            content: [
              { type: 'tool_result', tool_use_id: 'tw1', content: 'ok', is_error: false },
              { type: 'tool_result', tool_use_id: 'ts1', content: 'found', is_error: false },
            ],
          },
          toolUseResult: {
            type: 'update',
            filePath: '/w/a.ts',
            content: 'new',
            originalFile: 'old',
            userModified: false,
          },
        },
      ],
      (m) => metas.push(m),
    );

    expect(metas.some((m) => m.title === 'Edge Session')).toBe(true);
    expect(steps.find((s) => s.id === 'u-meta')).toBeUndefined();
    expect(steps.find((s) => s.id === 'sys-ok')).toBeUndefined();
    expect(steps.find((s) => s.id === 'sys-block')?.kind).toBe('system');
    expect(steps.find((s) => s.id === 'a-str')?.text).toBe('Plain string reply');
    expect(steps.find((s) => s.toolUseId === 'tb1')?.exitCode).toBeNull();
    expect(steps.find((s) => s.toolUseId === 'tb1')?.output).toContain('partial');
    expect(steps.find((s) => s.toolUseId === 'tw1')?.fileChange?.writeType).toBe('update');
    expect(steps.find((s) => s.toolUseId === 'ts1')?.kind).toBe('search');
  });

  it('covers empty session summarize, path edge cases, and pricing config errors', async () => {
    const ref: SessionRef = {
      id: 'empty',
      adapter: 'claude-code',
      sourcePath: '/tmp/empty.jsonl',
      projectPath: '/workspace/empty',
      projectName: 'empty',
      fileSizeBytes: 0,
      mtimeMs: 0,
    };
    const emptySummary = summarizeSession(ref, []);
    expect(emptySummary.totals.costUsd).toBe(0);
    expect(emptySummary.durationMs).toBeNull();

    expect(normalizeFilePath('C:\\')).toBe('C:/');
    expect(projectNameFromPath('')).toBe('unknown');
    expect(projectNameFromPath('/')).toBe('/');

    const defaultLoaded = await loadPricingTable();
    expect(defaultLoaded.currency).toBe('USD');
    await expect(loadPricingTable('/nonexistent/pricing-xyz.json')).rejects.toThrow(
      PricingConfigError,
    );
    expect(() => parsePricingTable('[]')).toThrow(PricingConfigError);
    expect(() => parsePricingTable(JSON.stringify({ currency: 'USD', models: 'bad' }))).toThrow(
      PricingConfigError,
    );
    expect(() =>
      parsePricingTable(JSON.stringify({ currency: 'USD', models: { m: 'bad' } })),
    ).toThrow(PricingConfigError);

    // Discovery fallback when file has no cwd
    const dir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-nocwd-'));
    tempDirs.push(dir);
    await writeFile(path.join(dir, 'no-cwd.jsonl'), '{"type":"mode","mode":"default"}\n');
    const found: SessionRef[] = [];
    for await (const item of discoverClaudeCodeSessions({ dir })) {
      found.push(item);
    }
    expect(found).toHaveLength(1);
    expect(found[0]?.id).toBe('no-cwd');

    // Long summary truncation, invalid timestamps, bash error without exit code, missing tool inputs
    const extra = await parseLines([
      {
        type: 'user',
        uuid: 'u-long',
        timestamp: 'not-a-date',
        message: { role: 'user', content: 'A'.repeat(200) },
      },
      {
        type: 'assistant',
        uuid: 'a-misc',
        timestamp: 'not-a-date',
        message: {
          id: 'm-misc',
          role: 'assistant',
          content: [
            { type: 'tool_use', id: 't-read-empty', name: 'Read', input: {} },
            { type: 'tool_use', id: 't-edit-empty', name: 'Edit', input: {} },
            { type: 'tool_use', id: 't-write-empty', name: 'Write', input: {} },
            { type: 'tool_use', id: 't-bash-err', name: 'Bash', input: {} },
            { type: 'tool_use', id: 't-search-empty', name: 'Grep', input: {} },
            { type: 'tool_use', id: 't-other', name: 'CustomTool', input: {} },
          ],
        },
      },
      {
        type: 'user',
        uuid: 'u-misc',
        timestamp: 'also-invalid',
        message: {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 't-bash-err',
              content: 'permission denied',
              is_error: true,
            },
          ],
        },
      },
    ]);
    expect(extra[0]?.summary.endsWith('…')).toBe(true);
    const bashErr = extra.find((s) => s.toolUseId === 't-bash-err');
    expect(bashErr?.exitCode).toBeNull();
    expect(bashErr?.isError).toBe(true);
    expect(bashErr?.durationMs).toBeNull();

    // Custom pricingTable passed into ClaudeCodeAdapter.stream + >64KB readLineAtByteOffset
    const bigLine = JSON.stringify({
      type: 'assistant',
      uuid: 'a-big',
      message: {
        id: 'mbig',
        role: 'assistant',
        model: 'claude-sonnet-4-20250514',
        content: [{ type: 'text', text: 'z'.repeat(70_000) }],
        usage: {
          input_tokens: 10,
          output_tokens: 20,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        },
      },
    });
    const bigFile = path.join(dir, 'big.jsonl');
    await writeFile(bigFile, `${bigLine}\n`);
    const hydrated = await readLineAtByteOffset(bigFile, 0);
    expect(hydrated?.length).toBe(bigLine.length);

    const streamed: Step[] = [];
    for await (const s of claudeCodeAdapter.stream(
      {
        id: 'big',
        adapter: 'claude-code',
        sourcePath: bigFile,
        projectPath: '/p',
        projectName: 'p',
        fileSizeBytes: bigLine.length,
        mtimeMs: 1,
      },
      { pricingTable: getDefaultPricingTable() },
    )) {
      streamed.push(s);
    }
    expect(streamed).toHaveLength(1);
    expect(streamed[0]?.costUsd).not.toBeNull();
    expect(nodeDiscoveryFsOps.defaultProjectsDir()).toContain('.claude');
  });
});
