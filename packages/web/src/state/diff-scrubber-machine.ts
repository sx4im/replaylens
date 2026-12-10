import type { FileStateResponse, FilesOverviewResponse } from '../api/types.js';
import type { DiffMode } from '../components/DiffViewer.js';
import { asyncError, asyncIdle, asyncLoading, asyncReady, type AsyncState } from './async-state.js';

/**
 * Explicit state machine for the Diff Scrubber view.
 * Prevents stale diff flashes, clamps step indices strictly within bounds,
 * and surfaces file-state fetch errors with an explicit Retry transition.
 */
export interface DiffScrubberState {
  readonly overview: AsyncState<FilesOverviewResponse>;
  readonly overviewNonce: number;
  readonly selectedFile: string | null;
  readonly stepIndex: number;
  readonly mode: DiffMode;
  readonly fileState: AsyncState<FileStateResponse>;
  readonly fileStateNonce: number;
}

export type DiffScrubberAction =
  | { type: 'OVERVIEW_LOAD' }
  | {
      type: 'OVERVIEW_LOADED';
      overview: FilesOverviewResponse;
      initialFilePath?: string;
      initialStepIndex?: number;
    }
  | { type: 'OVERVIEW_ERROR'; message: string }
  | { type: 'RETRY_OVERVIEW' }
  | { type: 'SELECT_FILE'; filePath: string }
  | { type: 'SET_STEP_INDEX'; stepIndex: number }
  | { type: 'JUMP_PREV_MUTATION' }
  | { type: 'JUMP_NEXT_MUTATION' }
  | { type: 'SET_MODE'; mode: DiffMode }
  | { type: 'FILE_STATE_LOAD' }
  | { type: 'FILE_STATE_LOADED'; state: FileStateResponse }
  | { type: 'FILE_STATE_ERROR'; message: string }
  | { type: 'RETRY_FILE_STATE' };

export function createInitialDiffScrubberState(
  initialFilePath?: string,
  initialStepIndex?: number,
): DiffScrubberState {
  return {
    overview: asyncLoading(),
    overviewNonce: 0,
    selectedFile: initialFilePath ?? null,
    stepIndex: initialStepIndex !== undefined && initialStepIndex >= 0 ? initialStepIndex : 0,
    mode: 'previous',
    fileState: asyncIdle(),
    fileStateNonce: 0,
  };
}

function getMaxStep(overview: AsyncState<FilesOverviewResponse>): number {
  if (overview.status !== 'ready') return 0;
  return Math.max(0, (overview.data.totalSteps ?? 1) - 1);
}

function clampStep(value: number, maxStep: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(maxStep, Math.trunc(value)));
}

export function diffScrubberReducer(
  state: DiffScrubberState,
  action: DiffScrubberAction,
): DiffScrubberState {
  switch (action.type) {
    case 'OVERVIEW_LOAD':
      return {
        ...state,
        overview: asyncLoading(),
        fileState: asyncIdle(),
      };

    case 'OVERVIEW_LOADED': {
      const data = action.overview;
      const maxStep = Math.max(0, (data.totalSteps ?? 1) - 1);
      const preferredFile =
        action.initialFilePath && data.files.includes(action.initialFilePath)
          ? action.initialFilePath
          : null;
      const selectedFile = preferredFile ?? data.mutations[0]?.filePath ?? data.files[0] ?? null;

      let stepIndex: number;
      if (action.initialStepIndex !== undefined) {
        stepIndex = clampStep(action.initialStepIndex, maxStep);
      } else {
        const firstMut = selectedFile
          ? data.mutations.find((m) => m.filePath === selectedFile)
          : data.mutations[0];
        stepIndex = clampStep(firstMut ? firstMut.stepIndex : maxStep, maxStep);
      }

      return {
        ...state,
        overview: asyncReady(data),
        selectedFile,
        stepIndex,
        fileState: selectedFile ? asyncLoading() : asyncIdle(),
      };
    }

    case 'OVERVIEW_ERROR':
      return {
        ...state,
        overview: asyncError(action.message),
        fileState: asyncIdle(),
      };

    case 'RETRY_OVERVIEW':
      return {
        ...state,
        overview: asyncLoading(),
        overviewNonce: state.overviewNonce + 1,
      };

    case 'SELECT_FILE': {
      if (state.overview.status !== 'ready') {
        return { ...state, selectedFile: action.filePath };
      }
      const maxStep = getMaxStep(state.overview);
      const fileMuts = state.overview.data.mutations.filter((m) => m.filePath === action.filePath);
      const lastMut = fileMuts[fileMuts.length - 1];
      const nextStep = lastMut ? clampStep(lastMut.stepIndex, maxStep) : state.stepIndex;
      return {
        ...state,
        selectedFile: action.filePath,
        stepIndex: nextStep,
        fileState: asyncLoading(),
      };
    }

    case 'SET_STEP_INDEX': {
      const maxStep = getMaxStep(state.overview);
      const clamped = clampStep(action.stepIndex, maxStep);
      if (clamped === state.stepIndex) return state;
      return {
        ...state,
        stepIndex: clamped,
      };
    }

    case 'JUMP_PREV_MUTATION': {
      if (state.overview.status !== 'ready') return state;
      const muts = state.selectedFile
        ? state.overview.data.mutations.filter((m) => m.filePath === state.selectedFile)
        : state.overview.data.mutations;
      const prev = [...muts].reverse().find((m) => m.stepIndex < state.stepIndex);
      const nextIdx = prev ? prev.stepIndex : Math.max(0, state.stepIndex - 1);
      if (nextIdx === state.stepIndex) return state;
      return { ...state, stepIndex: nextIdx };
    }

    case 'JUMP_NEXT_MUTATION': {
      if (state.overview.status !== 'ready') return state;
      const maxStep = getMaxStep(state.overview);
      const muts = state.selectedFile
        ? state.overview.data.mutations.filter((m) => m.filePath === state.selectedFile)
        : state.overview.data.mutations;
      const next = muts.find((m) => m.stepIndex > state.stepIndex);
      const nextIdx = next ? next.stepIndex : Math.min(maxStep, state.stepIndex + 1);
      if (nextIdx === state.stepIndex) return state;
      return { ...state, stepIndex: nextIdx };
    }

    case 'SET_MODE':
      return state.mode === action.mode ? state : { ...state, mode: action.mode };

    case 'FILE_STATE_LOAD':
      return {
        ...state,
        fileState: asyncLoading(
          state.fileState.status === 'ready' ? state.fileState.data : undefined,
        ),
      };

    case 'FILE_STATE_LOADED':
      return { ...state, fileState: asyncReady(action.state) };

    case 'FILE_STATE_ERROR':
      return { ...state, fileState: asyncError(action.message) };

    case 'RETRY_FILE_STATE':
      return {
        ...state,
        fileState: asyncLoading(),
        fileStateNonce: state.fileStateNonce + 1,
      };
  }
}
