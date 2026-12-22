import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { readJsonlStream } from '../../jsonl/reader.js';
import type { Step } from '../../types.js';
import { getAdapter, listAdapters } from '../registry.js';
import { parseClaudeCodeRecords } from './parse.js';

const fixturesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

async function parseFixture(name: string, maxPendingToolCalls?: number): Promise<Step[]> {
  const bytes = await readFile(path.join(fixturesDir, name));
  async function* chunks(): AsyncGenerator<Uint8Array> {
    yield bytes;
  }
  const steps: Step[] = [];
  for await (const step of parseClaudeCodeRecords(readJsonlStream(chunks()), {
    maxPendingToolCalls,
  })) {
    steps.push(step);
  }
  return steps;
}

describe('parseClaudeCodeRecords', () => {
  it('charges each assistant record once across blocks when message IDs are absent', async () => {
    async function* chunks(): AsyncGenerator<string> {
      for (const input_tokens of [100, 200]) {
        yield (
          JSON.stringify({
            type: 'assistant',
            message: {
              usage: { input_tokens },
              content: [
                { type: 'thinking', thinking: 'Plan' },
                { type: 'text', text: 'Check' },
                { type: 'tool_use', name: 'Bash', input: { command: 'echo ok' } },
              ],
            },
          }) + '\n'
        );
      }
    }
    const tokens: (number | null)[] = [];
    for await (const step of parseClaudeCodeRecords(readJsonlStream(chunks()))) {
      tokens.push(step.usage?.inputTokens ?? null);
    }
    expect(tokens).toEqual([100, null, null, 200, null, null]);
  });

  it('still pairs a tool result when the pending limit is zero', async () => {
    const steps = await parseFixture('small-session.jsonl', 0);
    expect(steps.find((s) => s.kind === 'file_read')?.resultByteOffset).toBeDefined();
  });

  it('parses small-session.jsonl into normalized steps with deduplicated message.id usage', async () => {
    const steps = await parseFixture('small-session.jsonl');

    expect(steps.map((s) => s.kind)).toEqual([
      'user_message',
      'thinking',
      'file_read',
      'file_edit',
      'file_write',
      'shell',
      'shell',
      'assistant_message',
    ]);

    // Sequential indices
    expect(steps.map((s) => s.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);

    // No unknown steps from documented metadata/wire events
    expect(steps.filter((s) => s.kind === 'unknown')).toHaveLength(0);

    // Deduplication: msg-001 emitted thinking (index 1) + file_read (index 2).
    // Only the first step carries billable usage.
    expect(steps[1]?.messageId).toBe('msg-001');
    expect(steps[1]?.usage).toEqual({
      inputTokens: 1000,
      outputTokens: 120,
      cacheWriteTokens: 500,
      cacheReadTokens: 4000,
    });
    expect(steps[2]?.messageId).toBe('msg-001');
    expect(steps[2]?.usage).toBeNull();

    // Paired file_read
    expect(steps[2]?.filePath).toBe('/workspace/demo-app/src/greet.ts');
    expect(steps[2]?.fileRead).toMatchObject({
      filePath: '/workspace/demo-app/src/greet.ts',
      startLine: 1,
      numLines: 3,
      totalLines: 3,
    });
    expect(steps[2]?.durationMs).toBe(150);

    // Paired file_edit with originalFile + structuredPatch
    expect(steps[3]?.fileChange).toMatchObject({
      kind: 'edit',
      filePath: '/workspace/demo-app/src/greet.ts',
      oldString: '  return `Hello, ${name}!`;',
      newString: '  return `Hello, ${name.trim()}!`;',
      replaceAll: false,
    });
    expect(steps[3]?.fileChange?.originalFile).toContain('export function greet');
    expect(steps[3]?.fileChange?.structuredPatch).toHaveLength(1);

    // Paired file_write
    expect(steps[4]?.fileChange).toMatchObject({
      kind: 'write',
      writeType: 'create',
      filePath: '/workspace/demo-app/src/greet.test.ts',
    });

    // Failed vs passing shell steps
    expect(steps[5]).toMatchObject({
      kind: 'shell',
      command: 'pnpm test',
      exitCode: 1,
      isError: true,
    });
    expect(steps[6]).toMatchObject({
      kind: 'shell',
      command: 'pnpm test',
      exitCode: 0,
      isError: false,
    });

    // Fixture snapshot of key fields
    expect(
      steps.map((s) => ({
        index: s.index,
        kind: s.kind,
        summary: s.summary,
        filePath: s.filePath,
        command: s.command,
        exitCode: s.exitCode,
        isError: s.isError,
        hasUsage: s.usage !== null,
      })),
    ).toMatchSnapshot();
  });

  it('parses medium-session.jsonl including binary read, search, system events, and unknown fallback', async () => {
    const steps = await parseFixture('medium-session.jsonl');

    const imgStep = steps.find((s) => s.filePath === '/workspace/parser-lab/docs/diagram.png');
    expect(imgStep?.kind).toBe('file_read');
    expect(imgStep?.fileRead).toMatchObject({
      isBinary: true,
      originalSize: 4096,
    });

    const grepStep = steps.find((s) => s.toolName === 'Grep');
    expect(grepStep?.kind).toBe('search');

    const agentStep = steps.find((s) => s.toolName === 'Agent');
    expect(agentStep?.kind).toBe('tool_call');

    const systemSteps = steps.filter((s) => s.kind === 'system');
    expect(systemSteps).toHaveLength(3);
    expect(systemSteps[0]?.isError).toBe(true); // api_error
    expect(systemSteps[1]?.summary).toContain('compacted');
    expect(systemSteps[2]?.summary).toContain('Compact summary');

    const unknownSteps = steps.filter((s) => s.kind === 'unknown');
    expect(unknownSteps).toHaveLength(1);
    expect(unknownSteps[0]?.raw).toMatchObject({ type: 'future-telemetry-v9' });

    const partialEdit = steps.find(
      (s) => s.filePath === '/workspace/parser-lab/src/unknown-base.ts',
    );
    expect(partialEdit?.fileChange?.originalFile).toBeUndefined();
  });

  it('degrades gracefully on malformed-session.jsonl without throwing', async () => {
    const steps = await parseFixture('malformed-session.jsonl');

    const unknowns = steps.filter((s) => s.kind === 'unknown');
    // broken json, [1,2,3], {noTypeField:true}, truncated final line
    expect(unknowns).toHaveLength(4);
    for (const u of unknowns) {
      expect(u.raw).toBeDefined();
    }

    // Orphaned tool_result degrades to tool_call with error and exitCode 2
    const orphan = steps.find((s) => s.toolUseId === 'orphan-toolu-99');
    expect(orphan).toMatchObject({
      kind: 'tool_call',
      isError: true,
      exitCode: 2,
    });

    // Sequential indices despite out-of-order timestamps
    expect(steps.map((s) => s.index)).toEqual(steps.map((_, i) => i));
  });

  it('flushes unresolved pending tool calls cleanly at EOF and on bounded buffer overflow', async () => {
    const lines: string[] = [];
    for (let i = 0; i < 140; i += 1) {
      lines.push(
        JSON.stringify({
          type: 'assistant',
          uuid: `a-${i}`,
          timestamp: '2026-11-10T10:00:00.000Z',
          message: {
            id: `m-${i}`,
            role: 'assistant',
            model: 'claude-sonnet-4-20250514',
            content: [
              { type: 'tool_use', id: `t-${i}`, name: 'Read', input: { file_path: `/f/${i}.ts` } },
            ],
          },
        }),
      );
    }

    async function* chunks(): AsyncGenerator<string> {
      yield `${lines.join('\n')}\n`;
    }

    const steps: Step[] = [];
    for await (const s of parseClaudeCodeRecords(readJsonlStream(chunks()))) {
      steps.push(s);
    }

    expect(steps).toHaveLength(140);
    expect(steps[0]?.filePath).toBe('/f/0.ts');
    expect(steps[139]?.filePath).toBe('/f/139.ts');
    expect(steps.map((s) => s.index)).toEqual(Array.from({ length: 140 }, (_, i) => i));
  });

  it('registers claude-code in the adapter registry', () => {
    expect(getAdapter('claude-code')?.id).toBe('claude-code');
    expect(listAdapters().map((a) => a.id)).toContain('claude-code');
  });
});
