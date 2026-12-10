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

function rangesOverlap(a: LineRange | null, b: LineRange | null): boolean {
  if (a === null || b === null) {
    return true;
  }
  return a.start <= b.end && b.start <= a.end;
}

function classifySeverity(count: number): FindingSeverity {
  return count >= 5 ? 'high' : 'warning';
}

function emitClustersForFile(
  filePath: string,
  records: readonly ReadRecord[],
  out: Finding[],
): void {
  if (records.length < 3) return;

  // Group reads whose line ranges overlap (excluding non-overlapping pagination slices).
  const clusters: ReadRecord[][] = [];
  for (const rec of records) {
    let matchedCluster: ReadRecord[] | undefined;
    for (const cluster of clusters) {
      if (cluster.some((existing) => rangesOverlap(existing.range, rec.range))) {
        matchedCluster = cluster;
        break;
      }
    }
    if (matchedCluster) {
      matchedCluster.push(rec);
    } else {
      clusters.push([rec]);
    }
  }

  for (const cluster of clusters) {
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
        const rawPath = step.fileChange?.filePath ?? step.filePath;
        if (!rawPath) continue;
        const normPath = normalizeFilePath(rawPath);
        const existing = streaks.get(normPath);
        if (existing) {
          emitClustersForFile(normPath, existing, findings);
          streaks.delete(normPath);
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
