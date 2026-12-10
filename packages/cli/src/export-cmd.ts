import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  CORE_VERSION,
  DEFAULT_DETECTORS,
  EXPORT_PRIVACY_WARNING,
  exportSessionToHtml,
  getDefaultPricingTable,
  loadPricingTable,
  runDetectors,
  summarizeSession,
  type ParsedSessionMetadata,
  type Step,
} from '@replaylens/core';
import type { CliRuntimeDeps, ExportCommand } from './cli.js';
import { resolveSessionTarget, streamSessionWithAdapter } from './session-resolver.js';

/**
 * Executes `replaylens export <session> --out <file>` end-to-end.
 * Always prints {@link EXPORT_PRIVACY_WARNING} to stderr before writing.
 */
export async function executeExportCommand(
  cmd: ExportCommand,
  io: Pick<CliRuntimeDeps, 'stdout' | 'stderr'>,
): Promise<number> {
  io.stderr(`${EXPORT_PRIVACY_WARNING}\n`);

  let ref;
  try {
    ref = await resolveSessionTarget(cmd.session, {
      dir: cmd.dir,
      adapter: cmd.adapter,
      includeSidechains: true,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`Error: ${msg}\n`);
    return 1;
  }
  if (!ref) {
    io.stderr(`Error: Session not found: "${cmd.session}"\n`);
    return 1;
  }

  let pricingTable;
  try {
    pricingTable = cmd.pricingPath
      ? await loadPricingTable(cmd.pricingPath)
      : getDefaultPricingTable();
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`Error: Failed to load pricing file "${cmd.pricingPath}": ${msg}\n`);
    return 1;
  }

  const metadata: Partial<ParsedSessionMetadata> = {};
  const steps: Step[] = [];
  for await (const step of streamSessionWithAdapter(ref, {
    pricingTable,
    onMetadata: (partial) => Object.assign(metadata, partial),
  })) {
    steps.push(step);
  }

  const session = summarizeSession(ref, steps, metadata);
  const findingsReport = runDetectors(steps, DEFAULT_DETECTORS, { pricingTable });

  const result = exportSessionToHtml(session, steps, findingsReport, {
    redactPaths: cmd.redactPaths,
    maxOutputBytes: cmd.maxOutputBytes,
    maxExportMb: cmd.maxExportMb,
    version: CORE_VERSION,
  });

  const outAbs = path.resolve(cmd.outPath);
  await mkdir(path.dirname(outAbs), { recursive: true });
  await writeFile(outAbs, result.html, 'utf8');

  const sizeKb = (result.byteLength / 1024).toFixed(1);
  io.stdout(
    `Exported session "${session.id}" (${steps.length} steps, ${findingsReport.summary.totalFindings} findings) -> ${outAbs} (${sizeKb} KB)\n`,
  );
  if (result.bundle.exportMeta.redactedPaths) {
    io.stdout('Path redaction: enabled (<PROJECT> / <HOME>)\n');
  }
  if (
    result.bundle.exportMeta.truncatedStepsCount > 0 ||
    result.bundle.exportMeta.strippedRawCount > 0
  ) {
    io.stdout(
      `Truncation applied: ${result.bundle.exportMeta.truncatedStepsCount} step outputs truncated, ${result.bundle.exportMeta.strippedRawCount} raw payloads omitted.\n`,
    );
  }

  return 0;
}
