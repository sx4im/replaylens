import { calculateStepCost } from '../pricing/calculator.js';
import { emptyUsage, type PricingTable, type Step, type Usage } from '../types.js';
import type { Finding } from './types.js';

/** Aggregated token and USD cost estimate for a subset of steps. */
export interface WasteAttribution {
  wastedTokens: Usage;
  wastedCostUsd: number | null;
  hasUnknownModelCost: boolean;
}

function addUsage(target: Usage, delta: Usage): void {
  target.inputTokens += delta.inputTokens;
  target.outputTokens += delta.outputTokens;
  target.cacheReadTokens += delta.cacheReadTokens;
  target.cacheWriteTokens += delta.cacheWriteTokens;
}

/**
 * Sums token usage and USD cost across a set of `stepIds`, deduplicating
 * both repeated `step.id`s and shared assistant `messageId`s so multi-block
 * messages or overlapping findings are never double-counted.
 *
 * Unknown-model pricing follows {@link summarizeSession}: returns `null` (never `0`)
 * when billable steps have unknown models and no known-model cost is present.
 */
export function computeWasteForStepIds(
  stepById: ReadonlyMap<string, Step>,
  stepIds: Iterable<string>,
  pricingTable?: PricingTable,
): WasteAttribution {
  const seenStepIds = new Set<string>();
  const seenMessageIds = new Set<string>();
  const wastedTokens = emptyUsage();

  let knownCostSum = 0;
  let knownCostCount = 0;
  let hasUnknownModelCost = false;

  for (const stepId of stepIds) {
    if (seenStepIds.has(stepId)) continue;
    seenStepIds.add(stepId);

    const step = stepById.get(stepId);
    if (!step || !step.usage) continue;

    if (step.messageId !== undefined) {
      if (seenMessageIds.has(step.messageId)) continue;
      seenMessageIds.add(step.messageId);
    }

    addUsage(wastedTokens, step.usage);

    const stepCost =
      step.costUsd !== null
        ? step.costUsd
        : pricingTable
          ? calculateStepCost(step.usage, step.model, pricingTable)
          : calculateStepCost(step.usage, step.model);

    if (stepCost !== null) {
      knownCostSum += stepCost;
      knownCostCount += 1;
    } else {
      hasUnknownModelCost = true;
    }
  }

  let wastedCostUsd: number | null;
  if (knownCostCount > 0) {
    wastedCostUsd = Math.round(knownCostSum * 1e10) / 1e10;
  } else if (hasUnknownModelCost) {
    wastedCostUsd = null;
  } else {
    wastedCostUsd = 0;
  }

  return {
    wastedTokens,
    wastedCostUsd,
    hasUnknownModelCost,
  };
}

/**
 * Enriches each finding with its own deduplicated `wastedTokens` / `wastedCostUsd`
 * and computes a session-wide deduplicated total across the union of all finding `stepIds`.
 */
export function computeFindingsWaste(
  steps: readonly Step[],
  findings: readonly Finding[],
  pricingTable?: PricingTable,
): { findings: Finding[]; sessionWaste: WasteAttribution } {
  const stepById = new Map<string, Step>();
  for (const step of steps) {
    stepById.set(step.id, step);
  }

  const allStepIds = new Set<string>();
  const enriched: Finding[] = findings.map((finding) => {
    const uniqueIds = Array.from(new Set(finding.stepIds));
    for (const id of uniqueIds) {
      allStepIds.add(id);
    }
    const attr = computeWasteForStepIds(stepById, uniqueIds, pricingTable);
    return {
      ...finding,
      stepIds: uniqueIds,
      wastedTokens: attr.wastedTokens,
      wastedCostUsd: attr.wastedCostUsd,
    };
  });

  const sessionWaste =
    allStepIds.size > 0
      ? computeWasteForStepIds(stepById, allStepIds, pricingTable)
      : {
          wastedTokens: emptyUsage(),
          wastedCostUsd: null,
          hasUnknownModelCost: false,
        };

  return {
    findings: enriched,
    sessionWaste,
  };
}
