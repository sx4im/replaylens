import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { repeatedReadDetector } from '../../detectors/repeated-read.js';
import { buildFileTimeline, getFileStateAtStep } from '../../diff/reconstruct.js';
import { readJsonlStream } from '../../jsonl/reader.js';
import { calculateStepCost, getDefaultPricingTable } from '../../pricing/calculator.js';
import { summarizeSession } from '../../session/summarize.js';
import type { Step } from '../../types.js';
import { getAdapter, listAdapters } from '../registry.js';
import { codexAdapter } from './index.js';
import {
  parseApplyPatch,
  parseCodexRecords,
  type CodexParseOptions,
  type CodexSessionMetadata,
} from './parse.js';

const fixturesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

async function parseFixture(name: string, opts: CodexParseOptions = {}): Promise<Step[]> {
  const pricingTable = getDefaultPricingTable();
  const bytes = await readFile(path.join(fixturesDir, name));
  async function* chunks(): AsyncGenerator<Uint8Array> {
    yield bytes;
  }
  const steps: Step[] = [];
  for await (const step of parseCodexRecords(readJsonlStream(chunks()), {
    calculateCost: (usage, model) => calculateStepCost(usage, model, pricingTable),
    ...opts,
  })) {
    steps.push(step);
  }
  return steps;
}

async function parseLines(lines: readonly string[], opts: CodexParseOptions = {}): Promise<Step[]> {
  const pricingTable = getDefaultPricingTable();
  async function* chunks(): AsyncGenerator<string> {
    yield `${lines.join('\n')}\n`;
  }
  const steps: Step[] = [];
  for await (const step of parseCodexRecords(readJsonlStream(chunks()), {
    calculateCost: (usage, model) => calculateStepCost(usage, model, pricingTable),
    ...opts,
  })) {
    steps.push(step);
  }
  return steps;
}

