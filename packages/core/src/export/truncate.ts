import type { DiffResult } from '../diff/unified-diff.js';
import type { ReconstructedFileState } from '../diff/reconstruct.js';
import type { FindingsReport } from '../detectors/types.js';
import type { Session, Step } from '../types.js';
import { escapeJsonForHtml } from './viewer-template.js';

/** Default per-step output/text cap in bytes (16 KB). */
export const DEFAULT_MAX_OUTPUT_BYTES = 16 * 1024;
/** Default total HTML export file budget in MiB (5 MB). */
export const DEFAULT_MAX_EXPORT_MB = 5;

/** Compact file snapshot embedded in an offline HTML export for the Diff Scrubber. */
export type ExportFileSnapshot = Omit<ReconstructedFileState, 'content'>;

/** Metadata describing export settings and any truncation applied. */
export interface ExportMetadata {
  exportedAt: string;
  version: string;
  redactedPaths: boolean;
  /** Present and true when best-effort secret masking ran. */
  redactedSecrets?: boolean;
  maxOutputBytes: number;
  budgetBytes: number;
  truncatedStepsCount: number;
  strippedRawCount: number;
  budgetEnforced: boolean;
}

/** Complete JSON data bundle embedded into an offline ReplayLens HTML replay. */
export interface ExportBundle {
  session: Session;
  steps: Step[];
  findingsReport: FindingsReport;
  files: string[];
  mutations: Array<{
    stepIndex: number;
    stepId: string;
    filePath: string;
    kind: 'create' | 'edit' | 'write' | 'delete' | 'rename';
    summary: string;
    partial?: boolean;
    isBinary?: boolean;
  }>;
  /** Map of `filePath` -> ordered snapshots per stepIndex for offline diff scrubbing. */
  fileSnapshots: Record<string, ExportFileSnapshot[]>;
  exportMeta: ExportMetadata;
}

function utf8Bytes(str: string): number {
  return typeof Buffer !== 'undefined'
    ? Buffer.byteLength(str, 'utf8')
    : new TextEncoder().encode(str).byteLength;
}

function safePrefix(text: string, end: number): string {
  // A byte-limited slice can end between the two UTF-16 units of a code point.
  const splitsPair = (text.codePointAt(end - 1) ?? 0) > 0xffff;
  return text.slice(0, splitsPair ? end - 1 : end);
}

/**
 * Truncates a string to at most `maxBytes` UTF-8 bytes and appends a clear marker
 * stating how many bytes are shown out of the original length.
 */
export function truncateUtf8String(
  text: string,
  maxBytes: number,
): { text: string; truncated: boolean } {
  const totalBytes = utf8Bytes(text);
  if (totalBytes <= maxBytes) {
    return { text, truncated: false };
  }

  // Binary search on character length for exact UTF-8 byte boundary without splitting code points
  let lo = 0;
  let hi = Math.min(text.length, maxBytes);
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (utf8Bytes(text.slice(0, mid)) <= maxBytes) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }

  const head = safePrefix(text, lo);
  const shownBytes = utf8Bytes(head);
  const marker = `\n[truncated by ReplayLens export: showing ${shownBytes} of ${totalBytes} bytes]`;
  return { text: head + marker, truncated: true };
}

function capDiffResult(diff: DiffResult | null, maxLinesPerHunk: number): DiffResult | null {
  if (!diff) return null;
  let truncated = diff.isTruncated === true;
  const hunks = diff.hunks.slice(0, 20).map((h) => {
    if (h.lines.length <= maxLinesPerHunk) return h;
    truncated = true;
    return {
      ...h,
      lines: [
        ...h.lines.slice(0, maxLinesPerHunk),
        {
          type: 'context' as const,
          oldLineNumber: null,
          newLineNumber: null,
          content: `[truncated by ReplayLens export: ${h.lines.length - maxLinesPerHunk} diff lines omitted]`,
        },
      ],
    };
  });
  if (diff.hunks.length > 20) {
    truncated = true;
  }
  return {
    ...diff,
    hunks,
    ...(truncated ? { isTruncated: true } : {}),
  };
}

function applyStepStringCap(steps: Step[], maxBytes: number): number {
  let truncatedSteps = 0;
  for (const step of steps) {
    let stepTouched = false;
    if (typeof step.output === 'string') {
      const res = truncateUtf8String(step.output, maxBytes);
      if (res.truncated) {
        step.output = res.text;
        stepTouched = true;
      }
    }
    if (typeof step.text === 'string') {
      const res = truncateUtf8String(step.text, maxBytes);
      if (res.truncated) {
        step.text = res.text;
        stepTouched = true;
      }
    }
    if (step.fileRead && typeof step.fileRead.content === 'string') {
      const res = truncateUtf8String(step.fileRead.content, maxBytes);
      if (res.truncated) {
        step.fileRead = { ...step.fileRead, content: res.text };
        stepTouched = true;
      }
    }
    if (step.fileChange) {
      let fc = step.fileChange;
      if (typeof fc.content === 'string') {
        const res = truncateUtf8String(fc.content, maxBytes);
        if (res.truncated) {
          fc = { ...fc, content: res.text };
          stepTouched = true;
        }
      }
      if (typeof fc.originalFile === 'string') {
        const res = truncateUtf8String(fc.originalFile, maxBytes);
        if (res.truncated) {
          fc = { ...fc, originalFile: res.text };
          stepTouched = true;
        }
      }
      step.fileChange = fc;
    }
    if (stepTouched) truncatedSteps += 1;
  }
  return truncatedSteps;
}

