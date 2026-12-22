import {
  ArrowClockwise,
  ArrowRight,
  CheckCircle,
  Info,
  Warning,
  WarningOctagon,
} from '@phosphor-icons/react';
import { useEffect, useMemo, useState } from 'react';
import { apiClient } from '../api/client.js';
import type {
  FindingItem,
  FindingSeverity,
  FindingsResponse,
  StepSummaryItem,
} from '../api/types.js';
import { asyncError, asyncLoading, asyncReady, type AsyncState } from '../state/async-state.js';
import { formatBytes, formatCost, formatTokens, totalTokens } from '../utils/format.js';

export interface FindingsViewProps {
  sessionId: string | null;
  steps?: readonly StepSummaryItem[];
  stepIndexMap?: Readonly<Record<string, number>>;
  onJumpToStep: (stepId: string) => void;
}

const SEVERITY_META: Record<
  FindingSeverity,
  { label: string; badgeClass: string; borderClass: string }
> = {
  high: {
    label: 'High',
    badgeClass: 'bg-[var(--sem-error-bg)] text-[var(--sem-error)] border-[var(--sem-error)]/40',
    borderClass: 'border-l-[var(--sem-error)]',
  },
  warning: {
    label: 'Warning',
    badgeClass: 'bg-[var(--sem-warn-bg)] text-[var(--sem-warn)] border-[var(--sem-warn)]/40',
    borderClass: 'border-l-[var(--sem-warn)]',
  },
  info: {
    label: 'Info',
    badgeClass: 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]/40',
    borderClass: 'border-l-[var(--accent)]',
  },
};

function SeverityIcon({ severity }: { severity: FindingSeverity }) {
  if (severity === 'high') {
    return (
      <WarningOctagon size={15} className="text-[var(--sem-error)] shrink-0" aria-hidden="true" />
    );
  }
  if (severity === 'warning') {
    return <Warning size={15} className="text-[var(--sem-warn)] shrink-0" aria-hidden="true" />;
  }
  return <Info size={15} className="text-[var(--accent)] shrink-0" aria-hidden="true" />;
}

function formatEvidenceEntries(evidence: Record<string, unknown>): Array<[string, string]> {
  const entries: Array<[string, string]> = [];
  for (const [key, value] of Object.entries(evidence)) {
    if (value === undefined || value === null) continue;
    if (key === 'outputBytes' && typeof value === 'number') {
      entries.push(['output size', formatBytes(value)]);
    } else if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    ) {
      entries.push([key, String(value)]);
    } else if (Array.isArray(value)) {
      entries.push([key, value.map((v) => String(v ?? 'null')).join(', ')]);
    } else if (typeof value === 'object') {
      const pairs = Object.entries(value as Record<string, unknown>)
        .map(([k, v]) => `${k}:${String(v)}`)
        .join(' ');
      if (pairs.length > 0) entries.push([key, pairs]);
    }
  }
  return entries;
}

