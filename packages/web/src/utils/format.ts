import type { Usage } from '../api/types.js';

/** Sums all four token counters in a {@link Usage} object. */
export function totalTokens(usage: Usage | null | undefined): number {
  if (!usage) return 0;
  return usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
}

/** Formats token counts compactly (e.g., `12.4k`, `1.25M`). */
export function formatTokens(count: number): string {
  if (count >= 1_000_000) {
    return `${(count / 1_000_000).toFixed(2)}M`;
  }
  if (count >= 10_000) {
    return `${(count / 1_000).toFixed(1)}k`;
  }
  if (count >= 1_000) {
    return `${(count / 1_000).toFixed(2)}k`;
  }
  return String(count);
}

/** Formats USD cost or returns `N/A` when unknown (`null`). */
export function formatCost(costUsd: number | null | undefined, hasUnknown = false): string {
  if (costUsd === null || costUsd === undefined) {
    return 'N/A';
  }
  const base =
    costUsd === 0 ? '$0.00' : costUsd < 0.01 ? `$${costUsd.toFixed(4)}` : `$${costUsd.toFixed(2)}`;
  return hasUnknown ? `${base}+` : base;
}

/** Formats milliseconds into readable durations (`42ms`, `1.8s`, `4m 12s`, `1h 05m`). */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) {
    return '—';
  }
  if (ms < 1_000) {
    return `${Math.round(ms)}ms`;
  }
  const totalSec = ms / 1_000;
  if (totalSec < 60) {
    return `${totalSec.toFixed(1)}s`;
  }
  const mins = Math.floor(totalSec / 60);
  const secs = Math.round(totalSec % 60);
  if (mins < 60) {
    return `${mins}m ${String(secs).padStart(2, '0')}s`;
  }
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `${hrs}h ${String(remMins).padStart(2, '0')}m`;
}

/** Formats byte lengths compactly (`512 B`, `14.2 KB`, `2.4 MB`). */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** Formats an ISO timestamp into a compact local date/time string. */
export function formatTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Extracts the file basename from a POSIX or Windows file path. */
export function fileBasename(filePath: string): string {
  const parts = filePath.replace(/\\/g, '/').split('/');
  return parts[parts.length - 1] || filePath;
}
