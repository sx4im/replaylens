import { ArrowClockwise } from '@phosphor-icons/react';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { apiClient } from './api/client.js';
import type { StepSummaryItem } from './api/types.js';
import { DiffScrubber } from './components/DiffScrubber.js';
import { FilterBar } from './components/FilterBar.js';
import { FindingsView } from './components/FindingsView.js';
import { SessionList } from './components/SessionList.js';
import { SessionSummaryBar } from './components/SessionSummaryBar.js';
import { ShortcutHelpModal } from './components/ShortcutHelpModal.js';
import { StepDetailPanel } from './components/StepDetailPanel.js';
import { Timeline } from './components/Timeline.js';
import { TopBar } from './components/TopBar.js';
import { useKeyboardNav } from './hooks/useKeyboardNav.js';
import { buildRouteUrl, parseRoute, type AppRoute, type InspectorTab } from './router.js';
import { asyncData } from './state/async-state.js';
import { createInitialInspectorState, inspectorReducer } from './state/inspector-machine.js';

function readInitialTheme(): 'dark' | 'light' {
  try {
    return localStorage.getItem('replaylens:theme') === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function applyThemeToDom(theme: 'dark' | 'light'): void {
  const el = document.documentElement;
  el.dataset['theme'] = theme;
  if (theme === 'dark') {
    el.classList.add('dark');
  } else {
    el.classList.remove('dark');
  }
  try {
    localStorage.setItem('replaylens:theme', theme);
  } catch {
    // ignore storage quota errors
  }
}

function isOnlyStepChange(prev: AppRoute, next: AppRoute): boolean {
  return (
    prev.view === 'session' &&
    next.view === 'session' &&
    prev.sessionId === next.sessionId &&
    prev.tab === next.tab &&
    prev.filePath === next.filePath &&
    prev.stepIndex === next.stepIndex &&
    prev.stepId !== next.stepId
  );
}

export function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>(readInitialTheme);
  // Match Tailwind's md breakpoint. A single panel owns the tabs and expensive raw output.
  const narrowScreen = useMemo(() => window.matchMedia?.('(width < 48rem)'), []);
  const [narrow, setNarrow] = useState(narrowScreen?.matches ?? false);
  useEffect(() => {
    if (!narrowScreen) return;
    const onChange = () => setNarrow(narrowScreen.matches);
    narrowScreen.addEventListener('change', onChange);
    return () => narrowScreen.removeEventListener('change', onChange);
  }, [narrowScreen]);
  const [state, dispatch] = useReducer(inspectorReducer, undefined, () =>
    createInitialInspectorState(parseRoute(window.location.pathname, window.location.search)),
  );
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const timelineRef = useRef<HTMLDivElement | null>(null);
  const detailPaneRef = useRef<HTMLDivElement | null>(null);
  const prevRouteRef = useRef<AppRoute>(state.route);

  const pushRoute = useCallback((next: AppRoute) => {
    const url = buildRouteUrl(next);
    if (window.location.pathname + window.location.search !== url) {
      window.history.pushState(null, '', url);
    }
    prevRouteRef.current = next;
    dispatch({ type: 'ROUTE_CHANGED', route: next });
  }, []);

  useEffect(() => {
    applyThemeToDom(theme);
  }, [theme]);

  // Sync browser URL whenever reducer transitions route (replaceState for step-only selection changes)
  useEffect(() => {
    const url = buildRouteUrl(state.route);
    if (window.location.pathname + window.location.search !== url) {
      if (isOnlyStepChange(prevRouteRef.current, state.route)) {
        window.history.replaceState(null, '', url);
      } else {
        window.history.pushState(null, '', url);
      }
    }
    prevRouteRef.current = state.route;
  }, [state.route]);

  useEffect(() => {
    const onPopState = (): void => {
      const parsed = parseRoute(window.location.pathname, window.location.search);
      prevRouteRef.current = parsed;
      dispatch({
        type: 'ROUTE_CHANGED',
        route: parsed,
      });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Debounce timeline search query
  useEffect(() => {
    const t = setTimeout(
      () => dispatch({ type: 'SET_DEBOUNCED_QUERY', query: state.filters.q }),
      140,
    );
    return () => clearTimeout(t);
  }, [state.filters.q]);

  // Load sessions list
  useEffect(() => {
    if (state.route.view !== 'sessions') return undefined;
    const ctrl = new AbortController();
    dispatch({ type: 'SESSIONS_LOAD' });
    apiClient
      .listSessions(ctrl.signal, { refresh: state.sessionsNonce > 0 })
      .then((list) => {
        if (!ctrl.signal.aborted) dispatch({ type: 'SESSIONS_LOADED', sessions: list });
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return;
        dispatch({
          type: 'SESSIONS_ERROR',
          message: err instanceof Error ? err.message : String(err),
        });
      });
    return () => ctrl.abort();
  }, [state.route.view, state.sessionsNonce]);

  const activeSessionId = state.route.view === 'session' ? state.route.sessionId : null;
  const activeTab: InspectorTab = state.route.view === 'session' ? state.route.tab : 'timeline';
  const drawerOpen =
    narrow && activeTab === 'timeline' && state.mobileDetailOpen && !!state.selectedStepId;
  const detailVisible = activeTab === 'timeline' && (!narrow || drawerOpen);
  useEffect(() => {
    if (!drawerOpen) return;
    const pane = detailPaneRef.current;
    pane?.focus({ preventScroll: true });
    return () => {
      if (document.activeElement === document.body || pane?.contains(document.activeElement)) {
        timelineRef.current?.focus({ preventScroll: true });
      }
    };
  }, [drawerOpen]);

  // Load session summary
  useEffect(() => {
    if (!activeSessionId) return undefined;
    const ctrl = new AbortController();
    dispatch({ type: 'SESSION_LOAD' });
    apiClient
      .getSession(activeSessionId, ctrl.signal, { refresh: state.sessionNonce > 0 })
      .then((detail) => {
        if (!ctrl.signal.aborted) dispatch({ type: 'SESSION_LOADED', detail });
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return;
        dispatch({
          type: 'SESSION_ERROR',
          message: err instanceof Error ? err.message : String(err),
        });
      });
    return () => ctrl.abort();
  }, [activeSessionId, state.sessionNonce]);

  // The summary request refreshes the server's discovery cache. Dependent reads must wait for it.
  const loadedSessionId = state.sessionDetail.status === 'ready' ? activeSessionId : null;

  // Load filtered steps for timeline
  useEffect(() => {
    if (!loadedSessionId) return undefined;
    const ctrl = new AbortController();
    dispatch({ type: 'STEPS_LOAD' });
    const getPage = (offset: number, limit: number) =>
      apiClient.getSteps(
        loadedSessionId,
        {
          offset,
          limit,
          kinds: state.filters.kinds,
          file: state.filters.file || undefined,
          errorsOnly: state.filters.errorsOnly,
          findingsOnly: state.filters.findingsOnly,
          q: state.debouncedQuery || undefined,
        },
        ctrl.signal,
      );
    const loadSteps = async () => {
      // Bound the request to the initial match count even if an active log keeps growing.
      // Commit one complete list so a selection on a later page never falls back early.
      const pageSize = 50_000;
      const first = await getPage(0, pageSize);
      if (ctrl.signal.aborted) return;
      const { total, filteredTotal } = first;
      const pages = [first.steps];
      let loaded = first.steps.length;
      while (loaded < filteredTotal) {
        if (!loaded) throw new Error('Session changed while loading steps. Please retry.');
        dispatch({ type: 'STEPS_PROGRESS', loaded, filteredTotal });
        const page = await getPage(loaded, Math.min(pageSize, filteredTotal - loaded));
        if (ctrl.signal.aborted) return;
        if (page.offset !== loaded || page.steps.length === 0) {
          throw new Error('Session changed while loading steps. Please retry.');
        }
        pages.push(page.steps);
        loaded += page.steps.length;
      }
      dispatch({
        type: 'STEPS_LOADED',
        items: pages.length === 1 ? first.steps : pages.flat(),
        total,
      });
    };
    void loadSteps().catch((err: unknown) => {
      if (ctrl.signal.aborted) return;
      dispatch({
        type: 'STEPS_ERROR',
        message: err instanceof Error ? err.message : String(err),
      });
    });
    return () => ctrl.abort();
  }, [
    loadedSessionId,
    state.filters.kinds,
    state.filters.file,
    state.filters.errorsOnly,
    state.filters.findingsOnly,
    state.debouncedQuery,
  ]);

  // Load selected step detail on demand
  useEffect(() => {
    if (!detailVisible || !loadedSessionId || !state.selectedStepId) {
      return undefined;
    }
    const ctrl = new AbortController();
    dispatch({ type: 'STEP_DETAIL_LOAD' });
    apiClient
      .getStepDetail(loadedSessionId, state.selectedStepId, ctrl.signal)
      .then((detail) => {
        if (!ctrl.signal.aborted) dispatch({ type: 'STEP_DETAIL_LOADED', detail });
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return;
        dispatch({
          type: 'STEP_DETAIL_ERROR',
          message: err instanceof Error ? err.message : String(err),
        });
      });
    return () => ctrl.abort();
  }, [detailVisible, loadedSessionId, state.selectedStepId, state.stepDetailNonce]);

  const sessionDetail = asyncData(state.sessionDetail);
  const stepsPayload = asyncData(state.steps);
  const stepItems = useMemo(() => stepsPayload?.items ?? [], [stepsPayload]);
  const totalSteps = stepsPayload?.total ?? sessionDetail?.session.totals.steps ?? 0;

  const handleSelectStep = useCallback((step: StepSummaryItem) => {
    dispatch({ type: 'SELECT_STEP', stepId: step.id, openMobileDrawer: true });
  }, []);

  const handleSelectTab = useCallback((tab: InspectorTab) => {
    dispatch({ type: 'SELECT_TAB', tab });
  }, []);

  const handleJumpToStep = useCallback((stepId: string) => {
    dispatch({ type: 'JUMP_TO_STEP', stepId });
  }, []);

  const selectedIndex = useMemo(
    () => (state.selectedStepId ? stepItems.findIndex((s) => s.id === state.selectedStepId) : -1),
    [stepItems, state.selectedStepId],
  );

  const navHandlers = useMemo(
    () => ({
      enabled: state.route.view === 'session',
      timelineActive: activeTab === 'timeline',
      modalOpen: state.shortcutsOpen,
      onNextStep: () => {
        if (stepItems.length === 0) return;
        const nextIdx =
          selectedIndex < stepItems.length - 1 ? selectedIndex + 1 : stepItems.length - 1;
        const target = stepItems[Math.max(0, nextIdx)];
        if (target) dispatch({ type: 'SELECT_STEP', stepId: target.id });
      },
      onPrevStep: () => {
        if (stepItems.length === 0) return;
        const prevIdx = selectedIndex > 0 ? selectedIndex - 1 : 0;
        const target = stepItems[prevIdx];
        if (target) dispatch({ type: 'SELECT_STEP', stepId: target.id });
      },
      onFirstStep: () => {
        const first = stepItems[0];
        if (first) dispatch({ type: 'SELECT_STEP', stepId: first.id });
      },
      onLastStep: () => {
        const last = stepItems[stepItems.length - 1];
        if (last) dispatch({ type: 'SELECT_STEP', stepId: last.id });
      },
      onFocusSearch: () => {
        if (activeTab !== 'timeline') dispatch({ type: 'SELECT_TAB', tab: 'timeline' });
        setTimeout(() => searchInputRef.current?.focus(), 0);
      },
      onEscape: () => {
        if (state.shortcutsOpen) {
          dispatch({ type: 'SET_SHORTCUTS_OPEN', open: false });
        } else if (state.mobileDetailOpen) {
          dispatch({ type: 'CLOSE_MOBILE_DETAIL' });
        }
      },
      onSelectTab: handleSelectTab,
      onToggleHelp: () => dispatch({ type: 'TOGGLE_SHORTCUTS' }),
    }),
    [
      state.route.view,
      state.shortcutsOpen,
      state.mobileDetailOpen,
      stepItems,
      selectedIndex,
      activeTab,
      handleSelectTab,
    ],
  );

  useKeyboardNav(navHandlers);

  const sessionsList = asyncData(state.sessions) ?? [];
  const sessionsLoading =
    state.sessions.status === 'loading' && state.sessions.previous === undefined;
  const sessionsError = state.sessions.status === 'error' ? state.sessions.message : null;
  const sessionError =
    state.sessionDetail.status === 'error'
      ? state.sessionDetail.message
      : state.steps.status === 'error'
        ? state.steps.message
        : null;

  return (
    <div className="h-full flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)] overflow-hidden">
      <TopBar
        session={sessionDetail?.session}
        activeTab={state.route.view === 'session' ? state.route.tab : undefined}
        findingCount={sessionDetail?.findingCount ?? 0}
        theme={theme}
        onGoHome={() => pushRoute({ view: 'sessions' })}
        onSelectTab={handleSelectTab}
        onRefresh={() => dispatch({ type: 'RETRY_SESSION' })}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        onOpenShortcuts={() => dispatch({ type: 'SET_SHORTCUTS_OPEN', open: true })}
      />

      {state.route.view === 'sessions' ? (
        <main className="flex-1 overflow-y-auto">
          <SessionList
            sessions={sessionsList}
            loading={sessionsLoading}
            error={sessionsError}
            onRetry={() => dispatch({ type: 'RETRY_SESSIONS' })}
            onRefresh={() => dispatch({ type: 'RETRY_SESSIONS' })}
            onSelectSession={(sessionId) =>
              pushRoute({ view: 'session', sessionId, tab: 'timeline' })
            }
          />
        </main>
      ) : (
        <main
          aria-busy={
            !sessionError &&
            (state.sessionDetail.status === 'loading' || state.steps.status === 'loading')
          }
          className="flex-1 flex flex-col min-h-0 overflow-hidden relative"
        >
          <h1 className="sr-only">{sessionDetail?.session.title ?? 'Session inspector'}</h1>
          {sessionError ? (
            <div data-state="error" className="p-6 max-w-2xl mx-auto w-full">
              <div className="p-4 rounded border border-[var(--sem-error)]/40 bg-[var(--sem-error-bg)] text-xs flex items-start justify-between gap-3">
                <div>
                  <p className="font-semibold text-[var(--text-primary)]">Failed to load session</p>
                  <p className="font-mono text-[var(--text-secondary)] mt-1">{sessionError}</p>
                </div>
                <button
                  type="button"
                  onClick={() => dispatch({ type: 'RETRY_SESSION' })}
                  className="pressable shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[var(--bg-panel)] border border-[var(--border-strong)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
                >
                  <ArrowClockwise size={13} aria-hidden="true" />
                  Retry
                </button>
              </div>
            </div>
          ) : (
            <>
              {sessionDetail ? (
                <SessionSummaryBar
                  detail={sessionDetail}
                  onOpenFindings={() => handleSelectTab('findings')}
                />
              ) : null}

              {activeTab === 'timeline' ? (
                <>
                  <FilterBar
                    filters={state.filters}
                    kindCounts={sessionDetail?.kindCounts ?? {}}
                    files={sessionDetail?.files ?? []}
                    totalSteps={totalSteps}
                    filteredSteps={stepItems.length}
                    progress={state.steps.progress}
                    findingCount={sessionDetail?.findingCount ?? 0}
                    searchInputRef={searchInputRef}
                    onChange={(filters) => dispatch({ type: 'SET_FILTERS', filters })}
                  />
                  <div className="flex-1 flex min-h-0 overflow-hidden relative">
                    <div
                      inert={drawerOpen}
                      className="flex-1 min-w-0 flex flex-col border-r border-[var(--border-subtle)]"
                    >
                      <Timeline
                        listRef={timelineRef}
                        steps={stepItems}
                        selectedStepId={state.selectedStepId}
                        onSelectStep={handleSelectStep}
                        loading={
                          state.steps.status === 'loading' && state.steps.previous === undefined
                        }
                      />
                    </div>
                    {detailVisible ? (
                      <div
                        ref={detailPaneRef}
                        tabIndex={drawerOpen ? -1 : undefined}
                        className={
                          drawerOpen
                            ? 'absolute inset-0 z-30 bg-[var(--bg-panel)] flex flex-col'
                            : 'w-[42%] lg:w-[43%] min-w-[300px] max-w-[720px] min-h-0'
                        }
                      >
                        <StepDetailPanel
                          sessionId={activeSessionId ?? undefined}
                          state={state.stepDetail}
                          onRetry={() => dispatch({ type: 'RETRY_STEP_DETAIL' })}
                          onClose={
                            drawerOpen ? () => dispatch({ type: 'CLOSE_MOBILE_DETAIL' }) : undefined
                          }
                          onOpenInDiff={(filePath, stepIndex) =>
                            dispatch({ type: 'OPEN_IN_DIFF', filePath, stepIndex })
                          }
                        />
                      </div>
                    ) : null}
                  </div>
                </>
              ) : activeTab === 'diff' ? (
                <DiffScrubber
                  key={buildRouteUrl(state.route)}
                  sessionId={loadedSessionId}
                  shortcutsDisabled={state.shortcutsOpen}
                  initialFilePath={state.route.filePath}
                  initialStepIndex={state.route.stepIndex}
                />
              ) : (
                <FindingsView
                  key={state.route.sessionId}
                  sessionId={loadedSessionId}
                  steps={stepItems}
                  stepIndexMap={state.allStepIndices}
                  onJumpToStep={handleJumpToStep}
                />
              )}
            </>
          )}
        </main>
      )}

      <ShortcutHelpModal
        open={state.shortcutsOpen}
        onClose={() => dispatch({ type: 'SET_SHORTCUTS_OPEN', open: false })}
      />
    </div>
  );
}
