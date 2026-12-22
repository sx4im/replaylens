import { readFile, stat } from 'node:fs/promises';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { CORE_VERSION, type StepKind } from '@replaylens/core';
import { isJsonPath } from './opencode-import.js';
import { applySecurityHeaders, isAllowedHostHeader, isAllowedOriginHeader } from './security.js';
import { SessionStore, type SessionStoreOptions } from './session-store.js';

/** Configuration for {@link createReplayLensServer}. */
export interface ReplayLensServerOptions extends SessionStoreOptions {
  /** Port to bind on 127.0.0.1 (0 picks an ephemeral free port). */
  port: number;
  /** Optional directory containing the built static web UI bundle. */
  webDistDir?: string;
}

/** Running local HTTP server handle. */
export interface RunningReplayLensServer {
  readonly host: '127.0.0.1';
  readonly port: number;
  readonly url: string;
  readonly server: http.Server;
  close(): Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

const STATIC_ASSET_EXTENSIONS = new Set<string>([
  '.js',
  '.mjs',
  '.css',
  '.json',
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.ico',
  '.woff',
  '.woff2',
  '.map',
]);

const VALID_STEP_KINDS = new Set<StepKind>([
  'user_message',
  'assistant_message',
  'thinking',
  'file_read',
  'file_edit',
  'file_write',
  'shell',
  'tool_call',
  'search',
  'system',
  'unknown',
]);

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function sendText(res: ServerResponse, statusCode: number, text: string): void {
  res.writeHead(statusCode, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(text);
}

function safeDecodeParam(raw: string): string | null {
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

async function serveStaticFile(
  res: ServerResponse,
  webDistDir: string,
  pathname: string,
): Promise<boolean> {
  const decodedPath = safeDecodeParam(pathname);
  if (decodedPath === null) {
    sendText(res, 400, 'Bad Request');
    return true;
  }

  const normalizedRoot = path.resolve(webDistDir);
  const relPath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^\/+/, '');
  const candidate = path.resolve(normalizedRoot, relPath);

  // Prevent path traversal outside webDistDir
  if (!candidate.startsWith(`${normalizedRoot}${path.sep}`) && candidate !== normalizedRoot) {
    sendText(res, 403, 'Forbidden');
    return true;
  }

  let target = candidate;
  try {
    const info = await stat(target);
    if (info.isDirectory()) {
      target = path.join(target, 'index.html');
    }
  } catch {
    // Missing asset files should return 404 instead of silently serving index.html
    const reqExt = path.extname(relPath).toLowerCase();
    if (STATIC_ASSET_EXTENSIONS.has(reqExt)) {
      return false;
    }
    // SPA client-side route fallback to index.html
    target = path.join(normalizedRoot, 'index.html');
  }

  try {
    const data = await readFile(target);
    const ext = path.extname(target).toLowerCase();
    const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
    const cacheControl = ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable';
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': data.byteLength,
      'Cache-Control': cacheControl,
    });
    res.end(data);
    return true;
  } catch {
    return false;
  }
}

