# ReplayLens integrations

ReplayLens reads Claude Code and OpenAI Codex CLI logs and [OpenCode session exports](log-format-opencode.md) locally. Installing the package, plugin or skill requires a download. An agent running a check can see its output. Keep reports private and use the demo for a first run.

## Claude Code plugin

Inside Claude Code, [install from the GitHub marketplace](https://code.claude.com/docs/en/plugins/install).

```text
/plugin install replaylens --marketplace sx4im/replaylens
```

If your client requires separate steps, use the marketplace name `replaylens`.

```text
/plugin marketplace add sx4im/replaylens
/plugin install replaylens@replaylens
```

Run `/replaylens:check --demo` for the bundled example or `/replaylens:check --adapter codex --latest` for your latest Codex session. The plugin includes the skill below. To test a checkout, run `claude plugin validate .` and `claude --plugin-dir .` from the repository root.

## Install the skill

Run one command in your terminal for OpenCode, Claude Code and Codex. Use Git and Node.js 22.20 or later for the [Skills CLI](https://github.com/vercel-labs/skills). The ReplayLens CLI itself supports Node.js 20 and later.

```bash
npx --yes skills add sx4im/replaylens --skill replaylens -g -y --agent opencode claude-code codex
```

The first `--yes` lets npx fetch the installer. `-g` installs for your user and `-y` accepts the installer prompts. Omit `-g` to limit installation to the current project. Keep only the agent names you use. The skill uses an installed ReplayLens 0.4.0 or later. With permission, it can run `npx --yes --ignore-scripts replaylens@0.4.0` on first use. This command disables install scripts. The skill stops if the required version is unavailable.

The skill and plugin run checks with `--summary-only`. The agent receives counts, costs and gate results without session names, paths, prompts or tool output. For individual steps and file history, open the session yourself in the local inspector.

Restart the client and ask “Use ReplayLens to check the demo for token waste.” You can also select the skill directly.

| Client                                                   | How to invoke or verify the skill                                                                                       |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| [OpenCode](https://opencode.ai/docs/skills/)             | Ask “Use the replaylens skill to check the demo.” Run `opencode debug skill` in a terminal to inspect available skills. |
| [Claude Code](https://code.claude.com/docs/en/skills)    | Type `/replaylens check the demo`. The separate marketplace plugin provides `/replaylens:check --demo`.                 |
| [Codex CLI](https://learn.chatgpt.com/docs/build-skills) | Type `$replaylens check the demo` or select it from `/skills`.                                                          |

The installer puts the skill under `~/.agents/skills/replaylens` for OpenCode and Codex and links it under `~/.claude/skills/replaylens` for Claude Code. For a manual install, copy the `skills/replaylens` directory from this repository to those locations. Check for an existing copy first.

Any of the three clients can inspect either JSONL format or an explicit [OpenCode JSON export](log-format-opencode.md). Try “Check my latest Codex session for repeated reads” or “Use ReplayLens to inspect this Claude Code log” with a path. For OpenCode, supply the session ID or export path, or ask for the latest OpenCode session. The skill can pipe an export from the OpenCode CLI into ReplayLens without creating a copy on disk. ReplayLens never opens the OpenCode database.

## CI checks

Install ReplayLens as a development dependency in the project that produces the transcript. Commit its lockfile and run `npm ci` before the job step below. A direct file path makes the input reproducible even when the runner has other sessions.

```yaml
- name: Check the agent transcript
  run: npx --offline replaylens check ./artifacts/run.jsonl --fail-on warning --json > report.json
```

The check exits with `0` on success, `1` on an operational error or `2` on a finding at or above the threshold. A failed gate still writes the JSON report. An operational failure can leave the redirected file empty. Use `--fail-on high` for high severity only, `warning` for warnings and higher, or `info` for all findings. Omit the flag for reporting only.

| JSON field           | What it contains                                                                 |
| -------------------- | -------------------------------------------------------------------------------- |
| `version`, `session` | ReplayLens version, source metadata, model and usage totals                      |
| `summary`            | Step count, duration, token totals, estimated USD cost and `hasUnknownModelCost` |
| `findings`           | Detector IDs, severity, associated step IDs, evidence and estimated waste        |
| `findingsSummary`    | Severity counts and deduplicated wasted tokens and cost                          |
| `gate`               | `failOn`, `passed` and `matchedFindings`                                         |

Standard reports can contain exact file paths and commands. Treat them as sensitive build artifacts. The HTML masking options do not apply to `check`.

To keep transcript text out of CI logs and agent responses, run `replaylens check ./artifacts/run.jsonl --summary-only --fail-on warning`. This mode implies `--json`. It keeps `summary`, `findingsSummary`, `gate.passed` and `gate.matchedFindings`. It adds `unknownSteps`, `detectorErrors` and counts in `byDetector`. All values are numbers, booleans or null. Operational errors omit source details. Exit codes are unchanged.

## Node API

Run `npm install replaylens`, then save this example as `inspect.mjs`. It expects a directory called `transcripts`. The package includes ESM and TypeScript declarations.

```js
import {
  discoverSessions,
  inspectSession,
  analyzeSession,
  exportSessionHtml,
  exportSummaryHtml,
  createReplayLensServer,
} from 'replaylens';

const dir = './transcripts';
const [ref] = await discoverSessions({ dir, adapter: 'all' });
if (!ref) throw new Error('No sessions found in ./transcripts');

const inspection = await inspectSession(ref, { includeRaw: true });
console.log(inspection.session.title, inspection.steps.length, inspection.files.length);

const analysis = await analyzeSession(ref, { failOn: 'warning' });
console.log(analysis.passed, analysis.matchedFindings);

const summary = await exportSummaryHtml(ref, { outPath: './summary.html' });
console.log(summary.byteLength);

const replay = await exportSessionHtml(ref, {
  redactPaths: true,
  redactSecrets: true,
  outPath: './replay.html',
});
console.log(replay.byteLength);

const server = await createReplayLensServer({ port: 0, dir });
try {
  const response = await fetch(new URL('/api/sessions', server.url));
  if (!response.ok) throw new Error('Could not list sessions');
  console.log(server.url, response.status);
} finally {
  await server.close();
}
```

`inspectSession`, `analyzeSession`, `exportSummaryHtml` and `exportSessionHtml` also accept a file path or session ID. Supply `pricingPath` for a [custom JSON table](pricing.md) or `pricingTable` for an in-memory table. Raw records are omitted from normal inspections unless requested.

`exportSummaryHtml` returns only `html`, `byteLength` and a generic `filename`. Use it for a [report of aggregate metrics](export-budget.md) without session identifiers or transcript text. Omit `outPath` on either export function to generate the document in memory.

`exportSessionHtml` defaults to `redactPaths: true` and `redactSecrets: false`. Both CLI flags are opt-in. The helper applies the masks to `html` and `bundle`. Its separate `session` and `findingsReport` properties contain original data. Always review an interactive replay before sharing it.
