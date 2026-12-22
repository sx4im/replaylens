import {
  compareSeverity,
  CORE_VERSION,
  DEFAULT_DETECTORS,
  getAdapter,
  getDefaultPricingTable,
  loadPricingTable,
  runDetectors,
  summarizeSession,
  type Finding,
  type FindingsReport,
  type FindingSeverity,
  type ParsedSessionMetadata,
  type Session,
  type SessionRef,
  type Step,
  type Usage,
} from '@replaylens/core';
import type { CheckCommand, CliRuntimeDeps } from './cli.js';
import { demoFilePath } from './demo-session.js';
import { readOpenCodeStdin } from './opencode-import.js';
import {
  buildDirectFileRef,
  discoverSessionRefs,
  resolveSessionTarget,
  streamSessionWithAdapter,
} from './session-resolver.js';
import { terminalLine } from './terminal.js';

/** Structured JSON output emitted by `replaylens check --json`. */
export interface CheckReportJson {
  version: string;
  session: Session;
  summary: {
    steps: number;
    tokens: {
      input: number;
      output: number;
      cacheRead: number;
      cacheWrite: number;
      total: number;
    };
    costUsd: number | null;
    hasUnknownModelCost: boolean;
    durationMs: number | null;
  };
  findings: Finding[];
  findingsSummary: FindingsReport['summary'];
  gate: {
    failOn: FindingSeverity | null;
    passed: boolean;
    matchedFindings: number;
  };
}

/** Aggregate-only check output. Every leaf is a number, boolean or null. */
export interface CheckSummaryJson {
  summary: CheckReportJson['summary'];
  unknownSteps: number;
  findingsSummary: FindingsReport['summary'];
  byDetector: Record<string, number>;
  detectorErrors: number;
  gate: Pick<CheckReportJson['gate'], 'passed' | 'matchedFindings'>;
}

function formatCheckMetrics(report: CheckReportJson, detectorErrors: number): string {
  // Both summaries are computed counters. Never copy the session or finding
  // objects, even if a new log format or detector gains additional fields.
  const byDetector = Object.fromEntries(
    DEFAULT_DETECTORS.map(({ id }) => [
      id,
      report.findings.filter((f) => f.detectorId === id).length,
    ]),
  );
  const metrics: CheckSummaryJson = {
    summary: report.summary,
    unknownSteps: report.session.totals.unknownSteps,
    findingsSummary: report.findingsSummary,
    byDetector,
    detectorErrors,
    gate: { passed: report.gate.passed, matchedFindings: report.gate.matchedFindings },
  };
  // Fail closed before writing any output if a future field introduces free text.
  return JSON.stringify(
    metrics,
    (_key, value: unknown) => {
      if (typeof value === 'string') throw new Error('Unexpected text in check summary');
      return value;
    },
    2,
  );
}

function sumUsage(usage: Usage): number {
  return usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
}

function formatUsd(costUsd: number | null, hasUnknown: boolean): string {
  if (costUsd === null) {
    return 'N/A';
  }
  const formatted =
    costUsd > 0 && costUsd < 0.01 ? `$${costUsd.toFixed(4)}` : `$${costUsd.toFixed(2)}`;
  return hasUnknown ? `${formatted}+` : formatted;
}

function formatDurationMs(durationMs: number | null): string {
  if (durationMs === null) return 'n/a';
  if (durationMs < 1_000) return `${durationMs}ms`;
  const secs = durationMs / 1_000;
  if (secs < 60) return `${secs.toFixed(1)}s`;
  const mins = Math.floor(secs / 60);
  const rem = Math.round(secs % 60);
  return `${mins}m ${rem}s`;
}

function formatSeverityTag(severity: FindingSeverity): string {
  if (severity === 'high') return '[HIGH]   ';
  if (severity === 'warning') return '[WARNING]';
  return '[INFO]   ';
}

function formatTerminalSummary(report: CheckReportJson): string {
  const { session, summary, findings, findingsSummary, gate } = report;
  const adapterLabel = getAdapter(session.adapter)?.name ?? session.adapter;
  const heading = session.title ?? session.id;
  const lines: string[] = [
    `ReplayLens Check — ${heading}`,
    `Session:  ${session.id} (${adapterLabel})`,
    `Project:  ${session.projectName} (${session.projectPath})`,
    `Steps:    ${summary.steps.toLocaleString()} | Duration: ${formatDurationMs(summary.durationMs)} | Cost: ${formatUsd(summary.costUsd, summary.hasUnknownModelCost)}`,
    `Tokens:   ${summary.tokens.total.toLocaleString()} (in ${summary.tokens.input.toLocaleString()}, out ${summary.tokens.output.toLocaleString()}, cache read ${summary.tokens.cacheRead.toLocaleString()}, cache write ${summary.tokens.cacheWrite.toLocaleString()})`,
    `Findings: ${findingsSummary.totalFindings} (high: ${findingsSummary.bySeverity.high}, warning: ${findingsSummary.bySeverity.warning}, info: ${findingsSummary.bySeverity.info}) | Est. Waste: ${formatUsd(findingsSummary.wastedCostUsd, findingsSummary.hasUnknownModelCost)}`,
  ];

  if (findings.length === 0) {
    lines.push('', 'No waste findings detected.');
  } else {
    lines.push('');
    for (const f of findings) {
      const wasteStr =
        f.wastedCostUsd !== undefined && f.wastedCostUsd !== null
          ? `, ~${formatUsd(f.wastedCostUsd, false)}`
          : '';
      lines.push(
        `  ${formatSeverityTag(f.severity)} ${f.title} (${f.detectorId}, ${f.stepIds.length} ${f.stepIds.length === 1 ? 'step' : 'steps'}${wasteStr})`,
      );
      lines.push(`            ${f.description}`);
    }
  }

  if (gate.failOn !== null) {
    lines.push('');
    if (gate.passed) {
      lines.push(`Gate:     PASSED (--fail-on ${gate.failOn})`);
    } else {
      lines.push(
        `Gate:     FAILED (--fail-on ${gate.failOn}: ${gate.matchedFindings} ${gate.matchedFindings === 1 ? 'finding' : 'findings'} met threshold)`,
      );
    }
  }

  return `${lines.map(terminalLine).join('\n')}\n`;
}

