import type {
  SessionDetailResponse,
  SessionListItem,
  StepDetail,
  StepSummaryItem,
} from '../api/types.js';
import { EMPTY_FILTERS, type TimelineFilterState } from '../components/FilterBar.js';
import type { AppRoute, InspectorTab } from '../router.js';
import { asyncError, asyncIdle, asyncLoading, asyncReady, type AsyncState } from './async-state.js';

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
  readonly steps: AsyncState<StepsPayload>;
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
    stepDetail: asyncIdle(),
    stepDetailNonce: 0,
    mobileDetailOpen: false,
    shortcutsOpen: false,
  };
}

function getSessionId(route: AppRoute): string | null {
  return route.view === 'session' ? route.sessionId : null;
}

export function inspectorReducer(state: InspectorState, action: InspectorAction): InspectorState {
  switch (action.type) {
    case 'ROUTE_CHANGED': {
      const prevSessionId = getSessionId(state.route);
      const nextSessionId = getSessionId(action.route);
      if (action.route.view === 'sessions') {
        return {
          ...state,
          route: action.route,
          sessionDetail: asyncIdle(),
          steps: asyncIdle(),
          allStepIndices: {},
          filters: EMPTY_FILTERS,
          debouncedQuery: '',
          selectedStepId: null,
          pinnedStepId: null,
          stepDetail: asyncIdle(),
          mobileDetailOpen: false,
        };
      }

      const switchingSession = prevSessionId !== nextSessionId;
      if (switchingSession) {
        const nextStep = action.route.stepId ?? null;
        return {
          ...state,
          route: action.route,
          sessionDetail: asyncLoading(),
          filters: EMPTY_FILTERS,
          debouncedQuery: '',
          steps: asyncLoading(),
          allStepIndices: {},
          selectedStepId: nextStep,
          pinnedStepId: nextStep,
          stepDetail: asyncIdle(),
          mobileDetailOpen: false,
        };
      }

      const nextStepId = action.route.stepId ?? state.selectedStepId;
      return {
        ...state,
        route: action.route,
        selectedStepId: nextStepId,
        pinnedStepId: action.route.stepId ?? state.pinnedStepId,
      };
    }

    case 'SESSIONS_LOAD':
      return {
        ...state,
        sessions: asyncLoading(state.sessions.status === 'ready' ? state.sessions.data : undefined),
      };

    case 'SESSIONS_LOADED':
      return { ...state, sessions: asyncReady(action.sessions) };

    case 'SESSIONS_ERROR':
      return { ...state, sessions: asyncError(action.message) };

    case 'RETRY_SESSIONS':
      return {
        ...state,
        sessions: asyncLoading(state.sessions.status === 'ready' ? state.sessions.data : undefined),
        sessionsNonce: state.sessionsNonce + 1,
      };

    case 'SESSION_LOAD':
      return {
        ...state,
        sessionDetail: asyncLoading(
          state.sessionDetail.status === 'ready' ? state.sessionDetail.data : undefined,
        ),
      };

    case 'SESSION_LOADED':
      return { ...state, sessionDetail: asyncReady(action.detail) };

    case 'SESSION_ERROR':
      return { ...state, sessionDetail: asyncError(action.message) };

    case 'RETRY_SESSION':
      return {
        ...state,
        sessionDetail: asyncLoading(
          state.sessionDetail.status === 'ready' ? state.sessionDetail.data : undefined,
        ),
        steps: asyncLoading(state.steps.status === 'ready' ? state.steps.data : undefined),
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
        steps: asyncLoading(state.steps.status === 'ready' ? state.steps.data : undefined),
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
        selectedStepId: nextSelected,
        pinnedStepId: nextPinned,
        stepDetail: nextSelected === null ? asyncIdle() : state.stepDetail,
      };
    }

    case 'STEPS_ERROR':
      return { ...state, steps: asyncError(action.message) };

    case 'SELECT_STEP':
      return {
        ...state,
        route:
          state.route.view === 'session' ? { ...state.route, stepId: action.stepId } : state.route,
        selectedStepId: action.stepId,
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
        selectedStepId: action.stepId,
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
