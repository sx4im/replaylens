import { calculateStepCost } from '../../pricing/calculator.js';
import type { FileChangePayload, Step, StreamOptions, Usage } from '../../types.js';
import { normalizeFilePath } from '../claude-code/paths.js';
import { parseApplyPatch } from '../codex/parse.js';
import { resolveCodexFilePath } from '../codex/paths.js';

/** Byte ceiling for an OpenCode export, which must be decoded as a single object. */
export const MAX_OPENCODE_EXPORT_BYTES = 128 * 1024 * 1024;

/** Session header shared by direct imports and stdin checks. */
export interface OpenCodeSessionMetadata {
  sessionId: string;
  cwd: string;
  title?: string;
  parentSessionId?: string;
}

/** Optional price table and header callback for an OpenCode import. */
export interface OpenCodeParseOptions extends StreamOptions {
  onMetadata?: (metadata: OpenCodeSessionMetadata) => void;
}

type Fields = Record<string, unknown>;
function record(value: unknown): Fields | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Fields)
    : undefined;
}
function string(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}
function count(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}
function summary(text: string): string {
  const line = text.slice(0, 480).replace(/\s+/g, ' ').trim();
  return line.length > 120 ? line.slice(0, 119) + '…' : line;
}

/** Reject oversized input before JSON decoding. */
export function checkExportSize(bytes: number): void {
  if (bytes > MAX_OPENCODE_EXPORT_BYTES)
    throw new Error('OpenCode session export exceeds 128 MiB.');
}

function envelope(input: unknown) {
  let source = input;
  const invalid =
    'Invalid OpenCode session export. Expected one JSON document with info.id, info.directory and messages.';
  if (typeof input === 'string') {
    checkExportSize(Buffer.byteLength(input));
    try {
      source = JSON.parse(input.replace(/^\uFEFF/, ''));
    } catch {
      // JSON.parse error messages can contain the private input.
      throw new Error(invalid);
    }
  }
  const root = record(source);
  const info = record(root?.info);
  const id = string(info?.id);
  const directory = string(info?.directory);
  const messages: unknown = root?.messages;
  if (!id || !/^ses_[A-Za-z0-9_-]+$/.test(id) || !directory?.trim() || !Array.isArray(messages)) {
    throw new Error(invalid);
  }
  const metadata: OpenCodeSessionMetadata = {
    sessionId: id,
    cwd: normalizeFilePath(directory),
    title: string(info?.title)?.trim() || undefined,
    parentSessionId: string(info?.parentID),
  };
  return { source, metadata, messages: messages as unknown[] };
}

/** Decode one exported session. Reject unrelated or incomplete JSON without quoting it. */
export function decodeOpenCodeExport(text: string): unknown {
  return envelope(text).source;
}

/** Validate an export and retrieve its header without normalizing individual parts. */
export function getOpenCodeMetadata(input: unknown): OpenCodeSessionMetadata {
  return envelope(input).metadata;
}

// OpenCode stores uncached input and non-reasoning output separately.
function usageFrom(value: unknown): Usage | undefined {
  const tokens = record(value);
  const input = count(tokens?.input);
  const output = count(tokens?.output);
  const reasoning = count(tokens?.reasoning ?? 0);
  const cache = record(tokens?.cache);
  const read = count(cache?.read ?? 0);
  const write = count(cache?.write ?? 0);
  if (
    input === undefined ||
    output === undefined ||
    reasoning === undefined ||
    !Number.isSafeInteger(output + reasoning) ||
    read === undefined ||
    write === undefined ||
    (tokens?.cache !== undefined && !cache)
  )
    return;
  return {
    inputTokens: input,
    outputTokens: output + reasoning,
    cacheReadTokens: read,
    cacheWriteTokens: write,
  };
}

function baseStep(id: string, raw: unknown, time: Fields | undefined, created?: number): Step {
  const start = count(time?.start) ?? count(time?.created) ?? created;
  const end = count(time?.end);
  return {
    id,
    index: 0,
    kind: 'unknown',
    raw,
    timestamp: start !== undefined && start <= 8.64e15 ? new Date(start).toISOString() : null,
    durationMs: start !== undefined && end !== undefined && end >= start ? end - start : null,
    summary: 'Unrecognized OpenCode record',
    isError: false,
    usage: null,
    costUsd: null,
  };
}

