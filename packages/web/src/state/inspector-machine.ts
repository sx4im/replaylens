import type {
  SessionDetailResponse,
  SessionListItem,
  StepDetail,
  StepSummaryItem,
} from '../api/types.js';
import { EMPTY_FILTERS, type TimelineFilterState } from '../components/FilterBar.js';
import type { AppRoute, InspectorTab } from '../router.js';
import {
  asyncData,
  asyncError,
  asyncIdle,
  asyncLoading,
  asyncReady,
  type AsyncState,
} from './async-state.js';

export interface StepsPayload {
  readonly items: StepSummaryItem[];
  readonly total: number;
}

/**
 * Single authoritative state machine for the ReplayLens web application shell.
 * Eliminates race conditions between route transitions, filter resets, step jumps,
 * and async detail hydration.
 */
export interface InspectorState {
  readonly route: AppRoute;
  readonly sessions: AsyncState<SessionListItem[]>;
  readonly sessionsNonce: number;
  readonly sessionDetail: AsyncState<SessionDetailResponse>;
  readonly sessionNonce: number;
  readonly filters: TimelineFilterState;
  readonly debouncedQuery: string;
  readonly steps: AsyncState<StepsPayload> & {
    readonly progress?: { loaded: number; filteredTotal: number };
  };
  /**
   * Unfiltered stepId -> step.index cache accumulated across step fetches for the active session,
   * ensuring Findings `#index` chips stay resolved even when Timeline has active filters.
   */
  readonly allStepIndices: Readonly<Record<string, number>>;
  readonly selectedStepId: string | null;
  /**
   * Step explicitly requested by a URL `?step=` link or a Findings `#step` jump.
   * Preserved across in-flight `STEPS_LOADED` responses so filter resets never clobber it.
   */
  readonly pinnedStepId: string | null;
  readonly stepDetail: AsyncState<StepDetail>;
  readonly stepDetailNonce: number;
  readonly mobileDetailOpen: boolean;
  readonly shortcutsOpen: boolean;
}

export type InspectorAction =
  | { type: 'ROUTE_CHANGED'; route: AppRoute }
  | { type: 'SESSIONS_LOAD' }
  | { type: 'SESSIONS_LOADED'; sessions: SessionListItem[] }
  | { type: 'SESSIONS_ERROR'; message: string }
  | { type: 'RETRY_SESSIONS' }
  | { type: 'SESSION_LOAD' }
  | { type: 'SESSION_LOADED'; detail: SessionDetailResponse }
  | { type: 'SESSION_ERROR'; message: string }
  | { type: 'RETRY_SESSION' }
  | { type: 'SET_FILTERS'; filters: TimelineFilterState }
  | { type: 'SET_DEBOUNCED_QUERY'; query: string }
  | { type: 'STEPS_LOAD' }
  | { type: 'STEPS_PROGRESS'; loaded: number; filteredTotal: number }
  | { type: 'STEPS_LOADED'; items: StepSummaryItem[]; total: number }
  | { type: 'STEPS_ERROR'; message: string }
  | { type: 'SELECT_STEP'; stepId: string; openMobileDrawer?: boolean }
  | { type: 'STEP_DETAIL_LOAD' }
  | { type: 'STEP_DETAIL_LOADED'; detail: StepDetail }
  | { type: 'STEP_DETAIL_ERROR'; message: string }
  | { type: 'RETRY_STEP_DETAIL' }
  | { type: 'JUMP_TO_STEP'; stepId: string }
  | { type: 'OPEN_IN_DIFF'; filePath: string; stepIndex?: number }
  | { type: 'SELECT_TAB'; tab: InspectorTab }
  | { type: 'CLOSE_MOBILE_DETAIL' }
  | { type: 'SET_SHORTCUTS_OPEN'; open: boolean }
  | { type: 'TOGGLE_SHORTCUTS' };

