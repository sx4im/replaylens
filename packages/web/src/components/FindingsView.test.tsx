import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '../api/client.js';
import type { StepSummaryItem } from '../api/types.js';
import { FindingsView } from './FindingsView.js';

const sampleSteps: StepSummaryItem[] = [
  {
    id: 'step-a',
    index: 3,
    kind: 'file_read',
    timestamp: null,
    durationMs: null,
    usage: null,
    costUsd: null,
    summary: 'Read src/app.ts',
    isError: false,
  },
  {
    id: 'step-b',
    index: 7,
    kind: 'shell',
    timestamp: null,
    durationMs: null,
    usage: null,
    costUsd: null,
    summary: '$ pnpm test',
    isError: true,
  },
];

describe('FindingsView UI (T-054)', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders findings grouped with wasted cost, filters by severity, and jumps to step on chip click', async () => {
    vi.spyOn(apiClient, 'getFindings').mockResolvedValue({
      findings: [
        {
          id: 'failing-command-retry:pnpm:7',
          detectorId: 'failing-command-retry',
          severity: 'high',
          title: 'Repeated failing "pnpm" command (5×)',
          description: 'Ran failing pnpm test 5 times.',
          stepIds: ['step-b'],
          evidence: { executable: 'pnpm', attempts: 5 },
          wastedTokens: {
            inputTokens: 12000,
            outputTokens: 1000,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
          },
          wastedCostUsd: 0.051,
        },
        {
          id: 'repeated-read:/repo/src/app.ts:3',
          detectorId: 'repeated-read',
          severity: 'warning',
          title: 'Repeated reads of /repo/src/app.ts (3×)',
          description: 'Read same file 3 times.',
          stepIds: ['step-a'],
          evidence: { filePath: '/repo/src/app.ts', readCount: 3 },
          wastedTokens: {
            inputTokens: 4000,
            outputTokens: 200,
            cacheReadTokens: 0,
            cacheWriteTokens: 0,
          },
          wastedCostUsd: 0.015,
        },
      ],
      summary: {
        totalFindings: 2,
        bySeverity: { high: 1, warning: 1, info: 0 },
        wastedTokens: {
          inputTokens: 16000,
          outputTokens: 1200,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        },
        wastedCostUsd: 0.066,
        hasUnknownModelCost: false,
      },
    });

    const onJumpToStep = vi.fn();
    render(<FindingsView sessionId="sess-1" steps={sampleSteps} onJumpToStep={onJumpToStep} />);

    await waitFor(() => {
      expect(screen.getByText('Repeated failing "pnpm" command (5×)')).toBeInTheDocument();
    });
    expect(screen.getByText('$0.07')).toBeInTheDocument();

    // Filter to Warning only
    fireEvent.click(screen.getByRole('button', { name: 'Warning (1)' }));
    expect(screen.queryByText('Repeated failing "pnpm" command (5×)')).not.toBeInTheDocument();
    expect(screen.getByText('Repeated reads of /repo/src/app.ts (3×)')).toBeInTheDocument();

    // Jump to step #3
    fireEvent.click(screen.getByRole('button', { name: /#3/ }));
    expect(onJumpToStep).toHaveBeenCalledWith('step-a');
  });
});
