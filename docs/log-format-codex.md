# OpenAI Codex CLI On-Disk Session Log Format

Documented from the OpenAI Codex CLI (`codex-rs`) rollout persistence schema (`RolloutLine`, `RolloutItem`, `SessionMeta`, `TurnContext`, `ResponseItem`, `EventMsg`) and verified against public Codex CLI rollout specifications.

## 1. File Locations and Layout

- **Default directory (Linux / macOS):** `~/.codex/sessions/YYYY/MM/DD/rollout-<timestamp>-<session-id>.jsonl`
- **Default directory (Windows):** `%USERPROFILE%\.codex\sessions\YYYY\MM\DD\rollout-<timestamp>-<session-id>.jsonl`
- **Environment override:** When `CODEX_HOME` is set and non-empty, Codex writes rollouts under `$CODEX_HOME/sessions/YYYY/MM/DD/rollout-*.jsonl`.
- **Flat / custom `--dir` override:** ReplayLens discovery supports both nested date trees (`YYYY/MM/DD/rollout-*.jsonl`) and flat directories containing `*.jsonl` files directly.
- **Session identifier & working directory:** Unlike Claude Code (which encodes `cwd` into the parent directory name), Codex organizes rollout files strictly by UTC date (`YYYY/MM/DD`). The authoritative `cwd` and session `id` live inside the first `session_meta` record (`payload.cwd`, `payload.id`) or subsequent `turn_context` records (`payload.cwd`). Discovery reads up to the first 1 MiB of each `.jsonl` file to resolve `id`, `cwd`, and optional subagent sidechain metadata (`payload.source.subagent`).

## 2. Top-Level JSONL Record Envelope (`RolloutLine`)

Each line in a Codex rollout `.jsonl` file is an independent UTF-8 JSON object with the envelope:

```json
{
  "timestamp": "2026-04-12T10:00:00.000Z",
  "type": "session_meta | turn_context | response_item | event_msg | compacted | world_state | token_usage_record",
  "payload": {}
}
```

| Top-Level `type`                       | Role                                                                                                                                                                                                          | ReplayLens Mapping                                                                                                                       |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `session_meta`                         | Session header (`id`, `cwd`, `cli_version`, `model_provider`, `git`, `source`)                                                                                                                                | Metadata only (`onMetadata`, updates active `cwd`/`model`)                                                                               |
| `turn_context`                         | Per-turn runtime configuration (`cwd`, `model`, `approval_policy`, `sandbox_policy`, `effort`)                                                                                                                | Metadata only (updates active `model` and `cwd`)                                                                                         |
| `response_item`                        | OpenAI Responses API items (`message`, `reasoning`, `function_call`, `function_call_output`, `custom_tool_call`, `custom_tool_call_output`, `local_shell_call`, `local_shell_call_output`, `web_search_call`) | Timeline steps (`user_message`, `assistant_message`, `thinking`, `file_read`, `file_edit`, `file_write`, `shell`, `search`, `tool_call`) |
| `event_msg`                            | Agent runtime events (`token_count`, `user_message`, `agent_message`, `agent_reasoning`, `turn_aborted`, `error`, `stream_error`, `warning`, `context_compacted`, lifecycle events)                           | Token usage/cost attachment, deduplicated conversation fallback, `system` diagnostics, or skipped bookkeeping                            |
| `compacted`                            | Context window compaction summary (`message`, `replacement_history`)                                                                                                                                          | `system` step                                                                                                                            |
| `world_state`, `token_usage_record`    | State snapshots and per-request usage metadata                                                                                                                                                                | Skip bookkeeping without flushing pending calls. Count usage through `event_msg.token_count` only.                                       |
| _(any other `type` or malformed JSON)_ | Unknown / future / corrupt record                                                                                                                                                                             | `unknown` step with `raw` preserved (never throws)                                                                                       |

## 3. Record Type Reference

### 3.1 `session_meta`

Appears as the first line of a rollout file:

