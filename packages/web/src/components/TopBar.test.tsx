import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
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

describe('TopBar adapter badge', () => {
  afterEach(cleanup);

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
