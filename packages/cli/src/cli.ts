import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  CORE_VERSION,
  getDefaultPricingTable,
  loadPricingTable,
  MAX_OPENCODE_EXPORT_BYTES,
  type FindingSeverity,
} from '@replaylens/core';
import { executeCheckCommand } from './check-cmd.js';
import { demoFilePath } from './demo-session.js';
import { executeExportCommand } from './export-cmd.js';
import { openBrowser } from './open-browser.js';
import { isJsonPath, openCodeInputError } from './opencode-import.js';
import { createReplayLensServer, type RunningReplayLensServer } from './server.js';
import { validateAdapterFilter } from './session-resolver.js';
import { terminalLine } from './terminal.js';

/** Parsed serve command configuration. */
export interface ServeCommand {
  command: 'serve';
  port: number;
  portExplicit: boolean;
  demo: boolean;
  dir?: string;
  filePath?: string;
  adapter?: string;
  pricingPath?: string;
  open: boolean;
  includeSidechains: boolean;
}

/** Parsed export subcommand configuration. */
export interface ExportCommand {
  command: 'export';
  session: string;
  outPath: string;
  dir?: string;
  adapter?: string;
  pricingPath?: string;
  redactPaths: boolean;
  /** Produce a static aggregate report without transcript or replay data. */
  summaryOnly?: boolean;
  /** Best-effort masking of recognized credentials in exported HTML. Defaults to off. */
  redactSecrets?: boolean;
  maxOutputBytes?: number;
  maxExportMb?: number;
}

/** Parsed check subcommand configuration. */
export interface CheckCommand {
  command: 'check';
  /** Emit only aggregate JSON with fixed keys and no transcript strings. */
  summaryOnly?: boolean;
  /** Check just the bundled sample without scanning local session directories. */
  demo?: boolean;
  session?: string;
  dir?: string;
  adapter?: string;
  pricingPath?: string;
  latest: boolean;
  json: boolean;
  failOn?: FindingSeverity;
  includeSidechains: boolean;
}

/** Union of all supported ReplayLens CLI commands. */
export type ParsedCliCommand =
  | ServeCommand
  | ExportCommand
  | CheckCommand
  | { command: 'pricing' }
  | { command: 'help' }
  | { command: 'version' };

/** Typed error thrown when CLI arguments are invalid. */
export class CliParseError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'CliParseError';
  }
}

/** I/O and handler hooks for testable CLI execution. */
export interface CliRuntimeDeps {
  /** Input for `check -`. Defaults to process.stdin only when explicitly requested. */
  stdin?: AsyncIterable<Uint8Array | string>;
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  onServe?: (cmd: ServeCommand) => Promise<number>;
  onExport?: (cmd: ExportCommand) => Promise<number>;
  onCheck?: (cmd: CheckCommand) => Promise<number>;
  /** Optional lifecycle hook invoked once the HTTP server is listening (for testing). */
  onServerReady?: (running: RunningReplayLensServer) => void | Promise<void>;
}

/** Default local HTTP port (chosen to avoid OTLP 4318 and Vite 5173). */
export const DEFAULT_PORT = 7420;

const PORT_FALLBACK_SPAN = 10;

/** Returns formatted CLI usage instructions. */
export function formatHelpText(): string {
  return [
    `ReplayLens v${CORE_VERSION} — DevTools for coding agents (100% local, zero telemetry)`,
    '',
    'Usage: replaylens [session.jsonl | session.json] [options]',
    '       replaylens check [session-or-file | - | --demo | --latest] [options]',
    '       replaylens export <session-id-or-file> --out <replay.html> [options]',
    '       replaylens pricing --print      Print built-in USD rates as JSON for --pricing',
    '',
    'OpenCode session exports:',
    '  Open one export with replaylens session.json or pipe the JSON directly to check.',
    '  opencode export <id> | replaylens check - --json',
    '  Some OpenCode versions use opencode session export <id>.',
    `  JSON imports are explicit only, up to ${MAX_OPENCODE_EXPORT_BYTES / 1024 / 1024} MiB each.`,
    '',
    'Server options:',
    `  -p, --port <number>      Port to bind on 127.0.0.1 (default: ${DEFAULT_PORT})`,
    '  -d, --dir <path>         Override sessions directory',
    '      --adapter <id>       all (default), claude-code, codex, opencode (import only)',
    '      --demo               Open or check only the bundled sample session',
    '      --pricing <path>     Path to custom pricing JSON file',
    '      --no-open            Do not open the browser automatically',
    '      --include-sidechains Include subagent sidechain logs in session list',
    '',
    'Check options (CI / waste gate):',
    '      --latest             Check the most recently modified session (default when omitted)',
    '      --json               Emit structured JSON report to stdout',
    '      --summary-only       Emit aggregate JSON without transcript text or identifiers',
    '      --fail-on <level>    Exit with code 2 if findings meet level: high | warning | info',
    '',
    'Export options:',
    '  -o, --out <path>         Output path for self-contained HTML replay (required)',
    '      --summary-only       Export totals only, without transcript or session identifiers',
    '      --redact-paths       Replace local home and project paths with placeholders',
    '      --redact-secrets     Mask common credentials. Review the file before sharing.',
    '      --max-output-bytes   Per-step output truncation cap in bytes (default: 16384)',
    '      --max-export-mb      Total HTML export size budget in MB (default: 5)',
    '',
    'General:',
    '  -h, --help               Show this help message',
    '  -v, --version            Show version',
    '',
  ].join('\n');
}

