import { normalizeFilePath } from '../adapters/claude-code/paths.js';
import type { FileChangePayload, PatchHunk, Step } from '../types.js';
import { extractShellFsOps } from './shell-fs-ops.js';
import { computeUnifiedDiff, MAX_DIFF_BYTES, type DiffResult } from './unified-diff.js';

/** Summary of a single file-mutating step for the scrubber timeline. */
export interface FileMutationSummary {
  stepIndex: number;
  stepId: string;
  filePath: string;
  kind: 'create' | 'edit' | 'write' | 'delete' | 'rename';
  summary: string;
  partial?: boolean;
  isBinary?: boolean;
}

/** Internal snapshot recorded at a specific step for one file. */
export interface FileSnapshotEntry {
  stepIndex: number;
  stepId: string;
  kind: 'read' | 'create' | 'edit' | 'write' | 'delete' | 'rename';
  content: string | null;
  previousContent: string | null;
  partial: boolean;
  partialReason?: string;
  isBinary: boolean;
  binaryByteSize?: number;
  renamedFrom?: string;
  recordedPatch?: PatchHunk[];
}

/** Per-file tracked timeline built by {@link buildFileTimeline}. */
export interface FileHistory {
  filePath: string;
  /** Known session-start content (`undefined` = unknown, `null` = did not exist). */
  baseContent: string | null | undefined;
  isBinary: boolean;
  binaryByteSize?: number;
  entries: FileSnapshotEntry[];
}

/** Reconstructed file timeline across all steps of a session. */
export interface FileTimeline {
  totalSteps: number;
  files: string[];
  mutations: FileMutationSummary[];
  byPath: Map<string, FileHistory>;
}

/** Reconstructed state of a single file at a chosen `stepIndex`. */
export interface ReconstructedFileState {
  filePath: string;
  stepIndex: number;
  status: 'unchanged' | 'created' | 'modified' | 'deleted' | 'renamed' | 'missing';
  content: string | null;
  partial: boolean;
  partialReason?: string;
  isBinary: boolean;
  binaryByteSize?: number;
  isTruncated?: boolean;
  renamedFrom?: string;
  diffVsPrevious: DiffResult | null;
  diffVsSessionStart: DiffResult | null;
  recordedPatch?: PatchHunk[];
}

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.bmp',
  '.pdf',
  '.zip',
  '.gz',
  '.tar',
  '.tgz',
  '.wasm',
  '.exe',
  '.dll',
  '.so',
  '.dylib',
  '.woff',
  '.woff2',
  '.ttf',
  '.otf',
  '.mp3',
  '.mp4',
  '.mov',
]);

/** Detects whether a file path or string payload represents binary content. */
export function isLikelyBinary(filePath: string, content?: string | null): boolean {
  const lower = filePath.toLowerCase();
  const dotIdx = lower.lastIndexOf('.');
  if (dotIdx !== -1 && BINARY_EXTENSIONS.has(lower.slice(dotIdx))) {
    return true;
  }
  if (typeof content === 'string' && content.includes('\0')) {
    return true;
  }
  return false;
}

function applyEditToContent(
  base: string,
  change: FileChangePayload,
): { ok: true; content: string } | { ok: false } {
  const { oldString, newString, replaceAll } = change;
  if (oldString !== undefined && newString !== undefined) {
    if (oldString.length === 0) {
      return { ok: true, content: newString + base };
    }
    if (base.includes(oldString)) {
      const updated = replaceAll
        ? base.split(oldString).join(newString)
        : base.replace(oldString, () => newString);
      return { ok: true, content: updated };
    }
  }
  return { ok: false };
}

function synthesizeRecordedPatch(change: FileChangePayload): PatchHunk[] | undefined {
  if (change.structuredPatch && change.structuredPatch.length > 0) {
    return change.structuredPatch;
  }
  if (change.oldString !== undefined && change.newString !== undefined) {
    const oldLines = change.oldString.split('\n');
    const newLines = change.newString.split('\n');
    return [
      {
        oldStart: 1,
        oldLines: oldLines.length,
        newStart: 1,
        newLines: newLines.length,
        lines: [...oldLines.map((l) => `-${l}`), ...newLines.map((l) => `+${l}`)],
      },
    ];
  }
  return undefined;
}

function getOrCreateHistory(byPath: Map<string, FileHistory>, filePath: string): FileHistory {
  let history = byPath.get(filePath);
  if (!history) {
    history = {
      filePath,
      baseContent: undefined,
      isBinary: isLikelyBinary(filePath),
      entries: [],
    };
    byPath.set(filePath, history);
  }
  return history;
}

