import type { ServerResponse } from 'node:http';

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * Validates the HTTP `Host` header against localhost bindings to prevent
 * DNS-rebinding attacks against the local server (FR-2.3).
 */
export function isAllowedHostHeader(hostHeader: string | undefined, boundPort: number): boolean {
  if (!hostHeader) {
    return false;
  }
  const trimmed = hostHeader.trim().toLowerCase();
  if (LOCAL_HOSTS.has(trimmed)) {
    return true;
  }
  for (const host of LOCAL_HOSTS) {
    if (trimmed === `${host}:${boundPort}`) {
      return true;
    }
  }
  return false;
}

/**
 * Validates an optional HTTP `Origin` header, rejecting any cross-origin
 * requests from non-local origins.
 */
export function isAllowedOriginHeader(
  originHeader: string | undefined,
  boundPort: number,
): boolean {
  if (!originHeader) {
    return true;
  }
  let url: URL;
  try {
    url = new URL(originHeader);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return false;
  }
  const hostname = url.hostname.toLowerCase();
  const isLocal =
    hostname === '127.0.0.1' ||
    hostname === 'localhost' ||
    hostname === '::1' ||
    hostname === '[::1]';
  if (!isLocal) {
    return false;
  }
  // Require exact matching port (only allow Vite dev server when REPLAYLENS_DEV=1)
  const expectedPort = String(boundPort);
  const actualPort = url.port !== '' ? url.port : url.protocol === 'https:' ? '443' : '80';
  if (actualPort === expectedPort) {
    return true;
  }
  return process.env['REPLAYLENS_DEV'] === '1' && actualPort === '5173';
}

/**
 * Applies strict local-only security headers including CSP forbidding external origins.
 */
export function applySecurityHeaders(res: ServerResponse): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
  );
}
