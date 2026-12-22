import type {
  FileStateResponse,
  FilesOverviewResponse,
  FindingsResponse,
  SessionDetailResponse,
  SessionListItem,
  StepDetail,
  StepKind,
  StepsPageResponse,
} from './types.js';

/** Typed error returned on non-2xx API responses. */
export class ApiError extends Error {
  public readonly status: number;

  public constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export interface FetchStepsParams {
  offset?: number;
  limit?: number;
  kinds?: StepKind[];
  file?: string;
  errorsOnly?: boolean;
  findingsOnly?: boolean;
  q?: string;
}

async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!res.ok) {
    let msg = `Request failed with status ${res.status}`;
    try {
      const body = (await res.json()) as { error?: string };
      if (typeof body.error === 'string' && body.error.length > 0) {
        msg = body.error;
      }
    } catch {
      // keep status message
    }
    throw new ApiError(res.status, msg);
  }
  return (await res.json()) as T;
}

/** Local REST API client (same-origin `/api/*` only; zero external requests). */
export const apiClient = {
  async listSessions(
    signal?: AbortSignal,
    opts?: { refresh?: boolean },
  ): Promise<SessionListItem[]> {
    const url = opts?.refresh ? '/api/sessions?refresh=true' : '/api/sessions';
    const data = await fetchJson<{ sessions: SessionListItem[] }>(url, signal);
    return data.sessions;
  },

  async getSession(
    sessionId: string,
    signal?: AbortSignal,
    opts?: { refresh?: boolean },
  ): Promise<SessionDetailResponse> {
    const qs = opts?.refresh ? '?refresh=true' : '';
    return fetchJson<SessionDetailResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}${qs}`,
      signal,
    );
  },

  getSummaryExportUrl(sessionId: string): string {
    return `/api/sessions/${encodeURIComponent(sessionId)}/export/summary`;
  },

  getExportUrl(sessionId: string, redactPaths: boolean, { redactSecrets = false } = {}): string {
    const query = new URLSearchParams({ redactPaths: String(redactPaths) });
    if (redactSecrets) query.set('redactSecrets', '1');
    return `/api/sessions/${encodeURIComponent(sessionId)}/export?${query}`;
  },

  async getSteps(
    sessionId: string,
    params: FetchStepsParams = {},
    signal?: AbortSignal,
  ): Promise<StepsPageResponse> {
    const search = new URLSearchParams();
    if (params.offset !== undefined) search.set('offset', String(params.offset));
    if (params.limit !== undefined) search.set('limit', String(params.limit));
    if (params.kinds && params.kinds.length > 0) {
      search.set('kind', params.kinds.join(','));
    }
    if (params.file) search.set('file', params.file);
    if (params.errorsOnly) search.set('errorsOnly', 'true');
    if (params.findingsOnly) search.set('findingsOnly', 'true');
    if (params.q && params.q.trim().length > 0) search.set('q', params.q.trim());

    const qs = search.toString();
    const url = `/api/sessions/${encodeURIComponent(sessionId)}/steps${qs ? `?${qs}` : ''}`;
    return fetchJson<StepsPageResponse>(url, signal);
  },

  async getStepDetail(
    sessionId: string,
    stepId: string,
    signal?: AbortSignal,
  ): Promise<StepDetail> {
    const data = await fetchJson<{ step: StepDetail }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/steps/${encodeURIComponent(stepId)}`,
      signal,
    );
    return data.step;
  },

  async getFindings(sessionId: string, signal?: AbortSignal): Promise<FindingsResponse> {
    return fetchJson<FindingsResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/findings`,
      signal,
    );
  },

  async getFiles(sessionId: string, signal?: AbortSignal): Promise<FilesOverviewResponse> {
    return fetchJson<FilesOverviewResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/files`,
      signal,
    );
  },

  async getFileState(
    sessionId: string,
    filePath: string,
    stepIndex: number,
    signal?: AbortSignal,
  ): Promise<FileStateResponse> {
    const search = new URLSearchParams({
      path: filePath,
      stepIndex: String(stepIndex),
    });
    return fetchJson<FileStateResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/files/state?${search.toString()}`,
      signal,
    );
  },
};