```json
{
  "timestamp": "2026-04-12T10:00:00.000Z",
  "type": "session_meta",
  "payload": {
    "id": "01962a1b-4c2d-7e3f-8a9b-0c1d2e3f4a5b",
    "timestamp": "2026-04-12T10:00:00.000Z",
    "cwd": "/workspace/demo-app",
    "originator": "codex_cli_rs",
    "cli_version": "0.114.0",
    "model_provider": "openai",
    "git": {
      "commit_hash": "a1b2c3d",
      "branch": "main",
      "repository_url": "https://example.com/org/demo-app.git"
    }
  }
}
```

Codex can include `response_item.additional_tools` declarations and runtime snapshots between a tool call and its result. They leave pairing intact. Logs with only `token_usage_record` and no `token_count` events do not contribute usage totals.

### 3.2 `turn_context`

Emitted before each agent turn with the active model slug and working directory:

```json
{
  "timestamp": "2026-04-12T10:00:00.100Z",
  "type": "turn_context",
  "payload": {
    "cwd": "/workspace/demo-app",
    "approval_policy": "on-request",
    "sandbox_policy": { "mode": "workspace-write" },
    "model": "gpt-5.1-codex",
    "effort": "medium"
  }
}
```

### 3.3 `response_item` Payloads

- **`message`**:
  - `role: "developer" | "system"`: Internal Codex prompt scaffolding; skipped.
  - `role: "user"`: Content blocks (`input_text`, `text`, `input_image`). Purely injected bootstrap blocks wrapped in `<environment_context>`, `<permissions instructions>`, `<INSTRUCTIONS>`, or `# AGENTS.md instructions for ...` are skipped. Genuine human prompts map to `user_message`.
  - `role: "assistant"`: Content blocks (`output_text`, `text`). Maps to `assistant_message`.
- **`reasoning`**:
  - `summary`: Array of `{ type: "summary_text", text: string }`, optionally accompanied by `encrypted_content`. Maps to `thinking` (or `Encrypted reasoning` when summary is empty).
- **`function_call` / `function_call_output`**:
  - Paired by `call_id` using a bounded pending buffer (`maxPendingToolCalls`, default `128`).
  - `arguments` is a JSON-encoded string (parsed gracefully; malformed arguments fall back to `{ raw }`).
  - Tool classification:
    - `exec_command`, `shell`, `shell_command`, `container.exec`, `local_shell` -> `shell` (`command` extracted from `cmd` or string/array `command`, unwrapping `["bash", "-lc", ...]` / `["sh", "-c", ...]`).
    - `apply_patch` -> parsed into `file_write` / `file_edit` steps with `fileChange` populated.
    - `read_file`, `view_file`, `open_file`, `fs_read`, `cat_file` -> `file_read` with `fileRead` populated when output arrives.
    - `write_file`, `create_file`, `fs_write` -> `file_write` with `fileChange`.
    - `edit_file`, `replace_in_file`, `update_file`, `str_replace` -> `file_edit` with `fileChange`.
    - `grep`, `grep_files`, `search_files`, `find_files`, `glob`, `list_dir`, `web_search` (or names containing `search`, `find_`, `grep`, `glob`) -> `search`.
    - All other tools (e.g., MCP tools, `update_plan`, `view_image`) -> `tool_call`.
