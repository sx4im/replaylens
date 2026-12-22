import type { JsonlRecord } from '../../jsonl/reader.js';
import type {
  FileChangePayload,
  FileReadPayload,
  PatchHunk,
  Step,
  StepKind,
  Usage,
} from '../../types.js';

/** Session-level metadata observed from non-step records during streaming. */
export interface ParsedSessionMetadata {
  title?: string;
  cwd?: string;
  gitBranch?: string;
  claudeVersion?: string;
  sessionId?: string;
}

/** Optional configuration for {@link parseClaudeCodeRecords}. */
export interface ClaudeCodeParseOptions {
  /** Maximum pending tool calls. Invalid or missing limits default to 128. */
  maxPendingToolCalls?: number;
  /** Optional callback to compute USD cost for a billable step. */
  calculateCost?: (usage: Usage, model: string | undefined) => number | null;
  /** Optional callback invoked when session metadata is observed. */
  onMetadata?: (meta: Partial<ParsedSessionMetadata>) => void;
}

const KNOWN_BOOKKEEPING_TYPES = new Set<string>([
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
]);

const MAX_SEEN_MESSAGE_IDS = 4096;
const EXIT_CODE_RE = /Exit code (\d+)/;

function utf8ByteLength(text: string): number {
  if (typeof Buffer !== 'undefined') {
    return Buffer.byteLength(text, 'utf8');
  }
  let bytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      // Surrogate pair encodes as 4 UTF-8 bytes
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

interface PendingToolEntry {
  toolUseId: string;
  step: Step;
  resolved: boolean;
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

function asBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

function truncateText(text: string, maxLen = 120): string {
  const head = text.length > maxLen * 4 ? text.slice(0, maxLen * 4) : text;
  const singleLine = head.replace(/\s+/g, ' ').trim();
  if (singleLine.length <= maxLen) {
    return singleLine;
  }
  return `${singleLine.slice(0, maxLen - 1)}…`;
}

function parseUsage(rawUsage: unknown): Usage | null {
  if (!isRecord(rawUsage)) {
    return null;
  }
  const inputTokens = asNumber(rawUsage['input_tokens']) ?? 0;
  const outputTokens = asNumber(rawUsage['output_tokens']) ?? 0;
  const cacheReadTokens = asNumber(rawUsage['cache_read_input_tokens']) ?? 0;
  const cacheWriteTokens = asNumber(rawUsage['cache_creation_input_tokens']) ?? 0;
  return { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens };
}

function classifyTool(toolName: string): StepKind {
  switch (toolName) {
    case 'Read':
      return 'file_read';
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return 'file_edit';
    case 'Write':
      return 'file_write';
    case 'Bash':
      return 'shell';
    case 'Grep':
    case 'Glob':
    case 'WebSearch':
    case 'ToolSearch':
      return 'search';
    default: {
      const lower = toolName.toLowerCase();
      if (lower.includes('search') || lower.includes('find_')) {
        return 'search';
      }
      return 'tool_call';
    }
  }
}

function extractTextFromContent(content: unknown): string {
  if (typeof content === 'string') {
    return content;
  }
  if (!Array.isArray(content)) {
    return '';
  }
  const parts: string[] = [];
  for (const block of content) {
    if (typeof block === 'string') {
      parts.push(block);
    } else if (isRecord(block)) {
      const text = asString(block['text']);
      if (text !== undefined) {
        parts.push(text);
      } else if (block['type'] === 'image') {
        parts.push('[image]');
      }
    }
  }
  return parts.join('\n');
}

function parsePatchHunks(rawPatch: unknown): PatchHunk[] | undefined {
  if (!Array.isArray(rawPatch)) {
    return undefined;
  }
  const hunks: PatchHunk[] = [];
  for (const item of rawPatch) {
    if (!isRecord(item)) continue;
    const oldStart = asNumber(item['oldStart']);
    const oldLines = asNumber(item['oldLines']);
    const newStart = asNumber(item['newStart']);
    const newLines = asNumber(item['newLines']);
    const linesRaw = item['lines'];
    if (
      oldStart !== undefined &&
      oldLines !== undefined &&
      newStart !== undefined &&
      newLines !== undefined &&
      Array.isArray(linesRaw)
    ) {
      const lines = linesRaw.filter((l): l is string => typeof l === 'string');
      hunks.push({ oldStart, oldLines, newStart, newLines, lines });
    }
  }
  return hunks;
}

function parseExitCode(
  kind: StepKind,
  isError: boolean,
  outputText: string,
  toolUseResult: unknown,
): number | null | undefined {
  if (kind !== 'shell' && !EXIT_CODE_RE.test(outputText)) {
    return undefined;
  }
  const match = EXIT_CODE_RE.exec(outputText);
  if (match?.[1] !== undefined) {
    const parsed = Number.parseInt(match[1], 10);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  if (kind === 'shell') {
    if (isError) {
      return null;
    }
    if (isRecord(toolUseResult)) {
      if (toolUseResult['interrupted'] === true || toolUseResult['timedOutAfterMs'] !== undefined) {
        return null;
      }
    }
    return 0;
  }
  return undefined;
}

function computeDurationMs(startIso: string | null, endIso: string | null): number | null {
  if (!startIso || !endIso) {
    return null;
  }
  const start = Date.parse(startIso);
  const end = Date.parse(endIso);
  if (Number.isNaN(start) || Number.isNaN(end)) {
    return null;
  }
  return Math.max(0, end - start);
}

function buildToolSummary(
  kind: StepKind,
  toolName: string,
  input: Record<string, unknown>,
): string {
  const filePath = asString(input['file_path']) ?? asString(input['path']);
  if (kind === 'file_read') {
    return filePath ? `Read ${filePath}` : 'Read file';
  }
  if (kind === 'file_edit') {
    return filePath ? `Edit ${filePath}` : `${toolName} file`;
  }
  if (kind === 'file_write') {
    return filePath ? `Write ${filePath}` : 'Write file';
  }
  if (kind === 'shell') {
    const cmd = asString(input['command']);
    return cmd ? `$ ${truncateText(cmd, 96)}` : 'Shell command';
  }
  if (kind === 'search') {
    const query = asString(input['pattern']) ?? asString(input['query']);
    return query ? `${toolName} ${truncateText(query, 80)}` : toolName;
  }
  const desc = asString(input['description']) ?? asString(input['skill']);
  return desc ? `${toolName}: ${truncateText(desc, 80)}` : toolName;
}

function enrichStepWithToolResult(
  step: Step,
  toolResultBlock: Record<string, unknown>,
  toolUseResult: unknown,
  resultTimestamp: string | null,
): void {
  const isError = toolResultBlock['is_error'] === true;
  const rawContent = toolResultBlock['content'];
  let outputText = extractTextFromContent(rawContent);

  if (outputText.length === 0 && isRecord(toolUseResult)) {
    const stdout = asString(toolUseResult['stdout']) ?? '';
    const stderr = asString(toolUseResult['stderr']) ?? '';
    outputText = [stdout, stderr].filter((p) => p.length > 0).join('\n');
  }

  step.isError = step.isError || isError;
  if (outputText.length > 0) {
    step.output = outputText;
    step.outputBytes = utf8ByteLength(outputText);
  } else {
    step.outputBytes = 0;
  }

  const exitCode = parseExitCode(step.kind, step.isError, outputText, toolUseResult);
  if (exitCode !== undefined) {
    step.exitCode = exitCode;
  }

  if (step.durationMs === null) {
    step.durationMs = computeDurationMs(step.timestamp, resultTimestamp);
  }

  // Enrich fileRead payload
  if (step.kind === 'file_read' && isRecord(toolUseResult)) {
    const fileObj = toolUseResult['file'];
    if (isRecord(fileObj)) {
      const isBinary = toolUseResult['type'] === 'image' || typeof fileObj['base64'] === 'string';
      const fileRead: FileReadPayload = {
        filePath: asString(fileObj['filePath']) ?? step.filePath ?? '',
        content: asString(fileObj['content']),
        startLine: asNumber(fileObj['startLine']),
        numLines: asNumber(fileObj['numLines']),
        totalLines: asNumber(fileObj['totalLines']),
        isBinary,
        originalSize: asNumber(fileObj['originalSize']),
      };
      step.fileRead = fileRead;
      if (fileRead.content !== undefined) {
        step.outputBytes = Math.max(step.outputBytes ?? 0, utf8ByteLength(fileRead.content));
      }
    }
  }

  // Enrich fileChange payload for Edit / Write
  if ((step.kind === 'file_edit' || step.kind === 'file_write') && isRecord(toolUseResult)) {
    const inputObj = isRecord(step.input) ? step.input : {};
    const filePath =
      asString(toolUseResult['filePath']) ?? asString(inputObj['file_path']) ?? step.filePath ?? '';

    if (step.kind === 'file_edit') {
      const originalFileRaw = toolUseResult['originalFile'];
      const change: FileChangePayload = {
        kind: 'edit',
        filePath,
        oldString: asString(toolUseResult['oldString']) ?? asString(inputObj['old_string']),
        newString: asString(toolUseResult['newString']) ?? asString(inputObj['new_string']),
        replaceAll:
          asBoolean(toolUseResult['replaceAll']) ?? asBoolean(inputObj['replace_all']) ?? false,
        originalFile:
          typeof originalFileRaw === 'string' || originalFileRaw === null
            ? originalFileRaw
            : undefined,
        structuredPatch: parsePatchHunks(toolUseResult['structuredPatch']),
        userModified: asBoolean(toolUseResult['userModified']),
      };
      step.fileChange = change;
    } else {
      const originalFileRaw = toolUseResult['originalFile'];
      const writeTypeRaw = asString(toolUseResult['type']);
      const writeType =
        writeTypeRaw === 'create' || writeTypeRaw === 'update' ? writeTypeRaw : undefined;
      const change: FileChangePayload = {
        kind: 'write',
        filePath,
        writeType,
        content: asString(toolUseResult['content']) ?? asString(inputObj['content']),
        originalFile:
          typeof originalFileRaw === 'string' || originalFileRaw === null
            ? originalFileRaw
            : undefined,
        structuredPatch: parsePatchHunks(toolUseResult['structuredPatch']),
        userModified: asBoolean(toolUseResult['userModified']),
      };
      step.fileChange = change;
    }
  }
}

/**
 * Pure streaming transformer converting Claude Code {@link JsonlRecord} entries
 * into normalized {@link Step} objects in constant memory.
 */
export async function* parseClaudeCodeRecords(
  records: AsyncIterable<JsonlRecord>,
  options: ClaudeCodeParseOptions = {},
): AsyncGenerator<Step> {
  const limit = options.maxPendingToolCalls ?? 128;
  const maxPending = Number.isSafeInteger(limit) && limit > 0 ? limit : 128;
  const seenMessageIds = new Set<string>();
  const pendingQueue: PendingToolEntry[] = [];
  const pendingById = new Map<string, PendingToolEntry>();

  let nextIndex = 0;

  function assignIndex(step: Step): Step {
    step.index = nextIndex;
    nextIndex += 1;
    return step;
  }

  function* flushResolvedPrefix(): Generator<Step> {
    while (pendingQueue.length > 0 && pendingQueue[0]?.resolved) {
      const entry = pendingQueue.shift();
      if (entry) {
        pendingById.delete(entry.toolUseId);
        yield assignIndex(entry.step);
      }
    }
  }

  function* flushAllPending(): Generator<Step> {
    while (pendingQueue.length > 0) {
      const entry = pendingQueue.shift();
      if (entry) {
        pendingById.delete(entry.toolUseId);
        yield assignIndex(entry.step);
      }
    }
  }

  function* enforcePendingBound(): Generator<Step> {
    while (pendingQueue.length >= maxPending) {
      const entry = pendingQueue.shift();
      if (entry) {
        pendingById.delete(entry.toolUseId);
        yield assignIndex(entry.step);
      }
    }
  }

  function claimUsage(
    messageId: string | undefined,
    rawUsage: unknown,
    model: string | undefined,
  ): { usage: Usage | null; costUsd: number | null } {
    const parsed = parseUsage(rawUsage);
    if (!parsed) {
      return { usage: null, costUsd: null };
    }
    if (messageId !== undefined) {
      if (seenMessageIds.has(messageId)) {
        return { usage: null, costUsd: null };
      }
      seenMessageIds.add(messageId);
      if (seenMessageIds.size > MAX_SEEN_MESSAGE_IDS) {
        const oldest = seenMessageIds.values().next().value;
        if (oldest !== undefined) {
          seenMessageIds.delete(oldest);
        }
      }
    }
    const costUsd = options.calculateCost ? options.calculateCost(parsed, model) : null;
    return { usage: parsed, costUsd };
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

    const eventType = obj['type'];

    // Harvest session metadata whenever observed
    if (options.onMetadata) {
      const meta: Partial<ParsedSessionMetadata> = {};
      if (eventType === 'ai-title') {
        const aiTitle = asString(obj['aiTitle']);
        if (aiTitle) meta.title = aiTitle;
      }
      const cwd = asString(obj['cwd']);
      if (cwd) meta.cwd = cwd;
      const gitBranch = asString(obj['gitBranch']);
      if (gitBranch) meta.gitBranch = gitBranch;
      const version = asString(obj['version']);
      if (version) meta.claudeVersion = version;
      const sessionId = asString(obj['sessionId']);
      if (sessionId) meta.sessionId = sessionId;
      if (Object.keys(meta).length > 0) {
        options.onMetadata(meta);
      }
    }

    if (KNOWN_BOOKKEEPING_TYPES.has(eventType)) {
      continue;
    }

    const uuid = asString(obj['uuid']) ?? `line-${rec.lineNumber}`;
    const timestamp = asString(obj['timestamp']) ?? null;
    const isSidechain = asBoolean(obj['isSidechain']);
    const agentId = asString(obj['agentId']);

    if (eventType === 'system') {
      const subtype = asString(obj['subtype']) ?? 'unknown';
      if (subtype === 'turn_duration') {
        continue;
      }
      if (subtype === 'stop_hook_summary') {
        const hookErrors = Array.isArray(obj['hookErrors']) ? obj['hookErrors'] : [];
        const prevented = obj['preventedContinuation'] === true;
        if (!prevented && hookErrors.length === 0) {
          continue;
        }
      }
      yield* flushAllPending();
      const content = asString(obj['content']);
      const isApiError = subtype === 'api_error';
      const summary =
        content !== undefined && content.length > 0
          ? truncateText(content)
          : isApiError
            ? `API error (attempt ${asNumber(obj['retryAttempt']) ?? 1}/${asNumber(obj['maxRetries']) ?? '?'})`
            : `System event: ${subtype}`;
      yield assignIndex({
        id: uuid,
        index: 0,
        kind: 'system',
        timestamp,
        durationMs: asNumber(obj['durationMs']) ?? null,
        usage: null,
        costUsd: null,
        summary,
        isError: isApiError || obj['level'] === 'error',
        isSidechain,
        agentId,
        text: content,
        raw: obj,
        byteOffset: rec.byteOffset,
      });
      continue;
    }

    if (eventType === 'assistant') {
      const message = isRecord(obj['message']) ? obj['message'] : undefined;
      const messageId = asString(message?.['id']) || undefined;
      const model = message ? asString(message['model']) : undefined;
      let rawUsage = message?.['usage'];
      const content = message ? message['content'] : undefined;
      const isApiErrorMsg = obj['isApiErrorMessage'] === true;
      const thinkingDurationMs = asNumber(obj['thinkingDurationMs']) ?? null;

      if (typeof content === 'string') {
        yield* flushAllPending();
        const { usage, costUsd } = claimUsage(messageId, rawUsage, model);
        yield assignIndex({
          id: uuid,
          index: 0,
          kind: 'assistant_message',
          timestamp,
          durationMs: null,
          usage,
          costUsd,
          summary: truncateText(content) || 'Assistant message',
          isError: isApiErrorMsg,
          model,
          messageId,
          isSidechain,
          agentId,
          text: content,
          raw: obj,
          byteOffset: rec.byteOffset,
        });
        continue;
      }

      if (!Array.isArray(content) || content.length === 0) {
        continue;
      }

      for (let blockIdx = 0; blockIdx < content.length; blockIdx += 1) {
        const block = content[blockIdx];
        if (!isRecord(block)) continue;
        const blockType = asString(block['type']);
        if (blockType !== 'thinking' && blockType !== 'text' && blockType !== 'tool_use') continue;
        const stepId = content.length === 1 ? uuid : `${uuid}#${blockIdx}`;
        // The record owns one usage total even when it has no cross-record message ID.
        const { usage, costUsd } = claimUsage(messageId, rawUsage, model);
        rawUsage = undefined;

        if (blockType === 'thinking') {
          yield* flushAllPending();
          const thinkingText = asString(block['thinking']) ?? '';
          yield assignIndex({
            id: stepId,
            index: 0,
            kind: 'thinking',
            timestamp,
            durationMs: thinkingDurationMs,
            usage,
            costUsd,
            summary: thinkingText.length > 0 ? truncateText(thinkingText) : 'Thinking',
            isError: false,
            model,
            messageId,
            isSidechain,
            agentId,
            text: thinkingText,
            raw: obj,
            byteOffset: rec.byteOffset,
          });
        } else if (blockType === 'text') {
          yield* flushAllPending();
          const text = asString(block['text']) ?? '';
          yield assignIndex({
            id: stepId,
            index: 0,
            kind: 'assistant_message',
            timestamp,
            durationMs: null,
            usage,
            costUsd,
            summary: text.length > 0 ? truncateText(text) : 'Assistant message',
            isError: isApiErrorMsg,
            model,
            messageId,
            isSidechain,
            agentId,
            text,
            raw: obj,
            byteOffset: rec.byteOffset,
          });
        } else {
          const toolName = asString(block['name']) ?? 'tool';
          const toolUseId = asString(block['id']) ?? `${stepId}-tool`;
          const inputObj = isRecord(block['input']) ? block['input'] : {};
          const kind = classifyTool(toolName);

          const filePath =
            kind === 'file_read' || kind === 'file_edit' || kind === 'file_write'
              ? (asString(inputObj['file_path']) ?? asString(inputObj['path']))
              : undefined;
          const command = kind === 'shell' ? asString(inputObj['command']) : undefined;

          // Seed preliminary fileChange from tool_use input so even unresolved or
          // toolUseResult-less edits preserve their recorded parameters.
          let fileChange: FileChangePayload | undefined;
          if (kind === 'file_edit' && filePath) {
            fileChange = {
              kind: 'edit',
              filePath,
              oldString: asString(inputObj['old_string']),
              newString: asString(inputObj['new_string']),
              replaceAll: asBoolean(inputObj['replace_all']) ?? false,
            };
          } else if (kind === 'file_write' && filePath) {
            fileChange = {
              kind: 'write',
              filePath,
              content: asString(inputObj['content']),
            };
          }

          const step: Step = {
            id: stepId,
            index: 0,
            kind,
            timestamp,
            durationMs: null,
            usage,
            costUsd,
            summary: buildToolSummary(kind, toolName, inputObj),
            filePath,
            command,
            isError: false,
            model,
            messageId,
            toolName,
            toolUseId,
            isSidechain,
            agentId,
            input: block['input'],
            fileChange,
            raw: obj,
            byteOffset: rec.byteOffset,
          };

          yield* enforcePendingBound();
          const entry: PendingToolEntry = { toolUseId, step, resolved: false };
          pendingQueue.push(entry);
          pendingById.set(toolUseId, entry);
        }
      }
      continue;
    }

    if (eventType === 'user') {
      const message = isRecord(obj['message']) ? obj['message'] : undefined;
      const content = message ? message['content'] : undefined;

      if (obj['isCompactSummary'] === true) {
        yield* flushAllPending();
        const text = extractTextFromContent(content);
        yield assignIndex({
          id: uuid,
          index: 0,
          kind: 'system',
          timestamp,
          durationMs: null,
          usage: null,
          costUsd: null,
          summary: `Compact summary: ${truncateText(text, 96)}`,
          isError: false,
          isSidechain,
          agentId,
          text,
          raw: obj,
          byteOffset: rec.byteOffset,
        });
        continue;
      }

      // Check for tool_result blocks first (pairs with pending assistant tool_use)
      if (Array.isArray(content)) {
        const toolResults = content.filter(
          (b): b is Record<string, unknown> => isRecord(b) && b['type'] === 'tool_result',
        );
        if (toolResults.length > 0) {
          const toolUseResult = obj['toolUseResult'];
          for (let i = 0; i < toolResults.length; i += 1) {
            const tr = toolResults[i];
            if (!tr) continue;
            const toolUseId = asString(tr['tool_use_id']);
            const pending = toolUseId ? pendingById.get(toolUseId) : undefined;
            if (pending) {
              enrichStepWithToolResult(pending.step, tr, toolUseResult, timestamp);
              pending.step.resultByteOffset = rec.byteOffset;
              pending.resolved = true;
              yield* flushResolvedPrefix();
            } else {
              // Orphaned tool_result degrades cleanly to a standalone tool_call step
              yield* flushAllPending();
              const isError = tr['is_error'] === true;
              const output = extractTextFromContent(tr['content']);
              const exitCode = parseExitCode('tool_call', isError, output, toolUseResult);
              yield assignIndex({
                id: toolResults.length === 1 ? uuid : `${uuid}#tr-${i}`,
                index: 0,
                kind: 'tool_call',
                timestamp,
                durationMs: null,
                usage: null,
                costUsd: null,
                summary: `Tool result${toolUseId ? ` (${toolUseId})` : ''}`,
                exitCode,
                isError,
                toolUseId,
                isSidechain,
                agentId,
                output,
                outputBytes: utf8ByteLength(output),
                raw: obj,
                byteOffset: rec.byteOffset,
              });
            }
          }
          continue;
        }
      }

      if (obj['isMeta'] === true) {
        continue;
      }

      yield* flushAllPending();
      const promptText = extractTextFromContent(content);
      yield assignIndex({
        id: uuid,
        index: 0,
        kind: 'user_message',
        timestamp,
        durationMs: null,
        usage: null,
        costUsd: null,
        summary: promptText.length > 0 ? truncateText(promptText) : 'User message',
        isError: false,
        isSidechain,
        agentId,
        text: promptText,
        raw: obj,
        byteOffset: rec.byteOffset,
      });
      continue;
    }

    // Unrecognized top-level event type: degrade to unknown with raw preserved
    yield* flushAllPending();
    yield assignIndex({
      id: uuid,
      index: 0,
      kind: 'unknown',
      timestamp,
      durationMs: null,
      usage: null,
      costUsd: null,
      summary: `Unknown event type: ${eventType}`,
      isError: false,
      isSidechain,
      agentId,
      raw: obj,
      byteOffset: rec.byteOffset,
    });
  }

  // Flush any remaining unresolved tool_use steps at EOF
  yield* flushAllPending();
}
