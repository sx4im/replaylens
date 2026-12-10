---
name: replaylens
description: Inspect local Claude Code and OpenAI Codex CLI agent sessions for token waste, cost spikes, file diff history, and CI quality gates using ReplayLens. Use when the user asks to audit an agent session, check token waste or cost, debug why an agent looped or failed, run replaylens check, launch the ReplayLens demo, or export a shareable offline HTML replay.
---

# ReplayLens — Local Agent Session Inspector

ReplayLens is a 100% local, zero-telemetry DevTools CLI and library for inspecting **Claude Code** (`~/.claude/projects`) and **OpenAI Codex CLI** (`~/.codex/sessions` / `$CODEX_HOME/sessions`) JSONL transcripts.

## Safety & Read-Only Rules

- ReplayLens is strictly read-only. Never edit or delete files in `~/.claude/projects` or `~/.codex/sessions`.
- The local web server binds strictly to `127.0.0.1` and makes zero outbound network requests.
- Always pass `--redact-paths` when exporting an HTML replay intended for sharing in issues or PRs.

## Workflows

### 1. Check the latest session for waste & cost (headless / terminal)

Run a fast read-only audit of the most recent session across all installed adapters:

```bash
npx --yes replaylens check --latest
```

Useful flags:

- `--adapter <all|claude-code|codex>` — filter by agent adapter (default: `all`)
- `--dir <path>` — override the sessions directory
- `--json` — emit structured JSON for scripting or parsing
- `--fail-on <high|warning|info>` — return exit code `2` when any finding meets or exceeds the threshold (`0` on pass, `1` on operational error)
- `[session-or-file]` — check a specific session ID or direct `.jsonl` file path instead of `--latest`

When summarizing results to the user, report:

1. Session ID, adapter, project, total steps, token breakdown (input/output/cache), and cost (show `N/A` if model pricing is unknown).
2. Waste findings grouped by severity (`high`, `warning`, `info`) with detector ID, affected steps, and estimated wasted cost.
3. Root-cause suggestions (e.g., repeated reads of the same file, retry loops on a failing shell command, oversized tool outputs).

### 2. Launch the interactive local UI (timeline, diff scrubber, findings)

- Explore the bundled sample session without touching real logs:
  ```bash
  npx --yes replaylens --demo
  ```
- Inspect all local Claude Code and Codex sessions:
  ```bash
  npx --yes replaylens
  ```
- Inspect only Codex sessions or a single `.jsonl` file:
  ```bash
  npx --yes replaylens --adapter codex
  npx --yes replaylens path/to/session.jsonl
  ```

### 3. Export a self-contained offline HTML replay

```bash
npx --yes replaylens export <session-id-or-file> --out replay.html --redact-paths
```

### 4. Programmatic Node.js / TypeScript API

Install `replaylens` and import directly (zero runtime dependencies, bundled ESM + `.d.ts`):

```ts
import {
  discoverSessions,
  inspectSession,
  analyzeSession,
  exportSessionHtml,
  createReplayLensServer,
} from 'replaylens';
```
