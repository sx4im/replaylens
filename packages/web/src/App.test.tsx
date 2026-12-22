import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from './api/client.js';
import type { SessionDetailResponse, StepsPageResponse, StepSummaryItem } from './api/types.js';
import { App } from './App.js';

const summary: SessionDetailResponse = {
  session: {
    id: 'demo',
    adapter: 'codex',
    projectName: 'demo',
    projectPath: '/demo',
    startedAt: null,
    endedAt: null,
    durationMs: null,
    totals: {
      steps: 5,
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      costUsd: null,
      hasUnknownModelCost: true,
      unknownSteps: 0,
    },
  },
  files: ['a.ts'],
  kindCounts: {},
  findingCount: 0,
  wastedCostUsd: null,
};

function openDiff() {
  window.history.replaceState(null, '', '/sessions/demo?tab=diff&file=a.ts&stepIndex=1');
  vi.spyOn(apiClient, 'getSteps').mockResolvedValue({
    steps: [],
    offset: 0,
    total: 0,
    filteredTotal: 0,
    limit: 50_000,
  });
  vi.spyOn(apiClient, 'getFiles').mockResolvedValue({
    files: ['a.ts'],
    mutations: [],
    totalSteps: 5,
  });
  vi.spyOn(apiClient, 'getFileState').mockImplementation(async (_, filePath, stepIndex) => ({
    filePath,
    stepIndex,
    status: 'modified',
    partial: false,
    isBinary: false,
    diffVsPrevious: null,
    diffVsSessionStart: null,
  }));
  render(<App />);
}

function step(index: number): StepSummaryItem {
  return {
    id: `s-${index}`,
    index,
    kind: 'shell',
    timestamp: null,
    durationMs: 10,
    usage: null,
    costUsd: null,
    summary: `Command ${index}`,
    isError: index === 1,
  };
}

function openPagedTimeline() {
  window.history.replaceState(null, '', '/sessions/demo?step=s-3');
  vi.spyOn(apiClient, 'getSession').mockResolvedValue(summary);
  vi.spyOn(apiClient, 'getStepDetail').mockImplementation(async (_, id) => ({
    ...step(Number(id.slice(2))),
    raw: {},
  }));
  // Simulate a server that caps pages below the requested limit.
  const first = { total: 5, filteredTotal: 4, limit: 2, offset: 0, steps: [step(0), step(1)] };
  let finish!: (page: StepsPageResponse) => void;
  const second = new Promise<StepsPageResponse>((resolve) => {
    finish = resolve;
  });
  const getSteps = vi
    .spyOn(apiClient, 'getSteps')
    .mockResolvedValueOnce(first)
    .mockReturnValueOnce(second)
    .mockResolvedValue({ ...first, steps: [step(1)], filteredTotal: 1 });
  render(<App />);
  return { finish, getSteps, last: { ...first, steps: [step(2), step(3)], offset: 2 } };
}

