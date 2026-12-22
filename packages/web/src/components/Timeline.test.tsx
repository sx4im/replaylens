import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { performance } from 'node:perf_hooks';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StepSummaryItem } from '../api/types.js';
import { Timeline } from './Timeline.js';

function makeSteps(count: number): StepSummaryItem[] {
  const out: StepSummaryItem[] = [];
  for (let i = 0; i < count; i += 1) {
    out.push({
      id: `step-${i}`,
      index: i,
      kind: i % 3 === 0 ? 'file_read' : i % 3 === 1 ? 'shell' : 'file_edit',
      timestamp: '2026-11-10T10:00:00.000Z',
      durationMs: 42,
      usage:
        i % 5 === 0
          ? { inputTokens: 1000, outputTokens: 120, cacheReadTokens: 0, cacheWriteTokens: 0 }
          : null,
      costUsd: i % 5 === 0 ? 0.0048 : null,
      summary: `Action #${i} on src/module-${i % 20}.ts`,
      isError: i % 50 === 49,
      exitCode: i % 50 === 49 ? 1 : 0,
    });
  }
  return out;
}

describe('Timeline virtualization (T-032)', () => {
  const origClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
  const origClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');

  afterEach(() => {
    cleanup();
    if (origClientHeight) {
      Object.defineProperty(HTMLElement.prototype, 'clientHeight', origClientHeight);
    }
    if (origClientWidth) {
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', origClientWidth);
    }
    vi.restoreAllMocks();
  });

  it('virtualizes 50,000 steps mounting < 60 DOM nodes and renders quickly', () => {
    // jsdom reports clientHeight/clientWidth = 0; simulate a 900x600 viewport.
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get: () => 600,
    });
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get: () => 900,
    });

    const steps = makeSteps(50_000);
    const onSelect = vi.fn();

    const t0 = performance.now();
    render(<Timeline steps={steps} selectedStepId="step-0" onSelectStep={onSelect} />);
    const renderMs = performance.now() - t0;

    const options = screen.getAllByRole('option');
    console.log(
      `[TIMELINE-50K] totalSteps=${steps.length} mountedRows=${options.length} initialRenderMs=${renderMs.toFixed(1)}ms`,
    );

    expect(options.length).toBeGreaterThan(5);
    expect(options.length).toBeLessThan(60);
    expect(options[1]).toHaveAttribute('aria-posinset', '2');
    expect(options[1]).toHaveAttribute('aria-setsize', '50000');
    // Allow headroom under parallel Vitest jsdom CPU contention (isolated is ~230ms)
    expect(renderMs).toBeLessThan(1_500);

    // Click row selects step
    const second = options[1];
    if (second) {
      fireEvent.click(second);
    }
    expect(onSelect).toHaveBeenCalledWith(steps[1]);
  });

  it('renders empty state when filtered steps list is empty', () => {
    render(<Timeline steps={[]} selectedStepId={null} onSelectStep={vi.fn()} />);
    expect(screen.getByText(/No steps match/i)).toBeInTheDocument();
  });

  it('opens the selected step on Enter or Space and avoids dangling active descendants', () => {
    const steps = makeSteps(3);
    const onSelect = vi.fn();
    const { rerender } = render(
      <Timeline steps={steps} selectedStepId="step-1" onSelectStep={onSelect} />,
    );
    const timeline = screen.getByRole('listbox');
    fireEvent.keyDown(timeline, { key: 'Enter' });
    fireEvent.keyDown(timeline, { key: ' ' });
    expect(onSelect).toHaveBeenCalledTimes(2);
    expect(onSelect).toHaveBeenCalledWith(steps[1]);
    rerender(<Timeline steps={steps} selectedStepId="missing" onSelectStep={onSelect} />);
    expect(timeline).not.toHaveAttribute('aria-activedescendant');
  });
});
