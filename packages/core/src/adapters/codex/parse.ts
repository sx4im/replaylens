import type { JsonlRecord } from '../../jsonl/reader.js';
import type {
  FileChangePayload,
  FileReadPayload,
  PatchHunk,
  Step,
  StepKind,
  Usage,
} from '../../types.js';
import { resolveCodexFilePath } from './paths.js';

/** Session-level metadata observed from Codex rollout headers during streaming. */
export interface CodexSessionMetadata {
  title?: string;
  cwd?: string;
  gitBranch?: string;
  cliVersion?: string;
  sessionId?: string;
  model?: string;
  modelProvider?: string;
}

/** Optional configuration for {@link parseCodexRecords}. */
export interface CodexParseOptions {
  /** Maximum pending tool calls. Invalid or missing limits default to 128. */
  maxPendingToolCalls?: number;
  /** Optional callback to compute USD cost for a billable step. */
  calculateCost?: (usage: Usage, model: string | undefined) => number | null;
  /** Optional callback invoked when session metadata is observed. */
  onMetadata?: (meta: Partial<CodexSessionMetadata>) => void;
}

/** Single file operation parsed from a Codex `apply_patch` payload. */
export type ParsedApplyPatchOp =
  | { kind: 'add'; filePath: string; content: string }
  | {
      kind: 'update';
      filePath: string;
      moveTo?: string;
      hunks: PatchHunk[];
      oldString?: string;
      newString?: string;
    }
  | { kind: 'delete'; filePath: string };

const KNOWN_EVENT_MSG_BOOKKEEPING = new Set<string>([
  'task_started',
  'task_complete',
  'turn_started',
  'turn_complete',
  'agent_reasoning_raw_content',
  'agent_reasoning_section_break',
  'exec_command_begin',
  'exec_command_end',
  'exec_command_output_delta',
  'patch_apply_begin',
  'patch_apply_end',
  'mcp_tool_call_begin',
  'mcp_tool_call_end',
  'web_search_begin',
  'web_search_end',
  'background_event',
  'item_started',
  'item_completed',
  'session_configured',
  'entered_review_mode',
  'exited_review_mode',
  'undo_completed',
  'thread_rolled_back',
  'thread_settings_applied',
  'plan_update',
  'shutdown_complete',
  'deprecation_notice',
  'mcp_startup_complete',
]);

const SHELL_TOOLS = new Set<string>([
  'shell',
  'shell_command',
  'exec_command',
  'container.exec',
  'local_shell',
]);

const FILE_READ_TOOLS = new Set<string>([
  'read_file',
  'view_file',
  'open_file',
  'fs_read',
  'cat_file',
]);

const FILE_WRITE_TOOLS = new Set<string>(['write_file', 'create_file', 'fs_write']);

const FILE_EDIT_TOOLS = new Set<string>([
  'edit_file',
  'replace_in_file',
  'update_file',
  'str_replace',
]);

const SEARCH_TOOLS = new Set<string>([
  'grep',
  'grep_files',
  'search_files',
  'find_files',
  'glob',
  'list_dir',
  'web_search',
]);

const SHELL_WRAPPERS = new Set<string>(['bash', 'sh', 'zsh']);
const SHELL_FLAGS = new Set<string>(['-c', '-lc']);
const EXIT_CODE_RE = /(?:Process exited with code|Exit code:?)\s+(-?\d+)/;
const WALL_TIME_RE = /^Wall time:\s*([\d.]+)\s*seconds?/m;
const HUNK_RANGE_RE = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/;
const PATCH_ERROR_RE = /(?:apply_patch verification failed|verification failed|failed to apply)/i;

interface PendingToolEntry {
  callId: string;
  step: Step;
  resolved: boolean;
}

interface RawTotalUsage {
  input: number;
  cached: number;
  output: number;
  total: number;
}

interface ParsedToolOutput {
  text: string;
  exitCode?: number;
  durationMs?: number;
  isError: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function pickString(obj: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const val = asString(obj[key]);
    if (val !== undefined) return val;
  }
  return undefined;
}

function pickNumber(obj: Record<string, unknown>, ...keys: string[]): number | undefined {
  for (const key of keys) {
    const val = asNumber(obj[key]);
    if (val !== undefined) return val;
  }
  return undefined;
}

function utf8ByteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}

function truncateText(text: string, maxLen = 120): string {
  const head = text.length > maxLen * 4 ? text.slice(0, maxLen * 4) : text;
  const singleLine = head.replace(/\s+/g, ' ').trim();
  return singleLine.length <= maxLen ? singleLine : `${singleLine.slice(0, maxLen - 1)}…`;
}

function computeDurationMs(startIso: string | null, endIso: string | null): number | null {
  if (!startIso || !endIso) return null;
  const start = Date.parse(startIso);
  const end = Date.parse(endIso);
  return Number.isNaN(start) || Number.isNaN(end) ? null : Math.max(0, end - start);
}

function isInjectedBootstrapPrompt(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.startsWith('# AGENTS.md instructions for ')) {
    return true;
  }
  const bootstrapTags = ['environment_context', 'permissions instructions', 'INSTRUCTIONS'];
  return bootstrapTags.some(
    (tag) => trimmed.startsWith(`<${tag}>`) && trimmed.endsWith(`</${tag}>`),
  );
}

function extractResponseContentText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const item of content) {
    if (typeof item === 'string') {
      parts.push(item);
    } else if (isRecord(item)) {
      const text = asString(item['text']);
      if (text !== undefined) {
        parts.push(text);
      } else if (item['type'] === 'input_image' || item['type'] === 'image') {
        parts.push('[image]');
      }
    }
  }
  return parts.join('\n');
}

