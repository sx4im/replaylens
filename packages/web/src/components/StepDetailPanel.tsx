import {
  ArrowClockwise,
  Check,
  GitDiff,
  LinkSimple,
  WarningCircle,
  X,
} from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import type { StepDetail } from '../api/types.js';
import { buildRouteUrl } from '../router.js';
import { toAsyncState, type AsyncState } from '../state/async-state.js';
import { formatCost, formatDuration, formatTimestamp, formatTokens } from '../utils/format.js';
import { CodeBlock } from './CodeBlock.js';
import { STEP_KIND_META } from './TimelineRow.js';

export interface StepDetailPanelProps {
  sessionId?: string;
  state?: AsyncState<StepDetail>;
  step?: StepDetail | null;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  onClose?: () => void;
  onOpenInDiff?: (filePath: string, stepIndex: number) => void;
}

export function StepDetailPanel({
  sessionId,
  state,
  step: legacyStep = null,
  loading: legacyLoading = false,
  error: legacyError = null,
  onRetry,
  onClose,
  onOpenInDiff,
}: StepDetailPanelProps) {
  const [tab, setTab] = useState<'overview' | 'raw'>('overview');
  const [copiedLink, setCopiedLink] = useState(false);

  const resolved: AsyncState<StepDetail> =
    state ?? toAsyncState({ data: legacyStep, loading: legacyLoading, error: legacyError });
  const activeStepId = resolved.status === 'ready' ? resolved.data.id : null;

  useEffect(() => {
    setCopiedLink(false);
  }, [activeStepId]);

  useEffect(() => {
    if (!copiedLink) return undefined;
    const t = setTimeout(() => setCopiedLink(false), 1500);
    return () => clearTimeout(t);
  }, [copiedLink]);

  if (resolved.status === 'loading') {
    return (
      <aside
        data-state="loading"
        aria-label="Step details loading"
        className="h-full p-4 space-y-3 bg-[var(--bg-panel)]"
      >
        <div className="h-5 w-48 rounded bg-[var(--bg-elevated)]" />
        <div className="grid grid-cols-2 gap-2">
          <div className="h-14 rounded bg-[var(--bg-elevated)]" />
          <div className="h-14 rounded bg-[var(--bg-elevated)]" />
          <div className="h-14 rounded bg-[var(--bg-elevated)]" />
          <div className="h-14 rounded bg-[var(--bg-elevated)]" />
        </div>
        <div className="h-40 w-full rounded bg-[var(--bg-elevated)]" />
      </aside>
    );
  }

  if (resolved.status === 'error') {
    return (
      <aside
        data-state="error"
        aria-label="Step detail error"
        className="h-full p-4 bg-[var(--bg-panel)]"
      >
        <div className="p-3.5 rounded border border-[var(--sem-error)]/40 bg-[var(--sem-error-bg)] text-xs text-[var(--text-primary)] flex items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <p className="font-semibold">Failed to load step detail</p>
            <p className="font-mono text-[var(--text-secondary)] break-words">{resolved.message}</p>
          </div>
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="pressable shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[var(--bg-panel)] border border-[var(--border-strong)] text-xs font-medium cursor-pointer hover:bg-[var(--bg-hover)]"
            >
              <ArrowClockwise size={13} aria-hidden="true" />
              Retry
            </button>
          ) : null}
        </div>
      </aside>
    );
  }

  if (resolved.status === 'idle') {
    return (
      <aside
        data-state="empty"
        aria-label="Step detail inspector"
        className="h-full flex items-center justify-center p-6 bg-[var(--bg-panel)] text-xs text-[var(--text-muted)] text-center"
      >
        <span>
          Select a step in the timeline (or press{' '}
          <kbd className="mx-1 px-1 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] font-mono">
            j
          </kbd>{' '}
          /{' '}
          <kbd className="mx-1 px-1 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] font-mono">
            k
          </kbd>
          ) to inspect details.
        </span>
      </aside>
    );
  }

  const step = resolved.data;
  const meta = STEP_KIND_META[step.kind] ?? STEP_KIND_META.unknown;
  const patchText =
    step.fileChange?.structuredPatch && step.fileChange.structuredPatch.length > 0
      ? step.fileChange.structuredPatch
          .map(
            (h) =>
              `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@\n${h.lines.join('\n')}`,
          )
          .join('\n')
      : null;

  return (
    <aside
      data-state="ready"
      aria-label="Step detail inspector"
      className="h-full flex flex-col bg-[var(--bg-panel)] overflow-hidden"
    >
      <div className="min-h-[42px] px-3.5 py-2 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-xs font-mono tabular-nums text-[var(--text-muted)] shrink-0">
            #{step.index}
          </span>
          <span
            className={`h-5 shrink-0 inline-flex items-center gap-1 px-1.5 rounded text-[10px] font-mono font-semibold leading-none ${meta.colorClass}`}
          >
            {meta.icon}
            <span>{meta.label}</span>
          </span>
          {step.isError ? (
            <span className="h-5 shrink-0 inline-flex items-center gap-1 px-1.5 rounded text-[10px] font-mono leading-none bg-[var(--sem-error-bg)] text-[var(--sem-error)] whitespace-nowrap">
              <WarningCircle size={11} aria-hidden="true" />
              <span>
                {step.exitCode !== undefined && step.exitCode !== null
                  ? `Exit ${step.exitCode}`
                  : 'Error'}
              </span>
            </span>
          ) : null}
          <span
            className="text-xs font-mono text-[var(--text-primary)] truncate"
            title={step.summary}
          >
            {step.summary}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => {
              const stepUrl = sessionId
                ? `${window.location.origin}${buildRouteUrl({ view: 'session', sessionId, tab: 'timeline', stepId: step.id })}`
                : window.location.href;
              try {
                if (navigator.clipboard?.writeText) {
                  void navigator.clipboard.writeText(stepUrl);
                }
              } catch {
                // ignore clipboard permission errors in non-secure contexts
              }
              setCopiedLink(true);
            }}
            aria-label={copiedLink ? 'Step link copied' : 'Copy step link'}
            title={`Copy link to step #${step.index}`}
            className="pressable h-6 inline-flex items-center gap-1 px-2 rounded text-[11px] font-mono border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer whitespace-nowrap"
          >
            {copiedLink ? (
              <>
                <Check size={12} className="text-[var(--sem-success)]" aria-hidden="true" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <LinkSimple size={12} aria-hidden="true" />
                <span className="hidden sm:inline">Link</span>
              </>
            )}
          </button>
          {step.filePath && onOpenInDiff ? (
            <button
              type="button"
              onClick={() => onOpenInDiff(step.filePath ?? '', step.index)}
              className="pressable h-6 inline-flex items-center gap-1 px-2 rounded text-[11px] font-mono bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[var(--accent)]/20 cursor-pointer whitespace-nowrap"
              title={`Inspect ${step.filePath} in Diff Scrubber at step #${step.index}`}
            >
              <GitDiff size={13} aria-hidden="true" />
              <span>Diff</span>
            </button>
          ) : null}
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close detail panel"
              className="pressable h-6 w-6 inline-flex items-center justify-center rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
            >
              <X size={14} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </div>

      <div className="px-3.5 py-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => setTab('overview')}
          className={`pressable h-6 px-2.5 rounded text-xs font-medium cursor-pointer whitespace-nowrap ${
            tab === 'overview'
              ? 'bg-[var(--bg-panel)] text-[var(--text-primary)] border border-[var(--border-strong)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-transparent'
          }`}
        >
          Overview
        </button>
        <button
          type="button"
          onClick={() => setTab('raw')}
          className={`pressable h-6 px-2.5 rounded text-xs font-medium cursor-pointer whitespace-nowrap ${
            tab === 'raw'
              ? 'bg-[var(--bg-panel)] text-[var(--text-primary)] border border-[var(--border-strong)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] border border-transparent'
          }`}
        >
          Raw JSON
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
        {tab === 'overview' ? (
          <>
            {/* 2x2 grid ensures full timestamps and full model IDs read cleanly without truncation */}
            <dl className="grid grid-cols-2 gap-2 text-xs">
              <div className="px-2.5 py-2 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] min-w-0">
                <dt className="text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
                  Timestamp
                </dt>
                <dd
                  className="font-mono tabular-nums text-[var(--text-primary)] mt-0.5 truncate"
                  title={step.timestamp ?? undefined}
                >
                  {formatTimestamp(step.timestamp)}
                </dd>
              </div>
              <div className="px-2.5 py-2 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] min-w-0">
                <dt className="text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
                  Duration / Est. Cost
                </dt>
                <dd className="font-mono tabular-nums text-[var(--text-primary)] mt-0.5 flex items-center justify-between gap-2">
                  <span>{formatDuration(step.durationMs)}</span>
                  <span className="font-semibold">
                    {step.usage ? formatCost(step.costUsd) : '—'}
                  </span>
                </dd>
              </div>
              <div className="col-span-2 px-2.5 py-2 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] min-w-0">
                <dt className="text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)]">
                  Model
                </dt>
                <dd
                  className="font-mono text-[var(--text-primary)] mt-0.5 truncate"
                  title={step.model}
                >
                  {step.model ?? '—'}
                </dd>
              </div>
            </dl>

            {step.usage ? (
              <div className="grid grid-cols-4 gap-2 text-xs font-mono tabular-nums px-2.5 py-2 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)]">
                <div>
                  <span className="text-[10px] text-[var(--text-muted)] block">INPUT</span>
                  <span>{formatTokens(step.usage.inputTokens)}</span>
                </div>
                <div>
                  <span className="text-[10px] text-[var(--text-muted)] block">OUTPUT</span>
                  <span>{formatTokens(step.usage.outputTokens)}</span>
                </div>
                <div>
                  <span className="text-[10px] text-[var(--text-muted)] block">CACHE READ</span>
                  <span>{formatTokens(step.usage.cacheReadTokens)}</span>
                </div>
                <div>
                  <span className="text-[10px] text-[var(--text-muted)] block">CACHE WRITE</span>
                  <span>{formatTokens(step.usage.cacheWriteTokens)}</span>
                </div>
              </div>
            ) : null}

            {step.filePath ? (
              <div className="text-xs font-mono px-2.5 py-2 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] break-all">
                <span className="text-[var(--text-muted)] mr-2">file</span>
                <span className="text-[var(--accent)]">{step.filePath}</span>
              </div>
            ) : null}

            {step.command ? (
              <CodeBlock
                key={`${step.id}-cmd`}
                title="Shell Command"
                content={step.command}
                language="code"
              />
            ) : null}

            {step.text ? (
              <CodeBlock
                key={`${step.id}-text`}
                title={step.kind === 'thinking' ? 'Thinking' : 'Message'}
                content={step.text}
                language="plain"
              />
            ) : null}

            {patchText ? (
              <CodeBlock
                key={`${step.id}-patch`}
                title="Recorded Patch"
                content={patchText}
                language="diff"
              />
            ) : null}

            {step.input !== undefined ? (
              <CodeBlock
                key={`${step.id}-input`}
                title="Tool Input"
                content={JSON.stringify(step.input, null, 2)}
                language="json"
                defaultCollapsed={step.kind === 'file_write' || step.kind === 'file_edit'}
              />
            ) : null}

            {step.output !== undefined && step.output.length > 0 ? (
              <CodeBlock
                key={`${step.id}-output`}
                title="Output"
                content={step.output}
                language={step.kind === 'file_read' ? 'code' : 'plain'}
              />
            ) : null}
          </>
        ) : (
          <div className="space-y-3">
            <CodeBlock
              key={`${step.id}-raw`}
              title="Event Raw JSON"
              content={JSON.stringify(step.raw, null, 2)}
              language="json"
              defaultCollapsed={false}
            />
            {step.resultRaw !== undefined ? (
              <CodeBlock
                key={`${step.id}-result-raw`}
                title="Paired Tool Result Raw JSON"
                content={JSON.stringify(step.resultRaw, null, 2)}
                language="json"
                defaultCollapsed={false}
              />
            ) : null}
          </div>
        )}
      </div>
    </aside>
  );
}
