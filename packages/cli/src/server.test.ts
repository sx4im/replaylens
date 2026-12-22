import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CORE_VERSION, registerAdapter, type SessionRef, type Step } from '@replaylens/core';
import { afterEach, describe, expect, it } from 'vitest';
import { createReplayLensServer, type RunningReplayLensServer } from './server.js';
import { SessionStore } from './session-store.js';

const fixturesDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../core/src/adapters/claude-code/fixtures',
);

interface RawHttpResponse {
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: string;
}

function rawRequest(
  port: number,
  reqPath: string,
  headers: Record<string, string> = {},
): Promise<RawHttpResponse> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: reqPath,
        method: 'GET',
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

describe('ReplayLens local server and REST API', () => {
  const servers: RunningReplayLensServer[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const s of servers.splice(0)) {
      await s.close();
    }
    for (const d of tempDirs.splice(0)) {
      await rm(d, { recursive: true, force: true });
    }
  });

  async function startFixtureServer(webDistDir?: string): Promise<RunningReplayLensServer> {
    const srv = await createReplayLensServer({
      port: 0,
      dir: fixturesDir,
      webDistDir,
    });
    servers.push(srv);
    return srv;
  }

  it('retries a failed pricing read after the file is corrected without restarting the server', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-pricing-'));
    tempDirs.push(dir);
    const pricingPath = path.join(dir, 'prices.json');
    await writeFile(pricingPath, '{');
    const store = new SessionStore({ dir: fixturesDir, pricingPath });
    await expect(store.getSessionSummary('small-session')).rejects.toThrow('Invalid pricing JSON');
    await writeFile(pricingPath, '{"currency":"USD","models":{}}');
    expect(await store.getSessionSummary('small-session', { refresh: true })).not.toBeNull();
  });

  it('keeps identifiers and local error details out of failed summary downloads', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-summary-errors-'));
    tempDirs.push(dir);
    const pricingPath = path.join(dir, 'private-prices.json');
    await writeFile(pricingPath, 'private-pricing-data');
    const srv = await createReplayLensServer({ port: 0, dir: fixturesDir, pricingPath });
    servers.push(srv);
    const missing = await rawRequest(srv.port, '/api/sessions/private-id/export/summary');
    expect(missing.statusCode).toBe(404);
    expect(JSON.parse(missing.body)).toEqual({ error: 'Session not found' });
    const failed = await rawRequest(srv.port, '/api/sessions/small-session/export/summary');
    expect(failed.statusCode).toBe(500);
    expect(JSON.parse(failed.body)).toEqual({ error: 'Could not generate the session summary' });
    expect(failed.headers['content-disposition']).toBeUndefined();
    const replay = await rawRequest(srv.port, '/api/sessions/small-session/export');
    expect(replay.body).toContain('Invalid pricing JSON');
  });

  it('binds strictly to 127.0.0.1 and rejects non-local Host or mismatched Origin headers (DNS-rebinding defense)', async () => {
    const srv = await startFixtureServer();
    expect(srv.host).toBe('127.0.0.1');
    expect(srv.port).toBeGreaterThan(0);

    // Valid Host passes
    const ok = await rawRequest(srv.port, '/api/health', {
      Host: `127.0.0.1:${srv.port}`,
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.headers['x-content-type-options']).toBe('nosniff');
    expect(ok.headers['x-frame-options']).toBe('DENY');
    expect(ok.headers['content-security-policy']).toContain("default-src 'self'");
    expect(JSON.parse(ok.body)).toEqual({ ok: true, version: CORE_VERSION });

    // Localhost Host passes
    const okLocal = await rawRequest(srv.port, '/api/health', {
      Host: `localhost:${srv.port}`,
    });
    expect(okLocal.statusCode).toBe(200);

    // Same-port local Origin passes
    const okOrigin = await rawRequest(srv.port, '/api/health', {
      Host: `127.0.0.1:${srv.port}`,
      Origin: `http://127.0.0.1:${srv.port}`,
    });
    expect(okOrigin.statusCode).toBe(200);

    // Foreign Host rejected with 403
    const badHost = await rawRequest(srv.port, '/api/health', {
      Host: 'evil.attacker.com',
    });
    expect(badHost.statusCode).toBe(403);

    // Foreign Origin rejected with 403
    const badOrigin = await rawRequest(srv.port, '/api/sessions', {
      Host: `127.0.0.1:${srv.port}`,
      Origin: 'https://evil.attacker.com',
    });
    expect(badOrigin.statusCode).toBe(403);

    // Wrong-port local Origin rejected with 403
    const wrongPortOrigin = await rawRequest(srv.port, '/api/sessions', {
      Host: `127.0.0.1:${srv.port}`,
      Origin: 'http://127.0.0.1:9999',
    });
    expect(wrongPortOrigin.statusCode).toBe(403);

    // Vite dev port 5173 rejected when REPLAYLENS_DEV is unset
    const prevDev = process.env['REPLAYLENS_DEV'];
    delete process.env['REPLAYLENS_DEV'];
    try {
      const devOrigin = await rawRequest(srv.port, '/api/sessions', {
        Host: `127.0.0.1:${srv.port}`,
        Origin: 'http://127.0.0.1:5173',
      });
      expect(devOrigin.statusCode).toBe(403);
    } finally {
      if (prevDev !== undefined) {
        process.env['REPLAYLENS_DEV'] = prevDev;
      }
    }
  });

  it('lists sessions, summarizes a session, paginates/filters steps, exports HTML, and handles bad encodings cleanly', async () => {
    const tmpWeb = await mkdtemp(path.join(os.tmpdir(), 'replaylens-webdist-'));
    tempDirs.push(tmpWeb);
    await writeFile(
      path.join(tmpWeb, 'index.html'),
      '<!doctype html><html><body>SPA</body></html>',
    );

    const srv = await startFixtureServer(tmpWeb);

    const listRes = await rawRequest(srv.port, '/api/sessions');
    expect(listRes.statusCode).toBe(200);
    const listData = JSON.parse(listRes.body) as {
      sessions: Array<{ id: string; totals: { steps: number } }>;
    };
    expect(listData.sessions.length).toBeGreaterThanOrEqual(3);
    const small = listData.sessions.find((s) => s.id === 'small-session');
    expect(small?.totals.steps).toBe(8);

    // Refresh flag supported cleanly
    const refreshRes = await rawRequest(srv.port, '/api/sessions?refresh=true');
    expect(refreshRes.statusCode).toBe(200);

    // Session summary
    const detailRes = await rawRequest(srv.port, '/api/sessions/small-session');
    expect(detailRes.statusCode).toBe(200);
    const detail = JSON.parse(detailRes.body) as {
      session: { id: string; title?: string; totals: { steps: number } };
      files: string[];
    };
    expect(detail.session.title).toBe('Fix greeting helper');
    expect(detail.files).toContain('/workspace/demo-app/src/greet.ts');

    // Paginated steps
    const pageRes = await rawRequest(
      srv.port,
      '/api/sessions/small-session/steps?offset=1&limit=3',
    );
    expect(pageRes.statusCode).toBe(200);
    const page = JSON.parse(pageRes.body) as {
      total: number;
      filteredTotal: number;
      offset: number;
      limit: number;
      steps: Array<{ id: string; index: number; kind: string; raw?: unknown }>;
    };
    expect(page.total).toBe(8);
    expect(page.filteredTotal).toBe(8);
    expect(page.steps).toHaveLength(3);
    expect(page.steps[0]?.index).toBe(1);
    expect(page.steps[0]?.raw).toBeUndefined();

    // Filtered steps (errorsOnly + kind + q)
    const errRes = await rawRequest(
      srv.port,
      '/api/sessions/small-session/steps?errorsOnly=true&kind=shell',
    );
    const errData = JSON.parse(errRes.body) as { steps: Array<{ id: string; exitCode: number }> };
    expect(errData.steps).toHaveLength(1);
    expect(errData.steps[0]?.exitCode).toBe(1);

    const searchRes = await rawRequest(srv.port, '/api/sessions/small-session/steps?q=greet.test');
    const searchData = JSON.parse(searchRes.body) as { steps: Array<{ kind: string }> };
    expect(searchData.steps.length).toBeGreaterThanOrEqual(1);

    // Full step detail with on-demand hydrated raw
    const targetStepId = errData.steps[0]?.id ?? '';
    const stepRes = await rawRequest(
      srv.port,
      `/api/sessions/small-session/steps/${encodeURIComponent(targetStepId)}`,
    );
    expect(stepRes.statusCode).toBe(200);
    const stepDetail = JSON.parse(stepRes.body) as {
      step: { id: string; command: string; output: string; raw: unknown };
    };
    expect(stepDetail.step.command).toBe('pnpm test');
    expect(stepDetail.step.output).toContain('Exit code 1');
    expect(stepDetail.step.raw).toBeDefined();

    // Summary uses a distinct URL so it cannot silently fall back to a replay.
    const summaryDownload = await rawRequest(
      srv.port,
      '/api/sessions/small-session/export/summary?redactPaths=false',
    );
    expect(summaryDownload.statusCode).toBe(200);
    expect(summaryDownload.headers['content-disposition']).toBe(
      'attachment; filename="replaylens-summary.html"',
    );
    expect(summaryDownload.headers['cache-control']).toBe('no-store');
    expect(summaryDownload.body).toContain('Session summary');
    expect(summaryDownload.body).not.toMatch(
      /small-session|demo-app|pnpm test|greet\.test|<script/,
    );
    // HTML export endpoint (default redacted + full)
    const exportRedacted = await rawRequest(srv.port, '/api/sessions/small-session/export');
    expect(exportRedacted.statusCode).toBe(200);
    expect(exportRedacted.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(exportRedacted.headers['content-disposition']).toContain('small-session-replay.html');
    expect(exportRedacted.body).toContain('\\u003cPROJECT\\u003e');
    expect(exportRedacted.body).not.toContain('/workspace/demo-app');

    const exportFull = await rawRequest(
      srv.port,
      '/api/sessions/small-session/export?redactPaths=false',
    );
    expect(exportFull.statusCode).toBe(200);
    expect(exportFull.body).toContain('/workspace/demo-app');

    // Malformed percent-encoding returns 400 (never 500)
    expect((await rawRequest(srv.port, '/api/sessions/%ZZ')).statusCode).toBe(400);
    expect((await rawRequest(srv.port, '/api/sessions/small-session/steps/%ZZ')).statusCode).toBe(
      400,
    );

    // Missing static assets return 404 (not index.html)
    const missingJs = await rawRequest(srv.port, '/assets/missing.js');
    expect(missingJs.statusCode).toBe(404);
    // SPA routes still return index.html
    const spaRoute = await rawRequest(srv.port, '/sessions/small-session');
    expect(spaRoute.statusCode).toBe(200);
    expect(spaRoute.body).toContain('SPA');

    // 404s
    expect((await rawRequest(srv.port, '/api/sessions/nonexistent')).statusCode).toBe(404);
    expect((await rawRequest(srv.port, '/api/sessions/small-session/steps/nope')).statusCode).toBe(
      404,
    );

    // Diff scrubber endpoints
    const filesRes = await rawRequest(srv.port, '/api/sessions/small-session/files');
    expect(filesRes.statusCode).toBe(200);
    const filesData = JSON.parse(filesRes.body) as {
      files: string[];
      mutations: Array<{ stepIndex: number; filePath: string }>;
    };
    expect(filesData.files).toContain('/workspace/demo-app/src/greet.ts');
    expect(filesData.mutations.length).toBeGreaterThanOrEqual(2);

    const stateRes = await rawRequest(
      srv.port,
      `/api/sessions/small-session/files/state?stepIndex=3&path=${encodeURIComponent('/workspace/demo-app/src/greet.ts')}`,
    );
    expect(stateRes.statusCode).toBe(200);
    const stateData = JSON.parse(stateRes.body) as {
      status: string;
      partial: boolean;
      diffVsPrevious: { additions: number; deletions: number };
    };
    expect(stateData.status).toBe('modified');
    expect(stateData.partial).toBe(false);
    expect(stateData.diffVsPrevious.additions).toBe(1);

    // Waste detector findings endpoint
    const findingsRes = await rawRequest(srv.port, '/api/sessions/medium-session/findings');
    expect(findingsRes.statusCode).toBe(200);
    const findingsData = JSON.parse(findingsRes.body) as {
      findings: Array<{ id: string; detectorId: string; stepIds: string[] }>;
      summary: { totalFindings: number };
    };
    expect(findingsData.summary.totalFindings).toBe(findingsData.findings.length);
    if (findingsData.findings.length > 0) {
      const flaggedStepsRes = await rawRequest(
        srv.port,
        '/api/sessions/medium-session/steps?findingsOnly=true',
      );
      const flaggedSteps = JSON.parse(flaggedStepsRes.body) as {
        steps: Array<{ findingSeverity?: string }>;
      };
      expect(flaggedSteps.steps.length).toBeGreaterThan(0);
      expect(flaggedSteps.steps.every((s) => s.findingSeverity !== undefined)).toBe(true);
    }
  });

  it('searches literal case-insensitive text and paginates filtered results with accurate totals', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-search-'));
    tempDirs.push(dir);
    const long = 'X'.repeat(1100);
    const messages = ['Café [a.*] ' + long, 'Café ab', 'CAFÉ [A.*]', 'café [a.*]'];
    const records = messages.map((content, index) =>
      JSON.stringify({ type: 'user', uuid: 'm' + index, message: { role: 'user', content } }),
    );
    await writeFile(path.join(dir, 'search.jsonl'), records.join('\n'));
    const store = new SessionStore({ dir });
    const page = await store.querySteps('search', { q: ' café [a.*] ', offset: 1, limit: 1 });
    expect(page).toMatchObject({
      total: 4,
      filteredTotal: 3,
      offset: 1,
      limit: 1,
      steps: [{ index: 2 }],
    });
    expect((await store.querySteps('search', { q: long.toLowerCase() }))?.filteredTotal).toBe(1);
    expect((await store.querySteps('search', { q: '[', offset: 5 }))?.steps).toEqual([]);
  });

  it('masks credentials only when requested and preserves the original for a later full download', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-http-masking-'));
    tempDirs.push(dir);
    const token = 'ghp_' + 'a'.repeat(36);
    const log = { type: 'user', cwd: '/demo/project', message: { role: 'user', content: token } };
    await writeFile(path.join(dir, 'demo.jsonl'), JSON.stringify(log));
    const srv = await createReplayLensServer({ dir, port: 0 });
    servers.push(srv);
    const route = '/api/sessions/demo/export';
    const initial = await rawRequest(srv.port, route);
    expect(initial.body).toContain(token);
    expect(initial.body).not.toContain(log.cwd);
    const masked = await rawRequest(srv.port, route + '?redactPaths=true&redactSecrets=1');
    expect(masked.statusCode).toBe(200);
    expect(masked.body).not.toContain(token);
    expect(masked.body).not.toContain(log.cwd);
    expect(masked.body).toContain('REDACTED_SECRET');
    const full = await rawRequest(srv.port, route + '?redactPaths=false');
    expect(full.body).toContain(token);
    expect(full.body).toContain(log.cwd);
  });

  it('hydrates first-line BOMs and retains unknown and malformed data in downloads', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'replaylens-http-raw-'));
    tempDirs.push(dir);
    const future = { type: 'future', uuid: 'first', data: 'preserve-unrecognized-field' };
    const malformed = 'malformed-line-with-tail-that-would-be-lost';
    await writeFile(
      path.join(dir, 'raw.jsonl'),
      '\uFEFF' + JSON.stringify(future) + '\n' + malformed,
    );
    const store = new SessionStore({ dir });
    expect((await store.getStepDetail('raw', 'first'))?.raw).toEqual(future);
    const downloaded = await store.exportSessionHtml('raw');
    expect(downloaded?.html).toContain(future.data);
    expect(downloaded?.html).toContain(malformed);
    expect(
      (await store.getSessionStepsInternal('raw'))?.steps.every((s) => s.raw === undefined),
    ).toBe(true);
  });

  it('shares concurrent discoveries and prevents a superseded scan replacing a refreshed cache', async () => {
    const adapter = 'cache-test';
    let scans = 0;
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    registerAdapter({
      id: adapter,
      name: 'Cache test',
      async *discover(options): AsyncGenerator<SessionRef> {
        if (options?.dir !== 'cache-test') return;
        const generation = ++scans;
        if (generation === 1) await pending;
        const id = String(generation);
        yield {
          id,
          adapter,
          sourcePath: 'session-' + id,
          projectName: 'demo',
          projectPath: 'demo',
          fileSizeBytes: 0,
          mtimeMs: 0,
        };
      },
      async *stream(): AsyncGenerator<Step> {
        yield* [];
      },
    });
    const store = new SessionStore({ adapter, dir: 'cache-test' });
    const first = store.listSessions();
    const shared = store.listSessions();
    try {
      expect(scans).toBe(1);
      expect((await store.listSessions({ refresh: true }))[0]?.id).toBe('2');
    } finally {
      release();
      await Promise.all([first, shared]);
    }
    expect((await store.listSessions())[0]?.id).toBe('2');
    store.invalidate();
    expect((await store.listSessions())[0]?.id).toBe('3');
  });

  it('caps detail cache with LRU eviction and deduplicates concurrent session loads', async () => {
    const store = new SessionStore({ dir: fixturesDir, maxCachedDetails: 2 });
    const [a, b] = await Promise.all([
      store.getSessionSummary('small-session'),
      store.getSessionSummary('small-session'),
    ]);
    expect(a?.session.id).toBe('small-session');
    expect(b?.session.totals.steps).toBe(a?.session.totals.steps);
    expect(store.getCachedDetailCount()).toBe(1);

    await store.getSessionSummary('medium-session');
    expect(store.getCachedDetailCount()).toBe(2);

    await store.getSessionSummary('malformed-session');
    expect(store.getCachedDetailCount()).toBe(2);
  });
});