function FindingCard({
  finding,
  stepIndexById,
  onJumpToStep,
}: {
  finding: FindingItem;
  stepIndexById: ReadonlyMap<string, number>;
  onJumpToStep: (stepId: string) => void;
}) {
  const [showAllSteps, setShowAllSteps] = useState(false);
  const meta = SEVERITY_META[finding.severity];
  const wasteTok = totalTokens(finding.wastedTokens);
  const evidenceEntries = formatEvidenceEntries(finding.evidence);
  const visibleStepIds = showAllSteps ? finding.stepIds : finding.stepIds.slice(0, 10);
  const hiddenCount = finding.stepIds.length - visibleStepIds.length;

  return (
    <article
      className={`rounded border border-[var(--border-subtle)] border-l-2 ${meta.borderClass} bg-[var(--bg-panel)] p-3.5 space-y-2.5`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0 flex-1">
          <div className="mt-0.5 shrink-0">
            <SeverityIcon severity={finding.severity} />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-medium text-[var(--text-primary)] [overflow-wrap:anywhere]">
                {finding.title}
              </h2>
              <span
                className={`h-5 inline-flex items-center px-1.5 rounded border text-[10px] font-mono uppercase whitespace-nowrap ${meta.badgeClass}`}
              >
                {meta.label}
              </span>
              <span className="h-5 inline-flex items-center px-1.5 rounded bg-[var(--bg-elevated)] text-[10px] font-mono text-[var(--text-muted)] whitespace-nowrap">
                {finding.detectorId}
              </span>
            </div>
            <p className="text-xs text-[var(--text-secondary)] mt-1 [overflow-wrap:anywhere]">
              {finding.description}
            </p>
          </div>
        </div>

        {wasteTok > 0 || finding.wastedCostUsd !== undefined ? (
          <div className="text-right font-mono text-xs tabular-nums shrink-0 whitespace-nowrap">
            {wasteTok > 0 ? (
              <div className="text-[var(--text-primary)]">{formatTokens(wasteTok)} tok</div>
            ) : null}
            <div className="text-[var(--text-secondary)]">
              {formatCost(finding.wastedCostUsd ?? null)}
            </div>
          </div>
        ) : null}
      </div>

      {evidenceEntries.length > 0 ? (
        <dl className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono bg-[var(--bg-canvas)] border border-[var(--border-subtle)] rounded px-2.5 py-1.5">
          {evidenceEntries.map(([k, v]) => (
            <div key={k} className="flex items-center gap-1.5 min-w-0">
              <dt className="text-[var(--text-muted)] shrink-0">{k}:</dt>
              <dd className="text-[var(--text-primary)] truncate max-w-[360px]" title={v}>
                {v}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}

      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
        <span className="text-[11px] font-mono text-[var(--text-muted)] mr-1">Steps:</span>
        {visibleStepIds.map((sid) => {
          const idx = stepIndexById.get(sid);
          const label = idx !== undefined ? `#${idx}` : sid;
          return (
            <button
              key={sid}
              type="button"
              onClick={() => onJumpToStep(sid)}
              className="pressable h-6 inline-flex items-center gap-1 px-2 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:border-[var(--accent)] hover:text-[var(--accent)] text-[11px] font-mono tabular-nums text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
              title={`Jump to step ${label} in Timeline`}
            >
              <span>{label}</span>
              <ArrowRight size={10} aria-hidden="true" />
            </button>
          );
        })}
        {hiddenCount > 0 ? (
          <button
            type="button"
            onClick={() => setShowAllSteps(true)}
            className="px-2 py-0.5 rounded text-[11px] font-mono text-[var(--accent)] hover:underline cursor-pointer whitespace-nowrap"
          >
            +{hiddenCount} more
          </button>
        ) : null}
      </div>
    </article>
  );
}

export function FindingsView({
  sessionId,
  steps = [],
  stepIndexMap,
  onJumpToStep,
}: FindingsViewProps) {
  const [loadState, setLoadState] = useState<AsyncState<FindingsResponse>>(() => asyncLoading());
  const [retryNonce, setRetryNonce] = useState(0);
  const [severityFilter, setSeverityFilter] = useState<FindingSeverity | 'all'>('all');

  useEffect(() => {
    setLoadState(asyncLoading());
    if (!sessionId) return;
    const ctrl = new AbortController();
    apiClient
      .getFindings(sessionId, ctrl.signal)
      .then((res) => {
        if (!ctrl.signal.aborted) setLoadState(asyncReady(res));
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return;
        setLoadState(asyncError(err instanceof Error ? err.message : String(err)));
      });
    return () => ctrl.abort();
  }, [sessionId, retryNonce]);

  const stepIndexById = useMemo(() => {
    const map = new Map<string, number>();
    if (stepIndexMap) {
      for (const [id, index] of Object.entries(stepIndexMap)) {
        map.set(id, index);
      }
    }
    for (const s of steps) {
      map.set(s.id, s.index);
    }
    return map;
  }, [steps, stepIndexMap]);

  const data = loadState.status === 'ready' ? loadState.data : null;

  const filteredFindings = useMemo(() => {
    if (!data) return [];
    if (severityFilter === 'all') return data.findings;
    return data.findings.filter((f) => f.severity === severityFilter);
  }, [data, severityFilter]);

  if (loadState.status === 'error') {
    return (
      <div data-state="error" className="p-6 max-w-2xl mx-auto w-full">
        <div className="p-4 rounded border border-[var(--sem-error)]/40 bg-[var(--sem-error-bg)] text-xs flex items-start justify-between gap-3">
          <div className="space-y-1">
            <p className="font-semibold text-[var(--text-primary)]">
              Failed to load waste findings
            </p>
            <p className="font-mono text-[var(--text-secondary)]">{loadState.message}</p>
          </div>
          <button
            type="button"
            onClick={() => setRetryNonce((n) => n + 1)}
            className="pressable shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[var(--bg-panel)] border border-[var(--border-strong)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <ArrowClockwise size={13} aria-hidden="true" />
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div data-state="loading" className="p-6 text-xs text-[var(--text-secondary)]">
        Analyzing session waste…
      </div>
    );
  }

  const { summary } = data;
  const totalWasteTok = totalTokens(summary.wastedTokens);

  if (summary.totalFindings === 0) {
    return (
      <div
        data-state="empty"
        className="flex-1 flex flex-col items-center justify-center p-8 text-center gap-2"
      >
        <CheckCircle size={28} className="text-[var(--sem-success)]" aria-hidden="true" />
        <p className="text-sm font-medium text-[var(--text-primary)]">No waste findings detected</p>
        <p className="text-xs text-[var(--text-secondary)] max-w-md">
          No repeated reads (3+), failing command retry loops (3+), long no-edit stretches (15+), or
          oversized tool outputs (32 KB+) were found in this session.
        </p>
      </div>
    );
  }

  return (
    <div data-state="ready" className="flex-1 flex flex-col min-h-0 overflow-hidden">
      <div className="px-4 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-4 text-xs font-mono">
          <div className="whitespace-nowrap">
            <span className="text-[var(--text-muted)] mr-1.5">findings</span>
            <span className="tabular-nums font-semibold text-[var(--text-primary)]">
              {summary.totalFindings}
            </span>
          </div>
          <div className="whitespace-nowrap">
            <span className="text-[var(--text-muted)] mr-1.5">est. wasted tokens</span>
            <span className="tabular-nums font-semibold text-[var(--text-primary)]">
              {formatTokens(totalWasteTok)}
            </span>
          </div>
          <div className="whitespace-nowrap">
            <span className="text-[var(--text-muted)] mr-1.5">est. wasted cost</span>
            <span className="tabular-nums font-semibold text-[var(--sem-warn)]">
              {formatCost(summary.wastedCostUsd, summary.hasUnknownModelCost)}
            </span>
          </div>
        </div>

        <div
          role="group"
          aria-label="Filter findings by severity"
          className="flex flex-wrap items-center gap-1"
        >
          {(['all', 'high', 'warning', 'info'] as const).map((level) => {
            const count = level === 'all' ? summary.totalFindings : summary.bySeverity[level];
            const active = severityFilter === level;
            return (
              <button
                key={level}
                type="button"
                aria-pressed={active}
                onClick={() => setSeverityFilter(level)}
                className={`pressable h-6 px-1 sm:px-2 rounded text-[11px] font-mono tabular-nums cursor-pointer border whitespace-nowrap ${
                  active
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]/40'
                    : 'bg-[var(--bg-canvas)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                }`}
              >
                {level === 'all' ? 'All' : SEVERITY_META[level].label} ({count})
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4">
        <div className="max-w-5xl mx-auto space-y-3">
          <p className="text-[11px] text-[var(--text-muted)]">
            Wasted token and cost estimates sum unique flagged steps (overlapping findings are
            deduplicated). Click any step chip to inspect it in the Timeline.
          </p>

          {filteredFindings.length === 0 ? (
            <div className="p-6 text-center text-xs text-[var(--text-secondary)] border border-[var(--border-subtle)] rounded bg-[var(--bg-panel)]">
              No findings match the selected severity filter.
            </div>
          ) : (
            filteredFindings.map((finding) => (
              <FindingCard
                key={finding.id}
                finding={finding}
                stepIndexById={stepIndexById}
                onJumpToStep={onJumpToStep}
              />
            ))
          )}
        </div>
      </div>
    </div>
  );
}
