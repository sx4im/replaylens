import type { ParsedSessionMetadata } from '../adapters/claude-code/parse.js';
import {
  emptyUsage,
  type ModelUsageSummary,
  type Session,
  type SessionRef,
  type Step,
  type Usage,
} from '../types.js';

function addUsage(target: Usage, delta: Usage): void {
  target.inputTokens += delta.inputTokens;
  target.outputTokens += delta.outputTokens;
  target.cacheReadTokens += delta.cacheReadTokens;
  target.cacheWriteTokens += delta.cacheWriteTokens;
}

/**
 * Aggregates a sequence of normalized {@link Step}s into a {@link Session} summary.
 * Preserves nullable cost semantics: if billable steps exist with unknown models and
 * zero known-model steps have pricing, `totals.costUsd` is `null` (never `0`).
 */
export function summarizeSession(
  ref: SessionRef,
  steps: readonly Step[],
  metadata?: Partial<ParsedSessionMetadata>,
): Session {
  const totalUsage = emptyUsage();
  let knownCostSum = 0;
  let knownCostCount = 0;
  let hasUnknownModelCost = false;
  let unknownSteps = 0;

  let earliestMs: number | null = null;
  let earliestIso: string | null = null;
  let latestMs: number | null = null;
  let latestIso: string | null = null;

  const modelMap = new Map<
    string,
    { usage: Usage; costSum: number; pricedCount: number; hasUnknown: boolean; stepCount: number }
  >();

  let fallbackTitle: string | undefined;
  for (const step of steps) {
    if (fallbackTitle === undefined && step.kind === 'user_message') {
      const candidate = (step.text ?? step.summary).replace(/\s+/g, ' ').trim();
      if (candidate.length > 0 && candidate !== 'User message') {
        // Avoid cutting a surrogate pair when reserving the last character for the ellipsis.
        fallbackTitle =
          candidate.length > 72
            ? `${candidate.slice(0, 71).replace(/[\uD800-\uDBFF]$/, '')}…`
            : candidate;
      }
    }
    if (step.kind === 'unknown') {
      unknownSteps += 1;
    }

    if (step.timestamp) {
      const parsedMs = Date.parse(step.timestamp);
      if (!Number.isNaN(parsedMs)) {
        if (earliestMs === null || parsedMs < earliestMs) {
          earliestMs = parsedMs;
          earliestIso = step.timestamp;
        }
        if (latestMs === null || parsedMs > latestMs) {
          latestMs = parsedMs;
          latestIso = step.timestamp;
        }
      }
    }

    if (step.usage) {
      addUsage(totalUsage, step.usage);
      const modelName = step.model ?? 'unknown';
      let bucket = modelMap.get(modelName);
      if (!bucket) {
        bucket = {
          usage: emptyUsage(),
          costSum: 0,
          pricedCount: 0,
          hasUnknown: false,
          stepCount: 0,
        };
        modelMap.set(modelName, bucket);
      }
      addUsage(bucket.usage, step.usage);
      bucket.stepCount += 1;

      if (step.costUsd !== null) {
        knownCostSum += step.costUsd;
        knownCostCount += 1;
        bucket.costSum += step.costUsd;
        bucket.pricedCount += 1;
      } else {
        hasUnknownModelCost = true;
        bucket.hasUnknown = true;
      }
    }
  }

  let totalCostUsd: number | null;
  if (knownCostCount > 0) {
    totalCostUsd = Math.round(knownCostSum * 1e10) / 1e10;
  } else if (hasUnknownModelCost) {
    totalCostUsd = null;
  } else {
    totalCostUsd = 0;
  }

  const models: ModelUsageSummary[] = Array.from(modelMap.entries()).map(([model, bucket]) => ({
    model,
    usage: bucket.usage,
    costUsd: bucket.pricedCount > 0 ? Math.round(bucket.costSum * 1e10) / 1e10 : null,
    stepCount: bucket.stepCount,
  }));

  const durationMs =
    earliestMs !== null && latestMs !== null ? Math.max(0, latestMs - earliestMs) : null;

  const resolvedTitle = metadata?.title ?? fallbackTitle;

  return {
    id: ref.id,
    adapter: ref.adapter,
    projectPath: ref.projectPath,
    projectName: ref.projectName,
    ...(resolvedTitle ? { title: resolvedTitle } : {}),
    ...(metadata?.gitBranch ? { gitBranch: metadata.gitBranch } : {}),
    ...(metadata?.claudeVersion ? { claudeVersion: metadata.claudeVersion } : {}),
    startedAt: earliestIso,
    endedAt: latestIso,
    durationMs,
    totals: {
      steps: steps.length,
      usage: totalUsage,
      costUsd: totalCostUsd,
      hasUnknownModelCost,
      unknownSteps,
    },
    models,
  };
}
