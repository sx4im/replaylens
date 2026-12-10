import type { PricingTable, Step, Usage } from '../types.js';

/** Severity level assigned to a waste detection finding. */
export type FindingSeverity = 'info' | 'warning' | 'high';

/** Structured waste or inefficiency finding emitted by a {@link WasteDetector}. */
export interface Finding {
  id: string;
  detectorId: string;
  severity: FindingSeverity;
  title: string;
  description: string;
  stepIds: string[];
  evidence: Record<string, unknown>;
  wastedTokens?: Usage;
  wastedCostUsd?: number | null;
}

/** Optional contextual data passed to detectors during execution. */
export interface DetectorContext {
  steps: readonly Step[];
  pricingTable?: PricingTable;
}

/** Pluggable detector interface analyzing normalized session steps for waste patterns. */
export interface WasteDetector {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  detect(steps: readonly Step[], ctx?: DetectorContext): Finding[];
}

/** Aggregated waste summary across all findings in a session. */
export interface FindingsSummary {
  totalFindings: number;
  bySeverity: Record<FindingSeverity, number>;
  wastedTokens: Usage;
  wastedCostUsd: number | null;
  hasUnknownModelCost: boolean;
}

/** Non-fatal error captured when an individual detector throws. */
export interface DetectorExecutionError {
  detectorId: string;
  message: string;
}

/** Full output of {@link runDetectors} for a session. */
export interface FindingsReport {
  findings: Finding[];
  summary: FindingsSummary;
  errors: DetectorExecutionError[];
}

/** Options accepted by {@link runDetectors}. */
export interface RunDetectorsOptions {
  /** Optional pricing table used when step.costUsd is null but usage + model are known. */
  pricingTable?: PricingTable;
}
