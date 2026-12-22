import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseOpenCodeExport } from '../adapters/opencode/index.js';
import { emptyUsage, type Session, type Step } from '../types.js';
import { exportSessionToHtml } from './html-export.js';

function makeSampleSession(): { session: Session; steps: Step[] } {
  const steps: Step[] = [
    {
      id: 's-0',
      index: 0,
      kind: 'user_message',
      timestamp: '2026-11-10T10:00:00.000Z',
      durationMs: null,
      usage: null,
      costUsd: null,
      summary: 'Fix </script><img src=x onerror=alert(1)> bug',
      text: 'Please fix </script><script>alert("xss")</script> in /home/devuser/proj/src/a.ts',
      isError: false,
      raw: { rawText: '</script>' },
    },
    {
      id: 's-1',
      index: 1,
      kind: 'file_edit',
      timestamp: '2026-11-10T10:00:02.000Z',
      durationMs: 25,
      usage: { inputTokens: 1000, outputTokens: 150, cacheReadTokens: 0, cacheWriteTokens: 0 },
      costUsd: 0.005,
      model: 'claude-sonnet-4-20250514',
      summary: 'Edit /home/devuser/proj/src/a.ts',
      filePath: '/home/devuser/proj/src/a.ts',
      isError: false,
      fileChange: {
        kind: 'edit',
        filePath: '/home/devuser/proj/src/a.ts',
        originalFile: 'export const x = 1;\n',
        oldString: 'const x = 1;',
        newString: 'const x = 2;',
      },
      raw: {},
    },
  ];

  const session: Session = {
    id: 'export-test-1',
    adapter: 'claude-code',
    projectPath: '/home/devuser/proj',
    projectName: 'proj',
    title: 'Fix XSS & edit',
    startedAt: '2026-11-10T10:00:00.000Z',
    endedAt: '2026-11-10T10:00:02.000Z',
    durationMs: 2000,
    totals: {
      steps: 2,
      usage: { ...emptyUsage(), inputTokens: 1000, outputTokens: 150 },
      costUsd: 0.005,
      hasUnknownModelCost: false,
      unknownSteps: 0,
    },
  };

  return { session, steps };
}

