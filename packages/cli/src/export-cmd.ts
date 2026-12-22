import path from 'node:path';
import { EXPORT_PRIVACY_WARNING, getDefaultPricingTable, loadPricingTable } from '@replaylens/core';
import { exportSessionHtml, exportSummaryHtml } from './api.js';
import type { CliRuntimeDeps, ExportCommand } from './cli.js';
import { resolveSessionTarget } from './session-resolver.js';
import { terminalLine } from './terminal.js';

/**
 * Executes `replaylens export <session> --out <file>` end-to-end.
 * Warns about transcript content before writing any replay.
 */
export async function executeExportCommand(
  cmd: ExportCommand,
  io: Pick<CliRuntimeDeps, 'stdout' | 'stderr'>,
): Promise<number> {
  if (cmd.summaryOnly) {
    try {
      const summary = await exportSummaryHtml(cmd.session, {
        dir: cmd.dir,
        adapter: cmd.adapter,
        pricingPath: cmd.pricingPath,
        outPath: cmd.outPath,
      });
      io.stdout(`Exported summary only (${(summary.byteLength / 1024).toFixed(1)} KB)\n`);
      return 0;
    } catch {
      io.stderr(
        'Error: Could not export the summary. Check the source, destination and pricing options.\n',
      );
      return 1;
    }
  }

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
    io.stderr(`Error: ${terminalLine(msg)}\n`);
    return 1;
  }
  if (!ref) {
    io.stderr(`Error: Session not found: "${terminalLine(cmd.session)}"\n`);
    return 1;
  }

  let pricingTable;
  try {
    pricingTable = cmd.pricingPath
      ? await loadPricingTable(cmd.pricingPath)
      : getDefaultPricingTable();
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(
      terminalLine(`Error: Failed to load pricing file "${cmd.pricingPath}": ${msg}`) + '\n',
    );
    return 1;
  }

  const outAbs = path.resolve(cmd.outPath);
  let result;
  try {
    result = await exportSessionHtml(ref, {
      pricingTable,
      redactPaths: cmd.redactPaths,
      redactSecrets: cmd.redactSecrets,
      maxOutputBytes: cmd.maxOutputBytes,
      maxExportMb: cmd.maxExportMb,
      outPath: outAbs,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`Error: ${terminalLine(msg)}\n`);
    return 1;
  }

  const { session } = result.bundle;
  const { findingsReport } = result;
  const sizeKb = (result.byteLength / 1024).toFixed(1);
  io.stdout(
    `Exported session "${terminalLine(session.id)}" (${session.totals.steps} steps, ${findingsReport.summary.totalFindings} findings) -> ${terminalLine(outAbs)} (${sizeKb} KB)\n`,
  );
  if (result.bundle.exportMeta.redactedPaths) {
    io.stdout('Path redaction: enabled (<PROJECT> / <HOME>)\n');
  }
  if (result.bundle.exportMeta.redactedSecrets) {
    io.stdout('Secret redaction is best effort. Review the replay before sharing.\n');
  }
  const { truncatedStepsCount, strippedRawCount, budgetBytes } = result.bundle.exportMeta;
  if (truncatedStepsCount || strippedRawCount) {
    io.stdout(
      `Truncation applied: ${truncatedStepsCount} step ${truncatedStepsCount === 1 ? 'output' : 'outputs'} shortened, ${strippedRawCount} raw ${strippedRawCount === 1 ? 'record' : 'records'} omitted.\n`,
    );
  }
  if (result.byteLength > budgetBytes) {
    io.stderr(
      `WARNING: The replay exceeds the requested size budget (${result.byteLength} bytes, target ${budgetBytes}). Some records must be retained.\n`,
    );
  }

  return 0;
}
