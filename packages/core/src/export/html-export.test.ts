import { describe, expect, it } from 'vitest';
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
  it('generates offline HTML with strict CSP, zero external URLs or fetch(), and XSS-safe embedded JSON', () => {
    const { session, steps } = makeSampleSession();
    const res = exportSessionToHtml(session, steps, undefined, {
      redactPaths: true,
      exportedAt: '2026-11-10T12:00:00.000Z',
    });

    // Strict offline CSP
    expect(res.html).toContain(
      `content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:;"`,
    );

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