function parsePort(raw: string): number {
  if (!/^\d+$/.test(raw)) {
    throw new CliParseError(`Invalid port "${raw}". Expected an integer between 0 and 65535.`);
  }
  const port = Number.parseInt(raw, 10);
  if (port < 0 || port > 65535) {
    throw new CliParseError(`Invalid port "${raw}". Expected an integer between 0 and 65535.`);
  }
  return port;
}

function parsePositiveInt(raw: string, flagName: string): number {
  if (!/^\d+$/.test(raw)) {
    throw new CliParseError(`Invalid value "${raw}" for ${flagName}. Expected a positive integer.`);
  }
  const n = Number.parseInt(raw, 10);
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new CliParseError(`Invalid value "${raw}" for ${flagName}. Expected a positive integer.`);
  }
  return n;
}

function parseFailOn(raw: string): FindingSeverity {
  if (raw === 'high' || raw === 'warning' || raw === 'info') {
    return raw;
  }
  throw new CliParseError(
    `Invalid value "${raw}" for --fail-on. Expected one of: high, warning, info.`,
  );
}

function parseAdapterFlag(raw: string): string {
  const trimmed = raw.trim();
  if (!/^[a-z0-9][a-z0-9-]*$/.test(trimmed)) {
    throw new CliParseError(
      `Invalid adapter "${raw}". Expected "all" or a lowercase adapter ID (e.g. "claude-code", "codex").`,
    );
  }
  return trimmed;
}

function isAddrInUseError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 'EADDRINUSE'
  );
}

/**
 * Parses CLI argv (without node executable / script name) into a typed {@link ParsedCliCommand}.
 */