export function createInitialInspectorState(initialRoute: AppRoute): InspectorState {
  const initialStepId = initialRoute.view === 'session' ? (initialRoute.stepId ?? null) : null;
  return {
    route: initialRoute,
    sessions: initialRoute.view === 'sessions' ? asyncLoading() : asyncIdle(),
    sessionsNonce: 0,
    sessionDetail: initialRoute.view === 'session' ? asyncLoading() : asyncIdle(),
    sessionNonce: 0,
    filters: EMPTY_FILTERS,
    debouncedQuery: '',
    steps: initialRoute.view === 'session' ? asyncLoading() : asyncIdle(),
    allStepIndices: {},
    selectedStepId: initialStepId,
    pinnedStepId: initialStepId,
    stepDetail: initialStepId ? asyncLoading() : asyncIdle(),
    stepDetailNonce: 0,
    mobileDetailOpen:
      initialRoute.view === 'session' && initialRoute.tab === 'timeline' && !!initialStepId,
    shortcutsOpen: false,
  };
}

// A different selection must never render the previous step's detail, even for one frame.
function selectStep(state: InspectorState, stepId: string | null) {
  return {
    selectedStepId: stepId,
    stepDetail:
      stepId === null
        ? asyncIdle<StepDetail>()
        : stepId === state.selectedStepId
          ? state.stepDetail
          : asyncLoading<StepDetail>(),
  };
}