function extractReasoningText(payload: Record<string, unknown>): string {
  const summaryText = extractResponseContentText(payload['summary']).trim();
  return summaryText.length > 0
    ? summaryText
    : extractResponseContentText(payload['content']).trim();
}

function extractShellCommand(rawCommand: unknown): string | undefined {
  if (typeof rawCommand === 'string') return rawCommand;
  if (!Array.isArray(rawCommand)) return undefined;
  const parts = rawCommand.filter((p): p is string => typeof p === 'string');
  if (parts.length === 0) return undefined;
  const [shell, flag, script] = parts;
  if (
    parts.length === 3 &&
    shell !== undefined &&
    flag !== undefined &&
    script !== undefined &&
    SHELL_WRAPPERS.has(shell) &&
    SHELL_FLAGS.has(flag)
  ) {
    return script;
  }
  return parts.join(' ');
}

function parseFunctionArguments(rawArgs: unknown): Record<string, unknown> {
  if (isRecord(rawArgs)) return rawArgs;
  if (typeof rawArgs !== 'string') return {};
  const trimmed = rawArgs.trim();
  if (trimmed.length === 0) return {};
  try {
    const parsed: unknown = JSON.parse(trimmed);
    return isRecord(parsed) ? parsed : { raw: parsed };
  } catch {
    return { raw: rawArgs };
  }
}

function classifyCodexTool(toolName: string): StepKind {
  if (SHELL_TOOLS.has(toolName)) return 'shell';
  if (FILE_READ_TOOLS.has(toolName)) return 'file_read';
  if (FILE_WRITE_TOOLS.has(toolName)) return 'file_write';
  if (FILE_EDIT_TOOLS.has(toolName)) return 'file_edit';
  if (SEARCH_TOOLS.has(toolName)) return 'search';
  const lower = toolName.toLowerCase();
  if (/(?:search|find_|grep|glob)/.test(lower)) return 'search';
  return 'tool_call';
}

function buildToolSummary(
  kind: StepKind,
  toolName: string,
  args: Record<string, unknown>,
  resolvedFilePath?: string,
  command?: string,
): string {
  if (kind === 'file_read') return resolvedFilePath ? `Read ${resolvedFilePath}` : 'Read file';
  if (kind === 'file_edit') {
    return resolvedFilePath ? `Edit ${resolvedFilePath}` : `${toolName} file`;
  }
  if (kind === 'file_write') return resolvedFilePath ? `Write ${resolvedFilePath}` : 'Write file';
  if (kind === 'shell') return command ? `$ ${truncateText(command, 96)}` : 'Shell command';
  if (kind === 'search') {
    const query = pickString(args, 'pattern', 'query', 'path');
    return query ? `${toolName} ${truncateText(query, 80)}` : toolName;
  }
  const desc = pickString(args, 'description', 'explanation');
  return desc ? `${toolName}: ${truncateText(desc, 80)}` : toolName;
}

function readRawUsage(raw: Record<string, unknown>): RawTotalUsage {
  const input = asNumber(raw['input_tokens']) ?? 0;
  const cached = asNumber(raw['cached_input_tokens']) ?? 0;
  const output = asNumber(raw['output_tokens']) ?? 0;
  const total = asNumber(raw['total_tokens']) ?? input + output;
  return { input, cached, output, total };
}

function toUsage(rawInput: number, rawCached: number, rawOutput: number): Usage | null {
  if (rawInput + rawCached + rawOutput <= 0) return null;
  return {
    inputTokens: Math.max(0, rawInput - rawCached),
    outputTokens: rawOutput,
    cacheReadTokens: rawCached,
    cacheWriteTokens: 0,
  };
}

/**
 * Parses a Codex `apply_patch` payload (`*** Begin Patch ... *** End Patch`)
 * into structured per-file add, update/move, and delete operations.
 */
