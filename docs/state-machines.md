# State Machines in ReplayLens

This document catalogs every state machine in ReplayLens across `packages/web`, `packages/core`, and `packages/cli` so developers (DX) and coding agents (AX) can understand transitions, invariants, and DOM hooks without reverse-engineering scattered flags.

## Design Decision

- **UI async & navigation flows** use explicit TypeScript discriminated unions (`AsyncState<T>`) and pure reducers (`useReducer`) with zero external state-machine libraries. Impossible states (e.g., simultaneous fresh data and error, or an async filter refresh clobbering a jumped step) are unrepresentable.
- **Core streaming, reconstruction, detector, and export pipelines** are already pure, deterministic, and >90% branch-covered; they stay lean without abstraction bloat and are formally documented here.
- **AX DOM hooks:** Major UI regions expose explicit `data-state` attributes (`idle`, `loading`, `error`, `empty`, `ready`, `partial`, `binary`, `missing`, `diff`, `expanded`, `collapsed`) alongside ARIA landmarks.

---

## Web UI State Machines (`packages/web`)

### 1. Application Inspector Machine (`packages/web/src/state/inspector-machine.ts`)

- **States:**
  - `route`: `{ view: 'sessions' }` | `{ view: 'session', sessionId, tab: 'timeline' | 'diff' | 'findings', stepId?, filePath?, stepIndex? }`
  - `sessions`, `sessionDetail`, `steps`, `stepDetail`: `AsyncState<T>` (`idle` -> `loading` -> `ready` | `error`)
  - `pinnedStepId`: `string | null` — protects an explicitly requested step (from URL `?step=` or Findings `#step` jump) from being overwritten by stale in-flight `STEPS_LOADED` responses.
  - `mobileDetailOpen`: `boolean` — controls slide-over `StepDetailPanel` on `< 768px` viewports.
  - `shortcutsOpen`: `boolean` — gates global navigation shortcuts when open.
- **Key atomic transitions:**
  - `JUMP_TO_STEP(stepId)` atomically switches `tab: 'timeline'`, resets `filters` & `debouncedQuery`, pins `selectedStepId = pinnedStepId = stepId`, and opens mobile detail drawer.
  - `OPEN_IN_DIFF(filePath, stepIndex)` switches `tab: 'diff'` carrying BOTH `filePath` and exact `stepIndex`.
  - `RETRY_SESSIONS` / `RETRY_SESSION` / `RETRY_STEP_DETAIL` increment fetch nonces and transition back to `loading`.

### 2. Diff Scrubber Machine (`packages/web/src/state/diff-scrubber-machine.ts`)

- **States:**
  - `overview`: `AsyncState<FilesOverviewResponse>`
  - `fileState`: `AsyncState<FileStateResponse>`
  - `mode`: `'previous' | 'session_start'`
  - `stepIndex`: integer strictly clamped to `[0, maxStep]`
- **Invariants:**
  - `FILE_STATE_ERROR` transitions `fileState` to `{ status: 'error', message }` instead of silently preserving stale diffs, with explicit `RETRY_FILE_STATE`.
  - `SELECT_FILE` clears stale `fileState` to `loading` and jumps to that file's latest mutation step.
  - `DiffViewer` renders explicit `data-state`: `loading` | `error` | `empty` | `binary` | `partial` | `missing` | `diff`.

### 3. Findings View Machine (`packages/web/src/components/FindingsView.tsx`)

- **States:** `AsyncState<FindingsResponse>` × `severityFilter: 'all' | 'high' | 'warning' | 'info'`.
- **DOM `data-state`:** `loading` | `error` (with Retry) | `empty` | `ready`.

### 4. Step Detail Inspector (`packages/web/src/components/StepDetailPanel.tsx`)

- **States:** `AsyncState<StepDetail>` × `tab: 'overview' | 'raw'`.
- **DOM `data-state`:** `loading` | `error` (with Retry) | `empty` | `ready`.

### 5. CodeBlock Collapse & Clipboard Machine (`packages/web/src/components/CodeBlock.tsx`)

- **States:** `expanded: boolean` (derived from `defaultCollapsed` / line+byte threshold, reset whenever `content` changes) × `copyStatus: 'idle' | 'copied' | 'failed'` (with timer cleanup on unmount).
- **DOM `data-state`:** `expanded` | `collapsed`.

### 6. Keyboard Navigation & Modal Gate (`packages/web/src/hooks/useKeyboardNav.ts`)

- **States:** `disabled` | `input-focused` (only `Escape` blurs) | `modal-open` (only `Escape` and `?` fire; `j`/`k`/`g`/`G`/`/`/`1`/`2`/`3`/`[`/`]` blocked) | `active`.

---

## Core & CLI State Machines (`packages/core`, `packages/cli`)

### 7. Byte-Chunk JSONL Framer (`packages/core/src/jsonl/reader.ts`)

- **States:** `empty-buffer` <-> `accumulating-partial-line` -> `line-complete` (strips trailing `\r`, parses JSON or emits `{ ok: false, raw }`) -> `eof-flush`.
- **Invariant:** Memory bounded by the length of the single longest line; UTF-8 byte offsets are exact across chunk boundaries.

### 8. Pending Tool-Call Pairing Queue (`packages/core/src/adapters/claude-code/parse.ts`)

- **States:** `idle` -> `pending-unresolved` (bounded FIFO `maxPending = 128`) -> `resolved-waiting-prefix` -> `flushed`.
- **Invariants:** Non-tool steps flush all pending entries first; queue overflow evicts oldest entry; `seenMessageIds` FIFO window (4096) deduplicates repeated assistant `usage` blocks.

### 9. Per-File Reconstruction Lifecycle (`packages/core/src/diff/reconstruct.ts`)

- **States:** `missing` | `unchanged` | `created` | `modified` | `renamed` | `deleted`, orthogonally qualified by reconstruction confidence (`known` | `partial`) and content type (`text` | `binary`).
- **Invariant:** Whenever base file content is unknown or an edit snippet fails to match prior state, transitions to `partial: true` with `recordedPatch` preserved — never fabricates full-file diff context.

### 10. Waste Detector Streak Accumulators (`packages/core/src/detectors/`)

- `repeated-read`: per-file overlapping-range read cluster (`0` -> `1..2` -> `>=3` emit; resets on `file_edit`/`file_write`; non-overlapping pagination slices stay separate).
- `failing-command-retry`: per-command-signature cluster (same executable + Jaccard >= 0.7; `0` -> `1..2` -> `>=3` emit; resets on passing exit code 0).
- `no-progress-stretch`: consecutive non-mutating agent steps (`0..14` -> `>=15` emit; ignores `system`; resets on `file_edit`, `file_write`, or `user_message`).

### 11. Export Budget Escalation & SessionStore Cache (`packages/core/src/export/truncate.ts`, `packages/cli/src/session-store.ts`)

- **Export truncation:** `Stage 1 (per-step cap)` -> `Stage 2 (strip non-unknown raw)` -> `Stage 3 (halve cap + cap diff hunks)` -> `Stage 4 (compact inputs/snapshots safety valve)`. Stops at the first stage fitting within `--max-export-mb`.
- **SessionStore cache:** `cold` -> `cached(mtimeMs)` -> `stale(mtimeMs changed) -> reload`; `fileTimeline` lazily transitions `null -> built` on first Diff Scrubber request.
