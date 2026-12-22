import { lstat, mkdir, mkdtemp, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  compareSeverity,
  CORE_VERSION,
  DEFAULT_DETECTORS,
  exportSessionToHtml,
  getDefaultPricingTable,
  loadPricingTable,
  renderSummaryHtml,
  runDetectors,
  summarizeSession,
  type ExportBundle,
  type Finding,
  type FindingsReport,
  type FindingSeverity,
  type FindingsSummary,
  type ParsedSessionMetadata,
  type PricingTable,
  type Session,
  type SessionRef,
  type Step,
  type SummaryHtmlResult,
  type WasteDetector,
} from '@replaylens/core';
import {
  discoverSessionRefs,
  resolveSessionTarget,
  streamSessionWithAdapter,
} from './session-resolver.js';

/** Options for {@link discoverSessions}. */
export interface DiscoverSessionsOptions {
  /** Override the default session directory across adapters. */
  dir?: string;
  /** Filter by adapter ID (`'all'`, `'claude-code'`, `'codex'`, etc.). Defaults to `'all'`. */
  adapter?: string;
  /** Include subagent sidechain logs when supported by the adapter. Defaults to `false`. */
  includeSidechains?: boolean;
}

/** Shared options for resolving and pricing a session programmatically. */
export interface SessionLoadOptions {
  /** Override the default session directory when resolving by session ID. */
  dir?: string;
  /** Filter or force adapter ID when resolving by ID or file path. */
  adapter?: string;
  /** Optional path to a custom pricing JSON file. */
  pricingPath?: string;
  /** Optional in-memory {@link PricingTable} (takes precedence over `pricingPath`). */
  pricingTable?: PricingTable;
}

/** Options for {@link inspectSession}. */
export interface InspectSessionOptions extends SessionLoadOptions {
  /** Retain raw parsed JSONL records on each step. Defaults to `false` to keep memory low. */
  includeRaw?: boolean;
  /** Optional custom waste detectors (defaults to {@link DEFAULT_DETECTORS}). */
  detectors?: readonly WasteDetector[];
}

/** Full session inspection result returned by {@link inspectSession}. */
export interface InspectedSession {
  ref: SessionRef;
  session: Session;
  steps: Step[];
  findingsReport: FindingsReport;
  files: string[];
  kindCounts: Record<string, number>;
}

/** Options for {@link analyzeSession}. */
export interface AnalyzeSessionOptions extends SessionLoadOptions {
  /** Optional custom waste detectors (defaults to {@link DEFAULT_DETECTORS}). */
  detectors?: readonly WasteDetector[];
  /** Optional severity gate threshold; `passed` becomes `false` when any finding meets it. */
  failOn?: FindingSeverity;
}

/** Waste analysis report returned by {@link analyzeSession}. */
export interface SessionAnalysisResult {
  ref: SessionRef;
  session: Session;
  findings: Finding[];
  summary: FindingsSummary;
  report: FindingsReport;
  passed: boolean;
  matchedFindings: number;
}

/** Options for {@link exportSessionHtml}. */
export interface ExportSessionHtmlOptions extends SessionLoadOptions {
  /** Replace local home and project paths with placeholders. Defaults to `true`. */
  redactPaths?: boolean;
  /** Mask recognized credentials in the HTML and embedded bundle. Defaults to `false`. */
  redactSecrets?: boolean;
  /** Per-step text/output truncation cap in bytes. */
  maxOutputBytes?: number;
  /** Total HTML export size budget in MiB. */
  maxExportMb?: number;
  /** Optional replay destination. JSON and JSONL files, source aliases and symlinks are rejected. */
  outPath?: string;
}

/** Result returned by {@link exportSessionHtml}. */
export interface ExportSessionHtmlResult {
  html: string;
  byteLength: number;
  filename: string;
  session: Session;
  findingsReport: FindingsReport;
  bundle: ExportBundle;
}

async function resolveTarget(
  target: string | SessionRef,
  options: SessionLoadOptions,
): Promise<SessionRef> {
  if (typeof target !== 'string') {
    return target;
  }
  const ref = await resolveSessionTarget(target, {
    dir: options.dir,
    adapter: options.adapter,
    includeSidechains: true,
  });
  if (!ref) {
    throw new Error(`Session not found: "${target}"`);
  }
  return ref;
}

async function resolvePricing(options: SessionLoadOptions): Promise<PricingTable> {
  if (options.pricingTable) {
    return options.pricingTable;
  }
  if (options.pricingPath) {
    return loadPricingTable(options.pricingPath);
  }
  return getDefaultPricingTable();
}

/**
 * Discovers local coding-agent sessions across all registered adapters (or a single
 * adapter specified by `options.adapter`), sorted newest-first.
 */
export async function discoverSessions(
  options: DiscoverSessionsOptions = {},
): Promise<SessionRef[]> {
  return discoverSessionRefs({
    dir: options.dir,
    adapter: options.adapter,
    includeSidechains: options.includeSidechains,
  });
}

/**
 * Loads, normalizes, summarizes, and runs waste detectors on a single session
 * identified by {@link SessionRef}, session ID, JSONL file, or explicit OpenCode JSON export.
 */
