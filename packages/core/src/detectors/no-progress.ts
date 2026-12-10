import type { Step } from '../types.js';
import type { Finding, FindingSeverity, WasteDetector } from './types.js';

const MIN_STRETCH_STEPS = 15;
const HIGH_STRETCH_STEPS = 30;

function classifySeverity(count: number): FindingSeverity {
  return count >= HIGH_STRETCH_STEPS ? 'high' : 'warning';
}

function flushStretch(stretch: readonly Step[], out: Finding[]): void {
  if (stretch.length < MIN_STRETCH_STEPS) return;
  const first = stretch[0];
  const last = stretch[stretch.length - 1];
  if (!first || !last) return;

  const kindBreakdown: Record<string, number> = {};
  for (const s of stretch) {
    kindBreakdown[s.kind] = (kindBreakdown[s.kind] ?? 0) + 1;
  }

  out.push({
    id: `no-progress-stretch:${first.index}`,
    detectorId: 'no-progress-stretch',
    severity: classifySeverity(stretch.length),
    title: `Long no-edit stretch (${stretch.length} steps)`,
    description: `The agent executed ${stretch.length} consecutive steps without editing or writing any file (steps #${first.index}–#${last.index}).`,
    stepIds: stretch.map((s) => s.id),
    evidence: {
      stepCount: stretch.length,
      startIndex: first.index,
      endIndex: last.index,
      kindBreakdown,
    },
  });
}

/**
 * Flags stretches of 15 or more consecutive non-mutating agent steps
 * (excluding `user_message` and `system`, resetting on `file_edit`, `file_write`,
 * or a new `user_message`).
 */
export const noProgressStretchDetector: WasteDetector = {
  id: 'no-progress-stretch',
  name: 'Long no-edit stretches',
  description: 'Detects 15+ consecutive agent steps without any file edit or write.',
  detect(steps: readonly Step[]): Finding[] {
    const findings: Finding[] = [];
    let current: Step[] = [];

    for (const step of steps) {
      if (step.kind === 'system') {
        continue;
      }

      if (step.kind === 'user_message' || step.kind === 'file_edit' || step.kind === 'file_write') {
        flushStretch(current, findings);
        current = [];
        continue;
      }

      current.push(step);
    }

    flushStretch(current, findings);
    return findings;
  },
};