/**
 * Executes `replaylens check [session-or-file | -] [--latest] [--json] [--fail-on ...]`.
 * Returns `0` when passing, `2` when findings meet `--fail-on`, and `1` on operational errors.
 */
export async function executeCheckCommand(
  cmd: CheckCommand,
  io: Pick<CliRuntimeDeps, 'stdin' | 'stdout' | 'stderr'>,
): Promise<number> {
  if (!cmd.summaryOnly) return runCheck(cmd, io);
  // Filesystem, parser and pricing errors can quote untrusted input.
  const reportError = () =>
    io.stderr('Error: Could not summarize the session. Check the source and pricing options.\n');
  try {
    return await runCheck(cmd, { ...io, stderr: reportError });
  } catch {
    reportError();
    return 1;
  }
}

async function runCheck(
  cmd: CheckCommand,
  io: Pick<CliRuntimeDeps, 'stdin' | 'stdout' | 'stderr'>,
): Promise<number> {
  let ref: SessionRef | null = null;
  try {
    if (cmd.demo) {
      ref = await buildDirectFileRef(demoFilePath, 'claude-code');
      if (!ref) throw new Error('Bundled demo session not found.');
    } else if (cmd.session === '-') {
      ref = await readOpenCodeStdin(io.stdin, cmd.adapter);
    } else if (cmd.session) {
      ref = await resolveSessionTarget(cmd.session, {
        dir: cmd.dir,
        adapter: cmd.adapter,
        includeSidechains: true,
      });
    } else {
      const refs = await discoverSessionRefs({
        dir: cmd.dir,
        adapter: cmd.adapter,
        includeSidechains: cmd.includeSidechains,
      });
      ref = refs[0] ?? null;
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`Error: ${terminalLine(msg)}\n`);
    return 1;
  }

  if (!ref) {
    io.stderr(
      cmd.session
        ? `Error: Session not found: "${terminalLine(cmd.session)}"\n`
        : 'Error: No sessions found.\n',
    );
    return 1;
  }

  let pricingTable;
  try {
    pricingTable = cmd.pricingPath
      ? await loadPricingTable(cmd.pricingPath)
      : getDefaultPricingTable();
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(
      terminalLine(`Error: Failed to load pricing file "${cmd.pricingPath}": ${msg}`) + '\n',
    );
    return 1;
  }

  const metadata: Partial<ParsedSessionMetadata> = {};
  const steps: Step[] = [];
  try {
    for await (const step of streamSessionWithAdapter(ref, {
      pricingTable,
      onMetadata: (partial) => Object.assign(metadata, partial),
    })) {
      steps.push({ ...step, raw: undefined });
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`Error: ${terminalLine(msg)}\n`);
    return 1;
  }

  const session = summarizeSession(ref, steps, metadata);
  const findingsReport = runDetectors(steps, DEFAULT_DETECTORS, { pricingTable });

  const failOn = cmd.failOn;
  const matchedFindings = failOn
    ? findingsReport.findings.filter((f) => compareSeverity(f.severity, failOn) >= 0)
    : [];
  const gateFailed = failOn !== undefined && matchedFindings.length > 0;

  const payload: CheckReportJson = {
    version: CORE_VERSION,
    session,
    summary: {
      steps: session.totals.steps,
      tokens: {
        input: session.totals.usage.inputTokens,
        output: session.totals.usage.outputTokens,
        cacheRead: session.totals.usage.cacheReadTokens,
        cacheWrite: session.totals.usage.cacheWriteTokens,
        total: sumUsage(session.totals.usage),
      },
      costUsd: session.totals.costUsd,
      hasUnknownModelCost: session.totals.hasUnknownModelCost,
      durationMs: session.durationMs,
    },
    findings: findingsReport.findings,
    findingsSummary: findingsReport.summary,
    gate: {
      failOn: failOn ?? null,
      passed: !gateFailed,
      matchedFindings: matchedFindings.length,
    },
  };

  if (cmd.summaryOnly) {
    io.stdout(`${formatCheckMetrics(payload, findingsReport.errors.length)}\n`);
  } else if (cmd.json) {
    io.stdout(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    io.stdout(formatTerminalSummary(payload));
  }

  return gateFailed ? 2 : 0;
}