export function parseCliArgs(argv: readonly string[]): ParsedCliCommand {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        port: { type: 'string', short: 'p' },
        dir: { type: 'string', short: 'd' },
        adapter: { type: 'string' },
        demo: { type: 'boolean', default: false },
        pricing: { type: 'string' },
        print: { type: 'boolean' },
        'no-open': { type: 'boolean', default: false },
        'include-sidechains': { type: 'boolean', default: false },
        latest: { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
        'fail-on': { type: 'string' },
        out: { type: 'string', short: 'o' },
        'summary-only': { type: 'boolean' },
        'redact-paths': { type: 'boolean', default: false },
        'redact-secrets': { type: 'boolean', default: false },
        'max-output-bytes': { type: 'string' },
        'max-export-mb': { type: 'string' },
        help: { type: 'boolean', short: 'h', default: false },
        version: { type: 'boolean', short: 'v', default: false },
      },
    });
  } catch (err: unknown) {
    throw new CliParseError(err instanceof Error ? err.message : String(err));
  }

  const values = parsed.values;
  const positionals = parsed.positionals;

  if (values['help'] === true) {
    return { command: 'help' };
  }
  if (values['version'] === true) {
    return { command: 'version' };
  }

  const firstPos = positionals[0];
  if (firstPos === 'pricing' || values['print']) {
    if (firstPos !== 'pricing' || !values['print'] || argv.length !== 2) {
      throw new CliParseError('Usage: replaylens pricing --print');
    }
    return { command: 'pricing' };
  }
  if (firstPos !== 'export' && firstPos !== 'check' && values['summary-only']) {
    throw new CliParseError('--summary-only requires check or export.');
  }
  if (firstPos !== 'export' && (values['redact-secrets'] || values['redact-paths'])) {
    throw new CliParseError('Redaction flags are available for HTML export only.');
  }
  const hasSubcommand = firstPos === 'check' || firstPos === 'export';
  if (positionals.length > (hasSubcommand ? 2 : 1)) {
    throw new CliParseError('Expected at most one session argument.');
  }
  const target = hasSubcommand ? positionals[1] : firstPos;
  const adapter =
    typeof values['adapter'] === 'string' ? parseAdapterFlag(values['adapter']) : undefined;
  if (target === '-' && (firstPos !== 'check' || values['dir'] !== undefined)) {
    throw new CliParseError(
      'Use replaylens check - without --dir to read a piped OpenCode export.',
    );
  }
  const inputError = openCodeInputError(target, adapter);
  if (inputError) throw new CliParseError(inputError);
  const demo = values['demo'] === true;
  if (demo) {
    if (firstPos === 'export') {
      throw new CliParseError('--demo is available for the inspector and check command only.');
    }
    if (target !== undefined || values['dir'] !== undefined || values['latest'] === true) {
      throw new CliParseError('Use --demo without a session argument, --dir or --latest.');
    }
    if (adapter && adapter !== 'all' && adapter !== 'claude-code') {
      throw new CliParseError('The bundled --demo session uses the claude-code adapter.');
    }
  }
  if (firstPos === 'check') {
    const session = positionals[1];
    if (session !== undefined && session.trim().length === 0) {
      throw new CliParseError(
        'Expected a session ID or file. Use --latest to check the newest session.',
      );
    }
    const latest = values['latest'] === true;
    if (session && latest) {
      throw new CliParseError('Cannot specify both a <session-or-file> argument and --latest.');
    }
    const result: CheckCommand = {
      command: 'check',
      ...(demo ? { demo } : {}),
      latest,
      json: values['json'] === true || values['summary-only'] === true,
      ...(values['summary-only'] === true ? { summaryOnly: true } : {}),
      includeSidechains: values['include-sidechains'] === true,
    };
    if (session !== undefined) {
      result.session = session;
    }
    if (typeof values['dir'] === 'string') {
      result.dir = values['dir'];
    }
    if (adapter) result.adapter = adapter;
    if (typeof values['pricing'] === 'string') {
      result.pricingPath = values['pricing'];
    }
    if (typeof values['fail-on'] === 'string') {
      result.failOn = parseFailOn(values['fail-on']);
    }
    return result;
  }

  if (firstPos === 'export') {
    const session = positionals[1];
    if (!session) {
      throw new CliParseError(
        'Missing <session> argument. Usage: replaylens export <session> --out <file>',
      );
    }
    const outPath = typeof values['out'] === 'string' ? values['out'] : undefined;
    if (!outPath) {
      throw new CliParseError('Missing required --out <file> flag for export.');
    }
    const result: ExportCommand = {
      command: 'export',
      session,
      outPath,
      redactPaths: values['redact-paths'] === true,
      ...(values['summary-only'] === true ? { summaryOnly: true } : {}),
      ...(values['redact-secrets'] === true ? { redactSecrets: true } : {}),
    };
    if (typeof values['dir'] === 'string') {
      result.dir = values['dir'];
    }
    if (adapter) result.adapter = adapter;
    if (typeof values['pricing'] === 'string') {
      result.pricingPath = values['pricing'];
    }
    if (typeof values['max-output-bytes'] === 'string') {
      result.maxOutputBytes = parsePositiveInt(values['max-output-bytes'], '--max-output-bytes');
    }
    if (typeof values['max-export-mb'] === 'string') {
      result.maxExportMb = parsePositiveInt(values['max-export-mb'], '--max-export-mb');
    }
    return result;
  }

  let filePath: string | undefined;
  if (firstPos !== undefined) {
    if (firstPos.endsWith('.jsonl') || isJsonPath(firstPos)) {
      filePath = firstPos;
    } else {
      throw new CliParseError(`Unknown command "${firstPos}". Run "replaylens --help" for usage.`);
    }
  }

  const portExplicit = typeof values['port'] === 'string';
  const port = portExplicit ? parsePort(values['port'] as string) : DEFAULT_PORT;

  const serve: ServeCommand = {
    command: 'serve',
    port,
    portExplicit,
    demo,
    open: values['no-open'] !== true,
    includeSidechains: values['include-sidechains'] === true,
  };
  if (typeof values['dir'] === 'string') {
    serve.dir = values['dir'];
  }
  if (adapter) serve.adapter = adapter;
  if (filePath !== undefined) {
    serve.filePath = filePath;
  }
  if (typeof values['pricing'] === 'string') {
    serve.pricingPath = values['pricing'];
  }
  return serve;
}

const defaultDeps: CliRuntimeDeps = {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
};

