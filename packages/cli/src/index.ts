import { CORE_VERSION } from '@replaylens/core';

/**
 * CLI and programmatic package version synced with core.
 */
export const CLI_VERSION = CORE_VERSION;

// High-level programmatic API
export {
  analyzeSession,
  discoverSessions,
  exportSessionHtml,
  exportSummaryHtml,
  inspectSession,
  type AnalyzeSessionOptions,
  type DiscoverSessionsOptions,
  type ExportSessionHtmlOptions,
  type ExportSessionHtmlResult,
  type InspectedSession,
  type InspectSessionOptions,
  type SessionAnalysisResult,
  type SessionLoadOptions,
} from './api.js';

// Local HTTP server & session store
export {
  createReplayLensServer,
  type ReplayLensServerOptions,
  type RunningReplayLensServer,
} from './server.js';
export {
  SessionStore,
  type SessionListItem,
  type SessionStoreOptions,
  type StepDetailResponse,
  type StepFilterQuery,
  type StepSummaryItem,
} from './session-store.js';

// CLI command helpers
export {
  CliParseError,
  DEFAULT_PORT,
  formatHelpText,
  parseCliArgs,
  runCli,
  type CheckCommand,
  type CliRuntimeDeps,
  type ExportCommand,
  type ParsedCliCommand,
  type ServeCommand,
} from './cli.js';
export { executeCheckCommand, type CheckReportJson, type CheckSummaryJson } from './check-cmd.js';
export { executeExportCommand } from './export-cmd.js';
export * from './open-browser.js';
export * from './security.js';
export * from './session-resolver.js';

// Re-export key core helpers and types for zero-dependency consumers of `replaylens`
export {
  buildFileTimeline,
  compareSeverity,
  CORE_VERSION,
  DEFAULT_DETECTORS,
  emptyUsage,
  exportSessionToHtml,
  getAdapter,
  getDefaultPricingTable,
  getFileStateAtStep,
  listAdapters,
  loadPricingTable,
  registerAdapter,
  runDetectors,
  summarizeSession,
  type AgentAdapter,
  type DetectorContext,
  type DetectorExecutionError,
  type DiscoverOptions,
  type ExportBundle,
  type FileChangePayload,
  type FileMutationSummary,
  type FileReadPayload,
  type FileTimeline,
  type Finding,
  type FindingSeverity,
  type FindingsReport,
  type FindingsSummary,
  type HtmlExportOptions,
  type HtmlExportResult,
  type ModelPricing,
  type ModelUsageSummary,
  type ParsedSessionMetadata,
  type PatchHunk,
  type PricingTable,
  type ReconstructedFileState,
  type RunDetectorsOptions,
  type Session,
  type SessionRef,
  type SessionTotals,
  type SummaryHtmlResult,
  type Step,
  type StepKind,
  type StreamOptions,
  type Usage,
  type WasteDetector,
} from '@replaylens/core';
