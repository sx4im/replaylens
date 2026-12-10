import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runCli } from './cli.js';

const fixturesDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../core/src/adapters/claude-code/fixtures',
);

describe('CLI export command (T-060, T-061)', () => {
  it('exports a discovered session by ID, prints privacy warning to stderr, and redacts paths when requested', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-export-'));
    const outPath = path.join(tmpDir, 'replay.html');

    let stdout = '';
    let stderr = '';
    try {
      const code = await runCli(
        ['export', 'small-session', '--dir', fixturesDir, '--out', outPath, '--redact-paths'],
        {
          stdout: (s) => {
            stdout += s;
          },
          stderr: (s) => {
            stderr += s;
          },
        },
      );

      expect(code).toBe(0);
      expect(stderr).toContain('WARNING:');
      expect(stderr).toContain('source code');
      expect(stdout).toContain('Exported session "small-session"');
      expect(stdout).toContain('Path redaction: enabled');

      const html = await readFile(outPath, 'utf8');
      expect(html).toContain('<!doctype html>');
      expect(html).toContain("default-src 'none'");
      expect(html).not.toContain('/workspace/demo-app');
      expect(html).toContain('\\u003cPROJECT\\u003e');
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('exports directly from a .jsonl file path and returns exit code 1 when session is missing', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-export-file-'));
    const outPath = path.join(tmpDir, 'direct.html');
    const jsonlFile = path.join(fixturesDir, 'small-session.jsonl');

    let stderr = '';
    try {
      const okCode = await runCli(['export', jsonlFile, '--out', outPath], {
        stdout: () => {},
        stderr: (s) => {
          stderr += s;
        },
      });
      expect(okCode).toBe(0);
      expect(stderr).toContain('WARNING:');
      const html = await readFile(outPath, 'utf8');
      expect(html).toContain('Fix greeting helper');

      // Direct .jsonl export with --redact-paths peeks real cwd from file
      const redactedOut = path.join(tmpDir, 'direct-redacted.html');
      const redactedCode = await runCli(
        ['export', jsonlFile, '--out', redactedOut, '--redact-paths'],
        {
          stdout: () => {},
          stderr: () => {},
        },
      );
      expect(redactedCode).toBe(0);
      const redactedHtml = await readFile(redactedOut, 'utf8');
      expect(redactedHtml).not.toContain('/workspace/demo-app');
      expect(redactedHtml).toContain('\\u003cPROJECT\\u003e');

      let errOut = '';
      const missingCode = await runCli(
        ['export', 'does-not-exist', '--dir', fixturesDir, '--out', outPath],
        {
          stdout: () => {},
          stderr: (s) => {
            errOut += s;
          },
        },
      );
      expect(missingCode).toBe(1);
      expect(errOut).toContain('Session not found');
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
