# Claude Code On-Disk Session Log Format

Derived from direct inspection of 33 local Claude Code JSONL session files (19 top-level sessions + 14 subagent sidechain files, 10,599 total lines) across Claude Code versions `2.1.296` through `2.1.330`. Every statement below is marked **Observed** (seen in local files) or **Inferred** (deduced from structure).

## 1. File Locations and Layout

- **Observed:** Session logs live under `~/.claude/projects/<encoded-project-dir>/<session-uuid>.jsonl`.
- **Observed:** `<encoded-project-dir>` replaces POSIX `/` with `-` (e.g., `/home/dev/projects/demo` becomes `-home-dev-projects-demo`). Because directory names containing hyphens make naive string decoding ambiguous, the authoritative project path is the `cwd` field present on `user`, `assistant`, `attachment`, and `system` events.
- **Observed:** Subagent (sidechain) transcripts live beside their parent session at `~/.claude/projects/<encoded-project-dir>/<session-uuid>/subagents/agent-<agent-id>.jsonl`. Events inside subagent files carry `isSidechain: true` and `agentId`.
- **Inferred:** On Windows, project directory encoding maps drive letters and backslashes into a flat directory name; discovery must prefer `cwd` peeked from the file and normalize both POSIX and Windows paths.

## 2. Representative Sessions Examined

| Tier   | Sanitized Session ID |    File Size | Line Count | Distinct Top-Level Types | Observed Highlights                                                                                                  |
| ------ | -------------------- | -----------: | ---------: | -----------------------: | -------------------------------------------------------------------------------------------------------------------- |
| Small  | `session-small-001`  |    479,538 B |         79 |                       14 | `user`, `assistant`, `Bash`, `Skill`, `system/local_command`, `cost-state`, `ai-title`                               |
| Medium | `session-medium-002` |  2,939,141 B |        994 |                       17 | `Bash` (89), `Read` (53), `Edit` (28), `WebSearch` (3), `Write` (2), `file-history-delta`, `queue-operation`         |
| Large  | `session-large-003`  | 11,909,380 B |      3,898 |                       18 | `Read` (288), `Bash` (206), `Edit` (113), `Write` (8), `pr-link`, `compact_boundary`, `cost-state`, MCP search tools |

Additionally, 14 subagent files (484 KB–1.11 MB) from a 5.32 MB parent session were scanned for sidechain structure.

## 3. Top-Level Event Type Frequency (All 33 Files, 10,599 Lines)

| Top-Level `type`        | Count | Classification             | Timeline Role                                                                       |
| ----------------------- | ----: | -------------------------- | ----------------------------------------------------------------------------------- |
| `assistant`             | 2,426 | Conversation / Action      | Emits `thinking`, `assistant_message`, or tool-use steps                            |
| `user`                  | 1,938 | Conversation / Tool Result | Emits `user_message`, resolves pending `tool_use`, or `system` (`isCompactSummary`) |
| `api-request`           | 1,668 | Wire telemetry             | Known internal metadata (skipped from timeline)                                     |
| `attachment`            |   919 | Context injection          | Known internal metadata (hooks, skills, env, file refs)                             |
| `api-request-blob`      |   700 | Wire payload deduplication | Known internal metadata (can exceed 900 KB/line)                                    |
| `last-prompt`           |   488 | Session UI state           | Known internal metadata                                                             |
| `atis-latch`            |   466 | Internal feature latch     | Known internal metadata                                                             |
| `mode`                  |   458 | Session UI mode            | Known internal metadata                                                             |
| `permission-mode`       |   453 | Permission state           | Known internal metadata                                                             |
| `ai-title`              |   427 | Session metadata           | Updates session `title`                                                             |
| `system`                |   202 | Lifecycle / Diagnostics    | Emits `system` steps (`compact_boundary`, `api_error`, etc.) or timing              |
| `file-history-delta`    |    99 | Backup metadata            | Known internal metadata                                                             |
| `file-history-snapshot` |    84 | Backup metadata            | Known internal metadata                                                             |
| `queue-operation`       |    62 | Input queue event          | Known internal metadata                                                             |
| `tools-used`            |    59 | Session tool summary       | Known internal metadata                                                             |
| `pr-link`               |    54 | Session metadata           | Links session to PR URL/number                                                      |
| `api-request-shape`     |    52 | Wire schema deduplication  | Known internal metadata                                                             |
| `cost-state`            |    44 | Cumulative cost snapshot   | Informational session cost snapshot                                                 |

## 4. Event Type Reference

