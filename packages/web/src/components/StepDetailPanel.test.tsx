import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StepDetail } from '../api/types.js';
import { tokenizeText } from '../utils/highlight.js';
import { StepDetailPanel } from './StepDetailPanel.js';

describe('StepDetailPanel and syntax highlighter (T-033)', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  const example: StepDetail = {
    id: 'step/9',
    index: 9,
    kind: 'shell',
    timestamp: null,
    durationMs: null,
    usage: null,
    costUsd: null,
    summary: 'Run',
    isError: false,
    raw: {},
  };

  it('reports an unavailable clipboard instead of claiming a link was copied', async () => {
    render(<StepDetailPanel step={example} sessionId="sess" />);
    fireEvent.click(screen.getByRole('button', { name: 'Copy step link' }));
    expect(await screen.findByRole('button', { name: 'Copy step link failed' })).toBeEnabled();
  });

  it('waits for clipboard confirmation and ignores a write for a previous step', async () => {
    let finish!: () => void;
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const writeText = vi
      .fn()
      .mockReturnValueOnce(pending)
      .mockRejectedValueOnce(new Error('Denied'))
      .mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const { rerender } = render(<StepDetailPanel step={example} sessionId="sess" />);
    const copy = screen.getByRole('button', { name: 'Copy step link' });
    fireEvent.click(copy);
    expect(copy).toBeDisabled();
    rerender(<StepDetailPanel step={{ ...example, id: 'next' }} sessionId="sess" />);
    await act(async () => finish());
    expect(screen.getByRole('button', { name: 'Copy step link' })).toBeEnabled();
    fireEvent.click(copy);
    fireEvent.click(await screen.findByRole('button', { name: 'Copy step link failed' }));
    expect(await screen.findByRole('button', { name: 'Step link copied' })).toBeEnabled();
    expect(writeText).toHaveBeenLastCalledWith(`${window.location.origin}/sessions/sess?step=next`);
  });

  it.each(['loading', 'error'] as const)('lets a mobile user dismiss a %s drawer', (status) => {
    const onClose = vi.fn();
    render(
      <StepDetailPanel
        state={status === 'loading' ? { status } : { status, message: 'Missing' }}
        onClose={onClose}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close detail panel' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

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

    const expandBtn = screen.getByRole('button', { name: /Expand full output \(60 lines\)/i });
    expect(expandBtn).toBeInTheDocument();

    fireEvent.click(expandBtn);
    expect(screen.queryByRole('button', { name: /Expand full output/i })).not.toBeInTheDocument();

    // Switch to Raw JSON tab
    fireEvent.click(screen.getByRole('button', { name: 'Raw JSON' }));
    expect(screen.getByText('Event Raw JSON')).toBeInTheDocument();
  });
});
