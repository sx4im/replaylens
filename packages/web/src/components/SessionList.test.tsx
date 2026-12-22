import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionListItem } from '../api/types.js';
import { SessionList } from './SessionList.js';

const sampleSessions: SessionListItem[] = [
  {
    id: 'sess-alpha',
    adapter: 'claude-code',
    projectPath: '/workspace/alpha',
    projectName: 'alpha',
    title: 'Fix auth bug',
    gitBranch: 'fix/auth',
    startedAt: '2026-11-10T10:00:00.000Z',
    endedAt: '2026-11-10T10:02:00.000Z',
    durationMs: 120_000,
    fileSizeBytes: 12_400,
    mtimeMs: 1_762_768_800_000,
    findingCount: 2,
    wastedCostUsd: 0.015,
    totals: {
      steps: 42,
      usage: {
        inputTokens: 10_000,
        outputTokens: 1_500,
        cacheReadTokens: 20_000,
        cacheWriteTokens: 500,
      },
      costUsd: 0.08,
      hasUnknownModelCost: false,
      unknownSteps: 0,
    },
  },
  {
    id: 'sess-beta',
    adapter: 'claude-code',
    projectPath: '/workspace/beta',
    projectName: 'beta',
    title: 'Unknown model experiment',
    startedAt: '2026-11-11T12:00:00.000Z',
    endedAt: '2026-11-11T12:00:30.000Z',
    durationMs: 30_000,
    fileSizeBytes: 4_200,
    mtimeMs: 1_762_862_400_000,
    findingCount: 0,
    wastedCostUsd: null,
    totals: {
      steps: 10,
      usage: { inputTokens: 2_000, outputTokens: 300, cacheReadTokens: 0, cacheWriteTokens: 0 },
      costUsd: null,
      hasUnknownModelCost: true,
      unknownSteps: 0,
    },
  },
];