### 4.1 `assistant` (Observed: 2,426)

- **Purpose:** One emitted content block (or message) from an LLM API turn.
- **Required keys (Observed):** `type`, `uuid`, `parentUuid`, `isSidechain`, `timestamp`, `message`, `userType`, `entrypoint`, `cwd`, `sessionId`, `version`, `gitBranch`.
- **Optional keys (Observed):** `apiBlockIndex` (`int`), `requestedModel` (`str`), `effort` (`str`), `perTurnEffort` (`str | null`), `requestRef` (`str`), `session_id` (`str`), `wireToolInputs` (`dict`), `thinkingDurationMs` (`int`), `thinkingDisplay` (`str`), `agentId` (`str`), `slug` (`str`), `isApiErrorMessage` (`bool`), `error` (`str`), `apiErrorStatus` (`int`), `apiError` (`str`), `attributionSkill` (`str`), `attributionPlugin` (`str`), `attributionAgent` (`str`), `attributionMcpServer` (`str`), `attributionMcpTool` (`str`).
- **`message` object (Observed):** `{ id: string, type: "message", role: "assistant", model: string, content: ContentBlock[], stop_reason: string | null, usage?: UsageBlock }`.
- **Content blocks inside `message.content` (Observed):**
  - `{ type: "thinking", thinking: string, signature?: string }` (548 observed)
  - `{ type: "text", text: string }` (132 observed)
  - `{ type: "tool_use", id: string, name: string, input: Record<string, unknown> }` (1,746 observed)
- **Critical usage deduplication finding (Observed):** Across all 33 files, 1,626 unique `message.id` values appeared across 2,426 `assistant` lines; **569 unique `message.id` values appeared more than once** (one line per content block via `apiBlockIndex`), and in **800 of 800 repeated occurrences**, `message.usage` was identical on every block line. Summing `message.usage` naively across `assistant` lines double- or triple-counts tokens and cost. Parsers **must deduplicate usage by `message.id`**.
- **Minimal sanitized example (Observed structure):**

```json
{
  "type": "assistant",
  "uuid": "a-001",
  "parentUuid": "u-001",
  "isSidechain": false,
  "timestamp": "2026-11-10T10:00:02.000Z",
  "userType": "external",
  "entrypoint": "cli",
  "cwd": "/workspace/demo-app",
  "sessionId": "sess-001",
  "version": "2.1.322",
  "gitBranch": "main",
  "apiBlockIndex": 0,
  "message": {
    "id": "msg_01abc",
    "type": "message",
    "role": "assistant",
    "model": "claude-sonnet-4-20250514",
    "stop_reason": "tool_use",
    "content": [
      {
        "type": "tool_use",
        "id": "toolu_01",
        "name": "Read",
        "input": { "file_path": "/workspace/demo-app/src/app.ts" }
      }
    ],
    "usage": {
      "input_tokens": 1200,
      "output_tokens": 85,
      "cache_creation_input_tokens": 400,
      "cache_read_input_tokens": 8000
    }
  }
}
```

### 4.2 `user` (Observed: 1,938)

- **Purpose:** Carries either a human prompt, a tool execution result (`tool_result`), a compaction summary (`isCompactSummary: true`), or an internal meta message (`isMeta: true`).
- **Required keys (Observed):** `type`, `uuid`, `parentUuid` (`str | null`), `isSidechain`, `timestamp`, `message`, `userType`, `entrypoint`, `cwd`, `sessionId`, `version`, `gitBranch`.
- **Optional keys (Observed):** `promptId` (`str`), `toolUseResult` (`dict | list | str`, present on 1,746/1,938 lines), `sourceToolAssistantUUID` (`str`, links back to the assistant `uuid` that issued the `tool_use`), `permissionDecision` (`dict`), `sandboxed` (`bool`), `agentId` (`str`), `isMeta` (`bool`), `isCompactSummary` (`bool`), `isVisibleInTranscriptOnly` (`bool`), `sourceToolUseID` (`str`), `toolDenialKind` (`str`).
- **`message.content` forms (Observed):**
  - Plain `string` (158 observed) — human prompt text.
  - Array of blocks: `tool_result` (1,746), `text` (36), `image` (6).
- **`tool_result` block keys (Observed):** `type: "tool_result"`, `tool_use_id: string`, `content: string | ContentBlock[]`, `is_error?: boolean` (`true`: 104, `false`: 756, omitted: 886).
- **Minimal sanitized example (Observed structure):**

