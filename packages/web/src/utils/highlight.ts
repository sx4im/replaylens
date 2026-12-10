/**
 * Lightweight, zero-dependency syntax tokenizer for JSON, code, and unified diffs.
 * Returns typed spans rendered safely via React text nodes (no raw HTML injection).
 */

export type TokenType =
  | 'plain'
  | 'key'
  | 'string'
  | 'number'
  | 'keyword'
  | 'comment'
  | 'diff-add'
  | 'diff-del'
  | 'diff-hunk';

export interface HighlightToken {
  type: TokenType;
  text: string;
}

export type HighlightLanguage = 'json' | 'code' | 'diff' | 'plain';

const JSON_RE =
  /("(?:\\.|[^"\\])*")\s*:|("(?:\\.|[^"\\])*")|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;

const CODE_RE =
  /(\/\/[^\n]*|#[^\n]*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\b(const|let|var|function|return|import|export|from|type|interface|async|await|if|else|for|while|switch|case|break|try|catch|finally|throw|new|class|extends|implements|def|pass|None|True|False|true|false|null|undefined)\b|\b(\d+(?:\.\d+)?)\b/g;

function tokenizeByRegex(
  text: string,
  regex: RegExp,
  classify: (match: RegExpExecArray) => TokenType,
): HighlightToken[] {
  const tokens: HighlightToken[] = [];
  regex.lastIndex = 0;
  let lastIndex = 0;

  let match = regex.exec(text);
  while (match !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: 'plain', text: text.slice(lastIndex, match.index) });
    }
    const full = match[0];
    tokens.push({ type: classify(match), text: full });
    lastIndex = match.index + full.length;
    match = regex.exec(text);
  }

  if (lastIndex < text.length) {
    tokens.push({ type: 'plain', text: text.slice(lastIndex) });
  }
  return tokens;
}

/**
 * Tokenizes a line or block of text for syntax highlighting.
 * Falls back to plain text on huge inputs (> 80 KB) to keep rendering instantaneous.
 */
export function tokenizeText(text: string, language: HighlightLanguage): HighlightToken[] {
  if (language === 'plain' || text.length > 80_000) {
    return [{ type: 'plain', text }];
  }

  if (language === 'diff') {
    const lines = text.split('\n');
    const tokens: HighlightToken[] = [];
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] ?? '';
      const suffix = i < lines.length - 1 ? '\n' : '';
      if (line.startsWith('@@')) {
        tokens.push({ type: 'diff-hunk', text: line + suffix });
      } else if (line.startsWith('+') && !line.startsWith('+++')) {
        tokens.push({ type: 'diff-add', text: line + suffix });
      } else if (line.startsWith('-') && !line.startsWith('---')) {
        tokens.push({ type: 'diff-del', text: line + suffix });
      } else {
        tokens.push({ type: 'plain', text: line + suffix });
      }
    }
    return tokens;
  }

  if (language === 'json') {
    return tokenizeByRegex(text, JSON_RE, (m) => {
      if (m[1] !== undefined) return 'key';
      if (m[2] !== undefined) return 'string';
      if (m[3] !== undefined) return 'keyword';
      return 'number';
    });
  }

  return tokenizeByRegex(text, CODE_RE, (m) => {
    if (m[1] !== undefined) return 'comment';
    if (m[2] !== undefined) return 'string';
    if (m[3] !== undefined) return 'keyword';
    return 'number';
  });
}

export const TOKEN_CLASSES: Record<TokenType, string> = {
  plain: 'text-[var(--text-primary)]',
  key: 'text-[var(--accent)]',
  string: 'text-[var(--sem-success)]',
  number: 'text-[var(--sem-warn)]',
  keyword: 'text-[var(--accent)] font-medium',
  comment: 'text-[var(--text-muted)] italic',
  'diff-add': 'text-[var(--sem-success)] bg-[var(--sem-success-bg)] block',
  'diff-del': 'text-[var(--sem-error)] bg-[var(--sem-error-bg)] block',
  'diff-hunk': 'text-[var(--accent)] bg-[var(--accent-soft)] block',
};
