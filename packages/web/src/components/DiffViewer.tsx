import { ArrowClockwise, File, Warning } from '@phosphor-icons/react';
import type { DiffResult, FileStateResponse, PatchHunk } from '../api/types.js';
import { formatBytes } from '../utils/format.js';

export type DiffMode = 'previous' | 'session_start';

export interface DiffViewerProps {
  state: FileStateResponse | null;
  mode: DiffMode;
  loading: boolean;
  error?: string | null;
  onRetry?: () => void;
}

function renderRecordedPatch(hunks: readonly PatchHunk[]) {
  return (
    <div className="border border-[var(--border-subtle)] rounded overflow-hidden bg-[var(--bg-canvas)] font-mono text-xs">
      {hunks.map((hunk, idx) => (
        <div key={idx} className="border-b border-[var(--border-subtle)] last:border-b-0">
          <div className="px-3 py-1 bg-[var(--accent-soft)] text-[var(--accent)] text-[11px]">
            @@ -{hunk.oldStart},{hunk.oldLines} +{hunk.newStart},{hunk.newLines} @@
          </div>
          <div>
            {hunk.lines.map((line, lIdx) => {
              const isAdd = line.startsWith('+');
              const isDel = line.startsWith('-');
              return (
                <div
                  key={lIdx}
                  className={`px-3 py-0.5 whitespace-pre-wrap break-all ${
                    isAdd
                      ? 'bg-[var(--sem-success-bg)] text-[var(--sem-success)]'
                      : isDel
                        ? 'bg-[var(--sem-error-bg)] text-[var(--sem-error)]'
                        : 'text-[var(--text-primary)]'
                  }`}
                >
                  {line}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

function renderStructuredDiff(diff: DiffResult) {
  if (diff.hunks.length === 0) {
    return (
      <div className="p-6 text-center text-xs text-[var(--text-secondary)] border border-[var(--border-subtle)] rounded bg-[var(--bg-panel)]">
        No changes in this comparison window.
      </div>
    );
  }

  return (
    <div className="border border-[var(--border-subtle)] rounded overflow-hidden bg-[var(--bg-canvas)] font-mono text-xs">
      {diff.hunks.map((hunk, hIdx) => (
        <div key={hIdx} className="border-b border-[var(--border-subtle)] last:border-b-0">
          <div className="px-3 py-1 bg-[var(--accent-soft)] text-[var(--accent)] text-[11px]">
            @@ -{hunk.oldStart},{hunk.oldLines} +{hunk.newStart},{hunk.newLines} @@
          </div>
          <div>
            {hunk.lines.map((line, lIdx) => {
              const rowClass =
                line.type === 'add'
                  ? 'bg-[var(--sem-success-bg)] text-[var(--sem-success)]'
                  : line.type === 'delete'
                    ? 'bg-[var(--sem-error-bg)] text-[var(--sem-error)]'
                    : 'text-[var(--text-primary)]';
              const prefix = line.type === 'add' ? '+' : line.type === 'delete' ? '-' : ' ';
              return (
                <div key={lIdx} className={`flex items-start ${rowClass}`}>
                  <span className="w-11 shrink-0 px-1.5 py-0.5 text-right text-[11px] tabular-nums text-[var(--text-muted)] select-none border-r border-[var(--border-subtle)]">
                    {line.oldLineNumber ?? ''}
                  </span>
                  <span className="w-11 shrink-0 px-1.5 py-0.5 text-right text-[11px] tabular-nums text-[var(--text-muted)] select-none border-r border-[var(--border-subtle)]">
                    {line.newLineNumber ?? ''}
                  </span>
                  <span className="w-5 shrink-0 text-center py-0.5 select-none">{prefix}</span>
                  <span className="flex-1 py-0.5 pr-3 whitespace-pre-wrap break-all">
                    {line.content}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

export function DiffViewer({ state, mode, loading, error = null, onRetry }: DiffViewerProps) {
  if (loading) {
    return (
      <div data-state="loading" className="p-4 space-y-2.5">
        <div className="h-6 w-64 rounded bg-[var(--bg-elevated)]" />
        <div className="h-48 w-full rounded bg-[var(--bg-elevated)]" />
      </div>
    );
  }

  if (error) {
    return (
      <div data-state="error" className="p-4">
        <div className="p-3.5 rounded border border-[var(--sem-error)]/40 bg-[var(--sem-error-bg)] text-xs flex items-start justify-between gap-3">
          <div className="space-y-1">
            <p className="font-semibold text-[var(--text-primary)]">Failed to load file state</p>
            <p className="font-mono text-[var(--text-secondary)]">{error}</p>
          </div>
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="pressable shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[var(--bg-panel)] border border-[var(--border-strong)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <ArrowClockwise size={13} aria-hidden="true" />
              Retry
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  if (!state) {
    return (
      <div
        data-state="empty"
        className="flex-1 flex items-center justify-center p-8 text-xs text-[var(--text-muted)]"
      >
        Select a file from the sidebar to inspect its diff across steps.
      </div>
    );
  }

  const activeDiff = mode === 'previous' ? state.diffVsPrevious : state.diffVsSessionStart;
  const viewState = state.isBinary
    ? 'binary'
    : state.partial
      ? 'partial'
      : state.status === 'missing'
        ? 'missing'
        : 'diff';

  return (
    <div data-state={viewState} className="p-3.5 space-y-3 overflow-y-auto flex-1">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[var(--border-subtle)]">
        <div className="flex items-center gap-2 min-w-0">
          <File size={15} className="text-[var(--accent)] shrink-0" aria-hidden="true" />
          <span
            className="text-xs font-mono text-[var(--text-primary)] truncate"
            title={state.filePath}
          >
            {state.filePath}
          </span>
          <span className="h-5 inline-flex items-center px-1.5 rounded text-[10px] font-mono uppercase bg-[var(--bg-elevated)] text-[var(--text-secondary)] border border-[var(--border-subtle)] whitespace-nowrap">
            {state.status}
          </span>
          {state.partial ? (
            <span
              data-testid="partial-badge"
              className="h-5 inline-flex items-center gap-1 px-1.5 rounded text-[10px] font-mono font-semibold uppercase bg-[var(--sem-warn-bg)] text-[var(--sem-warn)] border border-[var(--sem-warn)]/40 whitespace-nowrap"
            >
              <Warning size={11} aria-hidden="true" />
              <span>Partial</span>
            </span>
          ) : null}
          {state.isBinary ? (
            <span className="h-5 inline-flex items-center px-1.5 rounded text-[10px] font-mono uppercase bg-[var(--bg-elevated)] text-[var(--text-secondary)] whitespace-nowrap">
              Binary
            </span>
          ) : null}
        </div>

        {activeDiff ? (
          <div className="flex items-center gap-2 text-xs font-mono tabular-nums whitespace-nowrap">
            <span className="text-[var(--sem-success)]">+{activeDiff.additions}</span>
            <span className="text-[var(--sem-error)]">-{activeDiff.deletions}</span>
          </div>
        ) : null}
      </div>

      {state.renamedFrom ? (
        <div className="px-3 py-2 rounded border border-[var(--accent)]/30 bg-[var(--accent-soft)] text-xs font-mono text-[var(--text-primary)]">
          Renamed from <span className="text-[var(--accent)]">{state.renamedFrom}</span>
        </div>
      ) : null}

      {state.isTruncated ? (
        <div className="px-3 py-2 rounded border border-[var(--sem-warn)]/40 bg-[var(--sem-warn-bg)] text-xs text-[var(--text-primary)]">
          Huge file detected: diff preview truncated to stay responsive.
        </div>
      ) : null}

      {state.isBinary ? (
        <div className="p-6 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] text-xs text-[var(--text-secondary)] space-y-1">
          <p className="font-medium text-[var(--text-primary)]">
            Binary file — text diff unavailable
          </p>
          {state.binaryByteSize !== undefined ? (
            <p className="font-mono">Recorded size: {formatBytes(state.binaryByteSize)}</p>
          ) : null}
        </div>
      ) : state.partial ? (
        <div className="space-y-3">
          <div className="px-3 py-2.5 rounded border border-[var(--sem-warn)]/40 bg-[var(--sem-warn-bg)] text-xs text-[var(--text-primary)]">
            <strong className="font-semibold text-[var(--sem-warn)]">
              Partial reconstruction:{' '}
            </strong>
            {state.partialReason ??
              'Full base file content was not recorded prior to this edit. Showing recorded patch only rather than fabricating context.'}
          </div>
          {state.recordedPatch && state.recordedPatch.length > 0 ? (
            renderRecordedPatch(state.recordedPatch)
          ) : (
            <p className="text-xs text-[var(--text-secondary)]">
              No recorded patch hunks available.
            </p>
          )}
        </div>
      ) : state.status === 'missing' ? (
        <div className="p-6 text-center text-xs text-[var(--text-secondary)] border border-[var(--border-subtle)] rounded bg-[var(--bg-panel)]">
          File did not exist at step #{state.stepIndex}. Scrub forward to when it was created or
          read.
        </div>
      ) : activeDiff ? (
        renderStructuredDiff(activeDiff)
      ) : (
        <div className="p-6 text-center text-xs text-[var(--text-secondary)] border border-[var(--border-subtle)] rounded bg-[var(--bg-panel)]">
          Session-start base content was not recorded for this file. Switch to &ldquo;vs. Previous
          Step&rdquo; to view incremental changes.
        </div>
      )}
    </div>
  );
}
