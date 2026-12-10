/**
 * Discriminated-union async lifecycle state shared across ReplayLens web views.
 * Makes impossible states (such as simultaneous error and fresh ready data) unrepresentable.
 */
export type AsyncState<T> =
  | { readonly status: 'idle' }
  | { readonly status: 'loading'; readonly previous?: T }
  | { readonly status: 'ready'; readonly data: T }
  | { readonly status: 'error'; readonly message: string; readonly previous?: T };

export function asyncIdle<T>(): AsyncState<T> {
  return { status: 'idle' };
}

export function asyncLoading<T>(previous?: T): AsyncState<T> {
  return previous !== undefined ? { status: 'loading', previous } : { status: 'loading' };
}

export function asyncReady<T>(data: T): AsyncState<T> {
  return { status: 'ready', data };
}

export function asyncError<T>(message: string, previous?: T): AsyncState<T> {
  return previous !== undefined
    ? { status: 'error', message, previous }
    : { status: 'error', message };
}

/** Extracts current or previous data if available without throwing. */
export function asyncData<T>(state: AsyncState<T>): T | null {
  if (state.status === 'ready') return state.data;
  if (state.status === 'loading' || state.status === 'error') {
    return state.previous ?? null;
  }
  return null;
}

/** Normalizes legacy `{ data, loading, error }` props into an {@link AsyncState}. */
export function toAsyncState<T>(legacy: {
  data: T | null;
  loading: boolean;
  error: string | null;
}): AsyncState<T> {
  if (legacy.loading) return asyncLoading(legacy.data ?? undefined);
  if (legacy.error !== null) return asyncError(legacy.error, legacy.data ?? undefined);
  if (legacy.data !== null) return asyncReady(legacy.data);
  return asyncIdle();
}