function latestKnownContent(history: FileHistory): string | null | undefined {
  for (let i = history.entries.length - 1; i >= 0; i -= 1) {
    const entry = history.entries[i];
    if (!entry) continue;
    if (entry.kind === 'delete') return null;
    if (!entry.partial && entry.content !== null) {
      return entry.content;
    }
    if (entry.partial) {
      return undefined;
    }
  }
  return history.baseContent;
}

/** Hook for shell rename/delete ops added in T-042. */
export interface ShellFsOp {
  kind: 'rename' | 'delete';
  sourcePath: string;
  targetPath?: string;
}

/** Optional parser callback for shell filesystem mutations (T-042). */
export interface FileTimelineOptions {
  extractShellOps?: (command: string, knownPaths: ReadonlySet<string>) => ShellFsOp[];
}

/**
 * Builds a complete per-file state timeline from a session's normalized {@link Step}s.
 * Never fabricates full-file diffs when base file content is unknown (marks `partial: true`).
 */
export function buildFileTimeline(
  steps: readonly Step[],
  opts: FileTimelineOptions = {},
): FileTimeline {
  const byPath = new Map<string, FileHistory>();
  const mutations: FileMutationSummary[] = [];

  for (const step of steps) {
    if (step.isError || (step.kind === 'shell' && (step.exitCode ?? 0) !== 0)) {
      continue;
    }

    if (step.kind === 'file_read' && step.filePath) {
      const normPath = normalizeFilePath(step.filePath);
      const fr = step.fileRead;
      if (fr?.isBinary || isLikelyBinary(normPath, fr?.content)) {
        const history = getOrCreateHistory(byPath, normPath);
        history.isBinary = true;
        history.binaryByteSize = fr?.originalSize ?? history.binaryByteSize;
        history.entries.push({
          stepIndex: step.index,
          stepId: step.id,
          kind: 'read',
          content: null,
          previousContent: null,
          partial: false,
          isBinary: true,
          binaryByteSize: fr?.originalSize,
        });
        continue;
      }

      const isFullRead =
        fr?.content !== undefined &&
        (fr.startLine ?? 1) === 1 &&
        (fr.totalLines === undefined || (fr.numLines ?? fr.totalLines) >= fr.totalLines);

      if (isFullRead && fr?.content !== undefined) {
        const history = getOrCreateHistory(byPath, normPath);
        if (history.baseContent === undefined && history.entries.length === 0) {
          history.baseContent = fr.content;
        }
        history.entries.push({
          stepIndex: step.index,
          stepId: step.id,
          kind: 'read',
          content: fr.content,
          previousContent: latestKnownContent(history) ?? fr.content,
          partial: false,
          isBinary: false,
        });
      }
      continue;
    }

    if (step.kind === 'file_write' && step.fileChange) {
      const change = step.fileChange;
      const normPath = normalizeFilePath(change.filePath || step.filePath || '');
      if (!normPath) continue;
      const history = getOrCreateHistory(byPath, normPath);
      const binary = isLikelyBinary(normPath, change.content);
      if (binary) history.isBinary = true;

      if (history.baseContent === undefined) {
        if (typeof change.originalFile === 'string') {
          history.baseContent = change.originalFile;
        } else if (change.writeType === 'create' || change.originalFile === null) {
          history.baseContent = null;
        }
      }

      const priorKnown = latestKnownContent(history);
      const prevContent =
        typeof change.originalFile === 'string'
          ? change.originalFile
          : change.writeType === 'create' || change.originalFile === null
            ? null
            : (priorKnown ?? null);

      const isConfirmedCreate =
        change.writeType === 'create' || change.originalFile === null || priorKnown === null;
      const kind = isConfirmedCreate ? 'create' : 'write';
      const afterContent = change.content ?? null;
      const partial = !binary && afterContent === null;

      history.entries.push({
        stepIndex: step.index,
        stepId: step.id,
        kind,
        content: binary ? null : afterContent,
        previousContent: binary ? null : prevContent,
        partial,
        partialReason: partial ? 'Write step did not record file content.' : undefined,
        isBinary: binary,
        binaryByteSize: binary && afterContent ? afterContent.length : undefined,
        recordedPatch: change.structuredPatch,
      });

      mutations.push({
        stepIndex: step.index,
        stepId: step.id,
        filePath: normPath,
        kind,
        summary: step.summary,
        partial,
        isBinary: binary,
      });
      continue;
    }

    const change = step.kind === 'file_edit' ? step.fileChange : undefined;
    let operations: ShellFsOp[] | undefined;
    if (step.kind === 'shell' && step.command) {
      const extractor = opts.extractShellOps ?? extractShellFsOps;
      operations = extractor(step.command, new Set(byPath.keys()));
    } else if (change?.deleted) {
      operations = [{ kind: 'delete', sourcePath: change.filePath }];
    } else if (change?.renamedFrom) {
      operations = [
        { kind: 'rename', sourcePath: change.renamedFrom, targetPath: change.filePath },
      ];
    } else if (change) {
      const normPath = normalizeFilePath(change.filePath || step.filePath || '');
      if (!normPath) continue;
      const history = getOrCreateHistory(byPath, normPath);
      const binary = isLikelyBinary(normPath, change.originalFile);
      if (binary) history.isBinary = true;

      // Seed base content from originalFile if available
      if (history.baseContent === undefined && typeof change.originalFile === 'string') {
        history.baseContent = change.originalFile;
      }

      const preEdit =
        typeof change.originalFile === 'string' ? change.originalFile : latestKnownContent(history);

      if (binary) {
        history.entries.push({
          stepIndex: step.index,
          stepId: step.id,
          kind: 'edit',
          content: null,
          previousContent: null,
          partial: false,
          isBinary: true,
        });
        mutations.push({
          stepIndex: step.index,
          stepId: step.id,
          filePath: normPath,
          kind: 'edit',
          summary: step.summary,
          isBinary: true,
        });
        continue;
      }

      if (typeof preEdit === 'string') {
        const applied = applyEditToContent(preEdit, change);
        if (applied.ok) {
          history.entries.push({
            stepIndex: step.index,
            stepId: step.id,
            kind: 'edit',
            content: applied.content,
            previousContent: preEdit,
            partial: false,
            isBinary: false,
            recordedPatch: synthesizeRecordedPatch(change),
          });
          mutations.push({
            stepIndex: step.index,
            stepId: step.id,
            filePath: normPath,
            kind: 'edit',
            summary: step.summary,
          });
          continue;
        }
      }

      // Base content unknown or edit string did not match base: mark partial!
      history.entries.push({
        stepIndex: step.index,
        stepId: step.id,
        kind: 'edit',
        content: null,
        previousContent: typeof preEdit === 'string' ? preEdit : null,
        partial: true,
        partialReason:
          typeof preEdit === 'string'
            ? 'Recorded edit snippet did not match prior file state.'
            : 'Base file content was not recorded prior to this edit.',
        isBinary: false,
        recordedPatch: synthesizeRecordedPatch(change),
      });
      mutations.push({
        stepIndex: step.index,
        stepId: step.id,
        filePath: normPath,
        kind: 'edit',
        summary: step.summary,
        partial: true,
      });
      continue;
    }

    if (operations) {
      for (const op of operations) {
        if (op.kind === 'delete') {
          const normSrc = normalizeFilePath(op.sourcePath);
          const history = getOrCreateHistory(byPath, normSrc);
          const prev = latestKnownContent(history);
          const partial = prev === undefined && !history.isBinary;
          history.entries.push({
            stepIndex: step.index,
            stepId: step.id,
            kind: 'delete',
            content: null,
            previousContent: prev ?? null,
            partial,
            partialReason: partial
              ? 'Deleted file content was not observed before removal.'
              : undefined,
            isBinary: history.isBinary,
          });
          mutations.push({
            stepIndex: step.index,
            stepId: step.id,
            filePath: normSrc,
            kind: 'delete',
            summary: step.summary,
            partial,
          });
        } else if (op.kind === 'rename' && op.targetPath) {
          const normSrc = normalizeFilePath(op.sourcePath);
          const normDst = normalizeFilePath(op.targetPath);
          const srcHistory = getOrCreateHistory(byPath, normSrc);
          const dstHistory = getOrCreateHistory(byPath, normDst);
          const carried = latestKnownContent(srcHistory);

          srcHistory.entries.push({
            stepIndex: step.index,
            stepId: step.id,
            kind: 'delete',
            content: null,
            previousContent: typeof carried === 'string' ? carried : null,
            partial: carried === undefined,
            isBinary: srcHistory.isBinary,
          });

          if (dstHistory.baseContent === undefined) {
            dstHistory.baseContent = null;
          }
          dstHistory.isBinary = dstHistory.isBinary || srcHistory.isBinary;
          const recordedPatch = change && synthesizeRecordedPatch(change);
          const applied =
            change && recordedPatch && typeof carried === 'string'
              ? applyEditToContent(carried, change)
              : undefined;
          const partial =
            !dstHistory.isBinary && (typeof carried !== 'string' || applied?.ok === false);
          dstHistory.entries.push({
            stepIndex: step.index,
            stepId: step.id,
            kind: 'rename',
            content: applied?.ok ? applied.content : partial ? null : (carried ?? null),
            previousContent: recordedPatch ? (carried ?? null) : null,
            recordedPatch,
            partial,
            partialReason: partial
              ? applied?.ok === false
                ? 'Recorded edit did not match the file before it was renamed.'
                : `Renamed from ${normSrc}, whose content was not recorded.`
              : undefined,
            isBinary: dstHistory.isBinary,
            binaryByteSize: srcHistory.binaryByteSize,
            renamedFrom: normSrc,
          });

          mutations.push({
            stepIndex: step.index,
            stepId: step.id,
            filePath: normDst,
            kind: 'rename',
            summary: step.summary,
            partial,
          });
        }
      }
    }
  }

  return {
    totalSteps: steps.length,
    files: Array.from(byPath.keys()).sort(),
    mutations,
    byPath,
  };
}

