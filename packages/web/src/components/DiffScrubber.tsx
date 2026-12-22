import { ArrowClockwise, CaretLeft, CaretRight, Warning } from '@phosphor-icons/react';
import { useEffect, useMemo, useReducer } from 'react';
import { apiClient } from '../api/client.js';
import { isEditableTarget } from '../hooks/useKeyboardNav.js';
import {
  createInitialDiffScrubberState,
  diffScrubberReducer,
} from '../state/diff-scrubber-machine.js';
import { fileBasename } from '../utils/format.js';
import { DiffViewer } from './DiffViewer.js';
import { DropdownSelect } from './DropdownSelect.js';

export interface DiffScrubberProps {
  sessionId: string | null;
  shortcutsDisabled?: boolean;
  initialFilePath?: string;
  initialStepIndex?: number;
}

export function DiffScrubber({
  sessionId,
  initialFilePath,
  initialStepIndex,
  shortcutsDisabled,
}: DiffScrubberProps) {
  const [state, dispatch] = useReducer(
    diffScrubberReducer,
    undefined,
    createInitialDiffScrubberState,
  );

  // Index mutations once per overview instead of scanning every edit for every file on each scrub.
  const mutationStats = useMemo(() => {
    const byFile = new Map<string, { count: number; partial: boolean }>();
    if (state.overview.status === 'ready') {
      for (const { filePath, partial } of state.overview.data.mutations) {
        const stats = byFile.get(filePath) ?? { count: 0, partial: false };
        stats.count++;
        stats.partial ||= !!partial;
        byFile.set(filePath, stats);
      }
    }
    return byFile;
  }, [state.overview]);

  // A null session pauses reads while the server rescans the session.
  useEffect(() => {
    dispatch({ type: 'OVERVIEW_LOAD' });
    if (!sessionId) return;
    const ctrl = new AbortController();
    apiClient
      .getFiles(sessionId, ctrl.signal)
      .then((data) => {
        if (ctrl.signal.aborted) return;
        dispatch({
          type: 'OVERVIEW_LOADED',
          overview: data,
          initialFilePath,
          initialStepIndex,
        });
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return;
        dispatch({
          type: 'OVERVIEW_ERROR',
          message: err instanceof Error ? err.message : String(err),
        });
      });
    return () => ctrl.abort();
  }, [sessionId, initialFilePath, initialStepIndex, state.overviewNonce]);

  // Fetch file state whenever file, stepIndex, or retry nonce changes
  useEffect(() => {
    if (!sessionId || state.overview.status !== 'ready' || !state.selectedFile) {
      return undefined;
    }
    const ctrl = new AbortController();
    apiClient
      .getFileState(sessionId, state.selectedFile, state.stepIndex, ctrl.signal)
      .then((st) => {
        if (!ctrl.signal.aborted) dispatch({ type: 'FILE_STATE_LOADED', state: st });
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return;
        dispatch({
          type: 'FILE_STATE_ERROR',
          message: err instanceof Error ? err.message : String(err),
        });
      });
    return () => ctrl.abort();
  }, [sessionId, state.overview.status, state.selectedFile, state.stepIndex, state.fileStateNonce]);

  // Keyboard [ and ] scrubbing inside Diff Scrubber
  useEffect(() => {
    if (shortcutsDisabled) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const slider = e.target instanceof HTMLInputElement && e.target.type === 'range';
      if (!slider && isEditableTarget(e.target)) return;
      if (e.key === '[') {
        e.preventDefault();
        dispatch({ type: 'JUMP_PREV_MUTATION' });
      } else if (e.key === ']') {
        e.preventDefault();
        dispatch({ type: 'JUMP_NEXT_MUTATION' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shortcutsDisabled]);

  if (state.overview.status === 'error') {
    return (
      <div data-state="error" className="p-6 max-w-2xl mx-auto w-full">
        <div className="p-4 rounded border border-[var(--sem-error)]/40 bg-[var(--sem-error-bg)] text-xs flex items-start justify-between gap-3">
          <div className="space-y-1">
            <p className="font-semibold text-[var(--text-primary)]">Failed to load file timeline</p>
            <p className="font-mono text-[var(--text-secondary)]">{state.overview.message}</p>
          </div>
          <button
            type="button"
            onClick={() => dispatch({ type: 'RETRY_OVERVIEW' })}
            className="pressable shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[var(--bg-panel)] border border-[var(--border-strong)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <ArrowClockwise size={13} aria-hidden="true" />
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (state.overview.status !== 'ready') {
    return (
      <div data-state="loading" className="p-6 text-xs text-[var(--text-secondary)]">
        Loading file state timeline…
      </div>
    );
  }

  const overview = state.overview.data;
  if (overview.files.length === 0) {
    return (
      <div
        data-state="empty"
        className="flex-1 flex items-center justify-center p-8 text-xs text-[var(--text-secondary)]"
      >
        No file reads, edits, or writes were recorded in this session.
      </div>
    );
  }

  const maxStep = Math.max(0, (overview.totalSteps ?? 1) - 1);
  const viewerState = state.fileState.status === 'ready' ? state.fileState.data : null;
  const viewerLoading = state.fileState.status === 'loading';
  const viewerError = state.fileState.status === 'error' ? state.fileState.message : null;

  return (
    <div data-state="ready" className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Top scrubber controls */}
      <div className="px-3.5 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] flex flex-wrap items-center gap-3 shrink-0">
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => dispatch({ type: 'JUMP_PREV_MUTATION' })}
            disabled={state.stepIndex <= 0}
            aria-label="Previous edit step"
            title="Previous edit ([)"
            className="pressable h-7 px-2.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
          >
            <CaretLeft size={13} aria-hidden="true" />
            <span>Previous</span>
          </button>
          <button
            type="button"
            onClick={() => dispatch({ type: 'JUMP_NEXT_MUTATION' })}
            disabled={state.stepIndex >= maxStep}
            aria-label="Next edit step"
            title="Next edit (])"
            className="pressable h-7 px-2.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-40 cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
          >
            <span>Next</span>
            <CaretRight size={13} aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 min-w-[200px] flex items-center gap-3">
          <label className="sr-only" htmlFor="diff-step-slider">
            Scrub to step index
          </label>
          <input
            id="diff-step-slider"
            type="range"
            min={0}
            max={maxStep}
            value={state.stepIndex}
            onChange={(e) =>
              dispatch({
                type: 'SET_STEP_INDEX',
                stepIndex: Number.parseInt(e.target.value, 10),
              })
            }
            className="flex-1 accent-[var(--accent)] cursor-pointer"
          />
          <span className="text-xs font-mono tabular-nums text-[var(--text-primary)] min-w-[116px] text-right shrink-0 whitespace-nowrap">
            Step #{state.stepIndex} / {maxStep}
          </span>
        </div>

        <div
          role="group"
          aria-label="Diff comparison mode"
          className="inline-flex rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-0.5 text-xs shrink-0"
        >
          <button
            type="button"
            aria-pressed={state.mode === 'previous'}
            onClick={() => dispatch({ type: 'SET_MODE', mode: 'previous' })}
            className={`pressable h-6 px-2.5 rounded cursor-pointer font-medium whitespace-nowrap ${
              state.mode === 'previous'
                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            vs. Previous Step
          </button>
          <button
            type="button"
            aria-pressed={state.mode === 'session_start'}
            onClick={() => dispatch({ type: 'SET_MODE', mode: 'session_start' })}
            className={`pressable h-6 px-2.5 rounded cursor-pointer font-medium whitespace-nowrap ${
              state.mode === 'session_start'
                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            vs. Session Start
          </button>
        </div>
      </div>

      {/* Mobile file picker strip (replaces hidden sidebar below md breakpoint) */}
      <div className="md:hidden px-3.5 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex items-center gap-2 shrink-0">
        <span className="text-[11px] font-mono uppercase tracking-wider text-[var(--text-muted)] shrink-0">
          File
        </span>
        <DropdownSelect
          ariaLabel="Select session file"
          value={state.selectedFile ?? ''}
          options={overview.files.map((fp) => ({
            value: fp,
            label: fileBasename(fp),
            title: fp,
          }))}
          onChange={(fp) => dispatch({ type: 'SELECT_FILE', filePath: fp })}
          triggerClassName="flex-1 min-w-0 max-w-full"
        />
      </div>

      {/* Main split: file list sidebar + diff viewer */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <aside
          aria-label="Session files"
          className="hidden md:block w-60 lg:w-64 shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-panel)] overflow-y-auto"
        >
          <div className="h-8 px-3 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex items-center text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
            Files ({overview.files.length})
          </div>
          <ul className="divide-y divide-[var(--border-subtle)]">
            {overview.files.map((fp) => {
              const stats = mutationStats.get(fp);
              const active = fp === state.selectedFile;
              return (
                <li key={fp}>
                  <button
                    type="button"
                    onClick={() => dispatch({ type: 'SELECT_FILE', filePath: fp })}
                    aria-pressed={active}
                    title={fp}
                    className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 cursor-pointer ${
                      active
                        ? 'bg-[var(--bg-selected)] border-l-2 border-l-[var(--accent)] pl-[10px]'
                        : 'hover:bg-[var(--bg-hover)]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-mono text-[var(--text-primary)] truncate">
                        {fileBasename(fp)}
                      </div>
                      <div className="text-[10px] font-mono text-[var(--text-muted)] truncate">
                        {fp}
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      {stats?.partial ? (
                        <Warning
                          size={12}
                          className="text-[var(--sem-warn)]"
                          aria-label="Partial reconstruction"
                        />
                      ) : null}
                      {stats ? (
                        <span className="text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
                          {stats.count}
                        </span>
                      ) : null}
                    </div>
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>

        <div className="flex-1 flex flex-col min-w-0 bg-[var(--bg-canvas)] overflow-hidden">
          <DiffViewer
            state={viewerState}
            mode={state.mode}
            loading={viewerLoading}
            error={viewerError}
            onRetry={() => dispatch({ type: 'RETRY_FILE_STATE' })}
          />
        </div>
      </div>
    </div>
  );
}
