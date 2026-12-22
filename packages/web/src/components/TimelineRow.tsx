import {
  Brain,
  ChatCircleText,
  FilePlus,
  FileText,
  GearSix,
  MagnifyingGlass,
  PencilSimple,
  Question,
  Terminal,
  User,
  WarningCircle,
  Wrench,
} from '@phosphor-icons/react';
import { memo, type ReactNode } from 'react';
import type { StepKind, StepSummaryItem } from '../api/types.js';
import { formatCost, formatDuration, formatTokens, totalTokens } from '../utils/format.js';

interface KindMeta {
  label: string;
  colorClass: string;
  icon: ReactNode;
}

export const STEP_KIND_META: Record<StepKind, KindMeta> = {
  user_message: {
    label: 'USER',
    colorClass: 'text-[var(--accent)] bg-[var(--accent-soft)]',
    icon: <User size={12} className="shrink-0" aria-hidden="true" />,
  },
  assistant_message: {
    label: 'ASST',
    colorClass: 'text-[var(--text-primary)] bg-[var(--bg-elevated)]',
    icon: <ChatCircleText size={12} className="shrink-0" aria-hidden="true" />,
  },
  thinking: {
    label: 'THINK',
    colorClass: 'text-[var(--text-secondary)] bg-[var(--bg-elevated)]',
    icon: <Brain size={12} className="shrink-0" aria-hidden="true" />,
  },
  file_read: {
    label: 'READ',
    colorClass: 'text-[var(--accent)] bg-[var(--accent-soft)]',
    icon: <FileText size={12} className="shrink-0" aria-hidden="true" />,
  },
  file_edit: {
    label: 'EDIT',
    colorClass: 'text-[var(--sem-warn)] bg-[var(--sem-warn-bg)]',
    icon: <PencilSimple size={12} className="shrink-0" aria-hidden="true" />,
  },
  file_write: {
    label: 'WRITE',
    colorClass: 'text-[var(--sem-success)] bg-[var(--sem-success-bg)]',
    icon: <FilePlus size={12} className="shrink-0" aria-hidden="true" />,
  },
  shell: {
    label: 'SHELL',
    colorClass: 'text-[var(--text-primary)] bg-[var(--bg-elevated)]',
    icon: <Terminal size={12} className="shrink-0" aria-hidden="true" />,
  },
  search: {
    label: 'FIND',
    colorClass: 'text-[var(--accent)] bg-[var(--accent-soft)]',
    icon: <MagnifyingGlass size={12} className="shrink-0" aria-hidden="true" />,
  },
  tool_call: {
    label: 'TOOL',
    colorClass: 'text-[var(--text-secondary)] bg-[var(--bg-elevated)]',
    icon: <Wrench size={12} className="shrink-0" aria-hidden="true" />,
  },
  system: {
    label: 'SYS',
    colorClass: 'text-[var(--text-secondary)] bg-[var(--bg-elevated)]',
    icon: <GearSix size={12} className="shrink-0" aria-hidden="true" />,
  },
  unknown: {
    label: 'UNK',
    colorClass: 'text-[var(--sem-warn)] bg-[var(--sem-warn-bg)]',
    icon: <Question size={12} className="shrink-0" aria-hidden="true" />,
  },
};

export interface TimelineRowProps {
  step: StepSummaryItem;
  position: number;
  setSize: number;
  selected: boolean;
  onSelect: (step: StepSummaryItem) => void;
}

/**
 * Single fixed-height (40px) virtualized timeline row with locked column widths
 * aligned strictly with the header bar in {@link Timeline}.
 */
export const TimelineRow = memo(function TimelineRow({
  step,
  position,
  setSize,
  selected,
  onSelect,
}: TimelineRowProps) {
  const meta = STEP_KIND_META[step.kind] ?? STEP_KIND_META.unknown;
  const tok = totalTokens(step.usage);

  return (
    <div
      id={`timeline-opt-${step.id}`}
      role="option"
      aria-posinset={position}
      aria-setsize={setSize}
      aria-selected={selected}
      data-step-id={step.id}
      onClick={() => onSelect(step)}
      className={`h-10 px-3 flex items-center gap-2 border-b border-[var(--border-subtle)] cursor-pointer select-none ${
        selected
          ? 'bg-[var(--bg-selected)] border-l-2 border-l-[var(--accent)] pl-[10px]'
          : 'hover:bg-[var(--bg-hover)]'
      }`}
    >
      <span className="w-10 shrink-0 text-[11px] font-mono tabular-nums text-[var(--text-muted)] text-right">
        #{step.index}
      </span>

      <span
        className={`w-[64px] shrink-0 h-5 inline-flex items-center justify-center gap-1 px-1 rounded text-[10px] font-mono font-semibold tracking-wide leading-none ${meta.colorClass}`}
      >
        {meta.icon}
        <span>{meta.label}</span>
      </span>

      <span
        className="flex-1 min-w-0 text-xs font-mono text-[var(--text-primary)] truncate"
        title={step.summary}
      >
        {step.summary}
      </span>

      {/* Fixed-width status slot keeps summary truncation and numeric columns pixel-aligned */}
      <span className="w-10 sm:w-20 shrink-0 flex items-center justify-end gap-1.5">
        {step.isError ? (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono leading-none bg-[var(--sem-error-bg)] text-[var(--sem-error)] whitespace-nowrap">
            <WarningCircle size={10} className="shrink-0" aria-hidden="true" />
            <span className="max-sm:sr-only">
              {step.exitCode !== undefined && step.exitCode !== null
                ? `exit ${step.exitCode}`
                : 'err'}
            </span>
          </span>
        ) : null}

        {step.findingSeverity ? (
          <span
            title={`Waste finding (${step.findingSeverity})`}
            className={`shrink-0 w-2 h-2 rounded-full ${
              step.findingSeverity === 'high'
                ? 'bg-[var(--sem-error)]'
                : step.findingSeverity === 'warning'
                  ? 'bg-[var(--sem-warn)]'
                  : 'bg-[var(--accent)]'
            }`}
            aria-label={`Finding severity ${step.findingSeverity}`}
          />
        ) : null}
      </span>

      <span className="w-12 shrink-0 text-[11px] font-mono tabular-nums text-right text-[var(--text-muted)] hidden xl:inline whitespace-nowrap">
        {formatDuration(step.durationMs)}
      </span>

      <span className="w-12 shrink-0 text-[11px] font-mono tabular-nums text-right text-[var(--text-secondary)] hidden lg:inline whitespace-nowrap">
        {tok > 0 ? formatTokens(tok) : '—'}
      </span>

      <span className="w-14 shrink-0 text-[11px] font-mono tabular-nums text-right text-[var(--text-primary)] whitespace-nowrap hidden sm:inline">
        {step.usage ? formatCost(step.costUsd) : '—'}
      </span>
    </div>
  );
});
