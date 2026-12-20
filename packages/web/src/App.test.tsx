import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from './api/client.js';
import type { SessionDetailResponse } from './api/types.js';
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

describe('inspector effects', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    window.history.replaceState(null, '', '/');
  });

  it('blocks diff shortcuts behind help and when the browser owns the key', async () => {
    vi.spyOn(apiClient, 'getSession').mockResolvedValue(summary);
    openDiff();
    const slider = await screen.findByRole('slider');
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
