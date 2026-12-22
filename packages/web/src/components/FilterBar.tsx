import { FunnelSimple, MagnifyingGlass, WarningCircle, X } from '@phosphor-icons/react';
import type { RefObject } from 'react';
import type { StepKind } from '../api/types.js';
import { fileBasename } from '../utils/format.js';
import { DropdownSelect } from './DropdownSelect.js';
import { STEP_KIND_META } from './TimelineRow.js';

export interface TimelineFilterState {
  kinds: StepKind[];
  file: string;
  errorsOnly: boolean;
  findingsOnly: boolean;
  q: string;
}

export const EMPTY_FILTERS: TimelineFilterState = {
  kinds: [],
  file: '',
  errorsOnly: false,
  findingsOnly: false,
  q: '',
};

const KIND_ORDER: StepKind[] = [
  'user_message',
  'assistant_message',
  'thinking',
  'file_read',
  'file_edit',
  'file_write',
  'shell',
  'search',
  'tool_call',
  'system',
  'unknown',
];

export interface FilterBarProps {
  filters: TimelineFilterState;
  kindCounts: Record<string, number>;
  files: string[];
  totalSteps: number;
  filteredSteps: number;
  progress?: { loaded: number; filteredTotal: number };
  findingCount: number;
  searchInputRef?: RefObject<HTMLInputElement | null>;
  onChange: (next: TimelineFilterState) => void;
}

export function FilterBar({
  filters,
  kindCounts,
  files,
  totalSteps,
  filteredSteps,
  progress,
  findingCount,
  searchInputRef,
  onChange,
}: FilterBarProps) {
  const hasActiveFilter =
    filters.kinds.length > 0 ||
    filters.file.length > 0 ||
    filters.errorsOnly ||
    filters.findingsOnly ||
    filters.q.trim().length > 0;

  const toggleKind = (kind: StepKind): void => {
    const exists = filters.kinds.includes(kind);
    const kinds = exists ? filters.kinds.filter((k) => k !== kind) : [...filters.kinds, kind];
    onChange({ ...filters, kinds });
  };

  const presentKinds = KIND_ORDER.filter((k) => (kindCounts[k] ?? 0) > 0);

  return (
    <div
      role="region"
      aria-label="Timeline filters"
      className="border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-2 flex flex-col gap-2 shrink-0"
    >
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative flex items-center flex-1 min-w-[200px] max-w-sm">
          <span className="sr-only">Search timeline steps</span>
          <MagnifyingGlass
            size={14}
            className="absolute left-2.5 text-[var(--text-muted)] pointer-events-none"
            aria-hidden="true"
          />
          <input
            ref={searchInputRef}
            type="search"
            value={filters.q}
            onChange={(e) => onChange({ ...filters, q: e.target.value })}
            placeholder="Search steps, commands, output… ( / )"
            className="h-7 w-full pl-8 pr-2.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
          />
        </label>

        {files.length > 0 ? (
          <DropdownSelect
            ariaLabel="Filter by file"
            value={filters.file}
            options={[
              { value: '', label: `All files (${files.length})` },
              ...files.map((fp) => ({ value: fp, label: fileBasename(fp), title: fp })),
            ]}
            onChange={(file) => onChange({ ...filters, file })}
            triggerClassName="max-w-[200px]"
          />
        ) : null}

        <button
          type="button"
          aria-pressed={filters.errorsOnly}
          onClick={() => onChange({ ...filters, errorsOnly: !filters.errorsOnly })}
          className={`pressable h-7 px-2.5 rounded border text-xs font-mono inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
            filters.errorsOnly
              ? 'bg-[var(--sem-error-bg)] text-[var(--sem-error)] border-[var(--sem-error)]/40'
              : 'bg-[var(--bg-canvas)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]'
          }`}
        >
          <WarningCircle size={13} className="shrink-0" aria-hidden="true" />
          <span>Errors</span>
        </button>

        {findingCount > 0 || filters.findingsOnly ? (
          <button
            type="button"
            aria-pressed={filters.findingsOnly}
            onClick={() => onChange({ ...filters, findingsOnly: !filters.findingsOnly })}
            className={`pressable h-7 px-2.5 rounded border text-xs font-mono inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              filters.findingsOnly
                ? 'bg-[var(--sem-warn-bg)] text-[var(--sem-warn)] border-[var(--sem-warn)]/40'
                : 'bg-[var(--bg-canvas)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            <FunnelSimple size={13} className="shrink-0" aria-hidden="true" />
            <span>Findings ({findingCount})</span>
          </button>
        ) : null}

        <div className="ml-auto flex items-center gap-2 text-[11px] font-mono tabular-nums text-[var(--text-muted)] whitespace-nowrap">
          <span role="status">
            {progress
              ? `Loading ${progress.loaded.toLocaleString()} / ${progress.filteredTotal.toLocaleString()} steps`
              : `${filteredSteps.toLocaleString()} / ${totalSteps.toLocaleString()} steps`}
          </span>
          {hasActiveFilter ? (
            <button
              type="button"
              onClick={() => onChange(EMPTY_FILTERS)}
              className="pressable h-6 inline-flex items-center gap-1 px-2 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer whitespace-nowrap"
            >
              <X size={11} aria-hidden="true" />
              <span>Reset</span>
            </button>
          ) : null}
        </div>
      </div>

      {presentKinds.length > 0 ? (
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Filter by step kind"
        >
          {presentKinds.map((kind) => {
            const active = filters.kinds.includes(kind);
            const meta = STEP_KIND_META[kind];
            return (
              <button
                key={kind}
                type="button"
                aria-pressed={active}
                onClick={() => toggleKind(kind)}
                className={`pressable h-6 inline-flex items-center gap-1.5 px-2 rounded text-[10px] font-mono border cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]/50'
                    : 'bg-[var(--bg-canvas)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <span className="font-semibold">{meta.label}</span>
                <span className="tabular-nums">{kindCounts[kind] ?? 0}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