- **`custom_tool_call` / `custom_tool_call_output`**:
  - Freeform tool calls paired by `call_id`. Primarily used for `apply_patch`, whose `input` string uses Codex's patch grammar:
    ```text
    *** Begin Patch
    *** Update File: src/greet.ts
    @@
     export function greet(name: string): string {
    -  return `Hello, ${name}!`;
    +  return `Hello, ${name.trim()}!`;
     }
    *** Add File: src/greet.test.ts
    +import { expect, test } from 'vitest';
    *** Delete File: src/legacy.ts
    *** End Patch
    ```
  - Multi-file patches emit one normalized step per file operation (`Add File` -> `file_write` with `writeType: 'create'` and `originalFile: null`; `Update File` / `Move to` -> `file_edit` with `structuredPatch` and, for single-hunk edits, `oldString`/`newString` so ReplayLens's Diff Scrubber can reconstruct full file state whenever the base file was read; `Delete File` -> `file_edit` with deletion evidence). Move operations preserve both paths. Successful moves and deletes update file history. Failed tool results are excluded from reconstruction.
- **`local_shell_call` / `local_shell_call_output`**:
  - Native Responses API shell call (`action.command: string[]`), paired by `call_id` and mapped to `shell`.
- **`web_search_call`**:
  - Native Responses API web search (`action.query`), mapped to `search`.

### 3.4 Tool Output Envelopes

Codex CLI serializes tool outputs in three observed formats, all handled by `parse.ts`:

1. **JSON-wrapped output (legacy / `apply_patch` / `shell`):**
   `{"output":"...","metadata":{"exit_code":0,"duration_seconds":0.18}}`
   Extracts `output`, numeric `exitCode`, and `durationMs`.
2. **Unified `exec_command` plain-text envelope:**
   ```text
   Chunk ID: 1a2b3c
   Wall time: 0.4200 seconds
   Process exited with code 1
   Original token count: 38
   Output:
   FAIL src/greet.test.ts
   ```
   Extracts `exitCode`, `durationMs` (from `Wall time`), and clean `Output:` text.
3. **Plain text / content-block output:** Used verbatim; scans for `Exit code: N` or `Process exited with code N`.

### 3.5 `event_msg` Payloads

- **`token_count`**: Carries `payload.info.total_token_usage` (cumulative session totals) and `payload.info.last_token_usage` (per-request totals).
- **`user_message` / `agent_message` / `agent_reasoning`**: Deduplicated against equivalent `response_item` entries in the same turn so both dual-write and event-only rollouts produce clean, non-duplicated timelines.
- **`turn_aborted` / `error` / `stream_error` / `warning` / `context_compacted`**: Mapped to `system` steps (`isError: true` for errors and aborts).
- **Lifecycle bookkeeping (`thread_settings_applied`, `task_started`, `task_complete`, `turn_started`, `turn_complete`, `exec_command_begin`, `exec_command_end`, `exec_command_output_delta`, `patch_apply_begin`, `patch_apply_end`, `mcp_tool_call_begin`, `mcp_tool_call_end`, `web_search_begin`, `web_search_end`, `item_started`, `item_completed`, `agent_reasoning_raw_content`, `agent_reasoning_section_break`, `background_event`, `plan_update`, `session_configured`, etc.):** Skipped cleanly.
- **Unrecognized `event_msg.payload.type`:** Degrades to `kind: 'unknown'` with `raw` preserved.

## 4. Token Usage & Pricing Semantics (Quirks)

1. **`cached_input_tokens` is a subset of `input_tokens` in OpenAI APIs:**
   OpenAI reports total prompt tokens in `input_tokens` and the cached subset in `cached_input_tokens`. To match ReplayLens's additive `calculateStepCost` formula (`inputTokens * inputRate + cacheReadTokens * cacheReadRate`), the Codex adapter maps:
   - `usage.inputTokens = Math.max(0, raw.input_tokens - raw.cached_input_tokens)` (uncached fresh input tokens)
   - `usage.cacheReadTokens = raw.cached_input_tokens`
   - `usage.outputTokens = raw.output_tokens` (OpenAI already includes `reasoning_output_tokens` in `output_tokens` and bills both at the standard output rate)
   - `usage.cacheWriteTokens = 0` (OpenAI does not charge for prompt cache writes)
2. **Duplicate `token_count` snapshots:**
   Codex frequently emits `token_count` with `info: null` before the first completion and repeats identical `total_token_usage` objects at turn boundaries. The parser computes monotonic deltas from `total_token_usage` (falling back to `last_token_usage` when `total_token_usage` is absent) so repeated snapshots produce zero double-counting.
3. **Unknown model cost policy:**
   Models absent from `packages/core/src/pricing/pricing.json` yield `costUsd: null` (never `0`).
4. **Dual persistence deduplication:**
   Codex writes user prompts, assistant messages, and reasoning summaries into both `response_item` and `event_msg` channels. The parser deduplicates adjacent matching text within a turn while allowing identical messages across distinct turns.
