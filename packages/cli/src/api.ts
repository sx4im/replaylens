import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  compareSeverity,
  CORE_VERSION,
  DEFAULT_DETECTORS,
  exportSessionToHtml,
  getDefaultPricingTable,
  loadPricingTable,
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
  /** Per-step text/output truncation cap in bytes. */
  maxOutputBytes?: number;
  /** Total HTML export size budget in MiB. */
  maxExportMb?: number;
  /** Optional file path to write the generated HTML replay to disk. */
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
 * identified by {@link SessionRef}, session ID, or `.jsonl` file path.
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
 * Exports a session as a self-contained offline HTML5 replay document.
 * Optionally writes the HTML file to `options.outPath`.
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
    maxOutputBytes: options.maxOutputBytes,
    maxExportMb: options.maxExportMb,
    version: CORE_VERSION,
  });

  if (options.outPath) {
    const outAbs = path.resolve(options.outPath);
    await mkdir(path.dirname(outAbs), { recursive: true });
    await writeFile(outAbs, result.html, 'utf8');
  }

  const safeId = inspected.session.id.replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 80) || 'session';
  return {
    html: result.html,
    byteLength: result.byteLength,
    filename: `${safeId}-replay.html`,
    session: inspected.session,
    findingsReport: inspected.findingsReport,
    bundle: result.bundle,
  };
}