```json
{
  "type": "user",
  "uuid": "u-002",
  "parentUuid": "a-001",
  "isSidechain": false,
  "timestamp": "2026-11-10T10:00:02.150Z",
  "userType": "external",
  "entrypoint": "cli",
  "cwd": "/workspace/demo-app",
  "sessionId": "sess-001",
  "version": "2.1.322",
  "gitBranch": "main",
  "sourceToolAssistantUUID": "a-001",
  "message": {
    "role": "user",
    "content": [
      {
        "type": "tool_result",
        "tool_use_id": "toolu_01",
        "content": "1->export const version = 1;\n",
        "is_error": false
      }
    ]
  },
  "toolUseResult": {
    "type": "text",
    "file": {
      "filePath": "/workspace/demo-app/src/app.ts",
      "content": "export const version = 1;\n",
      "numLines": 1,
      "startLine": 1,
      "totalLines": 1
    }
  }
}
```

### 4.3 Tool Inputs and `toolUseResult` Payloads

Observed tool names across 33 files: `Bash` (857), `Read` (571), `Edit` (371), `Write` (52), `Skill` (17), `Agent` (14), `ToolSearch` (12), `WebSearch` (7), `TaskStop` (6), `ListAgents` (2), `AskUserQuestion` (1), plus MCP tools (`mcp__*`). (`Grep` and `Glob` are also standard Claude Code tools — **Inferred** from tool conventions.)

- **`Read` (`toolUseResult.file`, Observed 555):**
  - Text files: `{ filePath: string, content: string, numLines: number, startLine: number, totalLines: number }`. When `startLine === 1 && numLines === totalLines`, `content` is the full file.
  - Binary/image files (3 observed): `{ base64: string, type: string, originalSize: number, dimensions: object }`.
- **`Edit` (`toolUseResult`, Observed 182):**
  - Input: `{ file_path, old_string, new_string, replace_all? }`.
  - Result: `{ filePath, oldString, newString, originalFile, structuredPatch, userModified, replaceAll, contentNotInModelContext? }`.
  - Each `structuredPatch` hunk has `{ oldStart: number, oldLines: number, newStart: number, newLines: number, lines: string[] }`.
  - **Key insight for diff reconstruction:** `originalFile` contains the complete pre-edit file string, enabling exact file-state reconstruction and backward propagation to session start.
- **`Write` (`toolUseResult`, Observed 49):**
  - Input: `{ file_path, content }`.
  - Result: `{ type: "create" | "update", filePath, content, structuredPatch, originalFile, userModified }`.
- **`Bash` (`toolUseResult`, Observed 756):**
  - Input: `{ command, description?, timeout? }`.
  - Result: `{ stdout, stderr, interrupted, isImage, noOutputExpected, returnCodeInterpretation?, timedOutAfterMs?, persistedOutputPath?, persistedOutputSize? }`.
  - **Exit code extraction (Observed):** `Bash` does not store a numeric `exitCode` field directly on `toolUseResult`. When a command fails, `tool_result.is_error` is `true` and `tool_result.content` begins with or contains `Exit code <N>` (observed values: `1`, `2`, `3`, `126`, `127`, `134`, `137`, `139`, `144`, `254`). When `is_error` is `false` or absent and `interrupted` is `false` with no `timedOutAfterMs`, exit code is **Inferred** as `0`.

### 4.4 `system` (Observed: 202)

- **Subtypes observed:**
  - `turn_duration` (65): `{ durationMs, messageCount, pendingBackgroundAgentCount? }`
  - `stop_hook_summary` (63): `{ hookCount, hookInfos, hookErrors, preventedContinuation, stopReason, hasOutput, toolUseID }`
  - `api_error` (49): `{ level, error, retryInMs, retryAttempt, maxRetries, source }`
  - `away_summary` (17): `{ content, isMeta }`
  - `compact_boundary` (6): `{ content, level, compactMetadata, logicalParentUuid }` — context compaction marker
  - `local_command` (1): `{ content, commandRun }`
  - `informational` (1): `{ content, level }`
- **Minimal sanitized example (Observed structure):**

```json
{
  "type": "system",
  "subtype": "compact_boundary",
  "uuid": "sys-001",
  "parentUuid": "a-050",
  "logicalParentUuid": "a-050",
  "isSidechain": false,
  "timestamp": "2026-11-10T10:15:00.000Z",
  "level": "info",
  "content": "Conversation compacted",
  "compactMetadata": { "trigger": "auto", "preTokens": 142000 },
  "userType": "external",
  "entrypoint": "cli",
  "cwd": "/workspace/demo-app",
  "sessionId": "sess-001",
  "version": "2.1.322",
  "gitBranch": "main"
}
```

