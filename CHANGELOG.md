# Changelog

All notable changes to ReplayLens are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
