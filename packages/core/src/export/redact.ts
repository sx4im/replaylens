/**
 * Prominent privacy warning printed to stderr whenever an ReplayLens session is exported.
 */
export const EXPORT_PRIVACY_WARNING = [
  'WARNING: ReplayLens HTML exports contain source code, file diffs, shell commands,',
  'tool outputs, and prompts from this session. Inspect the file before sharing it.',
  'Tip: Pass --redact-paths to replace local home and project paths with placeholders.',
].join('\n');

const POSIX_HOME_RE = /(?:\/home|\/Users)\/[A-Za-z0-9._-]+|\/root(?=\/|$)/g;
const WIN_HOME_BACKSLASH_RE = /[A-Za-z]:\\Users\\[^\\\s"'`<>|]+/gi;
const WIN_HOME_SLASH_RE = /[A-Za-z]:\/Users\/[^/\s"'`<>|]+/gi;

function escapeRegex(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildProjectVariants(projectPath: string): string[] {
  const trimmed = projectPath.trim().replace(/[\\/]+$/, '');
  if (trimmed.length === 0) return [];
  const posix = trimmed.replace(/\\/g, '/');
  const win = trimmed.replace(/\//g, '\\');
  const variants = new Set<string>([trimmed, posix, win]);
  // Sort longest first so more specific forms match before shorter ones
  return Array.from(variants).sort((a, b) => b.length - a.length);
}

/**
 * Replaces occurrences of `projectPath` with `<PROJECT>` and local home directory
 * paths (`/home/<user>`, `/Users/<user>`, `C:\Users\<user>`) with `<HOME>`.
 */
export function redactPathsInString(text: string, projectPath?: string): string {
  let result = text;

  if (projectPath) {
    for (const variant of buildProjectVariants(projectPath)) {
      if (variant.length > 1) {
        result = result.replace(new RegExp(escapeRegex(variant), 'g'), '<PROJECT>');
      }
    }
  }

  result = result
    .replace(POSIX_HOME_RE, '<HOME>')
    .replace(WIN_HOME_BACKSLASH_RE, '<HOME>')
    .replace(WIN_HOME_SLASH_RE, '<HOME>');

  return result;
}

/**
 * Recursively redacts local project and home directory paths across strings,
 * arrays, and plain objects (including path-like object keys).
 */
export function redactValue<T>(value: T, projectPath?: string): T {
  if (typeof value === 'string') {
    return redactPathsInString(value, projectPath) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item: unknown) => redactValue(item, projectPath)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const src = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(src)) {
      const cleanKey = redactPathsInString(k, projectPath);
      out[cleanKey] = redactValue(v, projectPath);
    }
    return out as T;
  }
  return value;
}
