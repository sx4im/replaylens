/**
 * Pure cross-platform path helpers for POSIX, Windows drive, and UNC paths.
 */

/**
 * Normalizes path separators to forward slashes and strips trailing slashes
 * (preserving root `/` or drive roots like `C:/`).
 */
export function normalizeFilePath(rawPath: string): string {
  const isUnc = rawPath.startsWith('\\\\') || rawPath.startsWith('//');
  const forward = rawPath.replace(/\\/g, '/');
  const collapsed = isUnc
    ? `//${forward.slice(2).replace(/\/+/g, '/')}`
    : forward.replace(/\/+/g, '/');

  if (collapsed === '/' || /^[A-Za-z]:\/$/.test(collapsed)) {
    return collapsed;
  }
  return collapsed.replace(/\/+$/, '');
}

/**
 * Extracts the final path segment (project/file basename) across POSIX and Windows paths.
 */
export function projectNameFromPath(rawPath: string): string {
  const normalized = normalizeFilePath(rawPath);
  if (normalized === '/' || normalized.length === 0) {
    return normalized || 'unknown';
  }
  const parts = normalized.split('/').filter((p) => p.length > 0);
  return parts[parts.length - 1] ?? normalized;
}

/**
 * Best-effort fallback decoder for Claude Code encoded project directory names
 * when no `cwd` field is present in the session head.
 */
export function decodeProjectDirName(dirName: string): string {
  const winDriveMatch = /^([A-Za-z])--(.*)$/.exec(dirName);
  if (winDriveMatch?.[1] !== undefined && winDriveMatch[2] !== undefined) {
    return `${winDriveMatch[1]}:/${winDriveMatch[2].replace(/-/g, '/')}`;
  }
  if (dirName.startsWith('-')) {
    return `/${dirName.slice(1).replace(/-/g, '/')}`;
  }
  return dirName;
}
