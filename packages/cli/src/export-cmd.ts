import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  claudeCodeAdapter,
  CORE_VERSION,
  DEFAULT_DETECTORS,
  EXPORT_PRIVACY_WARNING,
  exportSessionToHtml,
  getDefaultPricingTable,
  loadPricingTable,
  peekCwdFromFile,
  runDetectors,
  summarizeSession,
  type ParsedSessionMetadata,
  type SessionRef,
  type Step,
} from '@replaylens/core';
import type { CliRuntimeDeps, ExportCommand } from './cli.js';

async function resolveTargetRef(sessionArg: string, dir?: string): Promise<SessionRef | null> {
  // 1. Check if sessionArg is a direct path to an existing .jsonl file
  try {
    const info = await stat(sessionArg);
    if (info.isFile()) {
      const resolved = path.resolve(sessionArg);
      const id = path.basename(resolved, path.extname(resolved));
      const parentDir = path.dirname(resolved);
      const detectedCwd = await peekCwdFromFile(resolved);
      const projectPath = detectedCwd ?? parentDir;
      return {
        id,
        adapter: 'claude-code',
        sourcePath: resolved,
        projectPath,
        projectName: path.basename(projectPath) || 'session',
        fileSizeBytes: info.size,
        mtimeMs: info.mtimeMs,
      };
    }
  } catch {
    // Fall through to discovery by session ID
  }

  // 2. Discover sessions and match by exact ID
  for await (const ref of claudeCodeAdapter.discover({ dir, includeSidechains: true })) {
    if (ref.id === sessionArg) {
      return ref;
    }
  }

  return null;
}

/**
 * Executes `replaylens export <session> --out <file>` end-to-end.
 * Always prints {@link EXPORT_PRIVACY_WARNING} to stderr before writing.
 */
export async function executeExportCommand(
  cmd: ExportCommand,
  io: Pick<CliRuntimeDeps, 'stdout' | 'stderr'>,
): Promise<number> {
  io.stderr(`${EXPORT_PRIVACY_WARNING}\n`);

  const ref = await resolveTargetRef(cmd.session, cmd.dir);
  if (!ref) {
    io.stderr(`Error: Session not found: "${cmd.session}"\n`);
    return 1;
  }

  const pricingTable = cmd.pricingPath
    ? await loadPricingTable(cmd.pricingPath)
    : getDefaultPricingTable();

  const metadata: Partial<ParsedSessionMetadata> = {};
  const steps: Step[] = [];
  for await (const step of claudeCodeAdapter.stream(ref, {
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
