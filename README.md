<p align="center">
  <img src="docs/assets/logo.png" alt="" width="68" height="68" />
</p>

<h1 align="center">ReplayLens</h1>

<p align="center">
  A local session viewer for <strong>Claude Code</strong> and <strong>OpenAI Codex CLI</strong>.<br>
  Follow tool calls, replay file changes and find token waste in JSONL logs.
</p>

<p align="center">
  <a href="https://github.com/sx4im/replaylens/actions/workflows/ci.yml"><img src="https://github.com/sx4im/replaylens/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://www.npmjs.com/package/replaylens"><img src="https://img.shields.io/npm/v/replaylens" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/replaylens"><img src="https://img.shields.io/npm/dm/replaylens" alt="Monthly npm downloads" /></a>
  <a href="https://github.com/sx4im/replaylens/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="MIT license" /></a>
  <a href="https://github.com/sx4im/replaylens/blob/main/packages/cli/package.json"><img src="https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg" alt="Node.js 20 or later" /></a>
</p>

## Try the demo

With Node.js 20 or later, open a sample session without reading your own logs.

```bash
npx replaylens@latest --demo
```

Open **Fix invoice discount edge case** and press `3`. The agent read the same file three times, retried a failing test three times and printed a large log. Select a step number to see what happened, then press `2` to inspect the file changes.

![ReplayLens demo showing a tool call timeline, file diff and findings for the invoice discount fix](docs/assets/demo.gif)

