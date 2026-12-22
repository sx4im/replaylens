import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildRouteUrl, parseRoute } from '../router.js';
import { ApiError, apiClient } from './client.js';

describe('web API client and router', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('parses and serializes routes cleanly', () => {
    expect(parseRoute('/', '')).toEqual({ view: 'sessions' });
    expect(parseRoute('/sessions/sess-1', '?tab=diff&step=s-5&file=%2Fa.ts')).toEqual({
      view: 'session',
      sessionId: 'sess-1',
      tab: 'diff',
      stepId: 's-5',
      filePath: '/a.ts',
    });
    expect(
      buildRouteUrl({
        view: 'session',
        sessionId: 'sess-1',
        tab: 'findings',
        stepId: 's-2',
      }),
    ).toBe('/sessions/sess-1?tab=findings&step=s-2');
    expect(buildRouteUrl({ view: 'sessions' })).toBe('/');
    // Malformed percent-encoding falls back safely to sessions list
    expect(parseRoute('/sessions/%ZZ', '')).toEqual({ view: 'sessions' });
    expect(apiClient.getSummaryExportUrl('sess/1')).toBe('/api/sessions/sess%2F1/export/summary');
    expect(apiClient.getExportUrl('sess/1', true)).toBe(
      '/api/sessions/sess%2F1/export?redactPaths=true',
    );
    expect(apiClient.getExportUrl('sess/1', true, { redactSecrets: true })).toBe(
      '/api/sessions/sess%2F1/export?redactPaths=true&redactSecrets=1',
    );
    expect(apiClient.getExportUrl('sess/1', false)).toBe(
      '/api/sessions/sess%2F1/export?redactPaths=false',
    );
  });

  it('encodes filter query parameters and parses JSON responses', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(
          JSON.stringify({ total: 10, filteredTotal: 2, offset: 0, limit: 50, steps: [] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );

    const res = await apiClient.getSteps('sess/1', {
      offset: 0,
      limit: 50,
      kinds: ['shell', 'file_edit'],
      errorsOnly: true,
      q: 'vitest',
    });

    expect(res.filteredTotal).toBe(2);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/sessions/sess%2F1/steps?offset=0&limit=50&kind=shell%2Cfile_edit&errorsOnly=true&q=vitest',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('throws typed ApiError on non-2xx responses', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ error: 'Session not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await expect(apiClient.getSession('missing')).rejects.toThrow(ApiError);
  });
});
