# Changelog

All notable changes to ReplayLens are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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