async function startServerWithFallback(
  cmd: ServeCommand,
  webDistDir: string | undefined,
): Promise<{ running: RunningReplayLensServer; fellBackFrom?: number }> {
  const baseOptions = {
    dir: cmd.dir,
    filePath: cmd.demo ? demoFilePath : cmd.filePath,
    adapter: cmd.adapter,
    pricingPath: cmd.pricingPath,
    includeSidechains: cmd.includeSidechains,
    webDistDir,
  };

  try {
    const running = await createReplayLensServer({ ...baseOptions, port: cmd.port });
    return { running };
  } catch (err: unknown) {
    if (!isAddrInUseError(err) || cmd.portExplicit || cmd.port === 0) {
      throw err;
    }
  }

  for (let offset = 1; offset <= PORT_FALLBACK_SPAN; offset += 1) {
    const candidate = cmd.port + offset;
    if (candidate > 65535) break;
    try {
      const running = await createReplayLensServer({ ...baseOptions, port: candidate });
      return { running, fellBackFrom: cmd.port };
    } catch (err: unknown) {
      if (!isAddrInUseError(err)) {
        throw err;
      }
    }
  }

  const running = await createReplayLensServer({ ...baseOptions, port: 0 });
  return { running, fellBackFrom: cmd.port };
}

/**
 * Runs the ReplayLens CLI with injectable I/O and command handlers.
 * Returns 0 on success, 1 on error or 2 when findings reach a check threshold.
 */
export async function runCli(
  argv: readonly string[],
  deps: Partial<CliRuntimeDeps> = {},
): Promise<number> {
  const io: CliRuntimeDeps = { ...defaultDeps, ...deps };
  let cmd: ParsedCliCommand;
  try {
    cmd = parseCliArgs(argv);
  } catch (err: unknown) {
    if (argv.some((arg) => arg === '--summary-only' || arg.startsWith('--summary-only='))) {
      io.stderr('Error: Invalid summary options. See replaylens --help.\n');
      return 1;
    }
    const msg = err instanceof Error ? err.message : String(err);
    io.stderr(`Error: ${terminalLine(msg)}\n`);
    return 1;
  }

  if (cmd.command === 'help') {
    io.stdout(formatHelpText());
    return 0;
  }
  if (cmd.command === 'version') {
    io.stdout(`${CORE_VERSION}\n`);
    return 0;
  }
  if (cmd.command === 'pricing') {
    io.stdout(`${JSON.stringify(getDefaultPricingTable(), null, 2)}\n`);
    return 0;
  }
  if (cmd.command === 'serve') {
    if (io.onServe) {
      return io.onServe(cmd);
    }

    if (cmd.adapter) {
      try {
        validateAdapterFilter(cmd.adapter);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        io.stderr(`Error: ${terminalLine(msg)}\n`);
        return 1;
      }
    }

    // Eagerly validate custom pricing file before binding a port
    if (cmd.pricingPath) {
      try {
        await loadPricingTable(cmd.pricingPath);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        io.stderr(
          terminalLine(`Error: Failed to load pricing file "${cmd.pricingPath}": ${msg}`) + '\n',
        );
        return 1;
      }
    }

    if (cmd.filePath && !existsSync(cmd.filePath)) {
      io.stderr(`Error: Session file not found: "${terminalLine(cmd.filePath)}"\n`);
      return 1;
    }

    const thisDir = path.dirname(fileURLToPath(import.meta.url));
    if (cmd.demo && !existsSync(demoFilePath)) {
      io.stderr('Error: Bundled demo session not found.\n');
      return 1;
    }

    const candidateWebDirs = [
      path.resolve(thisDir, '../web-dist'),
      path.resolve(thisDir, '../../web/dist'),
    ];
    const webDistDir = candidateWebDirs.find((d) => existsSync(path.join(d, 'index.html')));

    let started: { running: RunningReplayLensServer; fellBackFrom?: number };
    try {
      started = await startServerWithFallback(cmd, webDistDir);
    } catch (err: unknown) {
      const msg = isAddrInUseError(err)
        ? `Port ${cmd.port} is already in use. Pass --port <number> to choose another port.`
        : err instanceof Error
          ? err.message
          : String(err);
      io.stderr(`Error: ${terminalLine(msg)}\n`);
      return 1;
    }

    const { running, fellBackFrom } = started;
    if (fellBackFrom !== undefined) {
      io.stderr(`Notice: port ${fellBackFrom} is in use; using ${running.url} instead.\n`);
    }
    io.stdout(`ReplayLens running locally at ${running.url}\n`);
    io.stdout('Press Ctrl+C to stop.\n');

    if (io.onServerReady) {
      try {
        await io.onServerReady(running);
      } finally {
        await running.close();
      }
      return 0;
    }

    if (cmd.open) {
      openBrowser(running.url);
    }

    await new Promise<void>((resolve) => {
      const shutdown = (): void => {
        process.off('SIGINT', shutdown);
        process.off('SIGTERM', shutdown);
        void running.close().finally(resolve);
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    });
    return 0;
  }
  if (cmd.command === 'check') {
    if (io.onCheck) {
      return io.onCheck(cmd);
    }
    return executeCheckCommand(cmd, io);
  }
  if (io.onExport) {
    return io.onExport(cmd);
  }
  return executeExportCommand(cmd, io);
}