export function parseApplyPatch(patchText: string): ParsedApplyPatchOp[] {
  const lines = patchText.split(/\r?\n/);
  const ops: ParsedApplyPatchOp[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (line === undefined) break;

    if (line.startsWith('*** Add File:')) {
      const filePath = line.slice('*** Add File:'.length).trim();
      i += 1;
      const contentLines: string[] = [];
      for (; i < lines.length; i += 1) {
        const cur = lines[i];
        if (cur === undefined || cur.startsWith('*** ')) break;
        if (cur.startsWith('+')) contentLines.push(cur.slice(1));
      }
      if (filePath.length > 0) {
        ops.push({ kind: 'add', filePath, content: contentLines.join('\n') });
      }
      continue;
    }

    if (line.startsWith('*** Delete File:')) {
      const filePath = line.slice('*** Delete File:'.length).trim();
      if (filePath.length > 0) {
        ops.push({ kind: 'delete', filePath });
      }
      i += 1;
      continue;
    }

    if (line.startsWith('*** Update File:')) {
      const filePath = line.slice('*** Update File:'.length).trim();
      i += 1;
      let moveTo: string | undefined;
      const maybeMove = lines[i];
      if (maybeMove !== undefined && maybeMove.startsWith('*** Move to:')) {
        const candidate = maybeMove.slice('*** Move to:'.length).trim();
        if (candidate.length > 0) moveTo = candidate;
        i += 1;
      }

      const hunks: PatchHunk[] = [];
      let currentLines: string[] = [];
      let currentOldStart = 1;
      let currentNewStart = 1;

      const flushHunk = (): void => {
        if (currentLines.length === 0) return;
        let oldLines = 0;
        let newLines = 0;
        for (const hunkLine of currentLines) {
          if (hunkLine.startsWith('-')) {
            oldLines += 1;
          } else if (hunkLine.startsWith('+')) {
            newLines += 1;
          } else {
            oldLines += 1;
            newLines += 1;
          }
        }
        hunks.push({
          oldStart: currentOldStart,
          oldLines,
          newStart: currentNewStart,
          newLines,
          lines: currentLines,
        });
        currentLines = [];
      };

      for (; i < lines.length; i += 1) {
        const cur = lines[i];
        if (cur === undefined) break;
        if (cur === '*** End of File') continue;
        if (cur.startsWith('*** ')) break;
        if (cur.startsWith('@@')) {
          flushHunk();
          const rangeMatch = HUNK_RANGE_RE.exec(cur);
          currentOldStart = rangeMatch?.[1] ? Number.parseInt(rangeMatch[1], 10) : 1;
          currentNewStart = rangeMatch?.[2] ? Number.parseInt(rangeMatch[2], 10) : 1;
          continue;
        }
        if (cur.startsWith(' ') || cur.startsWith('-') || cur.startsWith('+')) {
          currentLines.push(cur);
        }
      }
      flushHunk();

      if (filePath.length > 0) {
        let oldString: string | undefined;
        let newString: string | undefined;
        const singleHunk = hunks.length === 1 ? hunks[0] : undefined;
        if (singleHunk) {
          const oldParts: string[] = [];
          const newParts: string[] = [];
          for (const hLine of singleHunk.lines) {
            if (hLine.startsWith('-')) {
              oldParts.push(hLine.slice(1));
            } else if (hLine.startsWith('+')) {
              newParts.push(hLine.slice(1));
            } else {
              const ctx = hLine.slice(1);
              oldParts.push(ctx);
              newParts.push(ctx);
            }
          }
          oldString = oldParts.join('\n');
          newString = newParts.join('\n');
        }
        ops.push({
          kind: 'update',
          filePath,
          ...(moveTo ? { moveTo } : {}),
          hunks,
          ...(oldString !== undefined ? { oldString } : {}),
          ...(newString !== undefined ? { newString } : {}),
        });
      }
      continue;
    }

    i += 1;
  }

  return ops;
}

function parseCodexToolOutput(rawOutput: unknown, stepKind: StepKind): ParsedToolOutput {
  const rawText = extractResponseContentText(rawOutput);

  // Format 1: JSON-encoded { output, metadata: { exit_code, duration_seconds } }
  const trimmed = rawText.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (isRecord(parsed) && typeof parsed['output'] === 'string') {
        const innerText = parsed['output'];
        const meta = isRecord(parsed['metadata']) ? parsed['metadata'] : {};
        const exitCode = asNumber(meta['exit_code']);
        const durationSec = asNumber(meta['duration_seconds']);
        const isError =
          (exitCode !== undefined && exitCode !== 0) || PATCH_ERROR_RE.test(innerText);
        return {
          text: innerText,
          exitCode,
          durationMs: durationSec !== undefined ? Math.round(durationSec * 1000) : undefined,
          isError,
        };
      }
    } catch {
      // Fall through to plain-text parsing
    }
  }

  // Format 2: Unified exec_command plain-text envelope
  const exitMatch = EXIT_CODE_RE.exec(rawText);
  const exitCode = exitMatch?.[1] !== undefined ? Number.parseInt(exitMatch[1], 10) : undefined;

  const wallMatch = WALL_TIME_RE.exec(rawText);
  const durationMs =
    wallMatch?.[1] !== undefined ? Math.round(Number.parseFloat(wallMatch[1]) * 1000) : undefined;

  let bodyText = rawText;
  const outputMarkerIdx = rawText.indexOf('\nOutput:\n');
  if (outputMarkerIdx !== -1 && (exitMatch !== null || wallMatch !== null)) {
    bodyText = rawText.slice(outputMarkerIdx + '\nOutput:\n'.length);
  }

  const isError =
    (exitCode !== undefined && exitCode !== 0) ||
    ((stepKind === 'file_edit' || stepKind === 'file_write') && PATCH_ERROR_RE.test(bodyText));

  return {
    text: bodyText,
    exitCode: exitCode ?? (stepKind === 'shell' && !isError ? 0 : undefined),
    durationMs,
    isError,
  };
}

function enrichCodexToolStep(step: Step, rawOutput: unknown, resultTimestamp: string | null): void {
  const parsed = parseCodexToolOutput(rawOutput, step.kind);
  step.isError = step.isError || parsed.isError;
  if (parsed.text.length > 0) {
    step.output = parsed.text;
    step.outputBytes = utf8ByteLength(parsed.text);
  } else {
    step.outputBytes = 0;
  }

  if (parsed.exitCode !== undefined) {
    step.exitCode = parsed.exitCode;
  }

  if (step.durationMs === null) {
    step.durationMs = parsed.durationMs ?? computeDurationMs(step.timestamp, resultTimestamp);
  }

  if (step.kind === 'file_read' && !step.isError) {
    const filePath = step.filePath ?? '';
    const lineCount = parsed.text.length === 0 ? 0 : parsed.text.split('\n').length;
    const startLine = step.fileRead?.startLine;
    const numLines = step.fileRead?.numLines ?? lineCount;
    const totalLines = startLine !== undefined && startLine > 1 ? startLine + lineCount : lineCount;
    const fileRead: FileReadPayload = {
      filePath,
      content: parsed.text,
      ...(startLine !== undefined ? { startLine } : {}),
      numLines,
      totalLines,
      isBinary: false,
    };
    step.fileRead = fileRead;
  }
}