export async function inspectSession(
  target: string | SessionRef,
  options: InspectSessionOptions = {},
): Promise<InspectedSession> {
  const ref = await resolveTarget(target, options);
  const pricingTable = await resolvePricing(options);
  const includeRaw = options.includeRaw === true;

  const metadata: Partial<ParsedSessionMetadata> = {};
  const steps: Step[] = [];
  const fileSet = new Set<string>();
  const kindCounts: Record<string, number> = {};

  for await (const step of streamSessionWithAdapter(ref, {
    pricingTable,
    onMetadata: (partial) => Object.assign(metadata, partial),
  })) {
    const storedStep = includeRaw ? step : { ...step, raw: undefined };
    steps.push(storedStep);
    kindCounts[storedStep.kind] = (kindCounts[storedStep.kind] ?? 0) + 1;
    if (storedStep.filePath) {
      fileSet.add(storedStep.filePath);
    }
  }

  const session = summarizeSession(ref, steps, metadata);
  const findingsReport = runDetectors(steps, options.detectors ?? DEFAULT_DETECTORS, {
    pricingTable,
  });

  return {
    ref,
    session,
    steps,
    findingsReport,
    files: Array.from(fileSet).sort(),
    kindCounts,
  };
}

/**
 * Analyzes a session for token waste and inefficiency findings, with optional
 * severity threshold gating (`failOn`).
 */
export async function analyzeSession(
  target: string | SessionRef,
  options: AnalyzeSessionOptions = {},
): Promise<SessionAnalysisResult> {
  const inspected = await inspectSession(target, {
    dir: options.dir,
    adapter: options.adapter,
    pricingPath: options.pricingPath,
    pricingTable: options.pricingTable,
    detectors: options.detectors,
    includeRaw: false,
  });

  const failOn = options.failOn;
  const matchedFindings = failOn
    ? inspected.findingsReport.findings.filter((f) => compareSeverity(f.severity, failOn) >= 0)
        .length
    : 0;

  return {
    ref: inspected.ref,
    session: inspected.session,
    findings: inspected.findingsReport.findings,
    summary: inspected.findingsReport.summary,
    report: inspected.findingsReport,
    passed: failOn === undefined || matchedFindings === 0,
    matchedFindings,
  };
}

/**
 * Exports an aggregate HTML report without any session identifiers or transcript text.
 * Returns the same three fields in memory even when writing to `outPath`.
 */
export async function exportSummaryHtml(
  target: string | SessionRef,
  options: SessionLoadOptions & { outPath?: string } = {},
): Promise<SummaryHtmlResult> {
  const { session, findingsReport, ref } = await inspectSession(target, {
    ...options,
    includeRaw: false,
  });
  const result = renderSummaryHtml(
    session.totals,
    findingsReport.summary,
    findingsReport.errors.length,
  );
  if (options.outPath) {
    await writeReplayFile(ref.sourcePath, options.outPath, result.html);
  }
  return result;
}

/**
 * Exports a session as a self-contained offline HTML5 replay document.
 * Optionally writes the HTML file to `options.outPath`.
 * Review the resulting replay before sharing. The separate session and findings
 * returned for local analysis retain the original data.
 */
export async function exportSessionHtml(
  target: string | SessionRef,
  options: ExportSessionHtmlOptions = {},
): Promise<ExportSessionHtmlResult> {
  const inspected = await inspectSession(target, {
    dir: options.dir,
    adapter: options.adapter,
    pricingPath: options.pricingPath,
    pricingTable: options.pricingTable,
    includeRaw: true,
  });

  const result = exportSessionToHtml(inspected.session, inspected.steps, inspected.findingsReport, {
    redactPaths: options.redactPaths !== false,
    redactSecrets: options.redactSecrets,
    maxOutputBytes: options.maxOutputBytes,
    maxExportMb: options.maxExportMb,
    version: CORE_VERSION,
  });

  if (options.outPath) {
    await writeReplayFile(inspected.ref.sourcePath, options.outPath, result.html);
  }

  const safeId =
    result.bundle.session.id.replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 80) || 'session';
  return {
    html: result.html,
    byteLength: result.byteLength,
    filename: `${safeId}-replay.html`,
    session: inspected.session,
    findingsReport: inspected.findingsReport,
    bundle: result.bundle,
  };
}

async function writeReplayFile(sourcePath: string, outPath: string, html: string): Promise<void> {
  const output = path.resolve(outPath);
  if (output === path.resolve(sourcePath) || /\.jsonl?[. ]*$/i.test(output)) {
    throw new Error('Refusing to overwrite a session log. Choose a separate HTML output file.');
  }

  const existing = await lstat(output, { bigint: true }).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return undefined;
    throw err;
  });
  if (existing) {
    if (!existing.isFile()) {
      throw new Error(
        'Choose a regular file for replay output. Directories and symbolic links are unsupported.',
      );
    }
    const source = await stat(sourcePath, { bigint: true });
    if (existing.dev === source.dev && existing.ino === source.ino) {
      throw new Error('Replay output refers to the source session. Choose a separate HTML file.');
    }
  }

  // Write privately on the same filesystem so a failed export leaves the old file intact.
  const parent = path.dirname(output);
  await mkdir(parent, { recursive: true });
  const temporaryDir = await mkdtemp(path.join(parent, '.replaylens-'));
  try {
    const temporary = path.join(temporaryDir, 'replay.html');
    await writeFile(temporary, html, { flag: 'wx', mode: 0o600 });
    await rename(temporary, output);
  } finally {
    await rm(temporaryDir, { recursive: true, force: true });
  }
}
