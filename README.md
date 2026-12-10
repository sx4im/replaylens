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
  <a href="https://www.npmjs.com/package/replaylens"><img src="https://img.shields.io/npm/dm/replaylens" alt="npm downloads" /></a>
  <a href="https://github.com/sx4im/replaylens/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT" /></a>
  <a href="https://github.com/sx4im/replaylens/blob/main/package.json"><img src="https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg" alt="Node >= 20" /></a>
</p>

<p align="center">
  <a href="#install">Install</a> &bull;
  <a href="#commands">Commands</a> &bull;
  <a href="#features">Features</a> &bull;
  <a href="#keyboard-shortcuts">Shortcuts</a> &bull;
  <a href="#cli-reference">CLI Reference</a> &bull;
  <a href="#privacy-and-security">Privacy</a>
</p>

![ReplayLens inspecting a coding agent session](docs/assets/demo.gif)

_Recorded from [examples/sample-session.jsonl](examples/sample-session.jsonl) ([re-recording script](docs/demo-script.md))._

## Install

Run directly without installing:

```bash
# Inspect your local Claude Code sessions (~/.claude/projects)
npx replaylens

# Try immediately on the bundled sample session
npx replaylens --demo

# Also works with pnpm or bun
pnpm dlx replaylens
bunx replaylens
```

Or install globally for daily use:

```bash
npm install -g replaylens
# pnpm add -g replaylens
# bun add -g replaylens
```

Requires Node.js >= 20. Zero external runtime dependencies.

## Commands

```bash
# 1. Inspect all local Claude Code sessions (~/.claude/projects or $CLAUDE_CONFIG_DIR/projects)
replaylens

# 2. Launch with the bundled sample session (no local logs required)
replaylens --demo

# 3. Open a single .jsonl transcript directly
replaylens path/to/session.jsonl

# 4. Point at a custom directory, bind a specific port, and skip opening a browser
replaylens --dir /path/to/sessions --port 8080 --no-open

# 5. Include subagent sidechain logs in the session list
replaylens --include-sidechains

# 6. Use a custom model USD pricing table
replaylens --pricing ./pricing.json

# 7. Export a session (by ID or .jsonl path) to a standalone offline HTML replay with path redaction
replaylens export <session-id-or-file> --out replay.html --redact-paths

# 8. Export with custom truncation limits
replaylens export <session-id-or-file> --out replay.html --redact-paths --max-output-bytes 8192 --max-export-mb 3

# 9. Show CLI usage or version
replaylens --help
replaylens --version
```

## Features

Coding agent transcripts are multi-megabyte JSONL files mixing tool calls, tool results, wire metadata, and duplicate usage records. ReplayLens parses those logs locally on `127.0.0.1` so you can see what ran, what changed on disk, and where tokens went.

### Timeline

Streams 100 MB+ JSONL logs in constant memory (benchmarked at ~2.2s and ~2.7 MB peak heap delta on a 105 MB synthetic session) and virtualizes 50,000+ steps at 60 fps. Includes kind filters, file filters, error-only and findings-only toggles, full-text search, copyable `?step=` links, and on-demand raw JSON hydration via file byte offsets.

### Diff scrubber

Reconstructs per-file state at any step from recorded reads, edits, writes, and shell `mv`/`rm` commands. Scrub with the slider or `[` and `]` keys, and toggle between **vs. Previous Step** and **vs. Session Start**. When base file content was never logged, ReplayLens shows a **Partial** badge with the recorded patch instead of inventing surrounding lines.

### Waste detector

Runs four built-in detectors: repeated file reads (3+ times, excluding paginated offset/limit slices), similar failing command retry loops (3+ times), long no-edit stretches (15+ steps), and oversized tool outputs (>= 32 KB). Calculates deduplicated wasted tokens and USD cost, with clickable `#step` chips that jump directly back into the timeline.

### Offline HTML export

Export from the CLI (`replaylens export`) or from the Web UI **Export** menu (Redacted or Full). Writes one self-contained `.html` file with inline data, `Content-Security-Policy: default-src 'none'`, XSS-safe JSON escaping, optional `--redact-paths`, stderr privacy warnings, and a 5 MB / 16 KB-per-step truncation budget ([docs/export-budget.md](docs/export-budget.md)).

## Keyboard shortcuts

| Key             | Action                                                  |
| --------------- | ------------------------------------------------------- |
| `j` / `↓`       | Select next step in timeline                            |
| `k` / `↑`       | Select previous step in timeline                        |
| `g` / `G`       | Jump to first or last step                              |
| `/`             | Focus timeline search box                               |
| `1` / `2` / `3` | Switch between Timeline, Diff Scrubber, and Findings    |
| `[` / `]`       | Jump to previous or next file mutation in Diff Scrubber |
| `?`             | Toggle keyboard shortcuts modal                         |
| `Esc`           | Close open modal, menu, or drawer                       |

## CLI reference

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
| `-h, --help`                    | `false`              | Print usage help                                                   |
| `-v, --version`                 | `false`              | Print package version                                              |
| `CLAUDE_CONFIG_DIR`             | `~/.claude`          | Respected automatically when discovering Claude Code sessions      |

<details>
<summary>Custom <code>--pricing</code> JSON format</summary>

Custom pricing overrides merge on top of the built-in Claude 4, 4.5, 4.6, and Bedrock/Vertex pricing table. Unknown models report `N/A` instead of `$0.00`.

```json
{
  "currency": "USD",
  "models": {
    "my-custom-model": {
      "inputPerMillion": 3.0,
      "outputPerMillion": 15.0,
      "cacheReadPerMillion": 0.3,
      "cacheWritePerMillion": 3.75
    }
  }
}
```

</details>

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