function patchSteps(step: Step, patch: string, files: unknown, cwd: string): Step[] {
  if (!patch.includes('*** Begin Patch') || !patch.includes('*** End Patch')) return [step];
  const ops = parseApplyPatch(patch);
  if (!ops.length) return [step];
  return ops.map((op, i) => {
    const file = Array.isArray(files) ? record(files[i]) : undefined;
    const source = resolveCodexFilePath(string(file?.filePath) || op.filePath, cwd);
    const move = op.kind === 'update' ? string(file?.movePath) || op.moveTo : undefined;
    const filePath = move ? resolveCodexFilePath(move, cwd) : source;
    let fileChange: FileChangePayload;
    if (op.kind === 'add') {
      // OpenCode terminates nonempty new files with a newline.
      const content = op.content && !op.content.endsWith('\n') ? op.content + '\n' : op.content;
      fileChange = { kind: 'write', filePath, writeType: 'create', originalFile: null, content };
    } else if (op.kind === 'delete') {
      fileChange = { kind: 'edit', filePath, deleted: true };
    } else {
      fileChange = {
        kind: 'edit',
        filePath,
        renamedFrom: move ? source : undefined,
        oldString: op.oldString,
        newString: op.newString,
        structuredPatch: op.hunks,
      };
    }
    // Keep the potentially large input and output only once per call.
    return {
      ...step,
      ...(i > 0
        ? {
            id: step.id + '#' + i,
            raw: file ?? op,
            input: undefined,
            output: undefined,
            outputBytes: undefined,
            durationMs: null,
          }
        : {}),
      filePath,
      fileChange,
      kind: op.kind === 'add' ? 'file_write' : 'file_edit',
      summary: summary((move ? 'move' : op.kind) + ' ' + filePath),
    };
  });
}

function toolSteps(step: Step, part: Fields, cwd: string): Step[] {
  const tool = string(part.tool);
  const state = record(part.state);
  const input = record(state?.input);
  const metadata = record(state?.metadata);
  const status = state?.status;
  const output = string(status === 'error' ? state?.error : state?.output);
  const unfinished = status === 'pending' || status === 'running';
  if (
    !tool ||
    !input ||
    !string(part.callID) ||
    (!unfinished && ((status !== 'completed' && status !== 'error') || output === undefined))
  )
    return [step];

  if (
    status === 'completed' &&
    !string(input.redacted) &&
    ((tool === 'edit' &&
      (typeof input.oldString !== 'string' || typeof input.newString !== 'string')) ||
      (tool === 'write' && typeof input.content !== 'string') ||
      (tool === 'apply_patch' && typeof input.patchText !== 'string'))
  )
    return [step];
  step.kind = 'tool_call';
  step.toolName = tool;
  step.toolUseId = string(part.callID);
  step.input = input;
  const name = tool === 'skill' && string(input.name) ? 'skill ' + String(input.name) : tool;
  step.summary = summary(name + ' · ' + String(status));
  if (unfinished) return [step];
  step.output = output;
  step.outputBytes = Buffer.byteLength(output ?? '');
  step.isError = status === 'error';
  if (string(input.redacted)) return [step];

  if (tool === 'apply_patch' && !step.isError && typeof input.patchText === 'string') {
    return patchSteps(step, input.patchText, metadata?.files, cwd);
  }
  if (tool === 'bash') {
    step.kind = 'shell';
    step.command = string(input.command);
    if (step.command) step.summary = summary('$ ' + step.command);
    const code = metadata?.exit;
    if (typeof code === 'number' && Number.isSafeInteger(code)) step.exitCode = code;
    if (code === null || (step.exitCode ?? 0) !== 0) step.isError = true;
  } else if (tool === 'read' || tool === 'edit' || tool === 'write') {
    const display = record(metadata?.display);
    const path =
      string(display?.path) ??
      string(metadata?.filepath) ??
      string(record(metadata?.filediff)?.file) ??
      string(input.filePath);
    if (!path || display?.type === 'directory') return [step];
    const filePath = resolveCodexFilePath(path, cwd);
    step.filePath = filePath;
    step.summary = summary(tool + ' ' + filePath);
    if (tool === 'read') {
      step.kind = 'file_read';
      const startLine = count(display?.lineStart) ?? count(input.offset) ?? 1;
      const end = count(display?.lineEnd);
      const totalLines = count(display?.totalLines);
      const numLines = end !== undefined ? Math.max(0, end - startLine + 1) : count(input.limit);
      const text = string(display?.text);
      const complete =
        display?.type === 'file' &&
        metadata?.truncated !== true &&
        display.truncated === false &&
        startLine === 1 &&
        totalLines !== undefined &&
        end === totalLines &&
        !text?.includes('... (line truncated to ');
      step.fileRead = {
        filePath,
        startLine,
        numLines,
        totalLines,
        content: complete ? text : undefined,
      };
    } else if (tool === 'write' || input.oldString === '') {
      step.kind = 'file_write';
      const create = tool === 'edit' || metadata?.exists === false;
      step.fileChange = {
        kind: 'write',
        filePath,
        content: string(tool === 'edit' ? input.newString : input.content),
        writeType: create ? 'create' : metadata?.exists === true ? 'update' : undefined,
      };
    } else {
      step.kind = 'file_edit';
      step.fileChange = {
        kind: 'edit',
        filePath,
        oldString: string(input.oldString),
        newString: string(input.newString),
        replaceAll: input.replaceAll === true,
      };
    }
  } else if (['grep', 'glob', 'websearch', 'codesearch'].includes(tool)) {
    step.kind = 'search';
    step.summary = summary(tool + ' ' + (string(input.pattern) ?? string(input.query) ?? ''));
  }
  return [step];
}