/**
 * Returns the reconstructed state and diffs (`vs. previous step` and `vs. session start`)
 * for `filePath` at `stepIndex`.
 */
export function getFileStateAtStep(
  timeline: FileTimeline,
  filePath: string,
  stepIndex: number,
): ReconstructedFileState {
  const normPath = normalizeFilePath(filePath);
  const history = timeline.byPath.get(normPath);
  if (!history) {
    return {
      filePath: normPath,
      stepIndex,
      status: 'missing',
      content: null,
      partial: false,
      isBinary: isLikelyBinary(normPath),
      diffVsPrevious: null,
      diffVsSessionStart: null,
    };
  }

  // Find latest entry at or before stepIndex
  let latestEntry: FileSnapshotEntry | undefined;
  let hasMutationUpToStep = false;
  for (const entry of history.entries) {
    if (entry.stepIndex > stepIndex) break;
    latestEntry = entry;
    if (entry.kind !== 'read') {
      hasMutationUpToStep = true;
    }
  }

  if (!latestEntry) {
    if (history.baseContent === null) {
      return {
        filePath: normPath,
        stepIndex,
        status: 'missing',
        content: null,
        partial: false,
        isBinary: history.isBinary,
        diffVsPrevious: null,
        diffVsSessionStart: null,
      };
    }
    if (typeof history.baseContent === 'string') {
      return {
        filePath: normPath,
        stepIndex,
        status: 'unchanged',
        content: history.baseContent,
        partial: false,
        isBinary: history.isBinary,
        diffVsPrevious: { hunks: [], additions: 0, deletions: 0 },
        diffVsSessionStart: { hunks: [], additions: 0, deletions: 0 },
      };
    }
    return {
      filePath: normPath,
      stepIndex,
      status: 'missing',
      content: null,
      partial: false,
      isBinary: history.isBinary,
      diffVsPrevious: null,
      diffVsSessionStart: null,
    };
  }

  if (latestEntry.isBinary || history.isBinary) {
    return {
      filePath: normPath,
      stepIndex,
      status:
        latestEntry.kind === 'delete'
          ? 'deleted'
          : latestEntry.kind === 'rename'
            ? 'renamed'
            : latestEntry.kind === 'create'
              ? 'created'
              : hasMutationUpToStep
                ? 'modified'
                : 'unchanged',
      content: null,
      partial: false,
      isBinary: true,
      binaryByteSize: latestEntry.binaryByteSize ?? history.binaryByteSize,
      renamedFrom: latestEntry.renamedFrom,
      diffVsPrevious: null,
      diffVsSessionStart: null,
    };
  }

  if (latestEntry.partial) {
    return {
      filePath: normPath,
      stepIndex,
      status:
        latestEntry.kind === 'delete'
          ? 'deleted'
          : latestEntry.kind === 'rename'
            ? 'renamed'
            : 'modified',
      content: null,
      partial: true,
      partialReason:
        latestEntry.partialReason ?? 'Base file content was not recorded before this edit.',
      isBinary: false,
      renamedFrom: latestEntry.renamedFrom,
      diffVsPrevious: null,
      diffVsSessionStart: null,
      recordedPatch: latestEntry.recordedPatch,
    };
  }

  const currentContent = latestEntry.content;
  const status: ReconstructedFileState['status'] =
    latestEntry.kind === 'delete'
      ? 'deleted'
      : latestEntry.kind === 'rename'
        ? 'renamed'
        : history.baseContent === null && currentContent !== null
          ? 'created'
          : hasMutationUpToStep
            ? 'modified'
            : 'unchanged';

  const diffVsPrevious = computeUnifiedDiff(latestEntry.previousContent, currentContent);
  const diffVsSessionStart =
    history.baseContent !== undefined
      ? computeUnifiedDiff(history.baseContent, currentContent)
      : null;

  const isTruncated =
    diffVsPrevious.isTruncated === true ||
    diffVsSessionStart?.isTruncated === true ||
    (currentContent !== null && currentContent.length > MAX_DIFF_BYTES);

  return {
    filePath: normPath,
    stepIndex,
    status,
    content: currentContent,
    partial: false,
    isBinary: false,
    ...(isTruncated ? { isTruncated: true } : {}),
    renamedFrom: latestEntry.renamedFrom,
    diffVsPrevious,
    diffVsSessionStart,
    recordedPatch: latestEntry.recordedPatch,
  };
}
