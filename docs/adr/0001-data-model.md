# ADR 0001: Normalized Data Model

- **Status:** Accepted
- **Date:** 2026-12-09
- **Context:** PRD §9 proposed an illustrative TypeScript data model prior to observing real Claude Code logs. Task T-002 examined 33 local Claude Code JSONL files (`2.1.296`–`2.1.330`, 10,599 lines) and revealed concrete log behaviors that require small, explicit refinements to PRD §9.

## Decision

Finalize the core data model in `packages/core/src/types.ts` with the following types and invariants:

### 1. `StepKind` (adds `'system'`)

```ts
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
```

**Deviation from PRD §9:** Added `'system'`. Real sessions contain `system` lifecycle events (`compact_boundary`, `api_error`, `local_command`, `away_summary`, `informational`, plus `user` records with `isCompactSummary: true`). Surfacing them as `'system'` keeps compaction points and API retries inspectable without polluting `'unknown'`.

### 2. Known Wire/Bookkeeping Records vs. Unknown Events

Observed Claude Code `2.1.x` logs emit 15 documented wire/state bookkeeping event types (`api-request`, `api-request-blob`, `api-request-shape`, `attachment`, `last-prompt`, `atis-latch`, `mode`, `permission-mode`, `ai-title`, `file-history-snapshot`, `file-history-delta`, `queue-operation`, `tools-used`, `pr-link`, `cost-state`).

- Adapters extract useful session metadata (e.g., `aiTitle`, `gitBranch`, `version`, `prLinks`) and skip internal bookkeeping lines from the step timeline without incrementing `unknownSteps`.
- Any **unrecognized** top-level `type` or **malformed JSON line** MUST emit a `Step` with `kind: 'unknown'`, `raw` preserved, and increment `unknownSteps` (FR-1.5).

### 3. `Usage` Deduplication Invariant

Real logs emit one JSONL `assistant` line per content block (`thinking`, `text`, `tool_use`) sharing the same `message.id` and repeating identical `message.usage` (observed 800 repeated blocks across 569 multi-block messages).

- Adapters attach billable `usage` and `costUsd` **at most once per unique `messageId`** (on the first step emitted for that API turn). Subsequent steps from the same `messageId` set `usage: null` and `costUsd: null` while retaining `messageId`.
- Consequence: summing `step.usage` and `step.costUsd` across steps matches exact billed usage without double-counting.

### 4. `Step` Extensions

Preserves every field from PRD §9 (`id`, `index`, `kind`, `timestamp`, `durationMs`, `usage`, `costUsd`, `summary`, `filePath?`, `command?`, `exitCode?`, `isError`, `raw`) and adds typed optional fields needed by M1–M6:

- `model?: string` — observed API model identifier for pricing calculation.
- `messageId?: string` — API message ID for usage attribution and waste-cost deduplication.
- `toolName?: string`, `toolUseId?: string` — pairs `tool_use` with its `tool_result`.
- `isSidechain?: boolean`, `agentId?: string` — identifies subagent events.
- `text?: string` — human prompt, assistant text, or thinking body.
- `input?: unknown` — structured tool input object.
- `output?: string`, `outputBytes?: number` — tool stdout/stderr/result text and exact UTF-8 byte length (for oversized-output detection and export truncation).
- `fileChange?: FileChangePayload` — structured `Edit`/`Write` payload (`originalFile`, `oldString`, `newString`, `replaceAll`, `content`, `structuredPatch`, `writeType`) for exact M4 diff reconstruction.
- `fileRead?: FileReadPayload` — structured `Read` metadata (`startLine`, `numLines`, `totalLines`, `content`, `isBinary`, `originalSize`) for M4 base-file seeding and M5 pagination-aware repeated-read detection.
- `byteOffset?: number` — UTF-8 byte offset in source JSONL file enabling O(1) on-demand detail reads in M2.

### 5. `SessionTotals.costUsd` Nullable for Unknown Models

**Deviation from PRD §9:** PRD §9 showed `totals.costUsd: number`, while T-013 requires `unknown model → cost null, not 0`.

- On `Step`: `costUsd: number | null` (`null` whenever the model is missing from the pricing table or no billable usage is attached).
- On `SessionTotals`: `costUsd: number | null` plus `hasUnknownModelCost: boolean`. If zero priced steps exist and at least one billable step used an unknown model, `totals.costUsd` is `null` (displayed as `N/A`, never `$0.00`). If both known and unknown models appear in the same session, `totals.costUsd` sums the known-model steps and `hasUnknownModelCost` is `true` so the UI flags partial pricing.

### 6. `AgentAdapter` and `SessionRef`

```ts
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

export interface AgentAdapter {
  readonly id: string;
  readonly name: string;
  discover(opts?: DiscoverOptions): AsyncIterable<SessionRef>;
  stream(ref: SessionRef, opts?: StreamOptions): AsyncIterable<Step>;
}
```

## Consequences

- `packages/core` stays UI-free and Node-agnostic in its pure modules (`types.ts`, `jsonl/`, `adapters/*/parse.ts`, `pricing/`, `diff/`, `detectors/`, `export/`).
- Tool calls and their results merge into a single chronological `Step` via a bounded pending-call buffer (`maxPending = 128`), keeping streaming memory O(1) while giving the timeline, diff scrubber, and waste detectors complete input+output pairs.
- Out-of-order timestamps (observed 527 times) are preserved as-is; `Step.index` follows canonical JSONL emission order.
