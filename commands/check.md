---
description: Read-only audit of the latest Claude Code or Codex session (or demo replay) for token waste, cost, and timeline anomalies using ReplayLens.
argument-hint: '[--latest | --demo | --adapter claude-code|codex|all | --fail-on high|warning|info | <session-or-file>]'
allowed-tools: ['Bash', 'Read']
---

Run a strictly read-only ReplayLens inspection. Never modify repository files, `~/.claude/projects`, or `~/.codex/sessions`.

## Instructions

1. Inspect `$ARGUMENTS`:
   - If the user passed `--demo`, launch or explain the local demo UI command:
     ```bash
     npx --yes replaylens --demo
     ```
     (If running in a non-interactive environment where opening a browser is not possible, inform the user to run `npx replaylens --demo` locally on `http://127.0.0.1:7420`.)
   - Otherwise, run the read-only waste check via Bash:
     - If `$ARGUMENTS` is empty:
       ```bash
       npx --yes replaylens check --latest --json
       ```
     - If `$ARGUMENTS` is provided (e.g. a session ID, `.jsonl` path, `--adapter codex`, or `--fail-on warning`):
       ```bash
       npx --yes replaylens check $ARGUMENTS --json
       ```
2. Parse the JSON output and present a concise engineering report:
   - Session ID, adapter (`Claude Code` or `Codex`), project name, step count, duration, total tokens (input / output / cache), and estimated USD cost (`N/A` if unknown model pricing).
   - Every detected waste finding ordered by severity (`high`, `warning`, `info`), its detector ID, affected step count, and estimated wasted cost.
   - If `--fail-on` was specified, report whether the gate passed (`exit 0`) or failed (`exit 2`).
3. Suggest concrete next actions (such as opening the interactive timeline with `npx replaylens` or exporting a path-redacted replay with `npx replaylens export <session-id> --out replay.html --redact-paths`).
