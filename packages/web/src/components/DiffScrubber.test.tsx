import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from '../api/client.js';
import { DiffScrubber } from './DiffScrubber.js';

describe('DiffScrubber UI (T-041)', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('scrubs steps, toggles vs. Previous and vs. Session Start, and shows explicit Partial badge', async () => {
    vi.spyOn(apiClient, 'getFiles').mockResolvedValue({
      files: ['/repo/a.ts', '/repo/partial.ts'],
      totalSteps: 5,
      mutations: [
        { stepIndex: 2, stepId: 's-2', filePath: '/repo/a.ts', kind: 'edit', summary: 'Edit a.ts' },
        { stepIndex: 3, stepId: 's-3', filePath: '/repo/a.ts', kind: 'edit', summary: 'Edit a.ts' },
        {
          stepIndex: 4,
          stepId: 's-4',
          filePath: '/repo/partial.ts',
          kind: 'edit',
          summary: 'Edit partial.ts',
          partial: true,
        },
      ],
    });

    vi.spyOn(apiClient, 'getFileState').mockImplementation(async (_sid, fp, idx) => {
      if (fp === '/repo/partial.ts') {
        return {
          filePath: fp,
          stepIndex: idx,
          status: 'modified',
          partial: true,
          partialReason: 'Base file content was not recorded prior to this edit.',
          isBinary: false,
          diffVsPrevious: null,
          diffVsSessionStart: null,
          recordedPatch: [
            {
              oldStart: 1,
              oldLines: 1,
              newStart: 1,
              newLines: 1,
              lines: ['-const x = 1;', '+const x = 2;'],
            },
          ],
        };
      }
      return {
        filePath: fp,
        stepIndex: idx,
        status: 'modified',
        partial: false,
        isBinary: false,
        diffVsPrevious: {
          additions: 1,
          deletions: 1,
          hunks: [
            {
              oldStart: 1,
              oldLines: 1,
              newStart: 1,
              newLines: 1,
              lines: [
                { type: 'delete', oldLineNumber: 1, newLineNumber: null, content: 'old' },
                { type: 'add', oldLineNumber: null, newLineNumber: 1, content: 'new' },
              ],
            },
          ],
        },
        diffVsSessionStart: {
          additions: 2,
          deletions: 0,
          hunks: [
            {
              oldStart: 1,
              oldLines: 0,
              newStart: 1,
              newLines: 2,
              lines: [
                { type: 'add', oldLineNumber: null, newLineNumber: 1, content: 'from-start' },
              ],
            },
          ],
        },
      };
    });

    render(<DiffScrubber sessionId="sess-1" />);

    await waitFor(() => {
      expect(screen.getByText('new')).toBeInTheDocument();
    });
    const selectedFile = screen.getByRole('button', { name: /a\.ts.*2/ });
    expect(selectedFile).toHaveAttribute('aria-pressed', 'true');

    // Switch to vs. Session Start
    fireEvent.click(screen.getByRole('button', { name: 'vs. Session Start' }));
    expect(screen.getByText('from-start')).toBeInTheDocument();

    // Select partial file -> displays explicit amber Partial badge
    fireEvent.click(screen.getByText('partial.ts'));
    expect(selectedFile).toHaveAttribute('aria-pressed', 'false');
    await waitFor(() => {
      expect(screen.getByTestId('partial-badge')).toBeInTheDocument();
    });
    expect(screen.getByText(/Base file content was not recorded/i)).toBeInTheDocument();
  });
});
