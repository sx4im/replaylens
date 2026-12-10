import type { Step, StepKind } from '../types.js';
import type { Finding, FindingSeverity, WasteDetector } from './types.js';

/** Default byte threshold (32 KB) above which a tool output is flagged. */
export const OVERSIZED_OUTPUT_WARNING_BYTES = 32 * 1024;
/** High-severity byte threshold (128 KB). */
export const OVERSIZED_OUTPUT_HIGH_BYTES = 128 * 1024;

const TOOL_KINDS = new Set<StepKind>([
  'file_read',
  'file_edit',
  'file_write',
  'shell',
  'search',
  'tool_call',
]);

function measureOutputBytes(step: Step): number {
  if (typeof step.outputBytes === 'number' && Number.isFinite(step.outputBytes)) {
    return step.outputBytes;
  }
  if (typeof step.output === 'string' && step.output.length > 0) {
    return typeof Buffer !== 'undefined'
      ? Buffer.byteLength(step.output, 'utf8')
      : new TextEncoder().encode(step.output).byteLength;
  }
  return 0;
}

function classifySeverity(bytes: number): FindingSeverity {
  return bytes > OVERSIZED_OUTPUT_HIGH_BYTES ? 'high' : 'warning';
}

function formatKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

/**
 * Flags individual tool outputs at or above 32 KB (warning: 32–128 KB, high: > 128 KB)
 * that inflate context window size and downstream token spend.
 */
export const oversizedOutputDetector: WasteDetector = {
  id: 'oversized-output',
  name: 'Oversized tool outputs',
  description: 'Detects single tool outputs >= 32 KB that bloat the agent context window.',
  detect(steps: readonly Step[]): Finding[] {
    const findings: Finding[] = [];

    for (const step of steps) {
      if (!TOOL_KINDS.has(step.kind)) continue;
      const bytes = measureOutputBytes(step);
      if (bytes < OVERSIZED_OUTPUT_WARNING_BYTES) continue;

      const label = step.toolName ?? step.kind;
      const target = step.filePath ?? step.command;
      const evidence: Record<string, unknown> = {
        toolName: label,
        outputBytes: bytes,
        stepIndex: step.index,
      };
      if (step.filePath) evidence['filePath'] = step.filePath;
      if (step.command) evidence['command'] = step.command;

      findings.push({
        id: `oversized-output:${step.index}`,
        detectorId: 'oversized-output',
        severity: classifySeverity(bytes),
        title: `Oversized ${label} output (${formatKb(bytes)})`,
        description: target
          ? `Step #${step.index} (${label} on ${target}) returned ${formatKb(bytes)} of output into the context window.`
          : `Step #${step.index} (${label}) returned ${formatKb(bytes)} of output into the context window.`,
        stepIds: [step.id],
        evidence,
      });
    }

    return findings;
  },
};
