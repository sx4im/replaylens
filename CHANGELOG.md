# Changelog

All notable changes to ReplayLens are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.4.0] - 2026-12-22

### Share a session summary

Select **Export → Export summary only** in the inspector. The static HTML page shows token usage, step counts, estimated costs and findings by severity. It contains no prompts, source code, file paths, session IDs, scripts or hidden replay data. Use the [Node API](https://github.com/sx4im/replaylens/blob/v0.4.0/docs/plugins.md#node-api) or run it directly with Node.js 20 or later.

```bash
npx --yes --ignore-scripts replaylens@0.4.0 export ./session.jsonl --summary-only --out summary.html
```

### Check sessions in coding agents

The skill and Claude Code command now use `check --summary-only`. It reports aggregate JSON without paths, commands or evidence text. CI thresholds and exit codes are unchanged. First use can fetch a pinned npm version with install scripts disabled.

### Fixed

- Project path masking covers more mixed separators, escaped JSON paths and URL-encoded names. The session header also hides the project name. Full and masked replays still contain transcript data. [Choose what to share](https://github.com/sx4im/replaylens/blob/v0.4.0/docs/export-budget.md).
- Streaming and large-timeline tests now run separately from competing test workers with the same time and memory limits.

### Install in OpenCode, Claude Code and Codex

```bash
npx --yes skills add sx4im/replaylens --skill replaylens -g -y --agent opencode claude-code codex
```

Reopen the client and ask “Use ReplayLens to check the demo for token waste.” [Full changelog](https://github.com/sx4im/replaylens/blob/v0.4.0/CHANGELOG.md)

## [0.3.1] - 2026-12-22

### Fixed

- OpenCode can hide the project directory with `--sanitize` while leaving full paths in errors. A path-masked ReplayLens export now hides remaining error details and structured responses in this case. The source and live inspector keep their original data. Recreate affected 0.3.0 HTML replays before sharing. [Review the masking limits](https://github.com/sx4im/replaylens/blob/v0.3.1/docs/export-budget.md).
- The [agent skill and Claude Code plugin](https://github.com/sx4im/replaylens/blob/v0.3.1/docs/plugins.md#install-the-skill) now use the patched [CLI package](https://github.com/sx4im/replaylens/releases/download/v0.3.1/replaylens-0.3.1.tgz).

### Install in OpenCode, Claude Code and Codex

```bash
npx --yes skills add sx4im/replaylens --skill replaylens -g -y --agent opencode claude-code codex
```

Reopen your agent and ask “Use ReplayLens to check the demo for token waste.” [Full changelog](https://github.com/sx4im/replaylens/blob/v0.3.1/CHANGELOG.md)

## [0.3.0] - 2026-12-22

### Added

- Install the skill for OpenCode, Claude Code and Codex in one command. The skill can run the demo without a separate global CLI install. See the [integration guide](https://github.com/sx4im/replaylens/blob/v0.3.0/docs/plugins.md#install-the-skill).

  ```bash
  npx --yes skills add sx4im/replaylens --skill replaylens -g -y --agent opencode claude-code codex
  ```

- Inspect a saved OpenCode session export with `replaylens ./opencode.json` or pipe one to `replaylens check - --json`. OpenCode imports stay separate from automatic Claude Code and Codex discovery.
- Run `replaylens check --demo --json` to try the 15-step sample without opening personal logs. Add `--fail-on warning` to exercise a failing gate.
- Print the bundled USD table with `replaylens pricing --print`. [Pricing overrides](https://github.com/sx4im/replaylens/blob/v0.3.0/docs/pricing.md) support long-context tiers. The table now covers 48 model IDs.
- Add `--redact-secrets` to a CLI export or `redactSecrets: true` in Node. The inspector's redacted download now requests both credential and path masking. **Review every replay before sharing.** [Masking has limits](https://github.com/sx4im/replaylens/blob/v0.3.0/docs/export-budget.md).
- Install the bundled package directly from the [GitHub release archive](https://github.com/sx4im/replaylens/releases/download/v0.3.0/replaylens-0.3.0.tgz) with `npm install -g ./replaylens-0.3.0.tgz`.

### Fixed

- Protect source logs from accidental overwrites. Reject JSON and JSONL destinations, symlinks and source aliases. Write exports atomically and limit permissions on POSIX.
- Preserve sessions with duplicate IDs, filter subagent logs correctly and prevent stale scans from replacing fresh results. Large sessions use less retained memory.
- Count Claude usage once per record when message IDs are missing. Leave unknown built-in model variants unpriced. Track Codex file moves and deletions, literal edits and partial reads more accurately.
- Reach steps past 50,000 in the inspector and 2,000 in standalone HTML. Improve keyboard navigation, mobile controls, contrast and diff scrubbing. Offline replays now restrict script execution to the bundled viewer.
- Upgrade development dependencies and test the packed CLI across Linux, macOS and Windows.

[Full changelog](https://github.com/sx4im/replaylens/blob/v0.3.0/CHANGELOG.md)

## [0.2.1] - 2026-12-20

### Added

- Install the ReplayLens skill for Claude Code, Codex, Cursor, GitHub Copilot, Gemini CLI, OpenCode, Windsurf and other supported agents with one command. This creates user-level entries even for agents you haven't installed. See [installation options](https://github.com/sx4im/replaylens/blob/v0.2.1/docs/plugins.md#install-the-skill) to choose specific agents.

  ```bash
  npx --yes skills add sx4im/replaylens --skill replaylens -g -y --agent '*'
  ```

- Run `npx --yes replaylens@0.2.1 check --latest` to audit the latest local Claude Code or Codex transcript. The npm package now includes the skill, release notes and full changelog.
- Added a [state machine map](https://github.com/sx4im/replaylens/blob/v0.2.1/docs/state-machines.md) with transition owners, reset rules and regression checks.

### Fixed

- Kept session and step selection consistent across refreshes, filters, deep links and mobile drawer navigation. Delayed responses can no longer replace a newer selection.
- Kept the selected diff on refresh and stopped repeated selections from leaving the scrubber loading. Keyboard shortcuts respect open dialogs and handled events.
- Showed copy failures and prevented an older clipboard request from overwriting the latest result.
- Kept Codex tools paired with their results across metadata records, counted overlapping usage once and preserved repeated prompts in new turns.
- Prevented invalid pending tool limits from stalling either parser. Failed pricing loads can be retried.

[Full changelog](https://github.com/sx4im/replaylens/blob/v0.2.1/CHANGELOG.md)

## [0.2.0] - 2026-12-10

### Added

- OpenAI Codex CLI adapter in `@replaylens/core` (`packages/core/src/adapters/codex/`) supporting `$CODEX_HOME/sessions`, `~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`, flat `--dir` discovery, symlink traversal, subagent sidechain detection, multi-file `apply_patch` reconstruction for the Diff Scrubber, `repeatedReadDetector` integration, OpenAI `cached_input_tokens` and `token_count` delta deduplication, and graceful `unknown` step fallback ([docs/log-format-codex.md](docs/log-format-codex.md)).
- Built-in OpenAI/Codex model pricing (`gpt-5`, `gpt-5-mini`, `gpt-5-codex`, `gpt-5.1-codex`, `gpt-5.1-codex-mini`, `codex-mini-latest`, `o3`, `o4-mini`, `gpt-4.1`, `gpt-4.1-mini`) in `pricing.json`.
- Multi-adapter CLI and `SessionStore` discovery across all registered adapters with `--adapter all|claude-code|codex`, shared-directory header sniffing and deduplication, and adapter badges plus filter pills in the Web UI (`SessionList` and `TopBar`).
- CI and local waste gate command `replaylens check [session-or-file] [--dir <path>] [--adapter <id>] [--latest] [--json] [--fail-on high|warning|info]` with exit codes `0` (pass), `2` (gate failed), and `1` (operational error).
- Programmatic npm package API (`import { discoverSessions, inspectSession, analyzeSession, exportSessionHtml, createReplayLensServer } from 'replaylens'`) with self-contained TypeScript declarations (`dist/index.d.ts`) and zero runtime dependencies.
- Claude Code plugin manifest (`.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`), read-only `/replaylens:check` command (`commands/check.md`), cross-agent skill (`skills/replaylens/SKILL.md`), and guide ([docs/plugins.md](docs/plugins.md)).

## [0.1.0] - 2026-12-10

### Added

- Streaming byte-accurate JSONL reader (with UTF-8 BOM handling) and `AgentAdapter` interface in `@replaylens/core`.
- Claude Code adapter supporting `~/.claude/projects` and `CLAUDE_CONFIG_DIR` discovery, `--dir` override, symlink traversal, fallback titles from first user prompt, `message.id` usage deduplication, `tool_use`/`tool_result` pairing, and graceful `unknown` step fallback.
- User-editable model pricing table (`--pricing`) with Claude 4 / 4.5 / 4.6 and Bedrock/Vertex prefix matching, returning `null` (`N/A`) for unknown models instead of `$0.00`.
- Zero-runtime-dependency CLI (`npx replaylens`, `npx replaylens --demo`, `npx replaylens path/to/session.jsonl`) and local `127.0.0.1` HTTP server on default port `7420` (with automatic `7421..7430` port fallback, bounded LRU session cache, in-flight request deduplication, strict Host/Origin port validation, and strict Content-Security-Policy).
- Local web DevTools UI: session list with refresh, virtualized 50k+ step timeline, syntax-highlighted step detail with copyable `?step=` permalinks and collapsible outputs, one-click Web UI Export menu (Redacted or Full HTML), multi-facet filters + search, dark/light themes, keyboard navigation, React error boundary, and WCAG AA contrast.
- Diff Scrubber reconstructing per-file state across reads, edits, writes, and shell `mv`/`rm` commands, with `vs. Previous Step` / `vs. Session Start` toggles, mobile file selector, and explicit `Partial` badges when base file content was not logged.
- Pluggable waste detector framework with four built-in detectors (repeated reads excluding pagination, similar failing command retries, long no-edit stretches, oversized tool outputs >= 32 KB), deduplicated wasted token/cost estimates, and clickable Findings UI.
- Self-contained offline HTML export (`replaylens export <session> --out replay.html` and `GET /api/sessions/:id/export`) with strict offline CSP (`default-src 'none'`), XSS-safe embedded JSON, stderr privacy warning, `--redact-paths`, and documented 5 MB / 16 KB-per-step truncation budget.
