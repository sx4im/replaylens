import type { Step } from '../types.js';
import type { Finding, FindingSeverity, WasteDetector } from './types.js';

const ENV_ASSIGN_RE = /^[A-Za-z_][A-Za-z0-9_]*=.*/;
const JACCARD_THRESHOLD = 0.7;

interface ParsedCommand {
  executable: string;
  tokens: Set<string>;
  raw: string;
}

interface FailureCluster {
  executable: string;
  representative: ParsedCommand;
  steps: Step[];
}

/**
 * Extracts normalized executable name and token set from a shell command string.
 * Strips leading `KEY=VALUE` environment variable assignments.
 */
export function normalizeShellCommand(command: string): ParsedCommand | null {
  const trimmed = command.trim();
  if (trimmed.length === 0) return null;

  const rawTokens = trimmed
    .toLowerCase()
    .split(/[\s|;&]+/)
    .map((t) => t.replace(/^["']+|["']+$/g, ''))
    .filter((t) => t.length > 0);

  let idx = 0;
  while (idx < rawTokens.length && ENV_ASSIGN_RE.test(rawTokens[idx] ?? '')) {
    idx += 1;
  }

  const remaining = rawTokens.slice(idx);
  const first = remaining[0];
  if (!first) return null;

  // Normalize executable basename (e.g. ./node_modules/.bin/vitest -> vitest)
  const slashIdx = first.lastIndexOf('/');
  const executable = slashIdx !== -1 ? first.slice(slashIdx + 1) : first;

  const tokens = new Set<string>();
  tokens.add(executable);
  for (let i = 1; i < remaining.length; i += 1) {
    const tok = remaining[i];
    if (tok !== undefined) {
      tokens.add(tok);
    }
  }

  return { executable, tokens, raw: trimmed };
}

/** Computes Jaccard similarity `|A ∩ B| / |A ∪ B|` between two token sets. */
export function jaccardSimilarity(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function isFailingShellStep(step: Step): boolean {
  if (step.isError) return true;
  if (typeof step.exitCode === 'number' && step.exitCode !== 0) return true;
  return false;
}

function classifySeverity(attempts: number): FindingSeverity {
  return attempts >= 5 ? 'high' : 'warning';
}

function flushCluster(cluster: FailureCluster, out: Finding[]): void {
  if (cluster.steps.length < 3) return;
  const first = cluster.steps[0];
  const last = cluster.steps[cluster.steps.length - 1];
  if (!first || !last) return;

  const exitCodes = cluster.steps.map((s) => s.exitCode ?? null);

  out.push({
    id: `failing-command-retry:${cluster.executable}:${first.index}`,
    detectorId: 'failing-command-retry',
    severity: classifySeverity(cluster.steps.length),
    title: `Repeated failing "${cluster.executable}" command (${cluster.steps.length}×)`,
    description: `The agent ran similar failing "${cluster.executable}" commands ${cluster.steps.length} times without an intervening passing run (steps #${first.index}–#${last.index}).`,
    stepIds: cluster.steps.map((s) => s.id),
    evidence: {
      executable: cluster.executable,
      command: cluster.representative.raw,
      attempts: cluster.steps.length,
      exitCodes,
      firstStepIndex: first.index,
      lastStepIndex: last.index,
    },
  });
}

/**
 * Flags 3 or more consecutive failing shell commands sharing the same executable
 * and token-set Jaccard similarity >= 0.7 without an intervening passing run.
 */
export const failingCommandRetryDetector: WasteDetector = {
  id: 'failing-command-retry',
  name: 'Repeated failing commands',
  description: 'Detects 3+ consecutive similar failing shell commands without a passing run.',
  detect(steps: readonly Step[]): Finding[] {
    const findings: Finding[] = [];
    const activeClusters: FailureCluster[] = [];

    for (const step of steps) {
      if (step.kind !== 'shell' || !step.command) continue;
      const parsed = normalizeShellCommand(step.command);
      if (!parsed) continue;

      const failed = isFailingShellStep(step);
      const matchIdx = activeClusters.findIndex(
        (c) =>
          c.executable === parsed.executable &&
          jaccardSimilarity(c.representative.tokens, parsed.tokens) >= JACCARD_THRESHOLD,
      );

      if (!failed) {
        if (matchIdx !== -1) {
          const matched = activeClusters.splice(matchIdx, 1)[0];
          if (matched) flushCluster(matched, findings);
        }
        continue;
      }

      if (matchIdx !== -1) {
        activeClusters[matchIdx]?.steps.push(step);
      } else {
        activeClusters.push({
          executable: parsed.executable,
          representative: parsed,
          steps: [step],
        });
      }
    }

    for (const cluster of activeClusters) {
      flushCluster(cluster, findings);
    }

    return findings;
  },
};
