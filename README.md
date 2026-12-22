<p align="center">
  <img src="docs/assets/logo.png" alt="" width="68" height="68" />
</p>

<h1 align="center">ReplayLens</h1>

<p align="center">
  A local session viewer for <strong>Claude Code</strong>, <strong>OpenAI Codex CLI</strong> and <strong>OpenCode</strong>.<br>
  Follow tool calls, replay file changes and find token waste in JSONL logs and OpenCode exports.
</p>

<p align="center">
  <a href="https://github.com/sx4im/replaylens/actions/workflows/ci.yml"><img src="https://github.com/sx4im/replaylens/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://www.npmjs.com/package/replaylens"><img src="https://img.shields.io/npm/v/replaylens" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/replaylens"><img src="https://img.shields.io/npm/dm/replaylens" alt="Monthly npm downloads" /></a>
  <a href="https://github.com/sx4im/replaylens/blob/main/LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="MIT license" /></a>
  <a href="https://github.com/sx4im/replaylens/blob/main/packages/cli/package.json"><img src="https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg" alt="Node.js 20 or later" /></a>
</p>

## Install in OpenCode, Claude Code and Codex

Run this once in a terminal to add the ReplayLens skill to all three agents for your user account. The [Skills CLI](https://github.com/vercel-labs/skills) requires Git and Node.js 22.20 or later.

```bash
npx --yes skills add sx4im/replaylens --skill replaylens -g -y --agent opencode claude-code codex
```

Reopen your agent and ask **“Use ReplayLens to check the demo for token waste.”** The skill can fetch the CLI on first use. No separate plugin install is required. The skill uses summary mode, so the agent receives counts and costs without transcript text. [Agent-specific commands and project-only setup](docs/plugins.md#install-the-skill).

## Try the demo

With Node.js 20 or later, open a sample session without reading your own logs.

```bash
npx replaylens@latest --demo
```

Open **Fix invoice discount edge case** and press `3`. The agent read the same file three times, retried a failing test three times and printed a large log. Select a step number to see what happened, then press `2` to inspect the file changes.

![ReplayLens demo showing a tool call timeline, file diff and findings for the invoice discount fix](docs/assets/demo.gif)

[Inspect your logs](#install) · [Check in CI](#check-a-session-in-ci) · [Export HTML](#export-an-offline-replay) · [Claude Code plugin](#claude-code-plugin) · [Node API](#programmatic-api) · [CLI reference](#cli-reference)

## Install

With Node.js 20 or later, run the pinned v0.4.0 CLI from npm in one command. This opens the bundled demo. Replace `--demo` with a file name to inspect a session.

```bash
npx --yes --ignore-scripts replaylens@0.4.0 --demo
```

For repeated use, install the latest npm release. Check the installed version before working with real logs. Use 0.4.0 or later for summary-only checks and exports.

```bash
npm install -g replaylens
replaylens --version
```

You can also download the [v0.4.0 package](https://github.com/sx4im/replaylens/releases/download/v0.4.0/replaylens-0.4.0.tgz) and run `npm install -g ./replaylens-0.4.0.tgz` from the download directory.

**Check `replaylens --version` before using `check --demo`.** Versions before 0.3.0 can select a real session for that command. The interactive `--demo` above uses the bundled example.

The inspector listens on `127.0.0.1`. ReplayLens opens logs read-only, never runs recorded commands and sends no telemetry. Installing with a package manager requires a download. The published package has no external runtime dependencies.

### Commands

```bash
replaylens --adapter codex
replaylens --adapter claude-code
replaylens path/to/session.jsonl
replaylens path/to/opencode.json
replaylens --dir ./transcripts --no-open --port 0
replaylens check --latest
replaylens check --adapter codex --latest --json
```

With Node.js installed, you can also run `pnpm dlx replaylens@0.4.0 --demo` or `bunx replaylens@0.4.0 --demo`. Pin the version because a package manager's [minimum release age](https://pnpm.io/settings/dependency-resolution#minimumreleaseage) can select an older CLI.

### Agent support

| Session format                               | Default discovery                            | Custom location                                      |
| -------------------------------------------- | -------------------------------------------- | ---------------------------------------------------- |
| [Claude Code](docs/log-format.md)            | `~/.claude/projects`                         | `$CLAUDE_CONFIG_DIR/projects`                        |
| [OpenAI Codex CLI](docs/log-format-codex.md) | `~/.codex/sessions`, including dated folders | `$CODEX_HOME/sessions`                               |
| [OpenCode](docs/log-format-opencode.md)      | Explicit import only                         | `replaylens ./opencode.json` or `replaylens check -` |

Use `--dir` for a directory with both JSONL formats. Use `--include-sidechains` to include subagent logs. When two files share a session ID, later paths get a suffix such as `~2`. For a repeatable check, pass the exact file path.

### Check an OpenCode session

Choose a session ID with `opencode session list`. Replace `ses_example` with that ID to pass the export directly to a check without saving another copy.

```bash
opencode export ses_example | replaylens check - --json
```

For the interactive timeline, open a saved OpenCode export with `replaylens ./opencode.json`. ReplayLens accepts a single JSON session up to 128 MiB. It does not scan JSON files or open the OpenCode database. [Export format and CLI versions](docs/log-format-opencode.md).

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

For a CI log or an agent, use `--summary-only` to keep paths, commands, identifiers and other transcript text out of the report. It implies `--json` and preserves the same exit codes.

```bash
replaylens check ./artifacts/run.jsonl --summary-only --fail-on warning
```

To test the gate without a transcript on ReplayLens 0.3.0 or later, run `replaylens check --demo --fail-on warning`. The [bundled example](examples/sample-session.jsonl) has **15 steps and 3 warnings**, so this command exits with `2`.

## Export an offline replay

**Sharing usage or cost figures?** Choose **Export → Export summary only** in the inspector or run this command with ReplayLens 0.4.0 or later.

```bash
replaylens export ./session.jsonl --summary-only --out summary.html
```

The [static summary](docs/export-budget.md) contains step and token counts, estimated costs, finding counts by severity and estimated waste. It omits prompts, tool output, source code, paths, identifiers and raw records. Check that the totals themselves are appropriate to share.

For an interactive replay with the underlying evidence, use both masking filters.

```bash
replaylens export ./session.jsonl --out replay.html --redact-paths --redact-secrets
```

Open `replay.html` in a browser with the server stopped. The timeline, findings and file snapshots are embedded. The CLI can replace an existing regular HTML file. Choose a separate destination from your transcript.

**Review the file before sharing it.** Path redaction masks recognized project and home directories. Secret masking looks for common AWS, GitHub, OpenAI, Anthropic and Bearer token patterns. Prompts, code, paths and other sensitive data can remain. Neither option is enabled by default in the CLI. The inspector's **Export HTML (Redacted)** applies both.

## Claude Code plugin

If you prefer the namespaced `/replaylens:check` command, install the plugin inside Claude Code. It includes the skill.

```text
/plugin install replaylens --marketplace sx4im/replaylens
```

Try `/replaylens:check --demo`. See [plugin setup and skill scopes](docs/plugins.md) for more options.

## Programmatic API

Install `npm install replaylens` in your project. The ESM package includes TypeScript declarations.

```js
import { analyzeSession, exportSessionHtml, exportSummaryHtml } from 'replaylens';

const file = './session.jsonl';
const result = await analyzeSession(file, { failOn: 'warning' });
console.log(result.summary.totalFindings, result.passed);

await exportSummaryHtml(file, { outPath: './summary.html' });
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

| Command or flag                                    | Behavior                                                                            |
| -------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `replaylens [file.jsonl]` · `replaylens file.json` | Open one log or discover local sessions.                                            |
| `--demo`                                           | Use only the bundled example in the inspector or `check`.                           |
| `--adapter all\|claude-code\|codex\|opencode`      | Select a reader. OpenCode requires a file or pipe.                                  |
| `-d, --dir <path>` · `--include-sidechains`        | Override discovery or include subagent sessions.                                    |
| `-p, --port <number>` · `--no-open`                | Default port is `7420` with fallback if busy. Use `0` for a free port.              |
| `check [id-or-file]` · `--latest` · `check -`      | Check the latest JSONL by default or read an OpenCode export with `-`.              |
| `--json` · `--fail-on high\|warning\|info`         | Write a machine-readable report or set a failure threshold.                         |
| `pricing --print` · `--pricing <file>`             | Print the built-in table or supply [custom model prices](docs/pricing.md).          |
| `export <id-or-file> -o <file>`                    | Write standalone HTML. `--out` also works.                                          |
| `--summary-only`                                   | Write aggregate JSON for `check` or static HTML for `export`.                       |
| `--redact-paths` · `--redact-secrets`              | Request each export filter independently.                                           |
| `--max-output-bytes <n>` · `--max-export-mb <n>`   | Adjust the 16 KiB per-field limit and 5 MiB [export budget](docs/export-budget.md). |
| `-h, --help` · `-v, --version`                     | Show usage or version.                                                              |

Costs are estimates based on recorded usage and bundled USD rates. Missing model prices appear as `N/A`. A trailing `+` means some usage was unpriced. [Pricing assumptions and sources](docs/pricing.md).

## Privacy and security

The inspector checks local Host and Origin headers. Offline replays require no external resources. Keep transcripts, reports and exports out of public repositories. Use [private security reporting](SECURITY.md) for sensitive issues.

## Contributing

See the [adapter guide](CONTRIBUTING.md), [state machines](docs/state-machines.md), [demo recording instructions](docs/demo-script.md) and [code of conduct](CODE_OF_CONDUCT.md).

[Changelog](CHANGELOG.md) · [MIT license](LICENSE)

<!-- release-notes -->
