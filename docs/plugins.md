# ReplayLens Plugin, Agent Skill, CI Gate & Programmatic API

ReplayLens ships as four interoperable surfaces from a single zero-dependency npm package and repository:

1. **Claude Code Plugin** (`.claude-plugin/plugin.json` + `/replaylens:check` slash command + skill)
2. **OpenAI Codex CLI & Agent Skill** (`skills/replaylens/SKILL.md`)
3. **CI / Senior-Dev Waste Gate CLI** (`replaylens check`)
4. **Programmatic Node.js / TypeScript Package** (`import { ... } from 'replaylens'`)

ReplayLens reads transcripts locally. Installing the package or skill downloads files. An agent that runs a check can see its output, so review the results before sharing them.

---

## 1. Claude Code Plugin

This repository includes a standard Claude Code plugin manifest at `.claude-plugin/plugin.json` and a self-hosted marketplace catalog at `.claude-plugin/marketplace.json`.

### Install from GitHub Marketplace

Inside Claude Code (one step on Claude Code 2.1.275+):

```text
/plugin install replaylens --marketplace sx4im/replaylens
```

Or in two steps:

```text
/plugin marketplace add sx4im/replaylens
/plugin install replaylens@replaylens
```

### Load Locally from a Checkout

```bash
claude --plugin-dir /path/to/replaylens
```

### Validate the Plugin Manifest

```bash
claude plugin validate .
```

### Included Commands & Skills

- **`/replaylens:check [args]`** (`commands/check.md`): Read-only audit of the latest local session (or a specific `.jsonl` file / `--demo` / `--adapter codex` / `--fail-on warning`). Reports steps, tokens, cost, and waste findings without modifying any files.
- **`replaylens` skill** (`skills/replaylens/SKILL.md`): Automatically triggered when you ask Claude Code to audit a session, investigate token waste or loops, run `replaylens check`, or export an offline HTML replay.

---

## 2. OpenAI Codex CLI & Cross-Agent Skill

`skills/replaylens/SKILL.md` follows the open Agent Skills specification and works directly in **OpenAI Codex CLI**, **Claude Code**, and other compatible coding agents.

### Install the skill

Run in a terminal with Node.js 20+ and Git. This [Skills CLI](https://github.com/vercel-labs/skills) command installs the skill at user scope for all supported agents. It can create directories for agents you don't use.

```bash
npx --yes skills add sx4im/replaylens --skill replaylens -g -y --agent '*'
```

To target specific agents, keep just the names you want. Use `--project` in place of `-g` for one repository.

```bash
npx --yes skills add sx4im/replaylens --skill replaylens -g -y --agent codex claude-code cursor github-copilot gemini-cli opencode windsurf
```

Reopen the agent, then ask “Use ReplayLens to check my latest Claude Code session.” The skill can run in any compatible agent. The transcript readers support Claude Code and Codex. The namespaced `/replaylens:check` command comes with the Claude Code plugin.

To check a session directly without installing a skill, run `npx --yes replaylens@latest check --latest`.

### Manual install for Codex CLI

Copy or symlink `skills/replaylens` into your user-level or project-level skills folder:

```bash
# User-level (available in every repo)
mkdir -p ~/.agents/skills
cp -R /path/to/replaylens/skills/replaylens ~/.agents/skills/replaylens

# Or project-level
mkdir -p .agents/skills
cp -R /path/to/replaylens/skills/replaylens .agents/skills/replaylens
```

Once installed, ask Codex:

- _"Check my latest Codex session for token waste with ReplayLens"_
- _"Audit `rollout-2026-12-01.jsonl` with ReplayLens and flag warning or higher findings"_
- _"Launch the ReplayLens demo"_

---

## 3. CI / Senior-Dev Waste Gate (`replaylens check`)

Use `replaylens check` in terminal workflows, pre-merge hooks, or CI pipelines to audit agent transcripts and fail builds when token waste exceeds a severity threshold.

```bash
replaylens check [session-or-file] [options]
```

### Options

| Flag                | Description                                                                       |
| ------------------- | --------------------------------------------------------------------------------- |
| `[session-or-file]` | Optional session ID or path to a `.jsonl` transcript (defaults to latest session) |
| `--latest`          | Audit the most recently modified discovered session                               |
| `--dir <path>`      | Override the sessions discovery directory                                         |
| `--adapter <id>`    | Filter by adapter: `all` (default), `claude-code`, or `codex`                     |
| `--pricing <path>`  | Custom pricing JSON table                                                         |
| `--json`            | Emit machine-readable JSON report to `stdout`                                     |
| `--fail-on <level>` | Exit with code `2` when any finding meets or exceeds `high`, `warning`, or `info` |

### Exit Codes

- `0` — Audit succeeded and passed `--fail-on` (or `--fail-on` was omitted).
- `1` — Operational error (invalid flags, unknown adapter, missing session/file, invalid pricing JSON).
- `2` — Waste gate failed (at least one finding met or exceeded `--fail-on`).

### Examples

```bash
# Audit your latest local session (Claude Code or Codex)
npx replaylens check --latest

# Audit only Codex sessions and output JSON
npx replaylens check --adapter codex --latest --json

# Gate a CI artifact transcript on high-severity waste
npx replaylens check ./artifacts/agent-run.jsonl --fail-on high
```

### GitHub Actions Example

```yaml
- name: Check agent transcript for waste
  run: npx --yes replaylens check ./agent-session.jsonl --fail-on warning --json > replaylens-report.json
```

---

## 4. Programmatic npm Package API

`replaylens` ships bundled ESM (`dist/index.js`) and self-contained TypeScript declarations (`dist/index.d.ts`) with **zero runtime dependencies**.

```bash
npm install replaylens
```

### Exported Functions

```ts
import {
  discoverSessions,
  inspectSession,
  analyzeSession,
  exportSessionHtml,
  createReplayLensServer,
  type SessionRef,
  type Finding,
  type Step,
} from 'replaylens';

// 1. Discover sessions across all adapters (Claude Code + Codex)
const refs: SessionRef[] = await discoverSessions({ adapter: 'all' });

// 2. Inspect steps, files, kind counts, totals, and findings for one session
const inspected = await inspectSession(refs[0]!);
console.log(inspected.session.title, inspected.steps.length, inspected.session.totals.costUsd);

// 3. Run waste detectors with an optional severity gate
const analysis = await analyzeSession('./trace.jsonl', { failOn: 'warning' });
if (!analysis.passed) {
  console.error(`${analysis.matchedFindings} findings exceeded warning threshold`);
}

// 4. Generate a self-contained offline HTML replay (path-redacted by default)
const exported = await exportSessionHtml(refs[0]!, {
  redactPaths: true,
  outPath: './replay.html',
});
console.log(`Wrote ${exported.filename} (${exported.byteLength} bytes)`);

// 5. Embed the local-only 127.0.0.1 HTTP server programmatically
const server = await createReplayLensServer({ port: 0, adapter: 'all' });
console.log(`Listening at ${server.url}`);
await server.close();
```