### 4.5 Metadata and Wire-Level Event Types

All 15 remaining observed top-level types are documented Claude Code `2.1.x` bookkeeping/wire records:

- **`ai-title` (427):** `{ type, sessionId, aiTitle }` — auto-generated session title.
- **`cost-state` (44):** `{ type, sessionId, totalCostUSD, totalAPIDuration, totalAPIDurationWithoutRetries, totalToolDuration, totalLinesAdded, totalLinesRemoved, totalDuration, startTime, modelUsage, hasUnknownModelCost }`.
- **`pr-link` (54):** `{ type, sessionId, prNumber, prUrl, prRepository, timestamp }`.
- **`file-history-snapshot` (84):** `{ type, messageId, snapshot: { messageId, trackedFileBackups, timestamp }, isSnapshotUpdate }`.
- **`file-history-delta` (99):** `{ type, messageId, snapshotMessageId, trackingPath, backup: { backupFileName, version, backupTime, realParentDir }, timestamp }`.
- **`attachment` (919):** Context injection (`attachment.type` observed: `deferred_tools_record`, `hook_success`, `prompt_snapshot`, `environment`, `deferred_tools_delta`, `date`, `model`, `skill_listing`, `session_context`, `compact_file_reference`, `file`, `edited_text_file`, etc.).
- **`api-request` (1,668), `api-request-blob` (700), `api-request-shape` (52):** Content-addressed wire request logs; `api-request-blob` lines can reach ~945 KB.
- **`last-prompt` (488):** `{ type, leafUuid, sessionId, lastPrompt?, explicit? }`.
- **`atis-latch` (466):** `{ type, atis, sessionId }`.
- **`mode` (458):** `{ type, mode, sessionId }`.
- **`permission-mode` (453):** `{ type, permissionMode, sessionId }`.
- **`queue-operation` (62):** `{ type, operation, timestamp, sessionId, content? }`.
- **`tools-used` (59):** `{ type, tools: string[], sessionId }`.

## 5. Token Usage Fields

- **Observed location:** `assistant.message.usage` (2,426/2,426 `assistant` events).
- **Observed keys:** `input_tokens`, `output_tokens`, `cache_creation_input_tokens`, `cache_read_input_tokens`, `output_tokens_details`, `server_tool_use`, `service_tier`, `cache_creation`, `inference_geo`, `iterations`, `speed`, `fallback_credit`.
- **Observed models:** Includes standard Claude model IDs (`claude-sonnet-*`, `claude-opus-*`), proxy/custom model IDs (e.g., `gemini-*`, `ag/*`), and `<synthetic>` (12 occurrences for synthetic error messages). Cost calculation must therefore return `null` (never `0`) for any model missing from the pricing table.

## 6. Anomalies Observed

1. **Out-of-order timestamps (Observed: 527 occurrences):** Parallel tool completions, async background subagent notifications, and `file-history-snapshot` writes regularly have timestamps earlier than the preceding line. Line order in the JSONL file is the canonical execution order; parsers must not sort blindly by timestamp.
2. **Oversized single lines (Observed: max 945,115 chars):** `api-request-blob` and large tool outputs routinely exceed 100 KB–945 KB on a single JSONL line. Streaming readers must handle multi-megabyte lines without fixed small line buffers.
3. **Duplicate `usage` per `message.id` (Observed: 800 repeated blocks):** Must deduplicate by `message.id`.
4. **Partial/interrupted sessions (Inferred):** A crashed or active Claude Code process can leave a truncated final JSON line or a `tool_use` with no matching `tool_result`. Readers must degrade gracefully without throwing.

## 7. Unknowns

- **Older Claude Code versions (< 2.1.296):** Only versions `2.1.296`–`2.1.330` were present on this machine. Earlier versions (e.g., `1.x` emitting `type: "summary"` or `type: "progress"`) were not directly observed; the parser handles unrecognized types via the `unknown` step fallback.
- **Exact `Bash` exit code on `returnCodeInterpretation`:** Some non-zero exit codes carry `returnCodeInterpretation` strings without `Exit code N` in text; in those cases `exitCode` is recorded as `null` while `isError` remains `true`.
- **Windows path encoding edge cases:** All local sessions were recorded on Linux; Windows path encoding (`C:\...` and UNC paths) is inferred and handled via `cwd` peeking plus cross-platform path normalization.
