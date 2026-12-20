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
  | { type: 'FILE_STATE_LOADED'; state: FileStateResponse }
  | { type: 'FILE_STATE_ERROR'; message: string }
  | { type: 'RETRY_FILE_STATE' };

export function createInitialDiffScrubberState(): DiffScrubberState {
  return {
    overview: asyncLoading(),
    overviewNonce: 0,
    selectedFile: null,
    stepIndex: 0,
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

function moveCursor(
  state: DiffScrubberState,
  index: number,
  file = state.selectedFile,
): DiffScrubberState {
  if (state.overview.status !== 'ready' || !file) return state;
  const stepIndex = clampStep(index, getMaxStep(state.overview));
  if (file === state.selectedFile && stepIndex === state.stepIndex) return state;
  return { ...state, selectedFile: file, stepIndex, fileState: asyncLoading() };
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
      // A refresh keeps the live cursor. Route hints only seed a newly mounted scrubber.
      const preferred = state.selectedFile ?? action.initialFilePath;
      const selectedFile =
        preferred && data.files.includes(preferred)
          ? preferred
          : (data.mutations[0]?.filePath ?? data.files[0] ?? null);
      const firstMutation = data.mutations.find((m) => m.filePath === selectedFile);
      const requestedStep = state.selectedFile ? state.stepIndex : action.initialStepIndex;
      const stepIndex = clampStep(requestedStep ?? firstMutation?.stepIndex ?? maxStep, maxStep);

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
      if (state.overview.status !== 'ready') return state;
      const fileMuts = state.overview.data.mutations.filter((m) => m.filePath === action.filePath);
      return moveCursor(state, fileMuts.at(-1)?.stepIndex ?? state.stepIndex, action.filePath);
    }

    case 'SET_STEP_INDEX':
      return moveCursor(state, action.stepIndex);

    case 'JUMP_PREV_MUTATION': {
      if (state.overview.status !== 'ready') return state;
      const muts = state.selectedFile
        ? state.overview.data.mutations.filter((m) => m.filePath === state.selectedFile)
        : state.overview.data.mutations;
      const prev = [...muts].reverse().find((m) => m.stepIndex < state.stepIndex);
      const nextIdx = prev ? prev.stepIndex : Math.max(0, state.stepIndex - 1);
      return moveCursor(state, nextIdx);
    }

    case 'JUMP_NEXT_MUTATION': {
      if (state.overview.status !== 'ready') return state;
      const maxStep = getMaxStep(state.overview);
      const muts = state.selectedFile
        ? state.overview.data.mutations.filter((m) => m.filePath === state.selectedFile)
        : state.overview.data.mutations;
      const next = muts.find((m) => m.stepIndex > state.stepIndex);
      const nextIdx = next ? next.stepIndex : Math.min(maxStep, state.stepIndex + 1);
      return moveCursor(state, nextIdx);
    }

    case 'SET_MODE':
      return state.mode === action.mode ? state : { ...state, mode: action.mode };

    case 'FILE_STATE_LOADED':
      if (
        action.state.filePath !== state.selectedFile ||
        action.state.stepIndex !== state.stepIndex
      )
        return state;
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
