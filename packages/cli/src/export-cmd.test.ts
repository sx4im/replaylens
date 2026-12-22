import { link, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { exportSessionHtml, exportSummaryHtml } from './api.js';
import { runCli } from './cli.js';

const fixturesDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../core/src/adapters/claude-code/fixtures',
);

describe('CLI export command (T-060, T-061)', () => {
  it('excludes prompts, malformed rows and identifiers from CLI and API summaries', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-summary-'));
    const marker = 'sensitive_marker';
    const source = path.join(dir, marker + '.jsonl');
    const output = path.join(dir, marker + '.html');
    const record =
      JSON.stringify({
        type: 'user',
        cwd: '/work/' + marker,
        uuid: marker,
        message: { role: 'user', content: marker },
      }) +
      '\ninvalid-' +
      marker;
    try {
      await writeFile(source, record);
      const result = await exportSummaryHtml(source);
      expect(Object.keys(result).sort()).toEqual(['byteLength', 'filename', 'html']);
      expect(JSON.stringify(result)).not.toContain(marker);
      expect(result.html).toContain('<dt>Steps</dt><dd>2</dd>');
      expect(result.html).toContain('<dt>Unknown steps</dt><dd>1</dd>');
      const stdout: string[] = [],
        stderr: string[] = [];
      const code = await runCli(['export', '--summary-only', '--out', output, '--', source], {
        stdout: (text) => stdout.push(text),
        stderr: (text) => stderr.push(text),
      });
      expect(code).toBe(0);
      expect(stdout.join('')).toContain('summary');
      expect(stdout.join('')).not.toContain(marker);
      expect(stderr.join('')).not.toContain('contain source code');
      expect(await readFile(output, 'utf8')).toBe(result.html);
      const failure = await runCli(['export', source, '--summary-only', '--out', source], {
        stdout: (text) => stdout.push(text),
        stderr: (text) => stderr.push(text),
      });
      expect(failure).toBe(1);
      expect(stdout).toHaveLength(1);
      expect(stderr).toHaveLength(1);
      expect(stderr.join('')).not.toContain(marker);
      expect(stderr.join('')).not.toContain(dir);
      await expect(exportSummaryHtml(source, { outPath: source })).rejects.toThrow(/session log/);
      expect(await readFile(source, 'utf8')).toBe(record);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('warns when preserving a malformed record exceeds the requested HTML size', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-budget-'));
    const source = path.join(dir, 'malformed.jsonl');
    const out = path.join(dir, 'replay.html');
    try {
      const record = 'incomplete-' + 'x'.repeat(1024 * 1024);
      await writeFile(source, record);
      const stderr: string[] = [];
      const code = await runCli(['export', source, '--out', out, '--max-export-mb', '1'], {
        stdout: () => {},
        stderr: (s) => stderr.push(s),
      });
      expect(code).toBe(0);
      expect(await readFile(out, 'utf8')).toContain(record);
      expect(stderr.join('')).toContain('exceeds the requested size budget');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('applies secret masking independently of path redaction in CLI and API replays', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-masking-'));
    const source = path.join(dir, 'demo.jsonl');
    const out = path.join(dir, 'replay.html');
    const token = 'ghp_' + 'a'.repeat(36);
    const record = {
      type: 'user',
      cwd: '/demo/project',
      message: { role: 'user', content: token },
    };
    try {
      await writeFile(source, JSON.stringify(record));
      expect((await exportSessionHtml(source)).html).toContain(token);
      const masked = await exportSessionHtml(source, { redactSecrets: true });
      expect(masked.html).not.toContain(token);
      expect(masked.html).not.toContain(record.cwd);
      expect(masked.bundle.exportMeta.redactedSecrets).toBe(true);

      let output = '';
      const io = {
        stdout: (s: string) => {
          output += s;
        },
        stderr: () => {},
      };
      const args = ['export', source, '--out', out];
      expect(await runCli(args, io)).toBe(0);
      expect(await readFile(out, 'utf8')).toContain(token);
      expect(await runCli([...args, '--redact-secrets'], io)).toBe(0);
      const replay = await readFile(out, 'utf8');
      expect(replay).toContain(record.cwd);
      expect(replay).not.toContain(token);
      expect(replay).toContain('REDACTED_SECRET');
      expect(output).toContain('Secret redaction');
      expect(await readFile(source, 'utf8')).toBe(JSON.stringify(record));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('protects transcripts and aliases from CLI and API writes, and reports output errors cleanly', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-export-protection-'));
    const source = path.join(dir, 'source.jsonl');
    const other = path.join(dir, 'other.JSONL');
    const alias = path.join(dir, 'linked.html');
    const log = '{"type":"user","message":{"role":"user","content":"Demo"}}\n';
    try {
      await writeFile(source, log);
      await writeFile(other, 'other');
      await link(source, alias);
      const blocked = [source, other, alias, dir];
      if (process.platform !== 'win32') {
        const shortcut = path.join(dir, 'shortcut.html');
        await symlink(source, shortcut);
        blocked.push(shortcut);
      }
      const files = await readdir(dir);
      for (const outPath of blocked) {
        let stderr = '';
        const code = await runCli(['export', source, '--out', outPath], {
          stdout: () => {},
          stderr: (s) => {
            stderr += s;
          },
        });
        expect(code).toBe(1);
        expect(stderr).toContain('WARNING:');
        expect(stderr).toContain('Error:');
        await expect(exportSessionHtml(source, { outPath })).rejects.toThrow();
      }
      expect(await readFile(source, 'utf8')).toBe(log);
      expect(await readFile(other, 'utf8')).toBe('other');
      expect(await readFile(alias, 'utf8')).toBe(log);
      expect(await readdir(dir)).toEqual(files);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('replaces regular HTML output privately without leaving temporary files', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-export-private-'));
    const outPath = path.join(dir, 'replay.html');
    try {
      await writeFile(outPath, 'old replay', { mode: 0o644 });
      const result = await exportSessionHtml(path.join(fixturesDir, 'small-session.jsonl'), {
        outPath,
      });
      expect(await readFile(outPath, 'utf8')).toBe(result.html);
      expect(await readdir(dir)).toEqual(['replay.html']);
      if (process.platform !== 'win32') {
        expect((await stat(outPath)).mode & 0o077).toBe(0);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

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
