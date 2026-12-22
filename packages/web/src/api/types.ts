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

export type FindingSeverity = 'info' | 'warning' | 'high';

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface ModelUsageSummary {
  model: string;
  usage: Usage;
  costUsd: number | null;
  stepCount: number;
}

export interface SessionTotals {
  steps: number;
  usage: Usage;
  costUsd: number | null;
  hasUnknownModelCost: boolean;
  unknownSteps: number;
}

export interface SessionSummary {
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

export interface SessionListItem extends SessionSummary {
  fileSizeBytes: number;
  mtimeMs: number;
  findingCount: number;
  wastedCostUsd: number | null;
  isSidechain?: boolean;
  parentSessionId?: string;
}

export interface StepSummaryItem {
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
  model?: string;
  messageId?: string;
  toolName?: string;
  toolUseId?: string;
  outputBytes?: number;
  findingSeverity?: FindingSeverity;
}

export interface PatchHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: string[];
}

export interface StepDetail extends StepSummaryItem {
  text?: string;
  input?: unknown;
  output?: string;
  raw: unknown;
  resultRaw?: unknown;
  fileChange?: {
    kind: 'edit' | 'write';
    filePath: string;
    deleted?: boolean;
    renamedFrom?: string;
    writeType?: 'create' | 'update';
    oldString?: string;
    newString?: string;
    replaceAll?: boolean;
    originalFile?: string | null;
    content?: string;
    structuredPatch?: PatchHunk[];
  };
  fileRead?: {
    filePath: string;
    content?: string;
    startLine?: number;
    numLines?: number;
    totalLines?: number;
    isBinary?: boolean;
    originalSize?: number;
  };
}

export interface SessionDetailResponse {
  session: SessionSummary;
  files: string[];
  kindCounts: Record<string, number>;
  findingCount: number;
  wastedCostUsd: number | null;
  wastedTokens?: Usage;
  hasUnknownWasteCost?: boolean;
}

export interface StepsPageResponse {
  total: number;
  filteredTotal: number;
  offset: number;
  limit: number;
  steps: StepSummaryItem[];
}

export interface FindingItem {
  id: string;
  detectorId: string;
  severity: FindingSeverity;
  title: string;
  description: string;
  stepIds: string[];
  evidence: Record<string, unknown>;
  wastedTokens?: Usage;
  wastedCostUsd?: number | null;
}

export interface FindingsResponse {
  findings: FindingItem[];
  summary: {
    totalFindings: number;
    bySeverity: Record<FindingSeverity, number>;
    wastedTokens: Usage;
    wastedCostUsd: number | null;
    hasUnknownModelCost: boolean;
  };
}

export interface DiffLine {
  type: 'context' | 'add' | 'delete';
  oldLineNumber: number | null;
  newLineNumber: number | null;
  content: string;
}

export interface DiffHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

export interface DiffResult {
  hunks: DiffHunk[];
  additions: number;
  deletions: number;
  isTruncated?: boolean;
}

export interface FileMutationSummary {
  stepIndex: number;
  stepId: string;
  filePath: string;
  kind: 'create' | 'edit' | 'write' | 'delete' | 'rename';
  summary: string;
  partial?: boolean;
  isBinary?: boolean;
}

export interface FilesOverviewResponse {
  files: string[];
  mutations: FileMutationSummary[];
  totalSteps?: number;
}

export interface FileStateResponse {
  filePath: string;
  stepIndex: number;
  status: 'unchanged' | 'created' | 'modified' | 'deleted' | 'renamed' | 'missing';
  partial: boolean;
  partialReason?: string;
  isBinary: boolean;
  binaryByteSize?: number;
  isTruncated?: boolean;
  renamedFrom?: string;
  diffVsPrevious: DiffResult | null;
  diffVsSessionStart: DiffResult | null;
  recordedPatch?: PatchHunk[];
}
