import { failingCommandRetryDetector } from './failing-command.js';
import { noProgressStretchDetector } from './no-progress.js';
import { oversizedOutputDetector } from './oversized-output.js';
import { repeatedReadDetector } from './repeated-read.js';
import type { WasteDetector } from './types.js';

export * from './types.js';
export * from './waste-cost.js';
export * from './runner.js';
export * from './repeated-read.js';
export * from './failing-command.js';
export * from './no-progress.js';
export * from './oversized-output.js';

/** Built-in waste detectors executed by default in ReplayLens. */
export const DEFAULT_DETECTORS: readonly WasteDetector[] = [
  repeatedReadDetector,
  failingCommandRetryDetector,
  noProgressStretchDetector,
  oversizedOutputDetector,
];
