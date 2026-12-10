<p align="center">
  <img src="docs/assets/logo.png" alt="ReplayLens logo" width="88" height="88" />
</p>

<h1 align="center">ReplayLens</h1>

<p align="center">
  Local DevTools for Claude Code and coding agents. Inspect 100 MB JSONL timelines, scrub file diffs step by step, catch token waste, and export offline HTML replays.
</p>

<p align="center">
  <a href="https://github.com/sx4im/replaylens/actions/workflows/ci.yml"><img src="https://github.com/sx4im/replaylens/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://www.npmjs.com/package/replaylens"><img src="https://img.shields.io/npm/v/replaylens" alt="npm version" /></a>
  <a href="https://github.com/sx4im/replaylens/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT" /></a>
  <a href="https://github.com/sx4im/replaylens/blob/main/package.json"><img src="https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg" alt="Node >= 20" /></a>
</p>

![ReplayLens inspecting a coding agent session](docs/assets/demo.gif)

_Recorded from [examples/sample-session.jsonl](examples/sample-session.jsonl) ([re-recording script](docs/demo-script.md))._

## Quickstart

Inspect your local Claude Code sessions (`~/.claude/projects`):

```bash
npx replaylens
```

Try it on the bundled sample session without pointing at your own logs:

```bash
npx replaylens --demo
```

Open a single `.jsonl` transcript directly:

```bash
npx replaylens path/to/session.jsonl
```

Export a session to a standalone offline HTML file with path redaction:

```bash
npx replaylens export sample-session --dir examples --out replay.html --redact-paths
```

Requires Node.js >= 20. Zero external runtime dependencies.

## What it does

Coding agent transcripts are multi-megabyte JSONL files mixing tool calls, tool results, wire metadata, and duplicate usage records. ReplayLens parses those logs locally on `127.0.0.1` so you can see what ran, what changed on disk, and where tokens went.

### Timeline

Streams 100 MB+ JSONL files in constant memory and virtualizes 50,000+ steps with kind filters, file filters, error-only and findings-only toggles, full-text search, keyboard navigation (`j`, `k`, `g`, `G`, `/`, `1`, `2`, `3`, `?`), copyable step links, and on-demand raw JSON hydration via file byte offsets.

### Diff scrubber

Reconstructs per-file state at any step from recorded reads, edits, writes, and shell `mv`/`rm` commands. Scrub with the slider or `[` and `]` keys, and switch between **vs. Previous Step** and **vs. Session Start**. When base file content was never logged, ReplayLens shows a **Partial** badge instead of inventing context.

### Waste detector

Runs four built-in detectors: repeated file reads (excluding paginated slices), similar failing command retry loops, long no-edit stretches, and oversized tool outputs (>= 32 KB). Calculates deduplicated wasted tokens and USD cost, with clickable `#step` chips that jump back to the exact step in the timeline.

### Offline HTML export

Export from the CLI (`replaylens export`) or the Web UI **Export** menu (Redacted or Full). Writes one self-contained `.html` file with inline data, `Content-Security-Policy: default-src 'none'`, XSS-safe JSON escaping, optional `--redact-paths`, stderr privacy warnings, and a 5 MB / 16 KB-per-step truncation budget ([docs/export-budget.md](docs/export-budget.md)).

## CLI options

| Command / Flag                  | Default              | Description                                                        |
| ------------------------------- | -------------------- | ------------------------------------------------------------------ |
| `replaylens [file.jsonl]`       | None                 | Launch local UI for `~/.claude/projects` or a single `.jsonl` file |
| `-p, --port <number>`           | `7420`               | Port on `127.0.0.1` (falls back to `7421..7430` if `7420` is busy) |
| `-d, --dir <path>`              | `~/.claude/projects` | Override sessions directory                                        |
| `--demo`                        | `false`              | Launch with the bundled `sample-session.jsonl`                     |
| `--pricing <path>`              | Built-in table       | Custom USD pricing JSON override (validated before server start)   |
| `--no-open`                     | `false`              | Do not open the browser automatically                              |
| `--include-sidechains`          | `false`              | Include subagent sidechain logs in the session list                |
| `export <id-or-file> -o <file>` | None                 | Export a self-contained offline `.html` replay                     |
| `--redact-paths`                | `false`              | Replace local `<HOME>` and `<PROJECT>` paths during export         |
| `--max-output-bytes <n>`        | `16384`              | Per-step output truncation cap for HTML export                     |
| `--max-export-mb <n>`           | `5`                  | Total HTML export size budget in MB                                |
| `CLAUDE_CONFIG_DIR`             | `~/.claude`          | Respected automatically when discovering Claude Code sessions      |

## Raw JSONL logs vs. ReplayLens

| Task                              | Raw `~/.claude/projects/*.jsonl`                        | ReplayLens                                                                              |
| --------------------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Follow tool call and result pairs | Manual grep by `tool_use_id` across lines               | Paired inline with duration, exit code, and collapsible output                          |
| Session token and cost totals     | Easy to double-count repeated `message.id` usage blocks | Deduplicated by `message.id` with Claude 4, 4.5, 4.6, and Bedrock pricing (`--pricing`) |
| See repo state at step N          | Replay edits mentally                                   | Diff Scrubber (`vs. Previous` / `vs. Session Start` + `Partial` badge)                  |
| Spot loops and context bloat      | Scroll through terminal history                         | Waste findings linked to exact `#step` chips                                            |
| Share a session with a teammate   | Paste raw JSONL or screenshots                          | Single offline `.html` replay with `--redact-paths`                                     |

## Privacy and security

ReplayLens runs locally with zero telemetry and zero outbound network requests.

- Binds strictly to `127.0.0.1` and rejects non-local `Host` and cross-origin or mismatched-port `Origin` headers.
- Opens source logs read-only. Never modifies or deletes your transcripts.
- Embeds HTML export data inline with `Content-Security-Policy: default-src 'none'` and prints a privacy warning to stderr on every CLI `export`.
- Security reporting: [SECURITY.md](SECURITY.md).

## Agent support

| Coding agent | Status          | Adapter                                            |
| ------------ | --------------- | -------------------------------------------------- |
| Claude Code  | Supported (v1)  | `packages/core/src/adapters/claude-code/`          |
| Codex CLI    | Planned (v1.1+) | [Issue spec](docs/issues/01-codex-cli-adapter.md)  |
| Cursor       | Planned (v1.1+) | [Issue spec](docs/issues/03-cursor-adapter.md)     |
| Gemini CLI   | Planned (v1.1+) | [Issue spec](docs/issues/02-gemini-cli-adapter.md) |

## Packages

- `packages/core`: Streaming JSONL reader, `AgentAdapter` interface, pricing calculator, diff reconstructor, waste detectors, and offline HTML exporter. Zero UI dependencies.
- `packages/cli`: Zero-runtime-dependency CLI and `127.0.0.1` HTTP server with bounded LRU caching, bundling `@replaylens/core` and the built web UI.
- `packages/web`: React + Tailwind DevTools UI using `@tanstack/react-virtual` and explicit state machines ([docs/state-machines.md](docs/state-machines.md)).

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) for local setup and the 30-minute adapter guide. Release notes live in [CHANGELOG.md](CHANGELOG.md), and community guidelines live in [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE)
