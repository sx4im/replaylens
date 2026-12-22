import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CORE_VERSION, getDefaultPricingTable, parsePricingTable } from '@replaylens/core';
import { describe, expect, it } from 'vitest';
import { CliParseError, DEFAULT_PORT, formatHelpText, parseCliArgs, runCli } from './cli.js';
import { getBrowserOpenCommand } from './open-browser.js';

const fixturesDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../core/src/adapters/claude-code/fixtures',
);

describe('parseCliArgs', () => {
  it('parses default serve options', () => {
    expect(parseCliArgs([])).toEqual({
      command: 'serve',
      port: DEFAULT_PORT,
      portExplicit: false,
      demo: false,
      open: true,
      includeSidechains: false,
    });
    expect(DEFAULT_PORT).toBe(7420);
  });

  it('parses serve flags (--port, --dir, --pricing, --no-open, --include-sidechains)', () => {
    expect(
      parseCliArgs([
        '--port',
        '8080',
        '--dir',
        '/tmp/sessions',
        '--pricing',
        '/tmp/pricing.json',
        '--no-open',
        '--include-sidechains',
      ]),
    ).toEqual({
      command: 'serve',
      port: 8080,
      portExplicit: true,
      demo: false,
      dir: '/tmp/sessions',
      pricingPath: '/tmp/pricing.json',
      open: false,
      includeSidechains: true,
    });
  });

  it('parses --demo and direct positional .jsonl file paths', () => {
    expect(parseCliArgs(['--demo', '--no-open'])).toEqual({
      command: 'serve',
      port: DEFAULT_PORT,
      portExplicit: false,
      demo: true,
      open: false,
      includeSidechains: false,
    });

    expect(parseCliArgs(['path/to/trace.jsonl', '--no-open'])).toEqual({
      command: 'serve',
      port: DEFAULT_PORT,
      portExplicit: false,
      demo: false,
      filePath: 'path/to/trace.jsonl',
      open: false,
      includeSidechains: false,
    });
  });

  it('allows --port 0 for ephemeral port assignment', () => {
    const parsed = parseCliArgs(['--port', '0', '--no-open']);
    expect(parsed).toMatchObject({
      command: 'serve',
      port: 0,
      portExplicit: true,
      open: false,
    });
  });

  it('rejects ambiguous demo targets and extra or empty session arguments', () => {
    for (const args of [
      ['--demo', 'other.jsonl'],
      ['--demo', '--dir', 'other'],
      ['check', '--demo', 'other'],
      ['check', '--demo', '--latest'],
      ['check', '--demo', '--adapter', 'codex'],
      ['export', 'other', '--demo', '--out', 'review.html'],
      ['one.jsonl', 'two.jsonl'],
      ['check', 'one', 'two'],
      ['check', ''],
      ['export', 'one', 'two', '--out', 'review.html'],
    ]) {
      expect(() => parseCliArgs(args), args.join(' ')).toThrow(CliParseError);
    }
  });

  it('parses export subcommand flags', () => {
    expect(
      parseCliArgs([
        'export',
        'sess-001',
        '--out',
        'replay.html',
        '--dir',
        '/tmp/logs',
        '--redact-paths',
        '--redact-secrets',
        '--max-output-bytes',
        '8192',
        '--max-export-mb',
        '3',
      ]),
    ).toEqual({
      command: 'export',
      session: 'sess-001',
      outPath: 'replay.html',
      dir: '/tmp/logs',
      redactPaths: true,
      redactSecrets: true,
      maxOutputBytes: 8192,
      maxExportMb: 3,
    });
  });

  it('keeps secret masking optional and independent of path redaction for exports', () => {
    const args = ['export', 'sample', '--out', 'replay.html'];
    expect(parseCliArgs(args)).not.toHaveProperty('redactSecrets');
    expect(parseCliArgs([...args, '--redact-secrets'])).toMatchObject({
      redactPaths: false,
      redactSecrets: true,
    });
    expect(() => parseCliArgs(['--redact-secrets'])).toThrow(CliParseError);
    expect(() => parseCliArgs(['check', '--redact-secrets'])).toThrow(CliParseError);
    expect(formatHelpText()).toContain('--redact-secrets');
  });

  it('accepts --summary-only on export and check without opening an inspector', () => {
    expect(
      parseCliArgs(['export', 'sample', '--out', 'summary.html', '--summary-only']),
    ).toMatchObject({
      summaryOnly: true,
    });
    expect(parseCliArgs(['check', '--summary-only'])).toMatchObject({
      command: 'check',
      summaryOnly: true,
      json: true,
    });
    expect(() => parseCliArgs(['--summary-only'])).toThrow(CliParseError);
    expect(formatHelpText()).toContain('--summary-only');
  });

  it('parses --help and --version', () => {
    expect(parseCliArgs(['--help'])).toEqual({ command: 'help' });
    expect(parseCliArgs(['-h'])).toEqual({ command: 'help' });
    expect(parseCliArgs(['--version'])).toEqual({ command: 'version' });
    expect(parseCliArgs(['-v'])).toEqual({ command: 'version' });
  });

  it('parses --adapter flag and check subcommand options', () => {
    expect(parseCliArgs(['--adapter', 'codex', '--no-open'])).toEqual({
      command: 'serve',
      port: DEFAULT_PORT,
      portExplicit: false,
      demo: false,
      adapter: 'codex',
      open: false,
      includeSidechains: false,
    });

    expect(
      parseCliArgs([
        'check',
        '--dir',
        '/tmp/logs',
        '--adapter',
        'all',
        '--latest',
        '--json',
        '--fail-on',
        'warning',
      ]),
    ).toEqual({
      command: 'check',
      dir: '/tmp/logs',
      adapter: 'all',
      latest: true,
      json: true,
      failOn: 'warning',
      includeSidechains: false,
    });

    expect(parseCliArgs(['check', 'sess-123', '--fail-on', 'high'])).toEqual({
      command: 'check',
      session: 'sess-123',
      latest: false,
      json: false,
      failOn: 'high',
      includeSidechains: false,
    });
  });

  it('rejects invalid ports, unknown commands/flags, invalid --fail-on/--adapter, and incomplete export args', () => {
    expect(() => parseCliArgs(['--port', 'not-a-number'])).toThrow(CliParseError);
    expect(() => parseCliArgs(['--port', '70000'])).toThrow(CliParseError);
    expect(() => parseCliArgs(['--bogus-flag'])).toThrow(CliParseError);
    expect(() => parseCliArgs(['unknowncmd'])).toThrow(CliParseError);
    expect(() => parseCliArgs(['export'])).toThrow(CliParseError);
    expect(() => parseCliArgs(['export', 'sess-1'])).toThrow(CliParseError);
    expect(() => parseCliArgs(['check', '--fail-on', 'critical'])).toThrow(CliParseError);
    expect(() => parseCliArgs(['check', 'sess-1', '--latest'])).toThrow(CliParseError);
    expect(() => parseCliArgs(['--adapter', 'BAD ADAPTER!'])).toThrow(CliParseError);
  });

  it('prints a reusable pricing table without a session or a running server', async () => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await runCli(['pricing', '--print'], {
      stdout: (text) => out.push(text),
      stderr: (text) => err.push(text),
    });
    expect(code).toBe(0);
    expect(err).toEqual([]);
    expect(parsePricingTable(out.join(''))).toEqual(getDefaultPricingTable());
    expect(formatHelpText()).toContain('replaylens pricing --print');
    for (const args of [
      ['pricing'],
      ['--print'],
      ['check', '--print'],
      ['pricing', '--print', '--demo'],
    ]) {
      expect(() => parseCliArgs(args)).toThrow(CliParseError);
    }
  });

  it('prints help and version via runCli with exit code 0', async () => {
    const out: string[] = [];
    const err: string[] = [];
    const io = {
      stdout: (s: string) => out.push(s),
      stderr: (s: string) => err.push(s),
    };

    expect(await runCli(['--help'], io)).toBe(0);
    expect(out.join('')).toContain('Usage: replaylens');
    expect(formatHelpText()).toContain('--demo');
    expect(formatHelpText()).toContain('--no-open');

    out.length = 0;
    expect(await runCli(['--version'], io)).toBe(0);
    expect(out.join('').trim()).toBe(CORE_VERSION);

    expect(await runCli(['--port', 'abc'], io)).toBe(1);
    expect(err.join('')).toContain('Invalid port');
  });

  it('validates pricing path, handles explicit EADDRINUSE cleanly, and serves --demo and direct .jsonl files', async () => {
    const errLines: string[] = [];
    const badPricingCode = await runCli(
      ['--pricing', '/nonexistent/replaylens-pricing.json', '--no-open', '--port', '0'],
      {
        stdout: () => {},
        stderr: (s) => errLines.push(s),
      },
    );
    expect(badPricingCode).toBe(1);
    expect(errLines.join('')).toContain('Failed to load pricing file');

    // Bind an occupied port and verify explicit --port conflict returns exit code 1 cleanly
    const blocker = http.createServer();
    await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', () => resolve()));
    const addr = blocker.address();
    const busyPort = typeof addr === 'object' && addr ? addr.port : 0;
    try {
      const busyErr: string[] = [];
      const busyCode = await runCli(['--port', String(busyPort), '--no-open'], {
        stdout: () => {},
        stderr: (s) => busyErr.push(s),
      });
      expect(busyCode).toBe(1);
      expect(busyErr.join('')).toContain('already in use');
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }

    // --demo serves the bundled sample-session
    let demoSessions: Array<{ id: string }> = [];
    const demoCode = await runCli(['--demo', '--no-open', '--port', '0'], {
      stdout: () => {},
      stderr: () => {},
      onServerReady: async (running) => {
        const res = await fetch(`${running.url}/api/sessions`);
        const body = (await res.json()) as { sessions: Array<{ id: string }> };
        demoSessions = body.sessions;
      },
    });
    expect(demoCode).toBe(0);
    expect(demoSessions.map((s) => s.id)).toEqual(['sample-session']);

    // Direct .jsonl positional file serves only that single session
    let singleSessions: Array<{ id: string }> = [];
    const singleFile = path.join(fixturesDir, 'small-session.jsonl');
    const singleCode = await runCli([singleFile, '--no-open', '--port', '0'], {
      stdout: () => {},
      stderr: () => {},
      onServerReady: async (running) => {
        const res = await fetch(`${running.url}/api/sessions`);
        const body = (await res.json()) as { sessions: Array<{ id: string }> };
        singleSessions = body.sessions;
      },
    });
    expect(singleCode).toBe(0);
    expect(singleSessions.map((s) => s.id)).toEqual(['small-session']);
  });

  it('closes the server even when a ready hook fails', async () => {
    let server: http.Server | undefined;
    await expect(
      runCli(['--demo', '--no-open', '--port', '0'], {
        stdout: () => {},
        stderr: () => {},
        onServerReady: (running) => {
          server = running.server;
          throw new Error('Hook failed');
        },
      }),
    ).rejects.toThrow('Hook failed');
    expect(server?.listening).toBe(false);
  });

  it('resolves platform-specific browser open command safely without shell injection', () => {
    expect(getBrowserOpenCommand('http://127.0.0.1:7420', 'darwin')).toEqual({
      cmd: 'open',
      args: ['http://127.0.0.1:7420'],
    });
    expect(getBrowserOpenCommand('http://127.0.0.1:7420', 'linux')).toEqual({
      cmd: 'xdg-open',
      args: ['http://127.0.0.1:7420'],
    });
    expect(getBrowserOpenCommand('http://127.0.0.1:7420', 'win32')).toEqual({
      cmd: 'cmd',
      args: ['/c', 'start', '', 'http://127.0.0.1:7420'],
    });
  });
});