/**
 * Normalize a single OpenCode export supplied as text or a decoded value. Invalid
 * envelopes fail closed. Malformed messages and parts survive as unknown steps.
 */
export function* parseOpenCodeExport(
  input: unknown,
  options: OpenCodeParseOptions = {},
): Generator<Step> {
  const { messages, metadata } = envelope(input);
  options.onMetadata?.(metadata);
  let index = 0;
  for (const [messageIndex, message] of messages.entries()) {
    const item = record(message);
    const info = record(item?.info);
    const parts: unknown = item?.parts;
    const role = info?.role;
    const messageId = string(info?.id);
    const created = count(record(info?.time)?.created);
    if (
      !info ||
      !messageId ||
      (role !== 'user' && role !== 'assistant') ||
      !Array.isArray(parts) ||
      (info.sessionID !== undefined && info.sessionID !== metadata.sessionId)
    ) {
      yield {
        ...baseStep('opencode-message-' + messageIndex, message, undefined, created),
        index: index++,
      };
      continue;
    }
    const model = string(info.modelID) ?? string(record(info.model)?.modelID);
    const cwd = string(record(info.path)?.cwd) ?? metadata.cwd;
    const rows: Step[] = [];
    let chargedThrough = 0;
    function charge(usage: Usage, fallback: Step): void {
      // A finish describes one model request. Prefer its first tool for waste attribution.
      const group = rows.slice(chargedThrough);
      const row = group.find((s) => s.toolName) ?? group[0] ?? fallback;
      if (group.length === 0) {
        row.kind = 'system';
        row.summary = 'Token usage';
        rows.push(row);
      }
      row.usage = usage;
      row.model = model;
      row.costUsd = calculateStepCost(usage, model, options.pricingTable);
      if (chargedThrough > 0) row.messageId = messageId + '#' + fallback.id;
      chargedThrough = rows.length;
    }
    for (const [partIndex, raw] of (parts as unknown[]).entries()) {
      const part = record(raw);
      const id = string(part?.id);
      const time = record(part?.type === 'tool' ? record(part.state)?.time : part?.time);
      const step = baseStep(id || messageId + '#' + partIndex, raw, time, created);
      step.model = model;
      step.messageId = messageId;
      if (
        !part ||
        !id ||
        (part.messageID !== undefined && part.messageID !== messageId) ||
        (part.sessionID !== undefined && part.sessionID !== metadata.sessionId)
      ) {
        rows.push(step);
        continue;
      }
      if (
        part.type === 'step-start' &&
        role === 'assistant' &&
        (part.snapshot === undefined || typeof part.snapshot === 'string')
      )
        continue;
      if (part.type === 'step-finish' && role === 'assistant') {
        const usage = usageFrom(part.tokens);
        if (usage) {
          charge(usage, step);
          continue;
        }
      }
      if (
        (part.type === 'text' || (part.type === 'reasoning' && role === 'assistant')) &&
        typeof part.text === 'string'
      ) {
        step.kind =
          part.type === 'reasoning'
            ? 'thinking'
            : role === 'user'
              ? 'user_message'
              : 'assistant_message';
        step.text = part.text;
        step.summary = summary(part.text) || step.kind;
      } else if (part.type === 'tool' && role === 'assistant') {
        for (const tool of toolSteps(step, part, cwd)) rows.push(tool);
        continue;
      } else if (
        (part.type === 'compaction' && typeof part.auto === 'boolean') ||
        (part.type === 'retry' && count(part.attempt) !== undefined) ||
        (part.type === 'snapshot' && typeof part.snapshot === 'string') ||
        (part.type === 'patch' && Array.isArray(part.files))
      ) {
        step.kind = 'system';
        step.isError = part.type === 'retry';
        step.summary = 'OpenCode ' + part.type;
      }
      rows.push(step);
    }
    if (role === 'assistant') {
      const extra = baseStep(messageId, info, undefined, created);
      if (info.error) {
        rows.push({
          ...extra,
          kind: 'system',
          isError: true,
          summary: summary(string(record(record(info.error)?.data)?.message) ?? 'Assistant error'),
        });
      }
      const usage = chargedThrough === 0 ? usageFrom(info.tokens) : undefined;
      if (usage) charge(usage, extra);
    }
    for (const row of rows) {
      row.index = index++;
      yield row;
    }
  }
}