function stripNonUnknownRaw(steps: Step[]): number {
  let stripped = 0;
  for (const step of steps) {
    if (step.kind !== 'unknown' && step.raw !== undefined && step.raw !== null) {
      step.raw = {
        _truncated: true,
        reason: 'Raw payload omitted to stay within ReplayLens export size budget',
      };
      stripped += 1;
    }
  }
  return stripped;
}

function capFileSnapshots(bundle: ExportBundle, maxLinesPerHunk: number): void {
  for (const [fp, list] of Object.entries(bundle.fileSnapshots)) {
    bundle.fileSnapshots[fp] = list.map((snap) => ({
      ...snap,
      diffVsPrevious: capDiffResult(snap.diffVsPrevious, maxLinesPerHunk),
      diffVsSessionStart: capDiffResult(snap.diffVsSessionStart, maxLinesPerHunk),
    }));
  }
}

/**
 * Enforces per-step output truncation and the total HTML export byte budget
 * through progressive escalation stages, recording transparent truncation markers.
 */
export function enforceExportBudget(
  bundle: ExportBundle,
  templateOverheadBytes: number,
  options: { maxOutputBytes?: number; maxExportMb?: number } = {},
): ExportBundle {
  const maxOutputBytes = Math.max(256, options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES);
  const budgetBytes = Math.max(
    128 * 1024,
    Math.floor((options.maxExportMb ?? DEFAULT_MAX_EXPORT_MB) * 1024 * 1024),
  );
  const jsonBudget = Math.max(32 * 1024, budgetBytes - templateOverheadBytes - 2048);

  bundle.exportMeta.maxOutputBytes = maxOutputBytes;
  bundle.exportMeta.budgetBytes = budgetBytes;

  // Stage 1: Per-step output/text/fileRead/fileChange truncation
  bundle.exportMeta.truncatedStepsCount = applyStepStringCap(bundle.steps, maxOutputBytes);

  const fitsBudget = (): boolean => {
    const json = JSON.stringify(bundle);
    // Skip expanding obviously oversized payloads. Escaped '<' alone takes six bytes.
    return json.length <= jsonBudget && utf8Bytes(escapeJsonForHtml(json)) <= jsonBudget;
  };
  if (fitsBudget()) {
    return bundle;
  }

  // Stage 2: Strip raw JSON from non-unknown steps
  bundle.exportMeta.budgetEnforced = true;
  bundle.exportMeta.strippedRawCount = stripNonUnknownRaw(bundle.steps);
  if (fitsBudget()) {
    return bundle;
  }

  // Stage 3: Progressively tighten output cap + cap diff hunks
  let cap = Math.min(maxOutputBytes, 8192);
  while (cap >= 1024) {
    const extra = applyStepStringCap(bundle.steps, cap);
    bundle.exportMeta.truncatedStepsCount = Math.max(bundle.exportMeta.truncatedStepsCount, extra);
    capFileSnapshots(bundle, 40);
    if (fitsBudget()) return bundle;
    cap = Math.floor(cap / 2);
  }

  // Stage 4: Compact step inputs and diff snapshots further for extreme sessions
  for (const step of bundle.steps) {
    if (step.input !== undefined) {
      const serialized = JSON.stringify(step.input);
      if (serialized && serialized.length > 512) {
        step.input = {
          _truncated: true,
          preview: `${safePrefix(serialized, 256)}… [truncated by ReplayLens export]`,
        };
      }
    }
    if (step.fileChange?.originalFile !== undefined) {
      step.fileChange = { ...step.fileChange, originalFile: undefined, content: undefined };
    }
    if (step.fileRead?.content !== undefined) {
      step.fileRead = {
        ...step.fileRead,
        content: '[truncated by ReplayLens export: omitted to fit total size budget]',
      };
    }
  }
  applyStepStringCap(bundle.steps, 256);
  capFileSnapshots(bundle, 10);

  // Final safety valve if still above budget on ultra-massive step counts
  if (!fitsBudget()) {
    bundle.fileSnapshots = {};
    for (const step of bundle.steps) {
      if (step.output !== undefined) {
        step.output = '[truncated by ReplayLens export: omitted to fit total size budget]';
      }
      if (step.text !== undefined) {
        step.text = truncateUtf8String(step.text, 128).text;
      }
    }
  }

  return bundle;
}
