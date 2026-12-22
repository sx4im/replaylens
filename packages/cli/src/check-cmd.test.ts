import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import type { CheckReportJson, CheckSummaryJson } from './check-cmd.js';
import { runCli } from './cli.js';

const fixturesDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../core/src/adapters/claude-code/fixtures',
);

describe('CLI check command (waste gate)', () => {
  it('preserves gate decisions and aggregate usage without any transcript strings', async () => {
    const run = async (flags: string[]) => {
      let output = '';
      const code = await runCli(['check', '--demo', '--summary-only', ...flags], {
        stdout: (text) => {
          output += text;
        },
        stderr: (text) => {
          throw new Error(text);
        },
      });
      return { code, data: JSON.parse(output) as CheckSummaryJson };
    };
    const { code, data } = await run(['--json', '--fail-on', 'warning']);
    expect(code).toBe(2);
    expect(data).toEqual({
      summary: {
        steps: 15,
        durationMs: 65000,
        costUsd: 0.130005,
        hasUnknownModelCost: false,
        tokens: { input: 23550, output: 1595, cacheRead: 110600, cacheWrite: 600, total: 136345 },
      },
      unknownSteps: 0,
      findingsSummary: {
        totalFindings: 3,
        bySeverity: { high: 0, warning: 3, info: 0 },
        wastedTokens: {
          inputTokens: 12450,
          outputTokens: 690,
          cacheReadTokens: 41400,
          cacheWriteTokens: 0,
        },
        wastedCostUsd: 0.06012,
        hasUnknownModelCost: false,
      },
      byDetector: {
        'repeated-read': 1,
        'failing-command-retry': 1,
        'no-progress-stretch': 0,
        'oversized-output': 1,
      },
      detectorErrors: 0,
      gate: { passed: false, matchedFindings: 3 },
    });
    const pass = await run([]);
    expect(pass.code).toBe(0);
    expect(pass.data.gate).toEqual({ passed: true, matchedFindings: 0 });
    expect(pass.data.summary).toEqual(data.summary);
  });

  it('keeps summary errors free of paths, malformed pricing and input fragments', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-private-'));
    const marker = 'private_marker';
    const pricing = path.join(dir, marker + '.json');
    try {
      await writeFile(pricing, marker);
      for (const flags of [
        ['--demo', '--pricing', pricing],
        ['--demo', '--fail-on', marker],
        ['--' + marker],
        [path.join(dir, marker + '.jsonl')],
        ['-'],
      ]) {
        const stdout = vi.fn(),
          stderr = vi.fn();
        const code = await runCli(['check', '--summary-only', ...flags], {
          stdout,
          stderr,
          stdin: (async function* () {
            yield '{';
            throw new Error(marker);
          })(),
        });
        expect(code).toBe(1);
        expect(stdout).not.toHaveBeenCalled();
        expect(stderr).toHaveBeenCalledOnce();
        expect(stderr.mock.calls[0]?.[0]).not.toContain(marker);
        expect(stderr.mock.calls[0]?.[0]).not.toContain(dir);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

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
