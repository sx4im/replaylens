import { WarningCircle } from '@phosphor-icons/react';
import type { SessionDetailResponse } from '../api/types.js';
import { formatCost, formatDuration, formatTokens, totalTokens } from '../utils/format.js';

export interface SessionSummaryBarProps {
  detail: SessionDetailResponse;
  onOpenFindings?: () => void;
}

export function SessionSummaryBar({ detail, onOpenFindings }: SessionSummaryBarProps) {
  const { session, findingCount, wastedCostUsd, wastedTokens, hasUnknownWasteCost } = detail;
  const tokTotal = totalTokens(session.totals.usage);
  const wasteTokTotal = totalTokens(wastedTokens);

  return (
    <div
      role="region"
      aria-label="Session summary metrics"
      className="min-h-[34px] border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1 grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono shrink-0 max-sm:[&>span]:hidden"
    >
      <div className="flex items-center gap-1.5 whitespace-nowrap">
        <span className="text-[var(--text-muted)]">steps</span>
        <span className="tabular-nums text-[var(--text-primary)] font-semibold">
          {session.totals.steps.toLocaleString()}
        </span>
      </div>

      <span aria-hidden="true" className="text-[var(--border-strong)] select-none">
        |
      </span>

      <div className="flex items-center gap-1.5 whitespace-nowrap">
        <span className="text-[var(--text-muted)]">duration</span>
        <span className="tabular-nums text-[var(--text-primary)]">
          {formatDuration(session.durationMs)}
        </span>
      </div>

      <span aria-hidden="true" className="text-[var(--border-strong)] select-none">
        |
      </span>

      <div className="flex items-center gap-1.5 whitespace-nowrap">
        <span className="text-[var(--text-muted)]">tokens</span>
        <span className="tabular-nums text-[var(--text-primary)]">{formatTokens(tokTotal)}</span>
      </div>

      <span aria-hidden="true" className="text-[var(--border-strong)] select-none">
        |
      </span>

      <div className="flex items-center gap-1.5 whitespace-nowrap">
        <span className="text-[var(--text-muted)]">cost</span>
        <span
          className="tabular-nums text-[var(--text-primary)] font-semibold"
          title={
            session.totals.hasUnknownModelCost
              ? 'Includes steps from models missing from the pricing table'
              : undefined
          }
        >
          {formatCost(session.totals.costUsd, session.totals.hasUnknownModelCost)}
        </span>
      </div>

      {session.totals.unknownSteps > 0 ? (
        <>
          <span aria-hidden="true" className="text-[var(--border-strong)] select-none">
            |
          </span>
          <div className="flex items-center gap-1.5 text-[var(--sem-warn)] whitespace-nowrap">
            <span>unknown</span>
            <span className="tabular-nums font-semibold">{session.totals.unknownSteps}</span>
          </div>
        </>
      ) : null}

      {findingCount > 0 ? (
        <button
          type="button"
          onClick={onOpenFindings}
          className="pressable col-span-2 sm:ml-auto inline-flex items-center max-w-full gap-1.5 px-1.5 sm:px-2.5 py-0.5 rounded border border-[var(--sem-warn)]/30 bg-[var(--sem-warn-bg)] text-[var(--sem-warn)] hover:border-[var(--sem-warn)] cursor-pointer text-[11px] sm:text-xs text-left"
        >
          <WarningCircle size={13} className="shrink-0" aria-hidden="true" />
          <span className="tabular-nums font-medium shrink-0">
            {findingCount} {findingCount === 1 ? 'finding' : 'findings'}
          </span>
          {wasteTokTotal > 0 ? (
            <span className="tabular-nums">
              <span className="max-sm:sr-only">· est. waste </span>
              <span className="sm:hidden" aria-hidden="true">
                · ~
              </span>
              {formatTokens(wasteTokTotal)} tok / {formatCost(wastedCostUsd, hasUnknownWasteCost)}
            </span>
          ) : null}
        </button>
      ) : null}
    </div>
  );
}
