import { describe, expect, it } from 'vitest';
import type { StepSummaryItem } from '../api/types.js';
import { EMPTY_FILTERS } from '../components/FilterBar.js';
import { buildRouteUrl, parseRoute } from '../router.js';
import { createInitialInspectorState, inspectorReducer } from './inspector-machine.js';

function step(id: string, index: number): StepSummaryItem {
  return {
    id,
    index,
    kind: 'file_read',
    timestamp: null,
    durationMs: 10,
    usage: null,
    costUsd: null,
    summary: `Step ${index}`,
    isError: false,
  };
}

describe('inspectorReducer state machine', () => {
  it('keeps a linked selection, its URL and its detail in sync as filters change', () => {
    let state = createInitialInspectorState(parseRoute('/sessions/a', '?step=one'));
    const one = step('one', 0);
    const two = step('two', 1);
    state = inspectorReducer(state, { type: 'STEPS_LOADED', items: [one, two], total: 2 });
    state = inspectorReducer(state, { type: 'STEP_DETAIL_LOADED', detail: { ...one, raw: {} } });
    state = inspectorReducer(state, { type: 'STEPS_LOADED', items: [two], total: 2 });
    expect(buildRouteUrl(state.route)).toBe('/sessions/a?step=two');
    expect(state.stepDetail).toEqual({ status: 'loading' });
    state = inspectorReducer(state, { type: 'STEP_DETAIL_LOADED', detail: { ...one, raw: {} } });
    expect(state.stepDetail.status).toBe('loading');
    state = inspectorReducer(state, { type: 'STEPS_LOADED', items: [], total: 2 });
    expect(buildRouteUrl(state.route)).toBe('/sessions/a');
    expect(state.mobileDetailOpen).toBe(false);
  });

  it('ignores an empty step query and opens a real deep link on narrow screens', () => {
    const state = createInitialInspectorState(parseRoute('/sessions/a', '?step='));
    const loaded = inspectorReducer(state, {
      type: 'STEPS_LOADED',
      items: [step('a', 0)],
      total: 1,
    });
    expect(loaded.selectedStepId).toBe('a');
    expect(loaded.mobileDetailOpen).toBe(false);
    const linked = inspectorReducer(loaded, {
      type: 'ROUTE_CHANGED',
      route: parseRoute('/sessions/b', '?step=b'),
    });
    expect(linked.mobileDetailOpen).toBe(true);
    expect(linked.stepDetail.status).toBe('loading');
  });

  it('retains rows through refresh and ignores timeline shortcuts outside the timeline', () => {
    let state = createInitialInspectorState(parseRoute('/sessions/a', '?tab=diff'));
    state = inspectorReducer(state, { type: 'STEPS_LOADED', items: [step('a', 0)], total: 1 });
    expect(inspectorReducer(state, { type: 'SELECT_STEP', stepId: 'b' })).toBe(state);
    state = inspectorReducer(state, { type: 'RETRY_SESSION' });
    state = inspectorReducer(state, { type: 'STEPS_LOAD' });
    expect(state.steps).toMatchObject({ status: 'loading', previous: { total: 1 } });
  });

  it('preserves pinnedStepId across async STEPS_LOADED during atomic JUMP_TO_STEP', () => {
    let state = createInitialInspectorState({
      view: 'session',
      sessionId: 'sess-1',
      tab: 'findings',
    });

    // Apply restrictive filter first
    state = inspectorReducer(state, {
      type: 'SET_FILTERS',
      filters: { ...EMPTY_FILTERS, errorsOnly: true, q: 'err' },
    });

    // Atomic jump from Findings -> Timeline step #3
    state = inspectorReducer(state, { type: 'JUMP_TO_STEP', stepId: 'step-3' });
    expect(state.route).toEqual({
      view: 'session',
      sessionId: 'sess-1',
      tab: 'timeline',
      stepId: 'step-3',
    });
    expect(state.filters).toEqual(EMPTY_FILTERS);
    expect(state.debouncedQuery).toBe('');
    expect(state.selectedStepId).toBe('step-3');
    expect(state.pinnedStepId).toBe('step-3');

    // Stale filtered response arrives without step-3 -> pinnedStepId MUST NOT be clobbered!
    state = inspectorReducer(state, {
      type: 'STEPS_LOADED',
      items: [step('step-0', 0)],
      total: 1,
    });
    expect(state.selectedStepId).toBe('step-3');
    expect(state.pinnedStepId).toBe('step-3');

    // Unfiltered response arrives containing step-3 -> locks selection and clears pin
    state = inspectorReducer(state, {
      type: 'STEPS_LOADED',
      items: [step('step-0', 0), step('step-3', 3)],
      total: 2,
    });
    expect(state.selectedStepId).toBe('step-3');
    expect(state.pinnedStepId).toBeNull();
  });

  it('carries filePath and stepIndex on OPEN_IN_DIFF and handles retry nonces cleanly', () => {
    let state = createInitialInspectorState({
      view: 'session',
      sessionId: 'sess-1',
      tab: 'timeline',
    });

    state = inspectorReducer(state, {
      type: 'OPEN_IN_DIFF',
      filePath: '/repo/src/discount.ts',
      stepIndex: 6,
    });
    expect(state.route).toEqual({
      view: 'session',
      sessionId: 'sess-1',
      tab: 'diff',
      filePath: '/repo/src/discount.ts',
      stepIndex: 6,
    });

    state = inspectorReducer(state, { type: 'STEP_DETAIL_ERROR', message: 'timeout' });
    expect(state.stepDetail.status).toBe('error');

    state = inspectorReducer(state, { type: 'RETRY_STEP_DETAIL' });
    expect(state.stepDetail.status).toBe('loading');
    expect(state.stepDetailNonce).toBe(1);

    state = inspectorReducer(state, { type: 'TOGGLE_SHORTCUTS' });
    expect(state.shortcutsOpen).toBe(true);
    state = inspectorReducer(state, { type: 'SET_SHORTCUTS_OPEN', open: false });
    expect(state.shortcutsOpen).toBe(false);
  });

  it('syncs route.stepId on SELECT_STEP, preserves allStepIndices across filters, and clears stale stepDetail on 0 matches', () => {
    let state = createInitialInspectorState({
      view: 'session',
      sessionId: 'sess-1',
      tab: 'timeline',
    });

    state = inspectorReducer(state, {
      type: 'STEPS_LOADED',
      items: [step('step-0', 0), step('step-5', 5)],
      total: 2,
    });
    expect(state.allStepIndices).toEqual({ 'step-0': 0, 'step-5': 5 });

    state = inspectorReducer(state, { type: 'SELECT_STEP', stepId: 'step-5' });
    expect(state.route).toEqual({
      view: 'session',
      sessionId: 'sess-1',
      tab: 'timeline',
      stepId: 'step-5',
    });

    state = inspectorReducer(state, {
      type: 'STEP_DETAIL_LOADED',
      detail: {
        ...step('step-5', 5),
        raw: {},
      },
    });
    expect(state.stepDetail.status).toBe('ready');

    // Empty filtered result clears stale stepDetail while preserving allStepIndices
    state = inspectorReducer(state, { type: 'STEPS_LOADED', items: [], total: 2 });
    expect(state.selectedStepId).toBeNull();
    expect(state.stepDetail.status).toBe('idle');
    expect(state.allStepIndices).toEqual({ 'step-0': 0, 'step-5': 5 });
  });
});