export function inspectorReducer(state: InspectorState, action: InspectorAction): InspectorState {
  switch (action.type) {
    case 'ROUTE_CHANGED': {
      const { route } = action;
      if (
        route.view === 'sessions' ||
        state.route.view !== 'session' ||
        route.sessionId !== state.route.sessionId
      ) {
        return {
          ...createInitialInspectorState(route),
          sessions: state.sessions,
          sessionsNonce: state.sessionsNonce,
        };
      }

      return {
        ...state,
        route,
        ...selectStep(state, route.stepId ?? state.selectedStepId),
        pinnedStepId: route.stepId ?? state.pinnedStepId,
        mobileDetailOpen: route.tab === 'timeline' && !!route.stepId,
      };
    }

    case 'SESSIONS_LOAD':
      return {
        ...state,
        sessions: asyncLoading(asyncData(state.sessions) ?? undefined),
      };

    case 'SESSIONS_LOADED':
      return { ...state, sessions: asyncReady(action.sessions) };

    case 'SESSIONS_ERROR':
      return { ...state, sessions: asyncError(action.message) };

    case 'RETRY_SESSIONS':
      return {
        ...state,
        sessions: asyncLoading(asyncData(state.sessions) ?? undefined),
        sessionsNonce: state.sessionsNonce + 1,
      };

    case 'SESSION_LOAD':
      return {
        ...state,
        sessionDetail: asyncLoading(asyncData(state.sessionDetail) ?? undefined),
      };

    case 'SESSION_LOADED':
      return { ...state, sessionDetail: asyncReady(action.detail) };

    case 'SESSION_ERROR':
      return { ...state, sessionDetail: asyncError(action.message) };

    case 'RETRY_SESSION':
      return {
        ...state,
        sessionDetail: asyncLoading(asyncData(state.sessionDetail) ?? undefined),
        steps: asyncLoading(asyncData(state.steps) ?? undefined),
        sessionNonce: state.sessionNonce + 1,
      };

    case 'SET_FILTERS':
      return {
        ...state,
        filters: action.filters,
        pinnedStepId: null,
      };

    case 'SET_DEBOUNCED_QUERY':
      return {
        ...state,
        debouncedQuery: action.query,
      };

    case 'STEPS_LOAD':
      return {
        ...state,
        steps: asyncLoading(asyncData(state.steps) ?? undefined),
      };

    case 'STEPS_PROGRESS':
      return {
        ...state,
        steps: {
          ...state.steps,
          progress: { loaded: action.loaded, filteredTotal: action.filteredTotal },
        },
      };

    case 'STEPS_LOADED': {
      const items = action.items;
      let nextSelected = state.selectedStepId;
      let nextPinned = state.pinnedStepId;

      if (state.pinnedStepId !== null) {
        if (items.some((s) => s.id === state.pinnedStepId)) {
          nextSelected = state.pinnedStepId;
          nextPinned = null;
        } else {
          // Keep pinnedStepId active until the unfiltered fetch lands
          nextSelected = state.pinnedStepId;
        }
      } else if (!nextSelected || !items.some((s) => s.id === nextSelected)) {
        nextSelected = items[0]?.id ?? null;
      }

      const mergedIndices: Record<string, number> = { ...state.allStepIndices };
      for (const s of items) {
        mergedIndices[s.id] = s.index;
      }

      return {
        ...state,
        steps: asyncReady({ items, total: action.total }),
        allStepIndices: mergedIndices,
        ...selectStep(state, nextSelected),
        pinnedStepId: nextPinned,
        mobileDetailOpen: state.mobileDetailOpen && nextSelected !== null,
        route:
          state.route.view === 'session' &&
          state.route.tab === 'timeline' &&
          state.route.stepId &&
          state.route.stepId !== nextSelected
            ? { ...state.route, stepId: nextSelected ?? undefined }
            : state.route,
      };
    }

    case 'STEPS_ERROR':
      return { ...state, steps: asyncError(action.message) };

    case 'SELECT_STEP':
      if (state.route.view !== 'session' || state.route.tab !== 'timeline') return state;
      return {
        ...state,
        route: { ...state.route, stepId: action.stepId },
        ...selectStep(state, action.stepId),
        pinnedStepId: null,
        mobileDetailOpen: action.openMobileDrawer ? true : state.mobileDetailOpen,
      };

    case 'STEP_DETAIL_LOAD':
      return {
        ...state,
        stepDetail: asyncLoading(
          state.stepDetail.status === 'ready' ? state.stepDetail.data : undefined,
        ),
      };

    case 'STEP_DETAIL_LOADED':
      if (action.detail.id !== state.selectedStepId) return state;
      return { ...state, stepDetail: asyncReady(action.detail) };

    case 'STEP_DETAIL_ERROR':
      return { ...state, stepDetail: asyncError(action.message) };

    case 'RETRY_STEP_DETAIL':
      return {
        ...state,
        stepDetail: asyncLoading(),
        stepDetailNonce: state.stepDetailNonce + 1,
      };

    case 'JUMP_TO_STEP': {
      if (state.route.view !== 'session') return state;
      return {
        ...state,
        route: {
          view: 'session',
          sessionId: state.route.sessionId,
          tab: 'timeline',
          stepId: action.stepId,
        },
        filters: EMPTY_FILTERS,
        debouncedQuery: '',
        ...selectStep(state, action.stepId),
        pinnedStepId: action.stepId,
        mobileDetailOpen: true,
      };
    }

    case 'OPEN_IN_DIFF': {
      if (state.route.view !== 'session') return state;
      return {
        ...state,
        route: {
          view: 'session',
          sessionId: state.route.sessionId,
          tab: 'diff',
          filePath: action.filePath,
          stepIndex: action.stepIndex,
        },
        mobileDetailOpen: false,
      };
    }

    case 'SELECT_TAB': {
      if (state.route.view !== 'session') return state;
      return {
        ...state,
        route: {
          view: 'session',
          sessionId: state.route.sessionId,
          tab: action.tab,
          ...(action.tab === 'timeline' && state.selectedStepId
            ? { stepId: state.selectedStepId }
            : {}),
          ...(action.tab === 'diff' && state.route.filePath
            ? { filePath: state.route.filePath, stepIndex: state.route.stepIndex }
            : {}),
        },
        mobileDetailOpen: false,
      };
    }

    case 'CLOSE_MOBILE_DETAIL':
      return { ...state, mobileDetailOpen: false };

    case 'SET_SHORTCUTS_OPEN':
      return { ...state, shortcutsOpen: action.open };

    case 'TOGGLE_SHORTCUTS':
      return { ...state, shortcutsOpen: !state.shortcutsOpen };
  }
}
