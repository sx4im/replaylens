/**
 * Prominent privacy warning printed to stderr whenever a ReplayLens session is exported.
 */
export const EXPORT_PRIVACY_WARNING = [
  'WARNING: ReplayLens HTML exports contain source code, file diffs, shell commands,',
  'tool outputs, and prompts from this session. Inspect the file before sharing it.',
  'Use --redact-paths for local paths and --redact-secrets for common credentials.',
  'Both filters are best effort and can miss sensitive data.',
].join('\n');

// Match known prefixes and simple token alphabets only. Keep the authorization scheme.
const PROVIDER_TOKEN_RE =
  /\b(?:(?:AKIA|ASIA)[A-Z0-9]{16}|(?:gh[pousr]_|github_pat_|sk-)[A-Za-z0-9_-]{12,})/g;
const BEARER_RE = /\b(Bearer[ \t]+)[A-Za-z0-9._~+/-]+=*/gi;

// Include spaced profile names, apostrophes and single ampersands without
// consuming a following shell operator. A drive starts at a word boundary
// so the end of "file:" is never interpreted as a Windows drive.
const HOME_RE =
  /(?:\b[a-z]:[\\/]+Users[\\/]+|\/(?:home|Users)\/)[^\s\\/"'`<>|;&]+(?:(?:(?:['&]| +(?:& +)?)[^\s\\/"'`<>|;&]+)+(?=[\\/"'`]|[ \t]*(?:&&|[|;\r\n])|$))?|\/root(?=\/|$|[\s"'`])/gi;

function escapeRegex(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildPathRedactor(projectPath?: string): (text: string) => string {
  const path = projectPath?.trim();
  // A log header can be arbitrarily large. Bound expansion into a regular
  // expression so an oversized pattern cannot abort the entire export.
  if (path && path.length > 2048) {
    return (text) => text.replaceAll(path, '<PROJECT>').replace(HOME_RE, '<HOME>');
  }
  const trimmed = path?.replace(/[\\/]+$/, '');
  // The discovery fallback 'unknown' is also a step kind and part of 'unknownSteps'.
  if (!trimmed || !/[\\/]/.test(trimmed)) {
    return (text) => text.replace(HOME_RE, '<HOME>');
  }
  const posix = trimmed.replace(/\\/g, '/');
  // Treat each component literally, allowing mixed separators or JSON-escaped
  // separators. Use separate variants so repeated separators stay unambiguous.
  const components = posix.split('/').map(escapeRegex);
  const variants = [components.join('[\\\\/]'), components.join('\\\\[\\\\/]')];
  try {
    // File URLs keep slashes and drive colons. URL parameters often encode both.
    variants.push(
      escapeRegex(encodeURIComponent(posix))
        .replace(/^([a-z])%3A/i, '$1(?::|%3[Aa])')
        .replaceAll('%2F', '(?:/|%2[Ff]|%5[Cc])'),
    );
  } catch {
    // A malformed log may contain a lone surrogate. Still mask its literal path.
  }
  const windows = /^(?:[a-z]:\/|\/\/)/i.test(posix);
  const boundary = '(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}])';
  const project = new RegExp('(?:' + variants.join('|') + ')' + boundary, windows ? 'giu' : 'gu');
  return (text) => text.replace(project, '<PROJECT>').replace(HOME_RE, '<HOME>');
}

/**
 * Replaces occurrences of `projectPath` with `<PROJECT>` and local home directory
 * paths (`/home/<user>`, `/Users/<user>`, `C:\Users\<user>`) with `<HOME>`.
 */
export function redactPathsInString(text: string, projectPath?: string): string {
  return buildPathRedactor(projectPath)(text);
}

/**
 * Recursively masks sensitive strings in JSON values and object keys. Paths are
 * redacted by default. Opt-in credential patterns cover common AWS, GitHub,
 * OpenAI and Anthropic keys and Bearer headers. Review the result before sharing.
 */
export function redactValue<T>(
  value: T,
  projectPath?: string,
  options: { redactPaths?: boolean; redactSecrets?: boolean } = {},
): T {
  const maskPath = options.redactPaths === false ? undefined : buildPathRedactor(projectPath);
  function redact(text: string): string {
    const result = maskPath ? maskPath(text) : text;
    return options.redactSecrets
      ? result
          .replace(BEARER_RE, '$1<REDACTED_SECRET>')
          .replace(PROVIDER_TOKEN_RE, '<REDACTED_SECRET>')
      : result;
  }
  function visit(item: unknown): unknown {
    if (typeof item === 'string') return redact(item);
    if (Array.isArray(item)) return item.map(visit);
    if (item !== null && typeof item === 'object') {
      return Object.fromEntries(
        Object.entries(item).map(([key, val]) => [redact(key), visit(val)]),
      );
    }
    return item;
  }
  return visit(value) as T;
}