describe('inspector effects', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
  });

  it('blocks diff shortcuts behind help and when the browser owns the key', async () => {
    vi.spyOn(apiClient, 'getSession').mockResolvedValue(summary);
    openDiff();
    const slider = await screen.findByRole('slider');
    expect(fireEvent.keyDown(window, { key: 'ArrowDown' })).toBe(true);
    expect(fireEvent.keyDown(window, { key: 'ArrowUp' })).toBe(true);
    fireEvent.keyDown(window, { key: '?' });
    const close = screen.getByRole('button', { name: 'Close keyboard shortcuts' });
    fireEvent.keyDown(close, { key: ']' });
    expect(slider).toHaveValue('1');
    fireEvent.keyDown(close, { key: 'Escape' });
    fireEvent.keyDown(slider, { key: ']', ctrlKey: true });
    expect(slider).toHaveValue('1');
    fireEvent.keyDown(slider, { key: ']' });
    expect(slider).toHaveValue('2');
    await screen.findByText('modified');
  });

  it('loads every matching page without replacing a deep-linked selection', async () => {
    const { finish, getSteps, last } = openPagedTimeline();
    expect(await screen.findByText('Loading 2 / 4 steps')).toHaveAttribute('role', 'status');
    expect(getSteps.mock.calls[1]?.[1]?.offset).toBe(2);
    expect(getSteps.mock.calls[1]?.[2]).toBe(getSteps.mock.calls[0]?.[2]);
    expect(window.location.search).toBe('?step=s-3');
    await act(async () => finish(last));
    expect(await screen.findByText('4 / 5 steps')).toBeInTheDocument();
    const timeline = screen.getByRole('listbox', { name: 'Session timeline' });
    expect(window.location.search).toBe('?step=s-3');
    expect(screen.getByLabelText('Step detail inspector')).toHaveTextContent('Command 3');
    expect(getSteps).toHaveBeenCalledTimes(2);
    expect(screen.getAllByLabelText('Step detail inspector')).toHaveLength(1);
    expect(apiClient.getStepDetail).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(timeline, { key: 'k' });
    await waitFor(() => expect(window.location.search).toBe('?step=s-2'));
  });

  it('cancels pending pages when filters change and ignores a late page', async () => {
    const { finish, getSteps, last } = openPagedTimeline();
    await screen.findByText('Loading 2 / 4 steps');
    fireEvent.click(screen.getByRole('button', { name: 'Errors' }));
    expect(getSteps.mock.calls[1]?.[2]?.aborted).toBe(true);
    expect(getSteps.mock.calls[2]?.[1]).toMatchObject({ errorsOnly: true, offset: 0 });
    expect(await screen.findByText('1 / 5 steps')).toBeInTheDocument();
    await act(async () => finish(last));
    expect(screen.getByText('1 / 5 steps')).toBeInTheDocument();
    expect(window.location.search).toBe('?step=s-1');
    expect(getSteps).toHaveBeenCalledTimes(3);
  });

  it('offers a retry instead of looping when a page makes no progress', async () => {
    const { finish, getSteps, last } = openPagedTimeline();
    await screen.findByText('Loading 2 / 4 steps');
    await act(async () => finish({ ...last, steps: [] }));
    expect(await screen.findByText('Failed to load session')).toBeInTheDocument();
    expect(getSteps).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('1 / 5 steps')).toBeInTheDocument();
  });

  it('defers mobile details until opened and returns focus to the list when closed', async () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    window.history.replaceState(null, '', '/sessions/demo');
    vi.spyOn(apiClient, 'getSession').mockResolvedValue(summary);
    vi.spyOn(apiClient, 'getSteps').mockResolvedValue({
      steps: [step(0)],
      offset: 0,
      total: 1,
      filteredTotal: 1,
      limit: 50_000,
    });
    const getDetail = vi
      .spyOn(apiClient, 'getStepDetail')
      .mockResolvedValue({ ...step(0), raw: {} });
    render(<App />);
    const timeline = await screen.findByRole('listbox', { name: 'Session timeline' });
    expect(getDetail).not.toHaveBeenCalled();
    timeline.focus();
    fireEvent.keyDown(timeline, { key: 'Enter' });
    const pane = await screen.findByLabelText('Step detail inspector');
    expect(pane.parentElement).toHaveFocus();
    expect(timeline.closest('[inert]')).not.toBeNull();
    fireEvent.keyDown(pane, { key: 'Escape' });
    expect(timeline).toHaveFocus();
    expect(timeline.closest('[inert]')).toBeNull();
    expect(getDetail).toHaveBeenCalledTimes(1);
  });

  it('waits for the disk rescan before refreshing steps and the open diff, preserving the cursor', async () => {
    let finish!: (result: SessionDetailResponse) => void;
    const refresh = new Promise<SessionDetailResponse>((resolve) => {
      finish = resolve;
    });
    vi.spyOn(apiClient, 'getSession').mockResolvedValueOnce(summary).mockReturnValueOnce(refresh);
    openDiff();
    const slider = await screen.findByRole('slider');
    fireEvent.change(slider, { target: { value: '3' } });
    await screen.findByText('modified');
    vi.mocked(apiClient.getFiles).mockResolvedValue({
      files: ['a.ts', 'b.ts'],
      mutations: [],
      totalSteps: 6,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Refresh session' }));
    expect(apiClient.getSteps).toHaveBeenCalledTimes(1);
    expect(apiClient.getFiles).toHaveBeenCalledTimes(1);
    await act(async () => finish({ ...summary, files: ['a.ts', 'b.ts'] }));
    expect(apiClient.getSteps).toHaveBeenCalledTimes(2);
    expect(await screen.findByTitle('b.ts')).toBeInTheDocument();
    expect(screen.getByRole('slider')).toHaveValue('3');
  });
});