function parseIntParam(raw: string | null, fallback: number): number {
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Creates and starts the local-only ReplayLens HTTP server bound strictly to `127.0.0.1`.
 */
export async function createReplayLensServer(
  options: ReplayLensServerOptions,
): Promise<RunningReplayLensServer> {
  const store = new SessionStore({
    dir: options.dir,
    filePath: options.filePath,
    adapter: options.adapter,
    pricingPath: options.pricingPath,
    includeSidechains: options.includeSidechains,
    maxCachedDetails: options.maxCachedDetails,
  });

  // Reject invalid imports before binding a port or opening a browser.
  if (isJsonPath(options.filePath)) {
    if ((await store.listSessions()).length === 0)
      throw new Error('OpenCode session export not found.');
  } else if (options.adapter === 'opencode') {
    throw new Error('Provide an OpenCode session export with a .json extension.');
  }

  let boundPort = options.port;

  const handler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    applySecurityHeaders(res);

    if (!isAllowedHostHeader(req.headers.host, boundPort)) {
      sendJson(res, 403, { error: 'Forbidden: non-local Host header rejected' });
      return;
    }

    const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
    if (!isAllowedOriginHeader(originHeader, boundPort)) {
      sendJson(res, 403, { error: 'Forbidden: cross-origin request rejected' });
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { error: 'Method Not Allowed' });
      return;
    }

    let url: URL;
    try {
      url = new URL(req.url ?? '/', `http://127.0.0.1:${boundPort}`);
    } catch {
      sendJson(res, 400, { error: 'Invalid request URL' });
      return;
    }
    const pathname = url.pathname;
    const refresh = url.searchParams.get('refresh') === 'true';
    const exportMatch = /^\/api\/sessions\/([^/]+)\/export(\/summary)?$/.exec(pathname);
    const summaryOnly = exportMatch?.[2] === '/summary';

    try {
      if (pathname === '/api/health') {
        sendJson(res, 200, { ok: true, version: CORE_VERSION });
        return;
      }

      if (pathname === '/api/sessions') {
        const sessions = await store.listSessions({ refresh });
        sendJson(res, 200, { sessions });
        return;
      }

      const sessionMatch = /^\/api\/sessions\/([^/]+)$/.exec(pathname);
      if (sessionMatch?.[1] !== undefined) {
        const sessionId = safeDecodeParam(sessionMatch[1]);
        if (sessionId === null) {
          sendJson(res, 400, { error: 'Invalid URL encoding in session ID' });
          return;
        }
        const summary = await store.getSessionSummary(sessionId, { refresh });
        if (!summary) {
          sendJson(res, 404, { error: `Session not found: ${sessionId}` });
          return;
        }
        sendJson(res, 200, summary);
        return;
      }

      if (exportMatch?.[1] !== undefined) {
        const sessionId = safeDecodeParam(exportMatch[1]);
        if (sessionId === null) {
          sendJson(res, 400, { error: 'Invalid URL encoding in session ID' });
          return;
        }
        const redactPaths = url.searchParams.get('redactPaths') !== 'false';
        const secretFlag = url.searchParams.get('redactSecrets');
        const redactSecrets = secretFlag === '1' || secretFlag === 'true';
        const exported = summaryOnly
          ? await store.exportSummaryHtml(sessionId)
          : await store.exportSessionHtml(sessionId, { redactPaths, redactSecrets });
        if (!exported) {
          sendJson(res, 404, {
            error: summaryOnly ? 'Session not found' : `Session not found: ${sessionId}`,
          });
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Length': exported.byteLength,
          'Content-Disposition': `attachment; filename="${exported.filename}"`,
          'Cache-Control': 'no-store',
        });
        res.end(exported.html);
        return;
      }

      const stepsListMatch = /^\/api\/sessions\/([^/]+)\/steps$/.exec(pathname);
      if (stepsListMatch?.[1] !== undefined) {
        const sessionId = safeDecodeParam(stepsListMatch[1]);
        if (sessionId === null) {
          sendJson(res, 400, { error: 'Invalid URL encoding in session ID' });
          return;
        }
        const rawKinds = url.searchParams
          .getAll('kind')
          .flatMap((v) => v.split(','))
          .map((v) => v.trim())
          .filter((v): v is StepKind => VALID_STEP_KINDS.has(v as StepKind));

        const result = await store.querySteps(sessionId, {
          offset: parseIntParam(url.searchParams.get('offset'), 0),
          limit: parseIntParam(url.searchParams.get('limit'), 200),
          kinds: rawKinds.length > 0 ? rawKinds : undefined,
          file: url.searchParams.get('file') ?? undefined,
          errorsOnly: url.searchParams.get('errorsOnly') === 'true',
          findingsOnly: url.searchParams.get('findingsOnly') === 'true',
          q: url.searchParams.get('q') ?? undefined,
        });
        if (!result) {
          sendJson(res, 404, { error: `Session not found: ${sessionId}` });
          return;
        }
        sendJson(res, 200, result);
        return;
      }

      const stepDetailMatch = /^\/api\/sessions\/([^/]+)\/steps\/([^/]+)$/.exec(pathname);
      if (stepDetailMatch?.[1] !== undefined && stepDetailMatch[2] !== undefined) {
        const sessionId = safeDecodeParam(stepDetailMatch[1]);
        const stepId = safeDecodeParam(stepDetailMatch[2]);
        if (sessionId === null || stepId === null) {
          sendJson(res, 400, { error: 'Invalid URL encoding in path parameter' });
          return;
        }
        const step = await store.getStepDetail(sessionId, stepId);
        if (!step) {
          sendJson(res, 404, { error: `Step not found: ${stepId}` });
          return;
        }
        sendJson(res, 200, { step });
        return;
      }

      const findingsMatch = /^\/api\/sessions\/([^/]+)\/findings$/.exec(pathname);
      if (findingsMatch?.[1] !== undefined) {
        const sessionId = safeDecodeParam(findingsMatch[1]);
        if (sessionId === null) {
          sendJson(res, 400, { error: 'Invalid URL encoding in session ID' });
          return;
        }
        const report = await store.getFindings(sessionId);
        if (!report) {
          sendJson(res, 404, { error: `Session not found: ${sessionId}` });
          return;
        }
        sendJson(res, 200, {
          findings: report.findings,
          summary: report.summary,
        });
        return;
      }

      const filesMatch = /^\/api\/sessions\/([^/]+)\/files$/.exec(pathname);
      if (filesMatch?.[1] !== undefined) {
        const sessionId = safeDecodeParam(filesMatch[1]);
        if (sessionId === null) {
          sendJson(res, 400, { error: 'Invalid URL encoding in session ID' });
          return;
        }
        const overview = await store.getFilesOverview(sessionId);
        if (!overview) {
          sendJson(res, 404, { error: `Session not found: ${sessionId}` });
          return;
        }
        sendJson(res, 200, overview);
        return;
      }

      const fileStateMatch = /^\/api\/sessions\/([^/]+)\/files\/state$/.exec(pathname);
      if (fileStateMatch?.[1] !== undefined) {
        const sessionId = safeDecodeParam(fileStateMatch[1]);
        if (sessionId === null) {
          sendJson(res, 400, { error: 'Invalid URL encoding in session ID' });
          return;
        }
        const filePathParam = url.searchParams.get('path');
        const stepIndexParam = parseIntParam(url.searchParams.get('stepIndex'), 0);
        if (!filePathParam) {
          sendJson(res, 400, { error: 'Missing required "path" query parameter' });
          return;
        }
        const state = await store.getFileState(sessionId, filePathParam, stepIndexParam);
        if (!state) {
          sendJson(res, 404, { error: `Session not found: ${sessionId}` });
          return;
        }
        const { content: _omittedContent, ...rest } = state;
        sendJson(res, 200, rest);
        return;
      }

      if (pathname.startsWith('/api/')) {
        sendJson(res, 404, { error: `Unknown API route: ${pathname}` });
        return;
      }

      if (options.webDistDir) {
        const served = await serveStaticFile(res, options.webDistDir, pathname);
        if (served) {
          return;
        }
      }

      sendText(res, 404, 'Not Found');
    } catch (err: unknown) {
      // Local exceptions can contain paths or fragments of a malformed document.
      if (summaryOnly) {
        sendJson(res, 500, { error: 'Could not generate the session summary' });
        return;
      }
      const message = err instanceof Error ? err.message : 'Internal Server Error';
      sendJson(res, 500, { error: message });
    }
  };

  const server = http.createServer((req, res) => {
    void handler(req, res);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });

  const addr = server.address() as AddressInfo;
  boundPort = addr.port;
  const url = `http://127.0.0.1:${boundPort}`;

  return {
    host: '127.0.0.1',
    port: boundPort,
    url,
    server,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
        server.closeAllConnections?.();
      }),
  };
}
