import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionSummary } from '../api/types.js';
import { TopBar } from './TopBar.js';

function makeSession(adapter: string): SessionSummary {
  return {
    id: `sess-${adapter}`,
    adapter,
    projectPath: '/workspace/app',
    projectName: 'app',
    title: 'Inspect session',
    startedAt: '2026-12-01T10:00:00.000Z',
    endedAt: '2026-12-01T10:01:00.000Z',
    durationMs: 60_000,
    totals: {
      steps: 5,
      usage: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0 },
      costUsd: 0.01,
      hasUnknownModelCost: false,
      unknownSteps: 0,
    },
  };
}

describe('TopBar', () => {
  afterEach(cleanup);

  it('offers a summary first, warns about both replays and wraps keyboard navigation', () => {
    render(
      <TopBar
        session={makeSession('codex')}
        activeTab="timeline"
        theme="dark"
        onGoHome={vi.fn()}
        onSelectTab={vi.fn()}
        onToggleTheme={vi.fn()}
      />,
    );
    const trigger = screen.getByRole('button', { name: 'Export HTML summary or replay' });
    fireEvent.click(trigger);
    const summary = screen.getByRole('menuitem', { name: /^Export summary only/ });
    const redacted = screen.getByRole('menuitem', { name: /redact/i });
    const full = screen.getByRole('menuitem', { name: /full/i });
    expect(screen.getAllByRole('menuitem')).toEqual([summary, redacted, full]);
    expect(summary).toHaveAttribute('href', '/api/sessions/sess-codex/export/summary');
    expect(summary).toHaveAttribute('download');
    expect(summary).toHaveAccessibleName(
      'Export summary only Counts, tokens and estimated costs without transcript text',
    );
    expect(redacted).toHaveAttribute(
      'href',
      '/api/sessions/sess-codex/export?redactPaths=true&redactSecrets=1',
    );
    expect(full).toHaveAttribute('href', '/api/sessions/sess-codex/export?redactPaths=false');
    for (const link of [redacted, full]) {
      expect(link).toHaveAccessibleDescription(/secrets/i);
    }
    expect(summary).toHaveFocus();
    fireEvent.keyDown(summary, { key: 'ArrowDown' });
    expect(redacted).toHaveFocus();
    fireEvent.keyDown(redacted, { key: 'ArrowDown' });
    expect(full).toHaveFocus();
    fireEvent.keyDown(full, { key: 'ArrowDown' });
    expect(summary).toHaveFocus();
    fireEvent.keyDown(summary, { key: 'ArrowUp' });
    expect(full).toHaveFocus();
    fireEvent.keyDown(full, { key: 'ArrowUp' });
    expect(redacted).toHaveFocus();
    fireEvent.keyDown(redacted, { key: 'Escape' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(trigger).toHaveFocus();

    fireEvent.click(trigger);
    const reopenedSummary = screen.getByRole('menuitem', { name: /^Export summary only/ });
    const download = vi.fn((event: Event) => event.preventDefault());
    reopenedSummary.addEventListener('click', download);
    fireEvent.keyDown(reopenedSummary, { key: ' ' });
    expect(download).toHaveBeenCalledOnce();
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('supports left and right navigation in the tab list', () => {
    const onSelectTab = vi.fn();
    render(
      <TopBar
        session={makeSession('codex')}
        activeTab="timeline"
        findingCount={3}
        theme="dark"
        onGoHome={vi.fn()}
        onSelectTab={onSelectTab}
        onToggleTheme={vi.fn()}
      />,
    );
    const timeline = screen.getByRole('tab', { name: 'Timeline' });
    fireEvent.keyDown(timeline, { key: 'ArrowLeft' });
    const findings = screen.getByRole('tab', { name: 'Findings, 3 total' });
    expect(findings).toHaveFocus();
    expect(findings).toHaveAttribute('aria-keyshortcuts', '3');
    expect(onSelectTab).toHaveBeenCalledWith('findings');
    fireEvent.keyDown(timeline, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'Diff Scrubber' })).toHaveFocus();
    expect(onSelectTab).toHaveBeenCalledWith('diff');
  });

  it('displays compact Claude Code and Codex badges for active sessions', () => {
    const { rerender } = render(
      <TopBar
        session={makeSession('claude-code')}
        activeTab="timeline"
        theme="dark"
        onGoHome={vi.fn()}
        onSelectTab={vi.fn()}
        onToggleTheme={vi.fn()}
      />,
    );
    expect(screen.getByText('Claude Code')).toBeInTheDocument();

    rerender(
      <TopBar
        session={makeSession('codex')}
        activeTab="timeline"
        theme="light"
        onGoHome={vi.fn()}
        onSelectTab={vi.fn()}
        onToggleTheme={vi.fn()}
      />,
    );
    expect(screen.getByText('Codex')).toBeInTheDocument();
  });
});
