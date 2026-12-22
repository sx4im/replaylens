import { normalizeFilePath } from '../adapters/claude-code/paths.js';
import type { Step } from '../types.js';
import type { Finding, FindingSeverity, WasteDetector } from './types.js';

interface LineRange {
  start: number;
  end: number;
}

interface ReadRecord {
  stepId: string;
  stepIndex: number;
  range: LineRange | null; // null represents full-file or unknown-range read
}

function extractReadRange(step: Step): LineRange | null {
  const fr = step.fileRead;
  if (!fr || fr.startLine === undefined || fr.numLines === undefined || fr.numLines <= 0) {
    return null;
  }
  return {
    start: fr.startLine,
    end: fr.startLine + fr.numLines - 1,
  };
}

function classifySeverity(count: number): FindingSeverity {
  return count >= 5 ? 'high' : 'warning';
}

function overlappingReads(records: readonly ReadRecord[]): readonly (readonly ReadRecord[])[] {
  if (!records.every((r): r is ReadRecord & { range: LineRange } => r.range !== null)) {
    return [records];
  }
  // A later read can bridge two previously disjoint pages. Sweep in line order
  // so grouping never needs a pairwise scan, then report steps in time order.
  const sorted = [...records].sort((a, b) => a.range.start - b.range.start);
  const clusters: ReadRecord[][] = [];
  let end = -Infinity;
  for (const rec of sorted) {
    const cluster = clusters.at(-1);
    if (cluster && rec.range.start <= end) {
      cluster.push(rec);
    } else {
      clusters.push([rec]);
    }
    end = Math.max(end, rec.range.end);
  }

  for (const cluster of clusters) {
    if (cluster.length >= 3) cluster.sort((a, b) => a.stepIndex - b.stepIndex);
  }
  return clusters;
}

function emitClustersForFile(
  filePath: string,
  records: readonly ReadRecord[],
  out: Finding[],
): void {
  if (records.length < 3) return;
  for (const cluster of overlappingReads(records)) {
    if (cluster.length < 3) continue;
    const first = cluster[0];
    const last = cluster[cluster.length - 1];
    if (!first || !last) continue;

    out.push({
      id: `repeated-read:${filePath}:${first.stepIndex}`,
      detectorId: 'repeated-read',
      severity: classifySeverity(cluster.length),
      title: `Repeated reads of ${filePath} (${cluster.length}×)`,
      description: `The agent read ${filePath} ${cluster.length} times without modifying it in between (steps #${first.stepIndex}–#${last.stepIndex}).`,
      stepIds: cluster.map((r) => r.stepId),
      evidence: {
        filePath,
        readCount: cluster.length,
        redundantReads: cluster.length - 1,
        firstStepIndex: first.stepIndex,
        lastStepIndex: last.stepIndex,
      },
    });
  }
}

/**
 * Flags files read 3 or more times without an intervening edit or write.
 * Excludes non-overlapping paginated slices (`startLine` + `numLines`) so
 * reading a large file in chunks does not produce false positives.
 */
export const repeatedReadDetector: WasteDetector = {
  id: 'repeated-read',
  name: 'Repeated file reads',
  description: 'Detects reading the same file 3+ times without modifying it in between.',
  detect(steps: readonly Step[]): Finding[] {
    const findings: Finding[] = [];
    const streaks = new Map<string, ReadRecord[]>();

    for (const step of steps) {
      if (step.kind === 'file_edit' || step.kind === 'file_write') {
        if (step.isError) continue;
        for (const rawPath of [
          step.fileChange?.filePath ?? step.filePath,
          step.fileChange?.renamedFrom,
        ]) {
          if (!rawPath) continue;
          const normPath = normalizeFilePath(rawPath);
          const existing = streaks.get(normPath);
          if (existing) {
            emitClustersForFile(normPath, existing, findings);
            streaks.delete(normPath);
          }
        }
        continue;
      }

      if (step.kind === 'file_read') {
        const rawPath = step.fileRead?.filePath ?? step.filePath;
        if (!rawPath) continue;
        const normPath = normalizeFilePath(rawPath);
        let list = streaks.get(normPath);
        if (!list) {
          list = [];
          streaks.set(normPath, list);
        }
        list.push({
          stepId: step.id,
          stepIndex: step.index,
          range: extractReadRange(step),
        });
      }
    }

    for (const [filePath, records] of streaks.entries()) {
      emitClustersForFile(filePath, records, findings);
    }

    return findings;
  },
};