[Inspect your logs](#install) · [Check in CI](#check-a-session-in-ci) · [Export HTML](#export-an-offline-replay) · [Plugin and skill](#plugins-and-agent-skills) · [Node API](#programmatic-api) · [CLI reference](#cli-reference)

## Install

Run `npx replaylens@latest` to discover local sessions, or install the CLI for repeated use.

```bash
npm install -g replaylens
replaylens
```

For a pinned build, download the [v0.3.0 package](https://github.com/sx4im/replaylens/releases/download/v0.3.0/replaylens-0.3.0.tgz) and run `npm install -g ./replaylens-0.3.0.tgz` from the download directory.

**Check `replaylens --version` before using `check --demo`.** Versions before 0.3.0 can select a real session for that command. The interactive `--demo` above uses the bundled example.

The inspector listens on `127.0.0.1`. ReplayLens opens logs read-only, never runs recorded commands and sends no telemetry. Installing with a package manager requires a download. The published package has no external runtime dependencies.

### Commands

```bash
replaylens --adapter codex
replaylens --adapter claude-code
replaylens path/to/session.jsonl
replaylens --dir ./transcripts --no-open --port 0
replaylens check --latest
replaylens check --adapter codex --latest --json
```

For a one-off run, `pnpm dlx replaylens --demo` and `bunx replaylens --demo` also work with Node.js installed.

### Agent support

| Session format                               | Default discovery                            | Custom location               |
| -------------------------------------------- | -------------------------------------------- | ----------------------------- |
| [Claude Code](docs/log-format.md)            | `~/.claude/projects`                         | `$CLAUDE_CONFIG_DIR/projects` |
| [OpenAI Codex CLI](docs/log-format-codex.md) | `~/.codex/sessions`, including dated folders | `$CODEX_HOME/sessions`        |

Use `--dir` for a directory with both formats. Use `--include-sidechains` to include subagent logs. When two files share a session ID, later paths get a suffix such as `~2`. For a repeatable check, pass the exact file path.

## Features

| Question                      | Where to look                                                                                                                                                                                                                 |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| What did the agent run?       | **Timeline** pairs tool calls with results. Search commands, paths and output, filter errors, then inspect the raw JSON or copy a link to the step.                                                                           |
| Which edit changed this file? | **Diff** reconstructs reads, writes, edits, Codex patches and recorded moves or deletions. Compare against the previous step or session start. **Partial** means the log lacks enough evidence for a complete reconstruction. |
| Where did the tokens go?      | **Findings** links repeated reads, failed retries, long stretches without edits and large tool outputs to their steps. The session estimate counts overlapping findings once.                                                 |

The parser streams JSONL. The inspector retains session details in memory and loads raw records on demand. A virtual timeline displays large sessions in pages. Memory use depends on the session and its largest records. Try the [sample JSONL](examples/sample-session.jsonl) or see the [streaming benchmark](https://github.com/sx4im/replaylens/blob/main/packages/core/src/perf/streaming-perf.test.ts).

## Check a session in CI

```bash
replaylens check ./artifacts/run.jsonl --fail-on warning --json > report.json
```

| Exit code | Meaning                                                                                 |
| --------- | --------------------------------------------------------------------------------------- |
| `0`       | Analysis succeeded and the threshold passed, or no threshold was set.                   |
| `1`       | The command, file or pricing configuration could not be processed.                      |
| `2`       | At least one finding reached the selected severity. The JSON report is still available. |

`--fail-on warning` includes high and warning findings. Use `high` to block only the highest severity, or `info` for every finding. [See the report fields and GitHub Actions example](docs/plugins.md#ci-checks).

To test the gate without a transcript on ReplayLens 0.3.0 or later, run `replaylens check --demo --fail-on warning`. The [bundled example](examples/sample-session.jsonl) has **15 steps and 3 warnings**, so this command exits with `2`.

## Export an offline replay

```bash
replaylens export ./session.jsonl --out replay.html --redact-paths --redact-secrets
```

Open `replay.html` in a browser with the server stopped. The timeline, findings and file snapshots are embedded. The CLI can replace an existing regular HTML file. Choose a separate destination from your transcript.

**Review the file before sharing it.** Path redaction masks recognized project and home directories. Secret masking looks for common AWS, GitHub, OpenAI, Anthropic and Bearer token patterns. Prompts, code, paths and other sensitive data can remain. Neither option is enabled by default in the CLI. The inspector's **Export HTML (Redacted)** applies both.

## Plugins and agent skills

Install the ReplayLens skill for Codex and Claude Code in the current project.

```bash
npx skills add sx4im/replaylens --skill replaylens --agent codex claude-code
```

Or install the Claude Code plugin inside Claude Code.

```text
/plugin install replaylens --marketplace sx4im/replaylens
```

Run `/replaylens:check` or ask your agent to check the latest Codex session for token waste. The agent can see the report. [Plugin setup, skill scopes and manual installation](docs/plugins.md) cover other configurations.

## Programmatic API

Install `npm install replaylens` in your project. The ESM package includes TypeScript declarations.

```js
import { analyzeSession, exportSessionHtml } from 'replaylens';

const file = './session.jsonl';
const result = await analyzeSession(file, { failOn: 'warning' });
console.log(result.summary.totalFindings, result.passed);

await exportSessionHtml(file, {
  outPath: './replay.html',
  redactPaths: true,
  redactSecrets: true,
});
```

[Discover sessions, inspect raw steps or embed the local server](docs/plugins.md#node-api).

## Keyboard shortcuts

| Keys                   | Inspector action                                   |
| ---------------------- | -------------------------------------------------- |
| `j` / `k` or `↓` / `↑` | Move between timeline steps                        |
| `g` / `G`              | Go to the first or last visible step               |
| `/`                    | Search steps                                       |
| `1` / `2` / `3`        | Open Timeline, Diff or Findings                    |
| `[` / `]`              | Jump to the previous or next file mutation         |
| `?` / `Esc`            | Show shortcuts or dismiss a dialog, menu or drawer |

## CLI reference

| Command or flag                                  | Behavior                                                                            |
| ------------------------------------------------ | ----------------------------------------------------------------------------------- |
| `replaylens [file.jsonl]`                        | Open one log or discover local sessions.                                            |
| `--demo`                                         | Use only the bundled example in the inspector or `check`.                           |
| `--adapter all\|claude-code\|codex`              | Select a reader. Defaults to `all`.                                                 |
| `-d, --dir <path>` · `--include-sidechains`      | Override discovery or include subagent sessions.                                    |
| `-p, --port <number>` · `--no-open`              | Default port is `7420` with fallback if busy. Use `0` for a free port.              |
| `check [id-or-file]` · `--latest`                | Analyze a session. The most recently modified log is the default.                   |
| `--json` · `--fail-on high\|warning\|info`       | Write a machine-readable report or set a failure threshold.                         |
| `pricing --print` · `--pricing <file>`           | Print the built-in table or supply [custom model prices](docs/pricing.md).          |
| `export <id-or-file> -o <file>`                  | Write standalone HTML. `--out` also works.                                          |
| `--redact-paths` · `--redact-secrets`            | Request each export filter independently.                                           |
| `--max-output-bytes <n>` · `--max-export-mb <n>` | Adjust the 16 KiB per-field limit and 5 MiB [export budget](docs/export-budget.md). |
| `-h, --help` · `-v, --version`                   | Show usage or version.                                                              |

Costs are estimates based on recorded usage and bundled USD rates. Missing model prices appear as `N/A`. A trailing `+` means some usage was unpriced. [Pricing assumptions and sources](docs/pricing.md).

## Privacy and security

The inspector checks local Host and Origin headers. Offline replays require no external resources. Keep transcripts, reports and exports out of public repositories. Use [private security reporting](SECURITY.md) for sensitive issues.

## Contributing

See the [adapter guide](CONTRIBUTING.md), [state machines](docs/state-machines.md), [demo recording instructions](docs/demo-script.md) and [code of conduct](CODE_OF_CONDUCT.md).

[Changelog](CHANGELOG.md) · [MIT license](LICENSE)

<!-- release-notes -->