describe('SessionList', () => {
  afterEach(cleanup);

  it('renders sessions with formatted tokens, cost (including N/A), findings, and opens on click', () => {
    const onSelect = vi.fn();
    render(
      <SessionList
        sessions={sampleSessions}
        loading={false}
        error={null}
        onRetry={vi.fn()}
        onSelectSession={onSelect}
      />,
    );

    expect(screen.getByText('Fix auth bug')).toBeInTheDocument();
    expect(screen.getByText('$0.08')).toBeInTheDocument();
    expect(screen.getByText('N/A')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Open Fix auth bug/ }));
    expect(onSelect).toHaveBeenCalledWith('sess-alpha');
  });

  it('clears unavailable filters on refresh and exposes the list state', () => {
    const props = { loading: false, error: null, onRetry: vi.fn(), onSelectSession: vi.fn() };
    const mixed = sampleSessions.map((s, i) => (i === 0 ? { ...s, adapter: 'codex' } : s));
    const { rerender } = render(<SessionList {...props} sessions={mixed} />);
    fireEvent.click(screen.getByRole('button', { name: 'Codex (1)' }));
    fireEvent.click(screen.getByRole('button', { name: 'alpha' }));
    rerender(<SessionList {...props} sessions={mixed.slice(1)} />);
    expect(screen.getByText('Unknown model experiment')).toBeInTheDocument();
    expect(screen.getByRole('region')).toHaveAttribute('data-state', 'ready');
    rerender(<SessionList {...props} sessions={mixed} />);
    expect(screen.getByRole('button', { name: 'All (2)' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'All agents (2)' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    rerender(<SessionList {...props} sessions={[]} />);
    expect(screen.getByRole('region')).toHaveAttribute('data-state', 'empty');
  });

  it('can select a project literally named all', () => {
    const sessions = sampleSessions.map((s, i) => (i === 0 ? { ...s, projectName: 'all' } : s));
    render(
      <SessionList
        sessions={sessions}
        loading={false}
        error={null}
        onRetry={vi.fn()}
        onSelectSession={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'all' }));
    expect(screen.queryByText('Unknown model experiment')).not.toBeInTheDocument();
    expect(screen.getByText('Fix auth bug')).toBeInTheDocument();
  });

  it('filters by search query and project pills', () => {
    render(
      <SessionList
        sessions={sampleSessions}
        loading={false}
        error={null}
        onRetry={vi.fn()}
        onSelectSession={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'alpha' }));
    expect(screen.getByText('Fix auth bug')).toBeInTheDocument();
    expect(screen.queryByText('Unknown model experiment')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'All (2)' }));
    fireEvent.change(screen.getByPlaceholderText(/Filter by project/i), {
      target: { value: 'experiment' },
    });
    expect(screen.getByText('Unknown model experiment')).toBeInTheDocument();
    expect(screen.queryByText('Fix auth bug')).not.toBeInTheDocument();
  });

  it('distinguishes folder discovery from opening an OpenCode export', () => {
    render(
      <SessionList
        sessions={[]}
        loading={false}
        error={null}
        onRetry={vi.fn()}
        onSelectSession={vi.fn()}
      />,
    );

    expect(screen.getByText('No sessions found')).toBeInTheDocument();
    expect(screen.getByText(/npx replaylens --dir/i)).toBeInTheDocument();
    expect(screen.getByText('replaylens ./opencode.json')).toBeInTheDocument();
  });

  it('labels an imported OpenCode session in its badge and accessible name', () => {
    const sessions = sampleSessions.slice(0, 1).map((s) => ({ ...s, adapter: 'opencode' }));
    render(
      <SessionList
        sessions={sessions}
        loading={false}
        error={null}
        onRetry={vi.fn()}
        onSelectSession={vi.fn()}
      />,
    );
    expect(screen.getByText('OpenCode')).toHaveAttribute('data-adapter', 'opencode');
    expect(
      screen.getByRole('button', { name: /Open Fix auth bug .*OpenCode/ }),
    ).toBeInTheDocument();
  });

  it('hides adapter filter pills for single-adapter lists and shows adapter badges + filter pills when 2+ adapters exist', () => {
    const { rerender } = render(
      <SessionList
        sessions={sampleSessions}
        loading={false}
        error={null}
        onRetry={vi.fn()}
        onSelectSession={vi.fn()}
      />,
    );

    expect(screen.queryByRole('group', { name: 'Filter by adapter' })).not.toBeInTheDocument();
    expect(screen.getAllByText('Claude Code')).toHaveLength(2);

    const mixedSessions: SessionListItem[] = [
      ...sampleSessions,
      {
        id: 'codex-rollout-1',
        adapter: 'codex',
        projectPath: '/workspace/gamma',
        projectName: 'gamma',
        title: 'Refactor parser in Codex',
        startedAt: '2026-11-12T08:00:00.000Z',
        endedAt: '2026-11-12T08:01:00.000Z',
        durationMs: 60_000,
        fileSizeBytes: 8_100,
        mtimeMs: 1_762_934_400_000,
        findingCount: 1,
        wastedCostUsd: 0.004,
        totals: {
          steps: 18,
          usage: {
            inputTokens: 4_000,
            outputTokens: 600,
            cacheReadTokens: 1_000,
            cacheWriteTokens: 0,
          },
          costUsd: 0.02,
          hasUnknownModelCost: false,
          unknownSteps: 0,
        },
      },
    ];

    rerender(
      <SessionList
        sessions={mixedSessions}
        loading={false}
        error={null}
        onRetry={vi.fn()}
        onSelectSession={vi.fn()}
      />,
    );

    expect(screen.getByRole('group', { name: 'Filter by adapter' })).toBeInTheDocument();
    expect(screen.getByText('Codex')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Codex (1)' }));
    expect(screen.getByText('Refactor parser in Codex')).toBeInTheDocument();
    expect(screen.queryByText('Fix auth bug')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'All agents (3)' }));
    expect(screen.getByText('Fix auth bug')).toBeInTheDocument();
    expect(screen.getByText('Refactor parser in Codex')).toBeInTheDocument();
  });
});
