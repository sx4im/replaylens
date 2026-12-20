import { describe, expect, it } from 'vitest';
import type { FilesOverviewResponse } from '../api/types.js';
import { createInitialDiffScrubberState, diffScrubberReducer } from './diff-scrubber-machine.js';

const overview: FilesOverviewResponse = {
  files: ['/repo/a.ts', '/repo/b.ts'],
  totalSteps: 10,
  mutations: [
    { stepIndex: 2, stepId: 's-2', filePath: '/repo/a.ts', kind: 'edit', summary: 'Edit a' },
    { stepIndex: 7, stepId: 's-7', filePath: '/repo/a.ts', kind: 'edit', summary: 'Edit a 2' },
    {
      stepIndex: 5,
      stepId: 's-5',
      filePath: '/repo/b.ts',
      kind: 'edit',
      summary: 'Edit b',
      partial: true,
    },
  ],
};

describe('diffScrubberReducer state machine', () => {
  it('keeps the active snapshot on re-selection and drops it immediately when scrubbing', () => {
    let state = diffScrubberReducer(createInitialDiffScrubberState(), {
      type: 'OVERVIEW_LOADED',
      overview,
      initialStepIndex: 7,
    });
    const snapshot = {
      filePath: '/repo/a.ts',
      stepIndex: 7,
      status: 'modified' as const,
      partial: false,
      isBinary: false,
      diffVsPrevious: null,
      diffVsSessionStart: null,
    };
    state = diffScrubberReducer(state, { type: 'FILE_STATE_LOADED', state: snapshot });
    expect(diffScrubberReducer(state, { type: 'SELECT_FILE', filePath: '/repo/a.ts' })).toBe(state);
    state = diffScrubberReducer(state, { type: 'JUMP_PREV_MUTATION' });
    expect(state.fileState).toEqual({ status: 'loading' });
    state = diffScrubberReducer(state, { type: 'FILE_STATE_LOADED', state: snapshot });
    expect(state.fileState.status).toBe('loading');
    const earlier = { ...snapshot, stepIndex: 2 };
    state = diffScrubberReducer(state, { type: 'FILE_STATE_LOADED', state: earlier });
    expect(state.fileState.status).toBe('ready');
    expect(diffScrubberReducer(state, { type: 'SET_STEP_INDEX', stepIndex: 0 }).fileState).toEqual({
      status: 'loading',
    });
    expect(diffScrubberReducer(state, { type: 'JUMP_NEXT_MUTATION' }).fileState).toEqual({
      status: 'loading',
    });
  });

  it('honors initialFilePath and initialStepIndex, clamps step index, and navigates mutations', () => {
    let state = createInitialDiffScrubberState();
    state = diffScrubberReducer(state, {
      type: 'OVERVIEW_LOADED',
      overview,
      initialFilePath: '/repo/a.ts',
      initialStepIndex: 7,
    });

    expect(state.overview.status).toBe('ready');
    expect(state.selectedFile).toBe('/repo/a.ts');
    expect(state.stepIndex).toBe(7);

    // Jump prev mutation -> 2
    state = diffScrubberReducer(state, { type: 'JUMP_PREV_MUTATION' });
    expect(state.stepIndex).toBe(2);

    // Jump next mutation -> 7
    state = diffScrubberReducer(state, { type: 'JUMP_NEXT_MUTATION' });
    expect(state.stepIndex).toBe(7);

    // Out-of-range step index gets clamped strictly to [0, 9]
    state = diffScrubberReducer(state, { type: 'SET_STEP_INDEX', stepIndex: 999 });
    expect(state.stepIndex).toBe(9);
    state = diffScrubberReducer(state, { type: 'SET_STEP_INDEX', stepIndex: -5 });
    expect(state.stepIndex).toBe(0);
  });

  it('surfaces file-state fetch errors explicitly and supports retry without stale state', () => {
    let state = createInitialDiffScrubberState();
    state = diffScrubberReducer(state, { type: 'OVERVIEW_LOADED', overview });
    state = diffScrubberReducer(state, { type: 'FILE_STATE_ERROR', message: '500 Internal' });
    expect(state.fileState).toEqual({ status: 'error', message: '500 Internal' });

    state = diffScrubberReducer(state, { type: 'RETRY_FILE_STATE' });
    expect(state.fileState.status).toBe('loading');
    expect(state.fileStateNonce).toBe(1);

    // Switching files jumps to that file's latest mutation and resets fileState to loading
    state = diffScrubberReducer(state, { type: 'SELECT_FILE', filePath: '/repo/b.ts' });
    expect(state.selectedFile).toBe('/repo/b.ts');
    expect(state.stepIndex).toBe(5);
    expect(state.fileState.status).toBe('loading');
  });
});
