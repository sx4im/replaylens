# ReplayLens integrations

ReplayLens reads Claude Code and OpenAI Codex CLI transcripts locally. Installing the package, plugin or skill requires a download. An agent running a check can see its output. Keep reports private and use the demo for a first run.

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

Use the [Skills CLI](https://github.com/vercel-labs/skills) with Git and Node.js 20 or later. This command installs the skill for two agents in the current project.

```bash
npx skills add sx4im/replaylens --skill replaylens --agent codex claude-code
```

Keep only the agent names you use. Add `-g` for a user-wide install or `-y` to accept the installation prompts. A quoted `--agent '*'` selects every supported agent and can create directories for agents you have never installed. The **agent running the skill** and the **format of the log** are separate choices. For instance, Codex can inspect a Claude Code transcript.

To install manually from a checkout, copy the `skills/replaylens` directory to `.agents/skills/replaylens` in your project or `~/.agents/skills/replaylens` in your home directory. Reopen the agent, then ask “Use ReplayLens to check the demo for token waste.”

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

Reports can contain exact file paths and commands. Treat them as sensitive build artifacts. The HTML masking options do not apply to `check`.

## Node API

Run `npm install replaylens`, then save this example as `inspect.mjs`. It expects a directory called `transcripts`. The package includes ESM and TypeScript declarations.

```js
import {
  discoverSessions,
  inspectSession,
  analyzeSession,
  exportSessionHtml,
  createReplayLensServer,
} from 'replaylens';

const dir = './transcripts';
const [ref] = await discoverSessions({ dir, adapter: 'all' });
if (!ref) throw new Error('No sessions found in ./transcripts');

const inspection = await inspectSession(ref, { includeRaw: true });
console.log(inspection.session.title, inspection.steps.length, inspection.files.length);

const analysis = await analyzeSession(ref, { failOn: 'warning' });
console.log(analysis.passed, analysis.matchedFindings);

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

`inspectSession`, `analyzeSession` and `exportSessionHtml` also accept a file path or session ID. Supply `pricingPath` for a [custom JSON table](pricing.md) or `pricingTable` for an in-memory table. Raw records are omitted from normal inspections unless requested.

The Node export helper defaults to `redactPaths: true` and `redactSecrets: false`. Both CLI flags are opt-in. The helper applies the masks to `html` and `bundle`. Its separate `session` and `findingsReport` properties contain original data. Omit `outPath` to generate the replay in memory. Always review [the export](export-budget.md) before sharing it.