/**
 * Pure streaming transformer converting OpenAI Codex CLI {@link JsonlRecord} entries
 * into normalized ReplayLens {@link Step} objects in constant memory.
 */
export async function* parseCodexRecords(
  records: AsyncIterable<JsonlRecord>,
  options: CodexParseOptions = {},
): AsyncGenerator<Step> {
  const limit = options.maxPendingToolCalls ?? 128;
  const maxPending = Number.isSafeInteger(limit) && limit > 0 ? limit : 128;
  const pendingQueue: PendingToolEntry[] = [];
  const pendingById = new Map<string, PendingToolEntry[]>();

  let nextIndex = 0;
  let currentModel: string | undefined;
  let currentCwd: string | undefined;
  let deferredStep: Step | null = null;
  let lastTotalRaw: RawTotalUsage | null = null;
  let pendingUsage: { usage: Usage; model: string | undefined } | null = null;

  let lastUserText: string | null = null;
  let lastAssistantText: string | null = null;
  let lastReasoningText: string | null = null;

  function resetMessageDedup(): void {
    lastUserText = null;
    lastAssistantText = null;
    lastReasoningText = null;
  }

  function assignIndex(step: Step): Step {
    step.index = nextIndex;
    nextIndex += 1;
    return step;
  }

  function shiftPendingEntry(): Step | undefined {
    const entry = pendingQueue.shift();
    if (!entry) return undefined;
    const list = pendingById.get(entry.callId);
    if (list) {
      const idx = list.indexOf(entry);
      if (idx !== -1) list.splice(idx, 1);
      if (list.length === 0) pendingById.delete(entry.callId);
    }
    return assignIndex(entry.step);
  }

  function* flushDeferred(): Generator<Step> {
    if (deferredStep !== null) {
      const step = deferredStep;
      deferredStep = null;
      yield assignIndex(step);
    }
  }

  function* flushResolvedPrefix(): Generator<Step> {
    while (pendingQueue.length > 0 && pendingQueue[0]?.resolved) {
      const step = shiftPendingEntry();
      if (step) yield step;
    }
  }

  function* flushAllPending(): Generator<Step> {
    yield* flushDeferred();
    while (pendingQueue.length > 0) {
      const step = shiftPendingEntry();
      if (step) yield step;
    }
  }

  function* enforcePendingBound(): Generator<Step> {
    while (pendingQueue.length >= maxPending) {
      const step = shiftPendingEntry();
      if (step) yield step;
    }
  }

  function computeCost(usage: Usage, model: string | undefined): number | null {
    return options.calculateCost ? options.calculateCost(usage, model) : null;
  }

  function takePendingUsage(): { usage: Usage; model: string | undefined } | null {
    const current = pendingUsage;
    pendingUsage = null;
    return current;
  }

  function applyPendingUsageIfAny(step: Step): void {
    const claimed = takePendingUsage();
    if (!claimed) return;
    const model = step.model ?? claimed.model ?? currentModel;
    step.usage = claimed.usage;
    step.model = model;
    step.costUsd = computeCost(claimed.usage, model);
  }

  function extractUsageDelta(info: Record<string, unknown>): Usage | null {
    const totalRawObj = isRecord(info['total_token_usage']) ? info['total_token_usage'] : undefined;
    if (totalRawObj) {
      const cur = readRawUsage(totalRawObj);
      const prev = lastTotalRaw;
      lastTotalRaw = cur;
      if (
        prev !== null &&
        cur.input >= prev.input &&
        cur.cached >= prev.cached &&
        cur.output >= prev.output
      ) {
        return toUsage(cur.input - prev.input, cur.cached - prev.cached, cur.output - prev.output);
      }
      return toUsage(cur.input, cur.cached, cur.output);
    }

    const lastRawObj = isRecord(info['last_token_usage']) ? info['last_token_usage'] : undefined;
    if (lastRawObj) {
      const cur = readRawUsage(lastRawObj);
      return toUsage(cur.input, cur.cached, cur.output);
    }

    return null;
  }

  function attachTokenCountUsage(usage: Usage): void {
    const target =
      deferredStep !== null && deferredStep.usage === null
        ? deferredStep
        : pendingQueue.find((e) => e.step.usage === null)?.step;

    if (target) {
      const model = target.model ?? currentModel;
      target.usage = usage;
      target.model = model;
      target.costUsd = computeCost(usage, model);
      return;
    }

    if (pendingUsage === null) {
      pendingUsage = { usage, model: currentModel };
    } else {
      pendingUsage.usage = {
        inputTokens: pendingUsage.usage.inputTokens + usage.inputTokens,
        outputTokens: pendingUsage.usage.outputTokens + usage.outputTokens,
        cacheReadTokens: pendingUsage.usage.cacheReadTokens + usage.cacheReadTokens,
        cacheWriteTokens: pendingUsage.usage.cacheWriteTokens + usage.cacheWriteTokens,
      };
    }
  }

  function* enqueuePendingToolStep(callId: string, step: Step): Generator<Step> {
    yield* enforcePendingBound();
    const entry: PendingToolEntry = { callId, step, resolved: false };
    pendingQueue.push(entry);
    const list = pendingById.get(callId);
    if (list) {
      list.push(entry);
    } else {
      pendingById.set(callId, [entry]);
    }
  }

  function* emitApplyPatchSteps(
    stepIdBase: string,
    callId: string,
    patchText: string,
    rawInput: unknown,
    timestamp: string | null,
    rawObj: unknown,
    byteOffset: number,
  ): Generator<Step> {
    yield* flushDeferred();
    const ops = parseApplyPatch(patchText);

    if (ops.length === 0) {
      const step: Step = {
        id: stepIdBase,
        index: 0,
        kind: 'file_edit',
        timestamp,
        durationMs: null,
        usage: null,
        costUsd: null,
        summary: 'apply_patch',
        isError: false,
        model: currentModel,
        toolName: 'apply_patch',
        toolUseId: callId,
        input: rawInput,
        raw: rawObj,
        byteOffset,
      };
      applyPendingUsageIfAny(step);
      yield* enqueuePendingToolStep(callId, step);
      return;
    }

    for (const [idx, op] of ops.entries()) {
      const stepId = ops.length === 1 ? stepIdBase : `${stepIdBase}#${idx}`;
      const baseStep = {
        id: stepId,
        index: 0,
        timestamp,
        durationMs: null,
        usage: null,
        costUsd: null,
        isError: false,
        model: currentModel,
        toolName: 'apply_patch',
        toolUseId: callId,
        input: rawInput,
        raw: rawObj,
        byteOffset,
      };

      let step: Step;
      if (op.kind === 'add') {
        const resolvedPath = resolveCodexFilePath(op.filePath, currentCwd);
        const fileChange: FileChangePayload = {
          kind: 'write',
          filePath: resolvedPath,
          writeType: 'create',
          originalFile: null,
          content: op.content,
        };
        step = {
          ...baseStep,
          kind: 'file_write',
          summary: `Write ${resolvedPath}`,
          filePath: resolvedPath,
          fileChange,
        };
      } else if (op.kind === 'update') {
        const sourcePath = resolveCodexFilePath(op.filePath, currentCwd);
        const targetPath = op.moveTo ? resolveCodexFilePath(op.moveTo, currentCwd) : sourcePath;
        const fileChange: FileChangePayload = {
          kind: 'edit',
          filePath: targetPath,
          ...(sourcePath !== targetPath ? { renamedFrom: sourcePath } : {}),
          oldString: op.oldString,
          newString: op.newString,
          structuredPatch: op.hunks.length > 0 ? op.hunks : undefined,
        };
        const summary = op.moveTo ? `Edit ${sourcePath} -> ${targetPath}` : `Edit ${targetPath}`;
        step = {
          ...baseStep,
          kind: 'file_edit',
          summary,
          filePath: targetPath,
          fileChange,
        };
      } else {
        const resolvedPath = resolveCodexFilePath(op.filePath, currentCwd);
        step = {
          ...baseStep,
          kind: 'file_edit',
          summary: `Delete ${resolvedPath}`,
          filePath: resolvedPath,
          fileChange: { kind: 'edit', filePath: resolvedPath, deleted: true },
        };
      }

      applyPendingUsageIfAny(step);
      yield* enqueuePendingToolStep(callId, step);
    }
  }

  for await (const rec of records) {
    if (!rec.ok) {
      yield* flushAllPending();
      yield assignIndex({
        id: `malformed-line-${rec.lineNumber}`,
        index: 0,
        kind: 'unknown',
        timestamp: null,
        durationMs: null,
        usage: null,
        costUsd: null,
        summary: `Malformed JSONL line ${rec.lineNumber}: ${truncateText(rec.error, 80)}`,
        isError: true,
        raw: rec.raw,
        byteOffset: rec.byteOffset,
      });
      continue;
    }

    const obj = rec.value;
    if (!isRecord(obj) || typeof obj['type'] !== 'string') {
      yield* flushAllPending();
      yield assignIndex({
        id: `unknown-line-${rec.lineNumber}`,
        index: 0,
        kind: 'unknown',
        timestamp: null,
        durationMs: null,
        usage: null,
        costUsd: null,
        summary: `Unstructured record on line ${rec.lineNumber}`,
        isError: false,
        raw: obj,
        byteOffset: rec.byteOffset,
      });
      continue;
    }

    const recordType = obj['type'];
    const timestamp = asString(obj['timestamp']) ?? null;
    const payload = isRecord(obj['payload']) ? obj['payload'] : undefined;
    const lineId = `line-${rec.lineNumber}`;

    // Codex can write these snapshots between a call and its result. token_count
    // remains the usage source so overlapping snapshots never bill twice.
    if (recordType === 'world_state' && payload && 'state' in payload) continue;
    if (recordType === 'token_usage_record' && isRecord(payload?.['usage'])) continue;

    if (recordType === 'session_meta') {
      if (payload) {
        const meta: Partial<CodexSessionMetadata> = {};
        const sessionId = pickString(payload, 'id', 'session_id');
        if (sessionId) meta.sessionId = sessionId;
        const cwd = asString(payload['cwd']);
        if (cwd) {
          currentCwd = cwd;
          meta.cwd = cwd;
        }
        const cliVersion = asString(payload['cli_version']);
        if (cliVersion) meta.cliVersion = cliVersion;
        const modelProvider = asString(payload['model_provider']);
        if (modelProvider) meta.modelProvider = modelProvider;
        const model = asString(payload['model']);
        if (model) {
          currentModel = model;
          meta.model = model;
        }
        const aiTitle = pickString(payload, 'aiTitle', 'title');
        if (aiTitle) meta.title = aiTitle;
        const git = isRecord(payload['git']) ? payload['git'] : undefined;
        const gitBranch =
          (git ? asString(git['branch']) : undefined) ?? asString(payload['gitBranch']);
        if (gitBranch) meta.gitBranch = gitBranch;

        if (options.onMetadata && Object.keys(meta).length > 0) {
          options.onMetadata(meta);
        }
      }
      continue;
    }

    if (recordType === 'turn_context') {
      if (payload) {
        const meta: Partial<CodexSessionMetadata> = {};
        const model = asString(payload['model']);
        if (model) {
          currentModel = model;
          meta.model = model;
        }
        const cwd = asString(payload['cwd']);
        if (cwd) {
          currentCwd = cwd;
          meta.cwd = cwd;
        }
        if (options.onMetadata && Object.keys(meta).length > 0) {
          options.onMetadata(meta);
        }
      }
      continue;
    }

    if (recordType === 'compacted') {
      yield* flushAllPending();
      const message = payload ? asString(payload['message']) : undefined;
      yield assignIndex({
        id: lineId,
        index: 0,
        kind: 'system',
        timestamp,
        durationMs: null,
        usage: null,
        costUsd: null,
        summary: message ? `Compacted: ${truncateText(message, 96)}` : 'Conversation compacted',
        isError: false,
        text: message,
        raw: obj,
        byteOffset: rec.byteOffset,
      });
      continue;
    }

    if (recordType === 'event_msg' && payload && typeof payload['type'] === 'string') {
      const eventType = payload['type'];

      // Dual writes can repeat within a turn. A new turn can legitimately repeat a prompt.
      if (
        eventType === 'task_started' ||
        eventType === 'turn_started' ||
        eventType === 'task_complete' ||
        eventType === 'turn_complete' ||
        eventType === 'turn_aborted'
      ) {
        resetMessageDedup();
      }

      if (eventType === 'token_count') {
        const info = isRecord(payload['info']) ? payload['info'] : undefined;
        if (info) {
          const delta = extractUsageDelta(info);
          if (delta) attachTokenCountUsage(delta);
        }
        continue;
      }

      if (eventType === 'user_message') {
        const text = asString(payload['message']) ?? '';
        const normalized = text.trim();
        if (normalized.length > 0 && normalized === lastUserText) continue;
        yield* flushAllPending();
        lastUserText = normalized;
        lastAssistantText = null;
        lastReasoningText = null;
        yield assignIndex({
          id: lineId,
          index: 0,
          kind: 'user_message',
          timestamp,
          durationMs: null,
          usage: null,
          costUsd: null,
          summary: normalized.length > 0 ? truncateText(text) : 'User message',
          isError: false,
          text,
          raw: obj,
          byteOffset: rec.byteOffset,
        });
        continue;
      }

      if (eventType === 'agent_message') {
        const text = asString(payload['message']) ?? '';
        const normalized = text.trim();
        if (normalized.length > 0 && normalized === lastAssistantText) continue;
        yield* flushAllPending();
        lastUserText = null;
        lastAssistantText = normalized;
        const step: Step = {
          id: lineId,
          index: 0,
          kind: 'assistant_message',
          timestamp,
          durationMs: null,
          usage: null,
          costUsd: null,
          summary: normalized.length > 0 ? truncateText(text) : 'Assistant message',
          isError: false,
          model: currentModel,
          text,
          raw: obj,
          byteOffset: rec.byteOffset,
        };
        applyPendingUsageIfAny(step);
        deferredStep = step;
        continue;
      }

      if (eventType === 'agent_reasoning') {
        const text = asString(payload['text']) ?? '';
        const normalized = text.trim();
        if (normalized.length > 0 && normalized === lastReasoningText) continue;
        yield* flushAllPending();
        lastUserText = null;
        lastReasoningText = normalized;
        const step: Step = {
          id: lineId,
          index: 0,
          kind: 'thinking',
          timestamp,
          durationMs: null,
          usage: null,
          costUsd: null,
          summary: normalized.length > 0 ? truncateText(text) : 'Thinking',
          isError: false,
          model: currentModel,
          text,
          raw: obj,
          byteOffset: rec.byteOffset,
        };
        applyPendingUsageIfAny(step);
        deferredStep = step;
        continue;
      }

      if (
        eventType === 'turn_aborted' ||
        eventType === 'error' ||
        eventType === 'stream_error' ||
        eventType === 'warning' ||
        eventType === 'context_compacted'
      ) {
        yield* flushAllPending();
        const message =
          pickString(payload, 'message', 'reason') ??
          (eventType === 'context_compacted' ? 'Context compacted' : eventType);
        const summary =
          eventType === 'turn_aborted'
            ? `Turn aborted: ${truncateText(message, 96)}`
            : truncateText(message);
        yield assignIndex({
          id: lineId,
          index: 0,
          kind: 'system',
          timestamp,
          durationMs: null,
          usage: null,
          costUsd: null,
          summary,
          isError:
            eventType === 'error' || eventType === 'stream_error' || eventType === 'turn_aborted',
          text: message,
          raw: obj,
          byteOffset: rec.byteOffset,
        });
        continue;
      }

      if (KNOWN_EVENT_MSG_BOOKKEEPING.has(eventType)) continue;

      yield* flushAllPending();
      yield assignIndex({
        id: lineId,
        index: 0,
        kind: 'unknown',
        timestamp,
        durationMs: null,
        usage: null,
        costUsd: null,
        summary: `Unknown Codex event_msg: ${eventType}`,
        isError: false,
        raw: obj,
        byteOffset: rec.byteOffset,
      });
      continue;
    }

    if (recordType === 'response_item' && payload && typeof payload['type'] === 'string') {
      const itemType = payload['type'];
      const itemId = asString(payload['id']) ?? lineId;

      if (itemType === 'additional_tools' && Array.isArray(payload['tools'])) continue;

      if (itemType === 'message') {
        const role = asString(payload['role']);
        if (role === 'developer' || role === 'system') continue;
        const text = extractResponseContentText(payload['content']);
        const normalized = text.trim();

        if (role === 'user') {
          if (isInjectedBootstrapPrompt(text)) continue;
          if (normalized.length > 0 && normalized === lastUserText) continue;
          yield* flushAllPending();
          lastUserText = normalized;
          lastAssistantText = null;
          lastReasoningText = null;
          yield assignIndex({
            id: itemId,
            index: 0,
            kind: 'user_message',
            timestamp,
            durationMs: null,
            usage: null,
            costUsd: null,
            summary: normalized.length > 0 ? truncateText(text) : 'User message',
            isError: false,
            text,
            raw: obj,
            byteOffset: rec.byteOffset,
          });
          continue;
        }

        if (role === 'assistant') {
          if (normalized.length > 0 && normalized === lastAssistantText) continue;
          yield* flushAllPending();
          lastUserText = null;
          lastAssistantText = normalized;
          const step: Step = {
            id: itemId,
            index: 0,
            kind: 'assistant_message',
            timestamp,
            durationMs: null,
            usage: null,
            costUsd: null,
            summary: normalized.length > 0 ? truncateText(text) : 'Assistant message',
            isError: false,
            model: currentModel,
            messageId: asString(payload['id']),
            text,
            raw: obj,
            byteOffset: rec.byteOffset,
          };
          applyPendingUsageIfAny(step);
          deferredStep = step;
          continue;
        }
      }

      if (itemType === 'reasoning') {
        const text = extractReasoningText(payload);
        const normalized = text.trim();
        if (normalized.length > 0 && normalized === lastReasoningText) continue;
        yield* flushAllPending();
        lastUserText = null;
        lastReasoningText = normalized;
        const hasEncrypted = typeof payload['encrypted_content'] === 'string';
        const step: Step = {
          id: itemId,
          index: 0,
          kind: 'thinking',
          timestamp,
          durationMs: null,
          usage: null,
          costUsd: null,
          summary:
            normalized.length > 0
              ? truncateText(text)
              : hasEncrypted
                ? 'Encrypted reasoning'
                : 'Thinking',
          isError: false,
          model: currentModel,
          text,
          raw: obj,
          byteOffset: rec.byteOffset,
        };
        applyPendingUsageIfAny(step);
        deferredStep = step;
        continue;
      }

      if (itemType === 'function_call') {
        resetMessageDedup();

        const toolName = asString(payload['name']) ?? 'tool';
        const callId = asString(payload['call_id']) ?? `${itemId}-call`;
        const args = parseFunctionArguments(payload['arguments']);

        if (toolName === 'apply_patch') {
          const patchText =
            pickString(args, 'patch', 'input') ?? asString(payload['arguments']) ?? '';
          yield* emitApplyPatchSteps(
            itemId,
            callId,
            patchText,
            args,
            timestamp,
            obj,
            rec.byteOffset,
          );
          continue;
        }

        yield* flushDeferred();
        const kind = classifyCodexTool(toolName);
        const rawFilePath =
          kind === 'file_read' || kind === 'file_edit' || kind === 'file_write'
            ? pickString(args, 'file_path', 'path', 'file', 'target_file')
            : undefined;
        const filePath = rawFilePath ? resolveCodexFilePath(rawFilePath, currentCwd) : undefined;
        const command =
          kind === 'shell' ? extractShellCommand(args['cmd'] ?? args['command']) : undefined;

        let fileChange: FileChangePayload | undefined;
        if (kind === 'file_edit' && filePath) {
          fileChange = {
            kind: 'edit',
            filePath,
            oldString: pickString(args, 'old_string', 'old_str'),
            newString: pickString(args, 'new_string', 'new_str'),
            replaceAll: args['replace_all'] === true,
          };
        } else if (kind === 'file_write' && filePath) {
          fileChange = {
            kind: 'write',
            filePath,
            content: pickString(args, 'content', 'text'),
          };
        }

        let fileRead: FileReadPayload | undefined;
        if (kind === 'file_read' && filePath) {
          const startLine = pickNumber(args, 'start_line', 'offset', 'line');
          const numLines = pickNumber(args, 'limit', 'num_lines');
          fileRead = {
            filePath,
            ...(startLine !== undefined ? { startLine } : {}),
            ...(numLines !== undefined ? { numLines } : {}),
          };
        }

        const step: Step = {
          id: itemId,
          index: 0,
          kind,
          timestamp,
          durationMs: null,
          usage: null,
          costUsd: null,
          summary: buildToolSummary(kind, toolName, args, filePath, command),
          filePath,
          command,
          isError: false,
          model: currentModel,
          toolName,
          toolUseId: callId,
          input: args,
          fileChange,
          fileRead,
          raw: obj,
          byteOffset: rec.byteOffset,
        };
        applyPendingUsageIfAny(step);
        yield* enqueuePendingToolStep(callId, step);
        continue;
      }

      if (itemType === 'custom_tool_call') {
        resetMessageDedup();

        const toolName = asString(payload['name']) ?? 'custom_tool';
        const callId = asString(payload['call_id']) ?? `${itemId}-custom`;
        const rawInput = payload['input'];

        if (toolName === 'apply_patch') {
          yield* emitApplyPatchSteps(
            itemId,
            callId,
            asString(rawInput) ?? '',
            rawInput,
            timestamp,
            obj,
            rec.byteOffset,
          );
          continue;
        }

        yield* flushDeferred();
        const kind = classifyCodexTool(toolName);
        const inputArgs = parseFunctionArguments(rawInput);
        const command =
          kind === 'shell'
            ? extractShellCommand(inputArgs['cmd'] ?? inputArgs['command'] ?? rawInput)
            : undefined;
        const step: Step = {
          id: itemId,
          index: 0,
          kind,
          timestamp,
          durationMs: null,
          usage: null,
          costUsd: null,
          summary: buildToolSummary(kind, toolName, inputArgs, undefined, command),
          command,
          isError: false,
          model: currentModel,
          toolName,
          toolUseId: callId,
          input: rawInput,
          raw: obj,
          byteOffset: rec.byteOffset,
        };
        applyPendingUsageIfAny(step);
        yield* enqueuePendingToolStep(callId, step);
        continue;
      }

      if (itemType === 'local_shell_call') {
        resetMessageDedup();
        yield* flushDeferred();

        const callId = asString(payload['call_id']) ?? `${itemId}-shell`;
        const action = isRecord(payload['action']) ? payload['action'] : {};
        const command = extractShellCommand(action['command']);
        const step: Step = {
          id: itemId,
          index: 0,
          kind: 'shell',
          timestamp,
          durationMs: null,
          usage: null,
          costUsd: null,
          summary: command ? `$ ${truncateText(command, 96)}` : 'Shell command',
          command,
          isError: false,
          model: currentModel,
          toolName: 'local_shell',
          toolUseId: callId,
          input: action,
          raw: obj,
          byteOffset: rec.byteOffset,
        };
        applyPendingUsageIfAny(step);
        yield* enqueuePendingToolStep(callId, step);
        continue;
      }

      if (itemType === 'web_search_call') {
        resetMessageDedup();
        yield* flushAllPending();

        const action = isRecord(payload['action']) ? payload['action'] : {};
        const query = pickString(action, 'query', 'url', 'pattern');
        const step: Step = {
          id: itemId,
          index: 0,
          kind: 'search',
          timestamp,
          durationMs: null,
          usage: null,
          costUsd: null,
          summary: query ? `WebSearch ${truncateText(query, 80)}` : 'WebSearch',
          isError: false,
          model: currentModel,
          toolName: 'web_search',
          input: action,
          raw: obj,
          byteOffset: rec.byteOffset,
        };
        applyPendingUsageIfAny(step);
        deferredStep = step;
        continue;
      }

      if (
        itemType === 'function_call_output' ||
        itemType === 'custom_tool_call_output' ||
        itemType === 'local_shell_call_output'
      ) {
        const callId = asString(payload['call_id']);
        const rawOutput = payload['output'];
        const matchingEntries = callId ? pendingById.get(callId) : undefined;

        if (matchingEntries && matchingEntries.length > 0) {
          for (const entry of matchingEntries) {
            enrichCodexToolStep(entry.step, rawOutput, timestamp);
            entry.step.resultByteOffset = rec.byteOffset;
            entry.resolved = true;
          }
          yield* flushResolvedPrefix();
        } else {
          yield* flushAllPending();
          const parsed = parseCodexToolOutput(rawOutput, 'tool_call');
          yield assignIndex({
            id: itemId,
            index: 0,
            kind: 'tool_call',
            timestamp,
            durationMs: parsed.durationMs ?? null,
            usage: null,
            costUsd: null,
            summary: `Tool result${callId ? ` (${callId})` : ''}`,
            exitCode: parsed.exitCode,
            isError: parsed.isError,
            toolUseId: callId,
            output: parsed.text,
            outputBytes: utf8ByteLength(parsed.text),
            raw: obj,
            byteOffset: rec.byteOffset,
          });
        }
        continue;
      }

      yield* flushAllPending();
      yield assignIndex({
        id: itemId,
        index: 0,
        kind: 'unknown',
        timestamp,
        durationMs: null,
        usage: null,
        costUsd: null,
        summary: `Unknown Codex response_item: ${itemType}`,
        isError: false,
        raw: obj,
        byteOffset: rec.byteOffset,
      });
      continue;
    }

    yield* flushAllPending();
    yield assignIndex({
      id: lineId,
      index: 0,
      kind: 'unknown',
      timestamp,
      durationMs: null,
      usage: null,
      costUsd: null,
      summary: `Unknown Codex record type: ${recordType}`,
      isError: false,
      raw: obj,
      byteOffset: rec.byteOffset,
    });
  }

  yield* flushAllPending();

  const remainingUsage = takePendingUsage();
  if (remainingUsage !== null) {
    const model = remainingUsage.model ?? currentModel;
    yield assignIndex({
      id: 'codex-unattached-usage',
      index: 0,
      kind: 'system',
      timestamp: null,
      durationMs: null,
      usage: remainingUsage.usage,
      costUsd: computeCost(remainingUsage.usage, model),
      summary: 'Token usage summary',
      isError: false,
      model,
      raw: remainingUsage.usage,
    });
  }
}
