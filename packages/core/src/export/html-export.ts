import { CORE_VERSION } from '../version.js';
import { DEFAULT_DETECTORS } from '../detectors/index.js';
import { runDetectors } from '../detectors/runner.js';
import type { FindingsReport } from '../detectors/types.js';
import { buildFileTimeline, getFileStateAtStep } from '../diff/reconstruct.js';
import type { Session, Step } from '../types.js';
import { redactValue } from './redact.js';
import {
  DEFAULT_MAX_EXPORT_MB,
  DEFAULT_MAX_OUTPUT_BYTES,
  enforceExportBudget,
  type ExportBundle,
  type ExportFileSnapshot,
} from './truncate.js';
import {
  getViewerTemplateOverheadBytes,
  renderOfflineViewerHtml,
  serializeSafeJsonForHtml,
} from './viewer-template.js';

/** Configuration options for {@link exportSessionToHtml}. */
export interface HtmlExportOptions {
  /** Replace local project and home paths with `<PROJECT>` / `<HOME>`. Default: false. */
  redactPaths?: boolean;
  /** Mask common credentials before truncation. Best effort, review before sharing. Default: false. */
  redactSecrets?: boolean;
  /** Per-step text/output byte cap before truncation. Default: 16384. */
  maxOutputBytes?: number;
  /** Maximum total HTML file size in MiB. Default: 5. */
  maxExportMb?: number;
  /** Optional version label embedded in export metadata. */
  version?: string;
  /** Optional ISO timestamp override (useful for deterministic tests). */
  exportedAt?: string;
}

/** Result returned by {@link exportSessionToHtml}. */
export interface HtmlExportResult {
  html: string;
  byteLength: number;
  bundle: ExportBundle;
}

function cloneForExport<T>(val: T, filter?: (key: string, value: unknown) => unknown): T {
  return JSON.parse(JSON.stringify(val, filter)) as T;
}

const HIDDEN_ERROR = '[OpenCode error details hidden]';

// OpenCode --sanitize replaces the directory but can leave absolute paths in
// errors. Filter whole subtrees, including nested errors on malformed records.
function maskOpenCodeField(key: string, value: unknown): unknown {
  if (key === 'error') return HIDDEN_ERROR;
  if (key === 'structured') return '[OpenCode structured response hidden]';
  return value;
}

function buildFileSnapshots(steps: readonly Step[]): {
  files: string[];
  mutations: ExportBundle['mutations'];
  fileSnapshots: Record<string, ExportFileSnapshot[]>;
} {
  const timeline = buildFileTimeline(steps);
  const fileSnapshots: Record<string, ExportFileSnapshot[]> = Object.create(null);

  for (const fp of timeline.files) {
    const history = timeline.byPath.get(fp);
    if (!history) continue;
    const seenIndices = new Set<number>();
    const snaps: ExportFileSnapshot[] = [];

    for (const entry of history.entries) {
      if (seenIndices.has(entry.stepIndex)) continue;
      seenIndices.add(entry.stepIndex);
      const state = getFileStateAtStep(timeline, fp, entry.stepIndex);
      const { content: _omittedContent, ...compact } = state;
      snaps.push(compact);
    }

    fileSnapshots[fp] = snaps;
  }

  return {
    files: timeline.files,
    mutations: timeline.mutations,
    fileSnapshots,
  };
}

/**
 * Generates a single self-contained offline HTML5 replay file for a session.
 * Applies optional path and secret redaction, enforces the per-step and total size budget,
 * escapes embedded JSON safely against XSS, and produces zero external requests.
 */
export function exportSessionToHtml(
  session: Session,
  steps: readonly Step[],
  findingsReport?: FindingsReport,
  options: HtmlExportOptions = {},
): HtmlExportResult {
  const report = findingsReport ?? runDetectors(steps, DEFAULT_DETECTORS);
  const { files, mutations, fileSnapshots } = buildFileSnapshots(steps);

  const maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;
  const maxExportMb = options.maxExportMb ?? DEFAULT_MAX_EXPORT_MB;
  const redactPaths = options.redactPaths === true;
  const redactSecrets = options.redactSecrets === true;
  const hideOpenCodeErrors =
    redactPaths &&
    session.adapter === 'opencode' &&
    session.projectPath.startsWith('[redacted:session-directory:');

  let bundle: ExportBundle = {
    session: cloneForExport(session),
    steps: cloneForExport([...steps], hideOpenCodeErrors ? maskOpenCodeField : undefined),
    findingsReport: cloneForExport(report),
    files: [...files],
    mutations: cloneForExport(mutations),
    fileSnapshots: cloneForExport(fileSnapshots),
    exportMeta: {
      exportedAt: options.exportedAt ?? new Date().toISOString(),
      version: options.version ?? CORE_VERSION,
      redactedPaths: redactPaths,
      ...(redactSecrets ? { redactedSecrets: true } : {}),
      maxOutputBytes,
      budgetBytes: Math.floor(maxExportMb * 1024 * 1024),
      truncatedStepsCount: 0,
      strippedRawCount: 0,
      budgetEnforced: false,
    },
  };

  if (hideOpenCodeErrors) {
    // Normalized fields can repeat details from the raw record.
    for (const step of bundle.steps) {
      if (!step.isError) continue;
      if (step.output !== undefined) step.output = HIDDEN_ERROR;
      if (step.kind === 'system') step.summary = HIDDEN_ERROR;
    }
    for (const error of bundle.findingsReport.errors) error.message = HIDDEN_ERROR;
  }
  if (redactPaths || redactSecrets) {
    bundle = redactValue(bundle, session.projectPath, { redactPaths, redactSecrets });
  }
  // The basename is also stored separately from the project path.
  if (redactPaths) bundle.session.projectName = '<PROJECT>';

  const title = bundle.session.title ?? bundle.session.id;
  const overheadBytes = getViewerTemplateOverheadBytes(title);

  bundle = enforceExportBudget(bundle, overheadBytes, {
    maxOutputBytes,
    maxExportMb,
  });

  const serializedJson = serializeSafeJsonForHtml(bundle);
  const html = renderOfflineViewerHtml(title, serializedJson);
  const byteLength =
    typeof Buffer !== 'undefined'
      ? Buffer.byteLength(html, 'utf8')
      : new TextEncoder().encode(html).byteLength;

  return {
    html,
    byteLength,
    bundle,
  };
}
