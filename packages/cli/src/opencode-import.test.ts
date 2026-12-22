import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { analyzeSession, discoverSessions, exportSessionHtml, inspectSession } from './api.js';
import type { CheckReportJson } from './check-cmd.js';
import { CliParseError, formatHelpText, parseCliArgs, runCli } from './cli.js';
import { createReplayLensServer } from './server.js';
import { resolveSessionTarget } from './session-resolver.js';

const prompt = {
  id: 'prt_text',
  sessionID: 'ses_demo',
  messageID: 'msg_user',
  type: 'text',
  text: 'Review café changes',
};

function sample(title = 'OpenCode example') {
  return {
    info: { id: 'ses_demo', title, directory: '/workspace/demo' },
    messages: [
      {
        info: {
          id: 'msg_user',
          role: 'user',
          sessionID: 'ses_demo',
          time: { created: 1700000000000 },
        },
        parts: [prompt],
      },
    ],
  };
}

async function check(args: string[], input?: (string | Uint8Array)[]) {
  let stdout = '';
  let stderr = '';
  const code = await runCli(['check', ...args], {
    stdin: Readable.from(input ?? []),
    stdout: (s) => {
      stdout += s;
    },
    stderr: (s) => {
      stderr += s;
    },
  });
  return { code, stdout, stderr };
}

