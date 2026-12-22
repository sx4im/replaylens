import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { CheckReportJson } from './check-cmd.js';
import { runCli } from './cli.js';

const fixturesDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../core/src/adapters/claude-code/fixtures',
);

describe('CLI check command (waste gate)', () => {
  it('checks only the bundled sample with --demo even when native stores are empty', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-empty-stores-'));
    vi.stubEnv('CLAUDE_CONFIG_DIR', dir);
    vi.stubEnv('CODEX_HOME', dir);
    try {
      let output = '';
      const code = await runCli(['check', '--demo', '--json'], {
        stdout: (s) => {
          output += s;
        },
        stderr: () => {},
      });
      expect(code).toBe(0);
      const report = JSON.parse(output) as CheckReportJson;
      expect(report.session.id).toBe('sample-session');
      expect(report.summary.steps).toBeGreaterThan(0);
    } finally {
      vi.unstubAllEnvs();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('keeps control characters out of terminal summaries while preserving JSON data', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-check-display-'));
    const file = path.join(dir, 'session.jsonl');
    const title = 'Review \u001b[1mchanges\u001b[0m';
    try {
      await writeFile(
        file,
        JSON.stringify({
          type: 'user',
          cwd: '/project\r\nname',
          message: { role: 'user', content: title },
        }),
      );
      let output = '';
      const io = {
        stdout: (s: string) => {
          output += s;
        },
        stderr: () => {},
      };
      expect(await runCli(['check', file], io)).toBe(0);
      expect(output).toContain('Review changes');
      expect(output).not.toContain('\u001b');
      expect(output).not.toContain('\r');
      expect(output).not.toContain('project\nname');
      output = '';
      expect(await runCli(['check', file, '--json'], io)).toBe(0);
      expect((JSON.parse(output) as CheckReportJson).session.title).toBe(title);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('prints crisp terminal summary for a session file and exits 0 without --fail-on', async () => {
    const file = path.join(fixturesDir, 'small-session.jsonl');
    let stdout = '';
    let stderr = '';
    const code = await runCli(['check', file], {
      stdout: (s) => {
        stdout += s;
      },
      stderr: (s) => {
        stderr += s;
      },
    });

    expect(code).toBe(0);
    expect(stderr).toBe('');
    expect(stdout).toContain('ReplayLens Check');
    expect(stdout).toContain('Fix greeting helper');
    expect(stdout).toContain('Claude Code');
    expect(stdout).toContain('Steps:');
    expect(stdout).toContain('Tokens:');
    expect(stdout).toContain('Findings:');
  });

  it('supports --latest and --json output with structured summary and findings', async () => {
    let stdout = '';
    let stderr = '';
    const code = await runCli(['check', '--dir', fixturesDir, '--latest', '--json'], {
      stdout: (s) => {
        stdout += s;
      },
      stderr: (s) => {
        stderr += s;
      },
    });

    expect(code).toBe(0);
    expect(stderr).toBe('');
    const report = JSON.parse(stdout) as CheckReportJson;
    expect(report.session.id).toBeTruthy();
    expect(report.summary.steps).toBeGreaterThan(0);
    expect(report.summary.tokens.total).toBeGreaterThanOrEqual(0);
    expect(report.gate).toEqual({
      failOn: null,
      passed: true,
      matchedFindings: 0,
    });
  });

  it('returns exit code 2 when findings meet --fail-on threshold and 0 when below threshold', async () => {
    const mediumFile = path.join(fixturesDir, 'medium-session.jsonl');

    // First inspect JSON to confirm findings exist on medium-session
    let inspectOut = '';
    const inspectCode = await runCli(['check', mediumFile, '--json'], {
      stdout: (s) => {
        inspectOut += s;
      },
      stderr: () => {},
    });
    expect(inspectCode).toBe(0);
    const inspected = JSON.parse(inspectOut) as CheckReportJson;
    expect(inspected.findings.length).toBeGreaterThan(0);

    // --fail-on info must trigger exit code 2 whenever any finding exists
    let gateOut = '';
    const failCode = await runCli(['check', mediumFile, '--fail-on', 'info'], {
      stdout: (s) => {
        gateOut += s;
      },
      stderr: () => {},
    });
    expect(failCode).toBe(2);
    expect(gateOut).toContain('Gate:     FAILED (--fail-on info:');

    // Clean small-session has 0 findings, so --fail-on info passes with exit code 0
    const smallFile = path.join(fixturesDir, 'small-session.jsonl');
    let passOut = '';
    const passCode = await runCli(['check', smallFile, '--fail-on', 'info'], {
      stdout: (s) => {
        passOut += s;
      },
      stderr: () => {},
    });
    expect(passCode).toBe(0);
    expect(passOut).toContain('Gate:     PASSED (--fail-on info)');
  });

  it('returns exit code 1 when target session or adapter is missing', async () => {
    let err1 = '';
    const missingCode = await runCli(['check', 'nonexistent-session', '--dir', fixturesDir], {
      stdout: () => {},
      stderr: (s) => {
        err1 += s;
      },
    });
    expect(missingCode).toBe(1);
    expect(err1).toContain('Session not found');

    let err2 = '';
    const badAdapterCode = await runCli(
      ['check', '--dir', fixturesDir, '--adapter', 'nonexistent-adapter', '--latest'],
      {
        stdout: () => {},
        stderr: (s) => {
          err2 += s;
        },
      },
    );
    expect(badAdapterCode).toBe(1);
    expect(err2).toContain('Unknown adapter');
  });
});
