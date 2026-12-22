import { useVirtualizer } from '@tanstack/react-virtual';
import { type RefObject, useEffect, useRef } from 'react';
import type { StepSummaryItem } from '../api/types.js';
import { TimelineRow } from './TimelineRow.js';

export const TIMELINE_ROW_HEIGHT = 40;

export interface TimelineProps {
  steps: readonly StepSummaryItem[];
  selectedStepId: string | null;
  onSelectStep: (step: StepSummaryItem) => void;
  listRef?: RefObject<HTMLDivElement | null>;
  loading?: boolean;
}

/**
 * Virtualized timeline with a sticky header aligned to {@link TimelineRow}.
 */
export function Timeline({
  steps,
  selectedStepId,
  onSelectStep,
  listRef,
  loading = false,
}: TimelineProps) {
  const localRef = useRef<HTMLDivElement | null>(null);
  const parentRef = listRef ?? localRef;

  const virtualizer = useVirtualizer({
    count: steps.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => TIMELINE_ROW_HEIGHT,
    overscan: 12,
    initialRect: { width: 900, height: 600 },
  });

  // Keep keyboard-selected or linked step scrolled into view
  useEffect(() => {
    if (!selectedStepId) return;
    const idx = steps.findIndex((s) => s.id === selectedStepId);
    if (idx >= 0) {
      virtualizer.scrollToIndex(idx, { align: 'auto' });
    }
  }, [selectedStepId, steps, virtualizer]);

  if (loading) {
    return (
      <div
        data-state="loading"
        className="flex-1 overflow-hidden divide-y divide-[var(--border-subtle)] bg-[var(--bg-canvas)]"
      >
        {Array.from({ length: 12 }).map((_, i) => (
          <div key={i} className="h-10 px-3 flex items-center gap-2.5">
            <div className="w-9 h-3 rounded bg-[var(--bg-elevated)]" />
            <div className="w-[70px] h-4 rounded bg-[var(--bg-elevated)]" />
            <div className="flex-1 h-3 rounded bg-[var(--bg-elevated)]" />
          </div>
        ))}
      </div>
    );
  }

  if (steps.length === 0) {
    return (
      <div
        data-state="empty"
        className="flex-1 flex items-center justify-center p-8 text-xs text-[var(--text-secondary)]"
      >
        No steps match the current filters.
      </div>
    );
  }

  const virtualItems = virtualizer.getVirtualItems();
  const selectionMounted = virtualItems.some((item) => steps[item.index]?.id === selectedStepId);

  return (
    <div
      data-state="ready"
      className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[var(--bg-canvas)]"
    >
      {/* Aligned column header matching TimelineRow exact widths */}
      <div
        aria-hidden="true"
        className="h-7 px-3 flex items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[10px] font-mono uppercase tracking-wider text-[var(--text-muted)] shrink-0 select-none"
      >
        <span className="w-10 shrink-0 text-right">#</span>
        <span className="w-[64px] shrink-0 text-center">Kind</span>
        <span className="flex-1 min-w-0">Action</span>
        <span className="w-10 sm:w-20 shrink-0 text-right">Status</span>
        <span className="w-12 shrink-0 text-right hidden xl:inline">Time</span>
        <span className="w-12 shrink-0 text-right hidden lg:inline">Tokens</span>
        <span className="w-14 shrink-0 text-right hidden sm:inline">Cost</span>
      </div>

      <div
        ref={parentRef}
        role="listbox"
        aria-label="Session timeline"
        aria-activedescendant={selectionMounted ? `timeline-opt-${selectedStepId}` : undefined}
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.metaKey || event.altKey || event.ctrlKey) return;
          if (event.key !== 'Enter' && event.key !== ' ') return;
          const selected = steps.find((step) => step.id === selectedStepId);
          if (selected) {
            event.preventDefault();
            onSelectStep(selected);
          }
        }}
        className="flex-1 overflow-y-auto overflow-x-hidden bg-[var(--bg-canvas)] focus-visible:-outline-offset-2"
      >
        <div
          style={{
            height: `${virtualizer.getTotalSize()}px`,
            width: '100%',
            position: 'relative',
          }}
        >
          {virtualItems.map((vItem) => {
            const step = steps[vItem.index];
            if (!step) return null;
            return (
              <div
                key={step.id}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  height: `${vItem.size}px`,
                  transform: `translateY(${vItem.start}px)`,
                }}
              >
                <TimelineRow
                  step={step}
                  position={vItem.index + 1}
                  setSize={steps.length}
                  selected={step.id === selectedStepId}
                  onSelect={onSelectStep}
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