describe('self-contained HTML export (T-060)', () => {
  it('hides residual error details when OpenCode has removed the project directory', () => {
    const { session } = makeSampleSession();
    session.adapter = 'opencode';
    session.projectPath = '[redacted:session-directory:ses_demo]';
    const path = '/workspace/private project';
    const error = 'File not found: ' + path + '/missing.ts';
    const steps = [
      ...parseOpenCodeExport({
        info: { id: 'ses_demo', directory: session.projectPath },
        messages: [
          {
            info: {
              id: 'msg_1',
              role: 'assistant',
              structured: { path },
              error: { data: { message: error, responseHeaders: { [path]: 'example' } } },
            },
            parts: [
              { id: 'p1', type: 'text', text: '[redacted:text:p1]' },
              {
                id: 'p2',
                type: 'tool',
                tool: 'read',
                callID: 'call_1',
                state: { status: 'error', input: { redacted: 'tool-input:p2' }, error },
              },
              { id: 'p3', type: 'retry', attempt: 1, error: { message: error } },
              { id: 'p4', type: 'tool', tool: 'read', state: { status: 'error', error } },
            ],
          },
        ],
      }),
    ];
    expect(steps[1]?.output).toBe(error);
    expect(steps[3]?.kind).toBe('unknown');
    const full = exportSessionToHtml(session, steps);
    const report = full.bundle.findingsReport;
    report.errors.push({ detectorId: 'custom', message: error });
    const masked = exportSessionToHtml(session, steps, report, { redactPaths: true });
    expect(masked.html.includes(path)).toBe(false);
    expect(JSON.stringify(masked.bundle).includes(path)).toBe(false);
    expect(masked.bundle.steps[0]?.raw).toEqual(steps[0]?.raw);
    expect(masked.bundle.steps[1]).toMatchObject({ isError: true, toolName: 'read' });
    expect(masked.bundle.steps[3]?.raw).toMatchObject({ id: 'p4', type: 'tool' });
    expect(steps[1]?.output).toBe(error);
    expect(report.errors[0]?.message).toBe(error);
    expect(full.html).toContain(error);
    expect(exportSessionToHtml(session, steps, undefined, { redactSecrets: true }).html).toContain(
      error,
    );
    const known = exportSessionToHtml({ ...session, projectPath: path }, steps, undefined, {
      redactPaths: true,
    });
    expect(known.bundle.steps[1]?.output).toBe('File not found: <PROJECT>/missing.ts');
  });

  it('masks the project basename in the session header without changing the live session', () => {
    const { session, steps } = makeSampleSession();
    session.projectName = 'internal-project-marker';
    const masked = exportSessionToHtml(session, steps, undefined, { redactPaths: true });
    expect(masked.bundle.session.projectName).toBe('<PROJECT>');
    expect(masked.html).not.toContain(session.projectName);
    expect(exportSessionToHtml(session, steps).html).toContain('internal-project-marker');
  });

  it('masks secrets across the replay before trimming without changing the input or requiring path redaction', () => {
    const { session, steps } = makeSampleSession();
    const step = steps[1];
    if (!step?.fileChange) throw new Error('Missing edit fixture');
    const token = 'ghp_' + 'x'.repeat(36);
    session.title = `Inspect ${token}`;
    step.command = `cat /home/devuser/proj/file && echo ${token}`;
    step.input = { headers: ['Authorization: Bearer demo.request.only'] };
    step.raw = { nested: [{ [token]: token }], arguments: JSON.stringify({ token }) };
    step.output = 'x'.repeat(250) + ' ' + token;
    step.fileChange.newString = `const key = "${token}";`;
    const plain = exportSessionToHtml(session, steps);
    expect(plain.html).toContain(token);
    expect(plain.bundle.exportMeta).not.toHaveProperty('redactedSecrets');

    const masked = exportSessionToHtml(session, steps, undefined, {
      redactSecrets: true,
      maxOutputBytes: 256,
    });
    expect(masked.bundle.exportMeta).toMatchObject({ redactedSecrets: true, redactedPaths: false });
    expect(masked.html).not.toContain('ghp_');
    expect(masked.html).not.toContain('demo.request.only');
    expect(masked.bundle.steps[1]?.command).toBe(
      'cat /home/devuser/proj/file && echo <REDACTED_SECRET>',
    );
    expect(masked.bundle.steps[1]?.raw).toMatchObject({
      nested: [{ '<REDACTED_SECRET>': '<REDACTED_SECRET>' }],
    });
    expect(JSON.stringify(masked.bundle.fileSnapshots)).toContain('<REDACTED_SECRET>');
    const both = exportSessionToHtml(session, steps, undefined, {
      redactPaths: true,
      redactSecrets: true,
    });
    expect(both.bundle.steps[1]?.command).toBe('cat <PROJECT>/file && echo <REDACTED_SECRET>');
    expect(step.fileChange.newString).toContain(token);
    expect(session.title).toContain(token);
  });

  it('generates offline HTML with strict CSP, zero external URLs or fetch(), and XSS-safe embedded JSON', () => {
    const { session, steps } = makeSampleSession();
    const res = exportSessionToHtml(session, steps, undefined, {
      redactPaths: true,
      exportedAt: '2026-11-10T12:00:00.000Z',
    });

    // Only the bundled viewer script should be executable.
    const script = /<script>([\s\S]+?)<\/script>/.exec(res.html)?.[1];
    expect(script).toBeTruthy();
    const hash = createHash('sha256')
      .update(script ?? '')
      .digest('base64');
    expect(res.html).toContain(`default-src 'none'; script-src 'sha256-${hash}';`);
    expect(res.html).toContain("base-uri 'none'; form-action 'none'");

    // Zero external resources or network calls
    expect(res.html).not.toMatch(/https?:\/\//i);
    expect(res.html).not.toMatch(/<script\s+src=/i);
    expect(res.html).not.toMatch(/<link\s+/i);
    expect(res.html).not.toContain('fetch(');

    // XSS payload safely escaped inside embedded JSON
    const dataMatch =
      /<script id="replaylens-data" type="application\/json">([\s\S]*?)<\/script>/.exec(res.html);
    expect(dataMatch?.[1]).toBeDefined();
    expect(dataMatch?.[1]).not.toContain('</script>');
    expect(dataMatch?.[1]).toContain('\\u003c/script\\u003e');

    // Redaction applied cleanly across embedded bundle
    expect(res.html).not.toContain('/home/devuser');
    expect(res.bundle.files).toEqual(['<PROJECT>/src/a.ts']);
    expect(res.bundle.fileSnapshots['<PROJECT>/src/a.ts']?.[0]?.status).toBe('modified');
  });
});
