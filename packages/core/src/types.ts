/**
 * Normalized data model for ReplayLens sessions, steps, diffs, and adapters.
 * Finalized per docs/adr/0001-data-model.md from observed Claude Code logs.
 */

/** Normalized category for a single timeline step. */
export type StepKind =
  | 'user_message'
  | 'assistant_message'
  | 'thinking'
  | 'file_read'
  | 'file_edit'
  | 'file_write'
  | 'shell'
  | 'tool_call'
  | 'search'
  | 'system'
  | 'unknown';

/** Token usage counters reported for an LLM API response. */
export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

/** Single unified-diff hunk as emitted by Claude Code Edit/Write toolUseResult. */
export interface PatchHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[];
}

/** Structured file mutation metadata extracted from file_edit / file_write steps. */
export interface FileChangePayload {
  kind: 'edit' | 'write';
  filePath: string;
  /** Source path when an edit moves a file to `filePath`. */
  renamedFrom?: string;
  /** True when the recorded edit removes the file entirely. */
  deleted?: boolean;
  writeType?: 'create' | 'update';
  oldString?: string;
  newString?: string;
  replaceAll?: boolean;
  originalFile?: string | null;
  content?: string;
  structuredPatch?: PatchHunk[];
  userModified?: boolean;
}

/** Structured file read metadata extracted from file_read steps. */
export interface FileReadPayload {
  filePath: string;
  content?: string;
  startLine?: number;
  numLines?: number;
  totalLines?: number;
  isBinary?: boolean;
  originalSize?: number;
}

/** Single normalized timeline step within an agent session. */
export interface Step {
  id: string;
  index: number;
  kind: StepKind;
  timestamp: string | null;
  durationMs: number | null;
  usage: Usage | null;
  costUsd: number | null;
  summary: string;
  filePath?: string;
  command?: string;
  exitCode?: number | null;
  isError: boolean;
  raw: unknown;
  model?: string;
  messageId?: string;
  toolName?: string;
  toolUseId?: string;
  isSidechain?: boolean;
  agentId?: string;
  text?: string;
  input?: unknown;
  output?: string;
  outputBytes?: number;
  fileChange?: FileChangePayload;
  fileRead?: FileReadPayload;
  byteOffset?: number;
  resultByteOffset?: number;
}

/** Per-model usage and cost breakdown for a session. */
export interface ModelUsageSummary {
  model: string;
  usage: Usage;
  costUsd: number | null;
  stepCount: number;
}

/** Aggregated totals across all steps in a session. */
export interface SessionTotals {
  steps: number;
  usage: Usage;
  costUsd: number | null;
  hasUnknownModelCost: boolean;
  unknownSteps: number;
}

/** High-level metadata and totals for a discovered session. */
export interface Session {
  id: string;
  adapter: string;
  projectPath: string;
  projectName: string;
  title?: string;
  gitBranch?: string;
  claudeVersion?: string;
  startedAt: string | null;
  endedAt: string | null;
  durationMs: number | null;
  totals: SessionTotals;
  models?: ModelUsageSummary[];
}

/** Lightweight handle to an on-disk session file discovered by an adapter. */
export interface SessionRef {
  id: string;
  adapter: string;
  sourcePath: string;
  projectPath: string;
  projectName: string;
  fileSizeBytes: number;
  mtimeMs: number;
  isSidechain?: boolean;
  parentSessionId?: string;
}

/** USD rates for each type of token, per million tokens. */
interface TokenRates {
  inputPerMillion: number;
  outputPerMillion: number;
  cacheReadPerMillion: number;
  cacheWritePerMillion: number;
}

/** Standard rates, with an optional second tier for long requests. */
export interface ModelPricing extends TokenRates {
  /** Use these rates for the whole request above this many input tokens, including cache. */
  longContext?: TokenRates & { aboveInputTokens: number };
}

/** User-editable pricing configuration table mapping model identifiers to rates. */
export interface PricingTable {
  currency: 'USD';
  updatedAt?: string;
  models: Record<string, ModelPricing>;
}

/** Options passed to {@link AgentAdapter.discover}. */
export interface DiscoverOptions {
  /** Override the default session directory. */
  dir?: string;
  /** Include subagent sidechain transcripts if present. Defaults to false. */
  includeSidechains?: boolean;
}

/** Options passed to {@link AgentAdapter.stream}. */
export interface StreamOptions {
  /** Optional pricing table used to compute per-step estimated costUsd. */
  pricingTable?: PricingTable;
}

/**
 * Pluggable interface implemented by each coding-agent log adapter.
 */
export interface AgentAdapter {
  /** Unique lowercase adapter identifier (e.g., `'claude-code'`). */
  readonly id: string;
  /** Human-readable display name (e.g., `'Claude Code'`). */
  readonly name: string;
  /** Discover available sessions without modifying source logs. */
  discover(opts?: DiscoverOptions): AsyncIterable<SessionRef>;
  /** Stream normalized steps from a discovered session in constant memory. */
  stream(ref: SessionRef, opts?: StreamOptions): AsyncIterable<Step>;
}

/** Creates an empty {@link Usage} object initialized to zeros. */
export function emptyUsage(): Usage {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  };
}
