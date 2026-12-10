export type InspectorTab = 'timeline' | 'diff' | 'findings';

export type AppRoute =
  | { view: 'sessions' }
  | {
      view: 'session';
      sessionId: string;
      tab: InspectorTab;
      stepId?: string;
      filePath?: string;
      stepIndex?: number;
    };

/**
 * Parses `window.location.pathname` and `window.location.search` into a typed {@link AppRoute}.
 */
export function parseRoute(pathname: string, search: string): AppRoute {
  const match = /^\/sessions\/([^/]+)\/?$/.exec(pathname);
  if (match?.[1] !== undefined) {
    let sessionId: string;
    try {
      sessionId = decodeURIComponent(match[1]);
    } catch {
      return { view: 'sessions' };
    }
    const params = new URLSearchParams(search);
    const rawTab = params.get('tab');
    const tab: InspectorTab = rawTab === 'diff' || rawTab === 'findings' ? rawTab : 'timeline';
    const rawStepIndex = params.get('stepIndex');
    const parsedStepIndex =
      rawStepIndex !== null && /^\d+$/.test(rawStepIndex)
        ? Number.parseInt(rawStepIndex, 10)
        : undefined;
    return {
      view: 'session',
      sessionId,
      tab,
      stepId: params.get('step') ?? undefined,
      filePath: params.get('file') ?? undefined,
      stepIndex: parsedStepIndex,
    };
  }
  return { view: 'sessions' };
}

/**
 * Serializes an {@link AppRoute} into a clean relative browser URL.
 */
export function buildRouteUrl(route: AppRoute): string {
  if (route.view === 'sessions') {
    return '/';
  }
  const params = new URLSearchParams();
  if (route.tab !== 'timeline') {
    params.set('tab', route.tab);
  }
  if (route.stepId) {
    params.set('step', route.stepId);
  }
  if (route.filePath) {
    params.set('file', route.filePath);
  }
  if (route.stepIndex !== undefined && Number.isInteger(route.stepIndex) && route.stepIndex >= 0) {
    params.set('stepIndex', String(route.stepIndex));
  }
  const qs = params.toString();
  return `/sessions/${encodeURIComponent(route.sessionId)}${qs ? `?${qs}` : ''}`;
}
