import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StepDetail } from '../api/types.js';
import { tokenizeText } from '../utils/highlight.js';
import { StepDetailPanel } from './StepDetailPanel.js';

describe('StepDetailPanel and syntax highlighter (T-033)', () => {
  afterEach(cleanup);

  it('tokenizes JSON and unified diffs into typed highlight spans', () => {
    const jsonTokens = tokenizeText('{"ok": true, "n": 42}', 'json');
    expect(jsonTokens.some((t) => t.type === 'key')).toBe(true);
    expect(jsonTokens.some((t) => t.type === 'keyword')).toBe(true);
    expect(jsonTokens.some((t) => t.type === 'number')).toBe(true);

    const diffTokens = tokenizeText('@@ -1,1 +1,1 @@\n-old\n+new', 'diff');
    expect(diffTokens.map((t) => t.type)).toEqual(['diff-hunk', 'diff-del', 'diff-add']);
  });

  it('collapses long outputs by default and expands on click, plus switches to Raw JSON tab', () => {
    const longOutput = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join('\n');
    const step: StepDetail = {
      id: 'step-9',
      index: 9,
      kind: 'shell',
      timestamp: '2026-11-10T10:00:00.000Z',
      durationMs: 320,
      usage: { inputTokens: 1200, outputTokens: 80, cacheReadTokens: 4000, cacheWriteTokens: 0 },
      costUsd: 0.006,
      model: 'claude-sonnet-4-20250514',
      summary: '$ pnpm test',
      command: 'pnpm test',
      exitCode: 1,
      isError: true,
      output: longOutput,
      raw: { type: 'assistant', uuid: 'step-9' },
    };

    render(
      <StepDetailPanel
        sessionId="sess-1"
        step={step}
        loading={false}
        error={null}
        onOpenInDiff={vi.fn()}
      />,
    );

    expect(screen.getByText('Exit 1')).toBeInTheDocument();

    // Copy step permalink button shows Copied feedback
    const copyBtn = screen.getByRole('button', { name: 'Copy step link' });
    fireEvent.click(copyBtn);
    expect(screen.getByRole('button', { name: 'Step link copied' })).toBeInTheDocument();
    const expandBtn = screen.getByRole('button', { name: /Expand full output \(60 lines\)/i });
    expect(expandBtn).toBeInTheDocument();

    fireEvent.click(expandBtn);
    expect(screen.queryByRole('button', { name: /Expand full output/i })).not.toBeInTheDocument();

    // Switch to Raw JSON tab
    fireEvent.click(screen.getByRole('button', { name: 'Raw JSON' }));
    expect(screen.getByText('Event Raw JSON')).toBeInTheDocument();
  });
});
