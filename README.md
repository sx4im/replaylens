<p align="center">
  <img src="docs/assets/logo.png" alt="ReplayLens logo" width="88" height="88" />
</p>

<h1 align="center">ReplayLens</h1>

<p align="center">
  Local DevTools for Claude Code, OpenAI Codex CLI, and coding agents. Inspect 100 MB JSONL timelines, scrub file diffs step by step, catch token waste in terminal or CI, and export offline HTML replays.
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
  <a href="#plugins-and-agent-skills">Plugins &amp; Skills</a> &bull;
  <a href="#programmatic-api">API</a> &bull;
  <a href="#cli-reference">CLI Reference</a> &bull;
  <a href="#privacy-and-security">Privacy</a>
</p>

![ReplayLens inspecting a coding agent session](docs/assets/demo.gif)

_Recorded from [examples/sample-session.jsonl](examples/sample-session.jsonl) ([re-recording script](docs/demo-script.md))._

## Install

**Check your latest Claude Code or Codex session** in any terminal with Node.js 20+.

```bash
npx --yes replaylens@latest check --latest
```

**Install the ReplayLens skill** for all agents supported by the [Skills CLI](https://github.com/vercel-labs/skills), including Claude Code, Codex, Cursor, GitHub Copilot, Gemini CLI, OpenCode and Windsurf.

```bash
npx --yes skills add sx4im/replaylens --skill replaylens -g -y --agent '*'
```

This writes user-level skill entries, including for agents you haven't installed. [Target specific agents](docs/plugins.md#install-the-skill) to limit that scope. Start a new session and ask “Use ReplayLens to check my latest Codex session.” Any compatible agent can run the skill. ReplayLens reads Claude Code and Codex JSONL logs.

### Open the inspector

```bash
# Auto-discover local Claude Code (~/.claude/projects) and OpenAI Codex CLI (~/.codex/sessions) logs
npx replaylens

# Try immediately on the bundled sample session
npx replaylens --demo

# Also works with pnpm or bun
pnpm dlx replaylens
bunx replaylens
```

Or install globally for daily CLI use, or locally for the programmatic API:

```bash
npm install -g replaylens
# pnpm add -g replaylens
# bun add -g replaylens

# Programmatic Node.js / TypeScript package
npm install replaylens
```

Requires Node.js >= 20. Zero external runtime dependencies.

[Full changelog](CHANGELOG.md)

<!-- release-notes -->

## Commands

```bash
# 1. Inspect all local Claude Code and OpenAI Codex CLI sessions
replaylens

# 2. Filter discovery by adapter (all, claude-code, or codex)
replaylens --adapter codex
replaylens --adapter claude-code
replaylens --adapter all

# 3. Launch with the bundled sample session (no local logs required)
replaylens --demo

# 4. Open a single Claude Code or Codex .jsonl transcript directly
replaylens path/to/session.jsonl

# 5. Point at a custom directory, bind a specific port, and skip opening a browser
replaylens --dir /path/to/sessions --port 8080 --no-open

# 6. Include subagent sidechain logs in the session list
replaylens --include-sidechains

# 7. Use a custom model USD pricing table
replaylens --pricing ./pricing.json

# 8. Audit the latest session in your terminal or CI (exit code 2 if --fail-on threshold triggers)
replaylens check --latest
replaylens check --adapter codex --latest --json
replaylens check path/to/session.jsonl --fail-on warning

# 9. Export a session (by ID or .jsonl path) to a standalone offline HTML replay with path redaction
replaylens export <session-id-or-file> --out replay.html --redact-paths

# 10. Export with custom truncation limits
replaylens export <session-id-or-file> --out replay.html --redact-paths --max-output-bytes 8192 --max-export-mb 3

# 11. Show CLI usage or version
replaylens --help
replaylens --version
```

## Features

Coding agent transcripts are multi-megabyte JSONL files mixing tool calls, tool results, wire metadata, and duplicate usage records. ReplayLens parses Claude Code and OpenAI Codex CLI logs locally on `127.0.0.1` so you can inspect what ran, what changed on disk, and where tokens went.

### Multi-agent auto-discovery

Discovers both **Claude Code** (`~/.claude/projects`, `$CLAUDE_CONFIG_DIR/projects`) and **OpenAI Codex CLI** (`~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`, `$CODEX_HOME/sessions`) automatically. Use `--adapter all|claude-code|codex` to scope discovery, or filter by agent badge directly in the Web UI session list. See [docs/log-format-codex.md](docs/log-format-codex.md) for the Codex rollout parser specification.

### Timeline

Streams 100 MB+ JSONL logs in constant memory (benchmarked at ~2.2s and ~2.7 MB peak heap delta on a 105 MB synthetic session) and virtualizes 50,000+ steps at 60 fps. Includes kind filters, file filters, error-only and findings-only toggles, full-text search, copyable `?step=` links, and on-demand raw JSON hydration via file byte offsets.

### Diff scrubber

Reconstructs per-file state at any step from recorded reads, edits, writes, Codex `apply_patch` blocks, and shell `mv`/`rm` commands. Scrub with the slider or `[` and `]` keys, and toggle between **vs. Previous Step** and **vs. Session Start**. When base file content was never logged, ReplayLens shows a **Partial** badge with the recorded patch instead of inventing surrounding lines.

### Waste detector and CI gate (`replaylens check`)

Runs four built-in detectors: repeated file reads (3+ times, excluding paginated offset/limit slices), similar failing command retry loops (3+ times), long no-edit stretches (15+ steps), and oversized tool outputs (>= 32 KB). Calculates deduplicated wasted tokens and USD cost, with clickable `#step` chips in the UI.

Run `replaylens check` in local workflows or CI to audit any session without launching the browser UI:

- `--latest`: audit the most recently modified discovered session.
- `--json`: print a structured JSON report (`version`, `session`, `summary`, `findings`, `findingsSummary`, `gate`).
- `--fail-on high|warning|info`: exit with code `2` when any finding meets or exceeds the threshold (`0` on pass, `1` on operational error).

### Offline HTML export

Export from the CLI (`replaylens export`) or from the Web UI **Export** menu (Redacted or Full). Writes one self-contained `.html` file with inline data, `Content-Security-Policy: default-src 'none'`, XSS-safe JSON escaping, optional `--redact-paths`, stderr privacy warnings, and a 5 MB / 16 KB-per-step truncation budget ([docs/export-budget.md](docs/export-budget.md)).

## Plugins and agent skills

ReplayLens ships a Claude Code plugin manifest (`.claude-plugin/plugin.json`), a read-only `/replaylens:check` slash command, and a cross-agent skill (`skills/replaylens/SKILL.md`). Full details live in [docs/plugins.md](docs/plugins.md).

### Claude Code plugin

Install directly inside Claude Code:

```text
/plugin install replaylens --marketplace sx4im/replaylens
```

Or add the marketplace first and install:

```text
/plugin marketplace add sx4im/replaylens
/plugin install replaylens@replaylens
```

Run `/replaylens:check` inside Claude Code for a read-only waste audit of your latest local session (or pass `--adapter codex`, `--fail-on warning`, or a `.jsonl` path).

### Cross-agent skill

Use the [one-command install](#install) or [select individual agents](docs/plugins.md#install-the-skill). The npm package also includes `skills/replaylens/SKILL.md` for manual installation.

## Programmatic API

`replaylens` exports bundled ESM (`dist/index.js`) and self-contained TypeScript declarations (`dist/index.d.ts`) with zero external runtime dependencies.

```ts
import { discoverSessions, inspectSession, analyzeSession, exportSessionHtml } from 'replaylens';

// Discover Claude Code and Codex CLI sessions sorted newest-first
const refs = await discoverSessions({ adapter: 'all' });

// Inspect steps, touched files, token totals, and findings for one session
const inspected = await inspectSession(refs[0]!);
console.log(inspected.session.title, inspected.steps.length, inspected.session.totals.costUsd);

// Run waste detectors with an optional severity gate
const analysis = await analyzeSession('./session.jsonl', { failOn: 'warning' });
if (!analysis.passed) {
  console.error(`${analysis.matchedFindings} finding(s) met warning threshold`);
}

// Export a self-contained offline HTML replay
const exported = await exportSessionHtml(refs[0]!, {
  redactPaths: true,
  outPath: './replay.html',
});
console.log(`Wrote ${exported.filename} (${exported.byteLength} bytes)`);
```

See [docs/plugins.md](docs/plugins.md) for `createReplayLensServer` and full API options.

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

| Command / Flag                  | Default               | Description                                                                   |
| ------------------------------- | --------------------- | ----------------------------------------------------------------------------- |
| `replaylens [file.jsonl]`       | None                  | Launch local UI for discovered sessions or a single `.jsonl` file             |
| `-p, --port <number>`           | `7420`                | Port on `127.0.0.1` (falls back to `7421..7430` if `7420` is busy)            |
| `-d, --dir <path>`              | Native agent log dirs | Override sessions directory across selected adapters                          |
| `--adapter <id>`                | `all`                 | Filter adapter: `all`, `claude-code`, or `codex`                              |
| `--demo`                        | `false`               | Launch with the bundled `sample-session.jsonl`                                |
| `--pricing <path>`              | Built-in table        | Custom USD pricing JSON override (validated before server start)              |
| `--no-open`                     | `false`               | Do not open the browser automatically                                         |
| `--include-sidechains`          | `false`               | Include subagent sidechain logs in the session list                           |
| `check [session-or-file]`       | Latest session        | Run waste audit in terminal or CI (exit `0` pass, `2` gate failed, `1` error) |
| `--latest`                      | `false`               | Explicitly select the most recently modified session for `check`              |
| `--json`                        | `false`               | Emit structured JSON report to `stdout` for `check`                           |
| `--fail-on <level>`             | None                  | Fail `check` with exit code `2` on findings `>= high`, `warning`, or `info`   |
| `export <id-or-file> -o <file>` | None                  | Export a self-contained offline `.html` replay                                |
| `--redact-paths`                | `false`               | Replace local `<HOME>` and `<PROJECT>` paths during export                    |
| `--max-output-bytes <n>`        | `16384`               | Per-step output truncation cap for HTML export                                |
| `--max-export-mb <n>`           | `5`                   | Total HTML export size budget in MB                                           |
| `-h, --help`                    | `false`               | Print usage help                                                              |
| `-v, --version`                 | `false`               | Print package version                                                         |
| `CLAUDE_CONFIG_DIR`             | `~/.claude`           | Respected automatically when discovering Claude Code sessions                 |
| `CODEX_HOME`                    | `~/.codex`            | Respected automatically when discovering OpenAI Codex CLI sessions            |

<details>
<summary>Custom <code>--pricing</code> JSON format</summary>

Custom pricing overrides merge on top of the built-in Claude (4, 4.5, 4.6, Bedrock/Vertex) and OpenAI/Codex (`gpt-5`, `gpt-5-mini`, `gpt-5-codex`, `gpt-5.1-codex`, `gpt-5.1-codex-mini`, `codex-mini-latest`, `o3`, `o4-mini`, `gpt-4.1`, `gpt-4.1-mini`) pricing table. Unknown models report `N/A` instead of `$0.00`.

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

| Task                              | Raw Claude / Codex `.jsonl` logs                            | ReplayLens                                                                              |
| --------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| Follow tool call and result pairs | Manual grep by `tool_use_id` or `call_id` across lines      | Paired inline with duration, exit code, and collapsible output                          |
| Session token and cost totals     | Easy to double-count repeated usage blocks or cached tokens | Deduplicated by `message.id` or token-count deltas with Claude and OpenAI/Codex pricing |
| See repo state at step N          | Replay edits and `apply_patch` diffs mentally               | Diff Scrubber (`vs. Previous` / `vs. Session Start` + `Partial` badge)                  |
| Spot loops and context bloat      | Scroll through terminal history                             | Waste findings linked to `#step` chips and CI-ready `replaylens check --fail-on`        |
| Share a session with a teammate   | Paste raw JSONL or screenshots                              | Single offline `.html` replay with `--redact-paths`                                     |

## Privacy and security

ReplayLens runs locally with zero telemetry and zero outbound network requests.

- Binds strictly to `127.0.0.1` and rejects non-local `Host` and cross-origin or mismatched-port `Origin` headers.
- Opens source logs read-only. Never modifies or deletes your transcripts.
- Embeds HTML export data inline with `Content-Security-Policy: default-src 'none'` and prints a privacy warning to stderr on every CLI `export`.
- Security reporting: [SECURITY.md](SECURITY.md).

## Agent support

| Coding agent     | Status    | Adapter / Spec                                                               |
| ---------------- | --------- | ---------------------------------------------------------------------------- |
| Claude Code      | Supported | `packages/core/src/adapters/claude-code/`                                    |
| OpenAI Codex CLI | Supported | `packages/core/src/adapters/codex/` ([format doc](docs/log-format-codex.md)) |
| Cursor           | Planned   | [Issue spec](docs/issues/03-cursor-adapter.md)                               |
| Gemini CLI       | Planned   | [Issue spec](docs/issues/02-gemini-cli-adapter.md)                           |

## Packages

- `packages/core`: Streaming JSONL reader, `AgentAdapter` interface (Claude Code + OpenAI Codex CLI), pricing calculator, diff reconstructor, waste detectors, and offline HTML exporter. Zero UI dependencies.
- `packages/cli`: Zero-runtime-dependency CLI (`serve`, `check`, `export`), programmatic ESM + `.d.ts` npm package (`replaylens`), and `127.0.0.1` HTTP server with bounded LRU caching, bundling `@replaylens/core` and the built web UI.
- `packages/web`: React + Tailwind DevTools UI using `@tanstack/react-virtual` and explicit state machines ([docs/state-machines.md](docs/state-machines.md)).

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) for local setup and the 30-minute adapter guide. Release notes live in [CHANGELOG.md](CHANGELOG.md), plugin and API guides live in [docs/plugins.md](docs/plugins.md), and community guidelines live in [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## License

[MIT](LICENSE)