describe('parseCodexRecords', () => {
  it('replays a move with an edit and a subsequent delete, ignoring failed patches', async () => {
    const operations = [
      '*** Add File: x.ts\n+old',
      '*** Update File: x.ts\n*** Move to: y.ts\n@@\n-old\n+new',
      '*** Delete File: y.ts',
      '*** Delete File: y.ts',
    ];
    const steps = await parseLines([
      JSON.stringify({ type: 'session_meta', payload: { cwd: '/repo' } }),
      ...operations.flatMap((operation, index) => {
        const call_id = `patch-${index}`;
        const input = `*** Begin Patch\n${operation}\n*** End Patch`;
        const output = index === 2 ? 'apply_patch verification failed' : 'Success.';
        return [
          JSON.stringify({
            type: 'response_item',
            payload: { type: 'custom_tool_call', name: 'apply_patch', call_id, input },
          }),
          JSON.stringify({
            type: 'response_item',
            payload: { type: 'custom_tool_call_output', call_id, output },
          }),
        ];
      }),
    ]);
    const timeline = buildFileTimeline(steps);
    expect(timeline.mutations.map((m) => [m.stepIndex, m.kind])).toEqual([
      [0, 'create'],
      [1, 'rename'],
      [3, 'delete'],
    ]);
    expect(getFileStateAtStep(timeline, '/repo/x.ts', 1).status).toBe('deleted');
    expect(getFileStateAtStep(timeline, '/repo/y.ts', 2)).toMatchObject({
      status: 'renamed',
      renamedFrom: '/repo/x.ts',
      partial: false,
      content: 'new',
      diffVsPrevious: { additions: 1, deletions: 1 },
    });
    expect(getFileStateAtStep(timeline, '/repo/y.ts', 3)).toMatchObject({
      status: 'deleted',
      content: null,
      diffVsPrevious: { deletions: 1 },
    });
  });

  it('keeps tool results paired through Codex metadata and counts usage once', async () => {
    const usage = { input_tokens: 12, cached_input_tokens: 2, output_tokens: 3 };
    const steps = await parseLines(
      [
        {
          type: 'response_item',
          payload: { type: 'custom_tool_call', name: 'exec', call_id: 'a', input: 'example' },
        },
        { type: 'token_usage_record', payload: { usage, thread_token_usage: usage } },
        { type: 'world_state', payload: { full: true, state: {} } },
        { type: 'event_msg', payload: { type: 'thread_settings_applied' } },
        { type: 'response_item', payload: { type: 'additional_tools', tools: [] } },
        {
          type: 'response_item',
          payload: { type: 'custom_tool_call_output', call_id: 'a', output: 'ok' },
        },
        { type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: usage } } },
        { type: 'world_state', payload: null },
      ].map((record) => JSON.stringify(record)),
    );
    expect(steps.map((step) => step.kind)).toEqual(['tool_call', 'unknown', 'system']);
    expect(steps[0]?.resultByteOffset).toBeDefined();
    expect(steps[0]?.output).toBe('ok');
    expect(steps[2]?.usage).toMatchObject({ inputTokens: 10, cacheReadTokens: 2, outputTokens: 3 });
  });

  it('still pairs a tool result when the pending limit is zero', async () => {
    const steps = await parseFixture('small-codex.jsonl', { maxPendingToolCalls: 0 });
    expect(steps.some((s) => s.resultByteOffset !== undefined)).toBe(true);
  });

  it.each(['task_started', 'turn_started', 'turn_aborted'])(
    'retains repeated prompts across %s while merging dual writes within the turn',
    async (boundary) => {
      const prompt = JSON.stringify({
        type: 'event_msg',
        payload: { type: 'user_message', message: 'Continue' },
      });
      const mirror = JSON.stringify({
        type: 'response_item',
        payload: {
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', text: 'Continue' }],
        },
      });
      const steps = await parseLines([
        prompt,
        mirror,
        JSON.stringify({ type: 'event_msg', payload: { type: boundary } }),
        prompt,
        mirror,
      ]);
      expect(steps.filter((s) => s.kind === 'user_message')).toHaveLength(2);
    },
  );

  it('parses small-codex.jsonl into normalized steps with deduplicated messages and token_count', async () => {
    const observedMeta: Partial<CodexSessionMetadata> = {};
    const steps = await parseFixture('small-codex.jsonl', {
      onMetadata: (m) => Object.assign(observedMeta, m),
    });

    expect(observedMeta).toMatchObject({
      sessionId: 'codex-sess-small-001',
      cwd: '/workspace/demo-app',
      cliVersion: '0.114.0',
      modelProvider: 'openai',
      gitBranch: 'main',
      title: 'Trim whitespace in greet helper',
      model: 'gpt-5.1-codex',
    });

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

    expect(steps.map((s) => s.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(steps.filter((s) => s.kind === 'unknown')).toHaveLength(0);

    // Token usage: cached_input_tokens subtracted from raw input_tokens, duplicates ignored
    // Turn 1 (read_file): total 4000 in (1000 cached), 150 out -> 3000 uncached, 1000 cacheRead, 150 out
    expect(steps[2]?.usage).toEqual({
      inputTokens: 3000,
      outputTokens: 150,
      cacheReadTokens: 1000,
      cacheWriteTokens: 0,
    });
    expect(steps[2]?.model).toBe('gpt-5.1-codex');
    expect(steps[2]?.costUsd).toBeCloseTo((3000 * 1.25 + 150 * 10 + 1000 * 0.125) / 1_000_000, 10);

    // Turn 2 (apply_patch edit): delta 5000 in (3000 cached), 200 out -> 2000 uncached, 3000 cacheRead, 200 out
    expect(steps[3]?.usage).toEqual({
      inputTokens: 2000,
      outputTokens: 200,
      cacheReadTokens: 3000,
      cacheWriteTokens: 0,
    });
    // Second file from the same apply_patch call does not double-count usage
    expect(steps[4]?.usage).toBeNull();

    // Turn 3 (assistant_message): delta 3000 in (2000 cached), 100 out -> 1000 uncached, 2000 cacheRead, 100 out
    expect(steps[7]?.usage).toEqual({
      inputTokens: 1000,
      outputTokens: 100,
      cacheReadTokens: 2000,
      cacheWriteTokens: 0,
    });

    // fileRead populated for read_file
    expect(steps[2]?.filePath).toBe('/workspace/demo-app/src/greet.ts');
    expect(steps[2]?.fileRead).toMatchObject({
      filePath: '/workspace/demo-app/src/greet.ts',
      isBinary: false,
    });
    expect(steps[2]?.fileRead?.content).toContain('export function greet');

    // apply_patch Update + Add populate fileChange with structuredPatch + old/newString + create content
    expect(steps[3]?.fileChange).toMatchObject({
      kind: 'edit',
      filePath: '/workspace/demo-app/src/greet.ts',
    });
    expect(steps[3]?.fileChange?.structuredPatch).toHaveLength(1);
    expect(steps[3]?.fileChange?.oldString).toContain('Hello, ${name}!');
    expect(steps[3]?.fileChange?.newString).toContain('Hello, ${name.trim()}!');
    expect(steps[3]?.durationMs).toBe(120);

    expect(steps[4]?.fileChange).toMatchObject({
      kind: 'write',
      writeType: 'create',
      originalFile: null,
      filePath: '/workspace/demo-app/src/greet.test.ts',
    });
    expect(steps[4]?.fileChange?.content).toContain("test('trims name'");

    // Diff Scrubber integration: full reconstruction for both edited and created files!
    const timeline = buildFileTimeline(steps);
    const greetState = getFileStateAtStep(timeline, '/workspace/demo-app/src/greet.ts', 7);
    expect(greetState.status).toBe('modified');
    expect(greetState.partial).toBe(false);
    expect(greetState.content).toContain('name.trim()');
    expect(greetState.diffVsSessionStart?.additions).toBe(1);
    expect(greetState.diffVsSessionStart?.deletions).toBe(1);

    const testFileState = getFileStateAtStep(timeline, '/workspace/demo-app/src/greet.test.ts', 7);
    expect(testFileState.status).toBe('created');
    expect(testFileState.partial).toBe(false);

    // Failed vs passing shell steps with Wall time + exit code
    expect(steps[5]).toMatchObject({
      kind: 'shell',
      command: 'pnpm test',
      exitCode: 1,
      isError: true,
      durationMs: 550,
      output: 'FAIL src/greet.test.ts',
    });
    expect(steps[6]).toMatchObject({
      kind: 'shell',
      command: 'pnpm test',
      exitCode: 0,
      isError: false,
      durationMs: 320,
      output: 'PASS src/greet.test.ts',
    });

    // Deterministic fixture snapshot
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

  it('parses medium-codex.jsonl including local_shell, web_search, repeated reads, compacted, unknown records, and unknown model cost', async () => {
    const steps = await parseFixture('medium-codex.jsonl');

    // Encrypted reasoning
    const encThinking = steps.find((s) => s.kind === 'thinking');
    expect(encThinking?.summary).toBe('Encrypted reasoning');

    // local_shell_call unwraps ["bash", "-lc", "git status --short"]
    const localShell = steps.find((s) => s.toolName === 'local_shell');
    expect(localShell).toMatchObject({
      kind: 'shell',
      command: 'git status --short',
      exitCode: 0,
      durationMs: 80,
      isError: false,
    });

    // web_search_call and grep_files
    const searches = steps.filter((s) => s.kind === 'search');
    expect(searches).toHaveLength(2);
    expect(searches[0]?.summary).toBe('WebSearch codex apply_patch syntax');
    expect(searches[1]?.summary).toBe('grep_files legacyHelper');

    // Repeated-read waste detector triggers on 3 consecutive read_file calls
    const findings = repeatedReadDetector.detect(steps);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.title).toContain('/workspace/parser-lab/src/parser.ts');

    // apply_patch Move + Delete via function_call
    const movedStep = steps.find((s) => s.filePath === '/workspace/parser-lab/src/new.ts');
    expect(movedStep).toMatchObject({
      kind: 'file_edit',
      model: 'o3',
    });
    expect(movedStep?.summary).toContain('src/old.ts -> /workspace/parser-lab/src/new.ts');
    expect(movedStep?.costUsd).toBeCloseTo((4000 * 2 + 500 * 8 + 1000 * 0.5) / 1_000_000, 10);

    const deletedStep = steps.find((s) => s.filePath === '/workspace/parser-lab/src/dead.ts');
    expect(deletedStep).toMatchObject({
      kind: 'file_edit',
      summary: 'Delete /workspace/parser-lab/src/dead.ts',
    });
    const history = buildFileTimeline(steps);
    expect(
      getFileStateAtStep(history, '/workspace/parser-lab/src/new.ts', steps.length - 1),
    ).toMatchObject({
      status: 'renamed',
      renamedFrom: '/workspace/parser-lab/src/old.ts',
      partial: true,
      recordedPatch: movedStep?.fileChange?.structuredPatch,
    });
    expect(
      getFileStateAtStep(history, '/workspace/parser-lab/src/dead.ts', steps.length - 1),
    ).toMatchObject({
      status: 'deleted',
      partial: true,
    });

    // MCP tool call
    const mcpStep = steps.find((s) => s.toolName === 'mcp__docs__lookup');
    expect(mcpStep).toMatchObject({
      kind: 'tool_call',
      summary: 'mcp__docs__lookup: Lookup schema docs',
    });

    // System events: compacted, warning, turn_aborted
    const systemSteps = steps.filter((s) => s.kind === 'system');
    expect(systemSteps).toHaveLength(3);
    expect(systemSteps[0]?.summary).toContain('Compacted:');
    expect(systemSteps[1]?.isError).toBe(false);
    expect(systemSteps[2]?.isError).toBe(true);

    // Unknown event_msg, unknown response_item, unknown top-level record
    const unknowns = steps.filter((s) => s.kind === 'unknown');
    expect(unknowns).toHaveLength(3);
    for (const u of unknowns) {
      expect(u.raw).toBeDefined();
    }

    // Unknown model produces costUsd: null (never 0)
    const lastStep = steps[steps.length - 1];
    expect(lastStep?.kind).toBe('assistant_message');
    expect(lastStep?.model).toBe('custom-unknown-codex-model');
    expect(lastStep?.usage).toEqual({
      inputTokens: 1000,
      outputTokens: 100,
      cacheReadTokens: 1000,
      cacheWriteTokens: 0,
    });
    expect(lastStep?.costUsd).toBeNull();

    // Session summary preserves hasUnknownModelCost
    const summary = summarizeSession(
      {
        id: 'codex-sess-medium-002',
        adapter: 'codex',
        sourcePath: '/tmp/medium-codex.jsonl',
        projectPath: '/workspace/parser-lab',
        projectName: 'parser-lab',
        fileSizeBytes: 1024,
        mtimeMs: 0,
      },
      steps,
    );
    expect(summary.totals.hasUnknownModelCost).toBe(true);
    expect(summary.totals.unknownSteps).toBe(3);
  });

  it('degrades gracefully on malformed-codex.jsonl without throwing', async () => {
    const steps = await parseFixture('malformed-codex.jsonl');

    const unknowns = steps.filter((s) => s.kind === 'unknown');
    // broken json, [1,2,3], {noTypeField:true}, truncated final line
    expect(unknowns).toHaveLength(4);
    for (const u of unknowns) {
      expect(u.raw).toBeDefined();
    }

    // Malformed function_call arguments still resolves output cleanly
    const badShell = steps.find((s) => s.toolUseId === 'call_bad_1');
    expect(badShell).toMatchObject({
      kind: 'shell',
      exitCode: 1,
      isError: true,
    });

    // Malformed apply_patch falls back to file_edit with error flag from output
    const badPatch = steps.find((s) => s.toolUseId === 'call_bad_patch');
    expect(badPatch).toMatchObject({
      kind: 'file_edit',
      summary: 'apply_patch',
      isError: true,
    });

    // Orphaned function_call_output degrades to standalone tool_call with exitCode 2
    const orphan = steps.find((s) => s.toolUseId === 'orphan_call_99');
    expect(orphan).toMatchObject({
      kind: 'tool_call',
      isError: true,
      exitCode: 2,
    });

    // Sequential indices preserved
    expect(steps.map((s) => s.index)).toEqual(steps.map((_, i) => i));
  });

  it('prices OpenAI/Codex models accurately and returns costUsd: null for unknown models', () => {
    const table = getDefaultPricingTable();
    const usage = {
      inputTokens: 1_000_000,
      outputTokens: 1_000_000,
      cacheReadTokens: 1_000_000,
      cacheWriteTokens: 0,
    };

    expect(calculateStepCost(usage, 'gpt-5', table)).toBeCloseTo(1.25 + 10 + 0.125, 6);
    expect(calculateStepCost(usage, 'gpt-5-codex', table)).toBeCloseTo(1.25 + 10 + 0.125, 6);
    expect(calculateStepCost(usage, 'gpt-5.1-codex', table)).toBeCloseTo(1.25 + 10 + 0.125, 6);
    expect(calculateStepCost(usage, 'openai/gpt-5.1-codex-2026-01-15', table)).toBeCloseTo(
      1.25 + 10 + 0.125,
      6,
    );
    expect(calculateStepCost(usage, 'o3', table)).toBeCloseTo(2 + 8 + 0.5, 6);
    expect(calculateStepCost(usage, 'o3-2025-04-16', table)).toBeCloseTo(2 + 8 + 0.5, 6);
    expect(calculateStepCost(usage, 'o4-mini', table)).toBeCloseTo(1.1 + 4.4 + 0.275, 6);
    expect(calculateStepCost(usage, 'gpt-4.1', table)).toBeCloseTo(2 + 8 + 0.5, 6);
    expect(calculateStepCost(usage, 'gpt-4.1-mini', table)).toBeCloseTo(0.4 + 1.6 + 0.1, 6);
    expect(calculateStepCost(usage, 'gpt-5-mini', table)).toBeCloseTo(0.25 + 2 + 0.025, 6);
    expect(calculateStepCost(usage, 'gpt-unknown-99', table)).toBeNull();
  });

  it('parses multi-hunk apply_patch diffs, End of File markers, and CRLF endings', () => {
    const patch = [
      '*** Begin Patch ***',
      '*** Update File: src/multi.ts',
      '@@ -1,3 +1,3 @@',
      ' const a = 1;',
      '-const b = 2;',
      '+const b = 20;',
      '@@ -10,2 +10,2 @@',
      '-const c = 3;',
      '+const c = 30;',
      '*** End of File',
      '*** Add File: src/added.ts',
      '+export const added = true;',
      '*** End Patch ***',
    ].join('\r\n');

    const ops = parseApplyPatch(patch);
    expect(ops).toHaveLength(2);
    expect(ops[0]).toMatchObject({
      kind: 'update',
      filePath: 'src/multi.ts',
    });
    if (ops[0]?.kind === 'update') {
      expect(ops[0].hunks).toHaveLength(2);
      expect(ops[0].hunks[0]?.oldStart).toBe(1);
      expect(ops[0].hunks[1]?.oldStart).toBe(10);
      // Multi-hunk omits single-hunk oldString/newString while keeping structuredPatch
      expect(ops[0].oldString).toBeUndefined();
    }
    expect(ops[1]).toEqual({
      kind: 'add',
      filePath: 'src/added.ts',
      content: 'export const added = true;',
    });
  });

  it('handles tool variants, standalone event_msg channels, last_token_usage fallback, and bounded pending buffer', async () => {
    const lines = [
      JSON.stringify({
        timestamp: '2026-04-12T13:00:00.000Z',
        type: 'session_meta',
        payload: { id: 'edge-1', cwd: '/repo', model: 'gpt-5' },
      }),
      // Injected permissions block is skipped
      JSON.stringify({
        timestamp: '2026-04-12T13:00:00.100Z',
        type: 'response_item',
        payload: {
          type: 'message',
          role: 'user',
          content: '<permissions instructions>sandbox</permissions instructions>',
        },
      }),
      // Standalone agent_reasoning + last_token_usage only
      JSON.stringify({
        timestamp: '2026-04-12T13:00:00.200Z',
        type: 'event_msg',
        payload: { type: 'agent_reasoning', text: 'Planning edits' },
      }),
      JSON.stringify({
        timestamp: '2026-04-12T13:00:00.300Z',
        type: 'event_msg',
        payload: {
          type: 'token_count',
          info: {
            last_token_usage: { input_tokens: 1000, cached_input_tokens: 200, output_tokens: 50 },
          },
        },
      }),
      // write_file, edit_file, paginated read_file, custom non-patch tool, search heuristic
      JSON.stringify({
        timestamp: '2026-04-12T13:00:01.000Z',
        type: 'response_item',
        payload: {
          type: 'function_call',
          name: 'write_file',
          call_id: 'c_wf',
          arguments: JSON.stringify({ file_path: 'a.ts', content: 'export const a = 1;\n' }),
        },
      }),
      JSON.stringify({
        timestamp: '2026-04-12T13:00:01.100Z',
        type: 'response_item',
        payload: { type: 'function_call_output', call_id: 'c_wf', output: 'ok' },
      }),
      JSON.stringify({
        timestamp: '2026-04-12T13:00:01.200Z',
        type: 'response_item',
        payload: {
          type: 'function_call',
          name: 'edit_file',
          call_id: 'c_ef',
          arguments: JSON.stringify({
            file_path: 'a.ts',
            old_string: '1',
            new_string: '2',
            replace_all: true,
          }),
        },
      }),
      JSON.stringify({
        timestamp: '2026-04-12T13:00:01.300Z',
        type: 'response_item',
        payload: { type: 'function_call_output', call_id: 'c_ef', output: '' },
      }),
      JSON.stringify({
        timestamp: '2026-04-12T13:00:01.400Z',
        type: 'response_item',
        payload: {
          type: 'function_call',
          name: 'read_file',
          call_id: 'c_rf',
          arguments: JSON.stringify({ file_path: 'a.ts', start_line: 10, limit: 5 }),
        },
      }),
      JSON.stringify({
        timestamp: '2026-04-12T13:00:01.500Z',
        type: 'response_item',
        payload: { type: 'function_call_output', call_id: 'c_rf', output: 'line10\nline11' },
      }),
      JSON.stringify({
        timestamp: '2026-04-12T13:00:01.600Z',
        type: 'response_item',
        payload: {
          type: 'custom_tool_call',
          name: 'shell',
          call_id: 'c_cs',
          input: 'echo hi',
        },
      }),
      JSON.stringify({
        timestamp: '2026-04-12T13:00:01.700Z',
        type: 'response_item',
        payload: { type: 'custom_tool_call_output', call_id: 'c_cs', output: 'hi\n' },
      }),
      JSON.stringify({
        timestamp: '2026-04-12T13:00:01.800Z',
        type: 'response_item',
        payload: {
          type: 'function_call',
          name: 'custom_find_symbols',
          call_id: 'c_srch',
          arguments: JSON.stringify({ query: 'foo' }),
        },
      }),
      JSON.stringify({
        timestamp: '2026-04-12T13:00:01.900Z',
        type: 'response_item',
        payload: {
          type: 'function_call_output',
          call_id: 'c_srch',
          output: [{ type: 'input_text', text: 'found' }, { type: 'input_image' }],
        },
      }),
      // event_msg error & context_compacted
      JSON.stringify({
        timestamp: '2026-04-12T13:00:02.000Z',
        type: 'event_msg',
        payload: { type: 'error', message: 'Upstream 502' },
      }),
      JSON.stringify({
        timestamp: '2026-04-12T13:00:02.100Z',
        type: 'event_msg',
        payload: { type: 'context_compacted' },
      }),
      // Unattached token_count at EOF emits system Token usage summary
      JSON.stringify({
        timestamp: '2026-04-12T13:00:02.200Z',
        type: 'event_msg',
        payload: {
          type: 'token_count',
          info: {
            total_token_usage: { input_tokens: 500, cached_input_tokens: 100, output_tokens: 20 },
          },
        },
      }),
    ];

    const steps = await parseLines(lines);
    expect(steps[0]).toMatchObject({
      kind: 'thinking',
      text: 'Planning edits',
      usage: { inputTokens: 800, outputTokens: 50, cacheReadTokens: 200, cacheWriteTokens: 0 },
    });
    expect(steps[1]).toMatchObject({
      kind: 'file_write',
      filePath: '/repo/a.ts',
      durationMs: 100,
    });
    expect(steps[2]).toMatchObject({
      kind: 'file_edit',
      filePath: '/repo/a.ts',
      outputBytes: 0,
    });
    expect(steps[3]?.fileRead).toMatchObject({
      filePath: '/repo/a.ts',
      startLine: 10,
      numLines: 5,
      totalLines: 12,
    });
    expect(steps[4]).toMatchObject({
      kind: 'shell',
      command: 'echo hi',
      exitCode: 0,
    });
    expect(steps[5]).toMatchObject({
      kind: 'search',
      output: 'found\n[image]',
    });
    expect(steps[6]).toMatchObject({ kind: 'system', isError: true, summary: 'Upstream 502' });
    expect(steps[7]).toMatchObject({
      kind: 'system',
      isError: false,
      summary: 'Context compacted',
    });
    expect(steps[8]).toMatchObject({
      kind: 'system',
      summary: 'Token usage summary',
      usage: { inputTokens: 400, outputTokens: 20, cacheReadTokens: 100, cacheWriteTokens: 0 },
    });
  });

  it('flushes unresolved pending tool calls cleanly at EOF and on bounded buffer overflow', async () => {
    const lines: string[] = [];
    for (let i = 0; i < 140; i += 1) {
      lines.push(
        JSON.stringify({
          timestamp: '2026-04-12T14:00:00.000Z',
          type: 'response_item',
          payload: {
            type: 'function_call',
            id: `fc-${i}`,
            name: 'read_file',
            call_id: `call-${i}`,
            arguments: JSON.stringify({ path: `/f/${i}.ts` }),
          },
        }),
      );
    }

    const steps = await parseLines(lines);
    expect(steps).toHaveLength(140);
    expect(steps[0]?.filePath).toBe('/f/0.ts');
    expect(steps[139]?.filePath).toBe('/f/139.ts');
    expect(steps.map((s) => s.index)).toEqual(Array.from({ length: 140 }, (_, i) => i));
  });

  it('handles edge cases for timestamps, empty payloads, token accumulation, and fallback tool summaries', async () => {
    const longPrompt = `${'word '.repeat(200)}end`;
    const lines = [
      // Multiple token_count events before any model step accumulate into pendingUsage
      JSON.stringify({
        type: 'event_msg',
        payload: {
          type: 'token_count',
          info: {
            total_token_usage: { input_tokens: 100, cached_input_tokens: 0, output_tokens: 10 },
          },
        },
      }),
      JSON.stringify({
        type: 'event_msg',
        payload: {
          type: 'token_count',
          info: {
            total_token_usage: { input_tokens: 250, cached_input_tokens: 50, output_tokens: 25 },
          },
        },
      }),
      // Zero-delta / empty info token_count ignored
      JSON.stringify({
        type: 'event_msg',
        payload: { type: 'token_count', info: { last_token_usage: { input_tokens: 0 } } },
      }),
      // Counter reset (non-monotonic total_token_usage)
      JSON.stringify({
        type: 'event_msg',
        payload: {
          type: 'token_count',
          info: {
            total_token_usage: { input_tokens: 50, cached_input_tokens: 0, output_tokens: 5 },
          },
        },
      }),
      // Empty info object
      JSON.stringify({
        type: 'event_msg',
        payload: { type: 'token_count', info: {} },
      }),
      // Long user message triggers truncateText > maxLen * 4, plus duplicate event_msg user_message
      JSON.stringify({
        type: 'response_item',
        payload: { type: 'message', role: 'user', content: [longPrompt, { type: 'image' }] },
      }),
      JSON.stringify({
        type: 'event_msg',
        payload: { type: 'user_message', message: `${longPrompt}\n[image]` },
      }),
      // Empty user_message, empty agent_message, empty agent_reasoning, empty reasoning (no encrypted_content)
      JSON.stringify({ type: 'event_msg', payload: { type: 'user_message' } }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'agent_message' } }),
      JSON.stringify({ type: 'event_msg', payload: { type: 'agent_reasoning' } }),
      JSON.stringify({ type: 'response_item', payload: { type: 'reasoning', summary: [] } }),
      JSON.stringify({
        type: 'response_item',
        payload: { type: 'message', role: 'user', content: '' },
      }),
      JSON.stringify({
        type: 'response_item',
        payload: { type: 'message', role: 'assistant', content: '' },
      }),
      // Duplicate assistant response_item after event_msg agent_message, duplicate reasoning after agent_reasoning
      JSON.stringify({
        type: 'event_msg',
        payload: { type: 'agent_reasoning', text: 'Dup thought' },
      }),
      JSON.stringify({
        type: 'response_item',
        payload: {
          type: 'reasoning',
          content: [{ type: 'reasoning_text', text: 'Dup thought' }],
        },
      }),
      JSON.stringify({
        type: 'event_msg',
        payload: { type: 'agent_message', message: 'Dup answer' },
      }),
      JSON.stringify({
        type: 'response_item',
        payload: { type: 'message', role: 'assistant', content: 'Dup answer' },
      }),
      // Compacted with no message
      JSON.stringify({ type: 'compacted', payload: {} }),
      // event_msg stream_error without message
      JSON.stringify({ type: 'event_msg', payload: { type: 'stream_error' } }),
      // Tool calls with missing fields, object arguments, empty string arguments, non-object JSON arguments, non-wrapper shell array
      JSON.stringify({
        timestamp: 'not-a-date',
        type: 'response_item',
        payload: { type: 'function_call', name: 'read_file', arguments: '' },
      }),
      JSON.stringify({
        type: 'response_item',
        payload: { type: 'function_call', name: 'edit_file', arguments: { foo: 'bar' } },
      }),
      JSON.stringify({
        type: 'response_item',
        payload: { type: 'function_call', name: 'write_file', arguments: '42' },
      }),
      JSON.stringify({
        type: 'response_item',
        payload: { type: 'function_call', name: 'grep_files', arguments: {} },
      }),
      JSON.stringify({
        type: 'response_item',
        payload: { type: 'function_call', arguments: {} },
      }),
      JSON.stringify({
        type: 'response_item',
        payload: {
          type: 'function_call',
          name: 'shell',
          call_id: 'c_arr',
          arguments: JSON.stringify({ command: ['git', 'diff', '--stat'] }),
        },
      }),
      JSON.stringify({
        timestamp: 'also-invalid',
        type: 'response_item',
        payload: {
          type: 'function_call_output',
          call_id: 'c_arr',
          output: '{"output":"bad-json-meta"',
        },
      }),
      JSON.stringify({
        type: 'response_item',
        payload: {
          type: 'function_call',
          name: 'shell',
          call_id: 'c_empty_arr',
          arguments: JSON.stringify({ command: [] }),
        },
      }),
      JSON.stringify({
        type: 'response_item',
        payload: {
          type: 'function_call_output',
          call_id: 'c_empty_arr',
          output: JSON.stringify({ output: 'ok' }),
        },
      }),
      // custom_tool_call with missing name/call_id and non-shell generic tool
      JSON.stringify({
        type: 'response_item',
        payload: { type: 'custom_tool_call', input: { description: 'custom desc' } },
      }),
      // local_shell_call and web_search_call without action/query
      JSON.stringify({ type: 'response_item', payload: { type: 'local_shell_call' } }),
      JSON.stringify({ type: 'response_item', payload: { type: 'web_search_call' } }),
      // Orphaned output without call_id
      JSON.stringify({
        type: 'response_item',
        payload: { type: 'function_call_output', output: 'Exit code 3' },
      }),
      // read_file with empty output (0 lines)
      JSON.stringify({
        type: 'response_item',
        payload: {
          type: 'function_call',
          name: 'read_file',
          call_id: 'c_empty_read',
          arguments: JSON.stringify({ file: 'empty.txt' }),
        },
      }),
      JSON.stringify({
        type: 'response_item',
        payload: { type: 'function_call_output', call_id: 'c_empty_read', output: '' },
      }),
    ];

    // Also test without calculateCost option
    async function* chunks(): AsyncGenerator<string> {
      yield `${lines.join('\n')}\n`;
    }
    const steps: Step[] = [];
    for await (const step of parseCodexRecords(readJsonlStream(chunks()))) {
      steps.push(step);
    }

    // First model step (empty agent_message) claimed the accumulated pendingUsage (250 in total + 50 reset = 300 raw - 50 cached = 250 uncached)
    const charged = steps.find((s) => s.usage !== null);
    expect(charged?.usage).toEqual({
      inputTokens: 250,
      outputTokens: 30,
      cacheReadTokens: 50,
      cacheWriteTokens: 0,
    });
    expect(charged?.costUsd).toBeNull();

    expect(steps.some((s) => s.summary === 'Conversation compacted')).toBe(true);
    expect(steps.some((s) => s.summary === 'Thinking')).toBe(true);
    expect(steps.some((s) => s.summary === 'Read file')).toBe(true);
    expect(steps.some((s) => s.summary === 'edit_file file')).toBe(true);
    expect(steps.some((s) => s.summary === 'Write file')).toBe(true);
    expect(steps.some((s) => s.summary === 'grep_files')).toBe(true);
    expect(steps.some((s) => s.summary === 'tool')).toBe(true);
    expect(steps.some((s) => s.command === 'git diff --stat')).toBe(true);
    expect(steps.some((s) => s.summary === 'Shell command')).toBe(true);
    expect(steps.some((s) => s.summary === 'WebSearch')).toBe(true);
    expect(steps.some((s) => s.summary === 'Tool result' && s.exitCode === 3)).toBe(true);
    expect(
      steps.some((s) => s.fileRead?.filePath === 'empty.txt' && s.fileRead.totalLines === 0),
    ).toBe(true);
  });

  it('registers codex in the adapter registry', () => {
    expect(getAdapter('codex')?.id).toBe('codex');
    expect(getAdapter('codex')?.name).toBe('OpenAI Codex CLI');
    expect(listAdapters().map((a) => a.id)).toContain('codex');
    expect(codexAdapter.id).toBe('codex');
  });
});