describe('explicit OpenCode session exports', () => {
  it('returns identical summaries when untrusted titles, paths and prompts differ', async () => {
    const changed = sample('private_marker');
    changed.info.directory = '/work/private_marker';
    const input = JSON.stringify(changed).replace(prompt.text, 'private_marker');
    const args = ['-', '--json', '--summary-only'];
    const result = await check(args, [input]);
    expect(result.code).toBe(0);
    expect(result.stdout).not.toContain('private_marker');
    expect(result.stdout).not.toContain(changed.info.id);
    expect(result.stderr).toBe('');
    expect(result).toEqual(await check(args, [JSON.stringify(sample())]));
    expect((await check(['-', '--json'], [input])).stdout).toContain('private_marker');
  });

  let dir: string;
  let file: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-opencode-'));
    file = path.join(dir, 'session.json');
    vi.stubEnv('CLAUDE_CONFIG_DIR', dir);
    vi.stubEnv('CODEX_HOME', dir);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  });

  it('uses explicit imports and keeps JSON files out of session discovery', async () => {
    await writeFile(file, JSON.stringify(sample(), null, 2));
    expect(await discoverSessions({ dir })).toEqual([]);
    expect(await discoverSessions({ dir, adapter: 'opencode' })).toEqual([]);
    const session = await inspectSession(file, { includeRaw: true });
    expect(session.session).toMatchObject({
      id: 'ses_demo',
      adapter: 'opencode',
      title: 'OpenCode example',
      projectPath: '/workspace/demo',
    });
    expect(session.steps).toMatchObject([{ kind: 'user_message', raw: prompt }]);
    expect((await inspectSession(file)).steps[0]?.raw).toBeUndefined();
    expect((await analyzeSession(file, { adapter: 'opencode' })).passed).toBe(true);
    const checked = await check([file, '--json']);
    expect(checked.code).toBe(0);
    expect((JSON.parse(checked.stdout) as CheckReportJson).session).toEqual(session.session);
    expect(parseCliArgs([file])).toMatchObject({ command: 'serve', filePath: file });
    expect(formatHelpText()).toContain('opencode session export');
  });

  it('reads UTF-8 split over stdin chunks in memory and applies the normal finding gate', async () => {
    const input = sample();
    const assistant = {
      info: {
        id: 'msg_tool',
        role: 'assistant',
        sessionID: 'ses_demo',
        modelID: 'gpt-5',
        time: { created: 1700000000001 },
      },
      parts: [
        {
          id: 'prt_tool',
          sessionID: 'ses_demo',
          messageID: 'msg_tool',
          type: 'tool',
          tool: 'bash',
          callID: 'call_1',
          state: {
            status: 'completed',
            input: { command: 'cat test.txt' },
            output: 'x'.repeat(140 * 1024),
            title: 'cat test.txt',
            metadata: { exit: 0 },
            time: { start: 1700000000001, end: 1700000001000 },
          },
        },
      ],
    };
    const bytes = Buffer.from(
      '\uFEFF' +
        JSON.stringify({
          ...input,
          info: { ...input.info, title: 'café' },
          messages: [...input.messages, assistant],
        }),
    );
    const split = bytes.indexOf('é') + 1;
    const result = await check(
      ['-', '--adapter', 'opencode', '--json', '--fail-on', 'high'],
      [bytes.subarray(0, split), bytes.subarray(split)],
    );
    expect(result.stderr).toBe('');
    expect(result.code).toBe(2);
    const report = JSON.parse(result.stdout) as CheckReportJson;
    expect(report.session).toMatchObject({ adapter: 'opencode', id: 'ses_demo', title: 'café' });
    expect(report.gate).toMatchObject({ passed: false, failOn: 'high' });
    const plain = await check(['-'], [JSON.stringify(sample())]);
    expect(plain.code).toBe(0);
    expect(plain.stdout).toContain('OpenCode');
    expect(await readdir(dir)).toEqual([]);
  });

  it('rejects invalid or missing session exports without disclosing input or falling back to local sessions', async () => {
    const missing = path.basename(dir) + '.json';
    await writeFile(path.join(dir, missing + '.jsonl'), '{}');
    expect(await resolveSessionTarget(missing, { dir })).toBeNull();
    const secret = 'private-input-sentinel';
    for (const input of ['', secret, JSON.stringify({ unrelated: secret })]) {
      await writeFile(file, input);
      for (const result of [await check([file, '--json']), await check(['-', '--json'], [input])]) {
        expect(result.code).toBe(1);
        expect(result.stdout).toBe('');
        expect(result.stderr).toContain('OpenCode');
        expect(result.stderr).not.toContain(secret);
      }
      await expect(inspectSession(file)).rejects.toThrow(/OpenCode/);
    }
    const badBytes = await check(['-'], [Uint8Array.of(0xff)]);
    expect(badBytes.code).toBe(1);
    expect(badBytes.stderr).toContain('UTF-8');
    await expect(inspectSession(file, { adapter: 'codex' })).rejects.toThrow(/OpenCode/);
    const code = await runCli([file, '--no-open', '--port', '0'], {
      stdout: () => {},
      stderr: () => {},
      onServerReady: () => {
        throw new Error('Unexpected server start');
      },
    });
    expect(code).toBe(1);
  });

  it('rejects incompatible adapter and stdin choices', () => {
    for (const args of [
      ['--adapter', 'opencode'],
      ['check', '--adapter', 'opencode', '--latest'],
      ['check', '-', '--adapter', 'codex'],
      ['check', '-', '--dir', dir],
      ['export', '-', '--out', 'replay.html'],
      ['sample.jsonl', '--adapter', 'opencode'],
      [file, '--adapter', 'claude-code'],
    ]) {
      expect(() => parseCliArgs(args), args.join(' ')).toThrow(CliParseError);
    }
  });

  it('stops reading oversized input before attempting to decode it', async () => {
    const chunk = new Uint8Array(1024 * 1024);
    const result = await check(
      ['-', '--json'],
      Array.from({ length: 129 }, () => chunk),
    );
    expect(result.code).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('128 MiB');
  });

  it('retains raw parts in the inspector and refreshes when the export changes', async () => {
    await writeFile(file, JSON.stringify(sample()));
    const server = await createReplayLensServer({ filePath: file, port: 0 });
    try {
      const route = server.url + '/api/sessions/ses_demo';
      const steps = (await (await fetch(route + '/steps')).json()) as {
        steps: Array<{ id: string }>;
      };
      expect(steps.steps).toHaveLength(1);
      const detail = await (
        await fetch(route + '/steps/' + encodeURIComponent(steps.steps[0]?.id ?? ''))
      ).json();
      expect(detail).toMatchObject({ step: { raw: prompt } });
      const same = await (await fetch(route + '?refresh=true')).json();
      expect(same).toMatchObject({ session: { title: 'OpenCode example' } });
      await writeFile(file, 'private-input-sentinel');
      const invalid = await fetch(route + '?refresh=true');
      expect(invalid.ok).toBe(false);
      expect(await invalid.text()).not.toContain('private-input-sentinel');
      await writeFile(file, JSON.stringify(sample('New title after editing the export')));
      const refreshed = await (await fetch(route + '?refresh=true')).json();
      expect(refreshed).toMatchObject({ session: { title: 'New title after editing the export' } });
    } finally {
      await server.close();
    }
  });

  it('exports ordinary HTML and protects JSON sessions, including alternate names', async () => {
    const text = JSON.stringify(sample());
    await writeFile(file, text);
    const html = path.join(dir, 'replay.html');
    expect(
      await runCli(['export', file, '--out', html], { stdout: () => {}, stderr: () => {} }),
    ).toBe(0);
    expect(await readFile(html, 'utf8')).toContain(prompt.text);
    for (const output of [file, path.join(dir, 'other.JSON'), path.join(dir, 'other.json. ')]) {
      await expect(exportSessionHtml(file, { outPath: output })).rejects.toThrow(/session log/);
    }
    expect(await readFile(file, 'utf8')).toBe(text);
  });
});
