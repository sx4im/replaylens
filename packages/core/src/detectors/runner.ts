import type { Step } from '../types.js';
import type {
  DetectorContext,
  DetectorExecutionError,
  Finding,
  FindingSeverity,
  FindingsReport,
  RunDetectorsOptions,
  WasteDetector,
} from './types.js';
import { computeFindingsWaste } from './waste-cost.js';

const SEVERITY_RANK: Record<FindingSeverity, number> = {
  high: 3,
  warning: 2,
  info: 1,
};

/**
 * Compares two severities returning a positive number if `a` is more severe than `b`.
 */
export function compareSeverity(a: FindingSeverity, b: FindingSeverity): number {
  return SEVERITY_RANK[a] - SEVERITY_RANK[b];
}

function earliestStepIndex(finding: Finding, stepIndexById: ReadonlyMap<string, number>): number {
  let minIdx = Number.MAX_SAFE_INTEGER;
  for (const id of finding.stepIds) {
    const idx = stepIndexById.get(id);
    if (idx !== undefined && idx < minIdx) {
      minIdx = idx;
    }
  }
  return minIdx;
}

/**
 * Executes a set of {@link WasteDetector}s against a session's steps.
 * Isolates per-detector exceptions into `report.errors` so one faulty detector
 * never crashes the inspector, enriches each finding with deduplicated waste
 * attribution, and sorts findings deterministically by severity then earliest step.
 */
export function runDetectors(
  steps: readonly Step[],
  detectors: readonly WasteDetector[],
  options: RunDetectorsOptions = {},
): FindingsReport {
  const ctx: DetectorContext = {
    steps,
    pricingTable: options.pricingTable,
  };

  const rawFindings: Finding[] = [];
  const errors: DetectorExecutionError[] = [];

  for (const detector of detectors) {
    try {
      const detected = detector.detect(steps, ctx);
      for (const item of detected) {
        rawFindings.push({
          ...item,
          detectorId: item.detectorId || detector.id,
        });
      }
    } catch (err: unknown) {
      errors.push({
        detectorId: detector.id,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const { findings, sessionWaste } = computeFindingsWaste(steps, rawFindings, options.pricingTable);

  const stepIndexById = new Map<string, number>();
  for (const step of steps) {
    stepIndexById.set(step.id, step.index);
  }

  findings.sort((a, b) => {
    const sevDiff = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
    if (sevDiff !== 0) return sevDiff;
    const idxDiff = earliestStepIndex(a, stepIndexById) - earliestStepIndex(b, stepIndexById);
    if (idxDiff !== 0) return idxDiff;
    return a.id.localeCompare(b.id);
  });

  const bySeverity: Record<FindingSeverity, number> = {
    high: 0,
    warning: 0,
    info: 0,
  };
  for (const f of findings) {
    bySeverity[f.severity] += 1;
  }

  return {
    findings,
    summary: {
      totalFindings: findings.length,
      bySeverity,
      wastedTokens: sessionWaste.wastedTokens,
      wastedCostUsd: sessionWaste.wastedCostUsd,
      hasUnknownModelCost: sessionWaste.hasUnknownModelCost,
    },
    errors,
  };
}
