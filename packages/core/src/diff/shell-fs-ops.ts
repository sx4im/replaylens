import { normalizeFilePath } from '../adapters/claude-code/paths.js';
import type { ShellFsOp } from './reconstruct.js';

function* tokenizeShellCommands(command: string): Generator<string[]> {
  let tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < command.length; i += 1) {
    const ch = command[i] ?? '';
    const next = command[i + 1] ?? '';
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else if (ch === '\\' && quote === '"' && /["\\$`]/.test(next)) {
        i += 1;
        current += next;
      } else {
        current += ch;
      }
      continue;
    }

    // A here-document contains arbitrary data. Stop before interpreting its body.
    if (ch === '<' && next === '<') return;
    const separator = ch === ';' || ch === '\n' || ((ch === '&' || ch === '|') && next === ch);
    if (ch === '\\' && /[\s"'\\;&|#]/.test(next)) {
      i += 1;
      if (next !== '\n') current += next;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '#' && current.length === 0) {
      const newline = command.indexOf('\n', i);
      if (newline === -1) break;
      i = newline - 1;
    } else if (separator || /\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
      if (separator) {
        if (ch === '&' || ch === '|') i += 1;
        if (tokens.length > 0) yield tokens;
        tokens = [];
      }
    } else {
      current += ch;
    }
  }
  if (quote) return;
  if (current.length > 0) tokens.push(current);
  if (tokens.length > 0) yield tokens;
}

function resolveAgainstKnown(raw: string, knownPaths: ReadonlySet<string>): string {
  const norm = normalizeFilePath(raw);
  if (knownPaths.has(norm) || norm.startsWith('/') || /^[A-Za-z]:\//.test(norm)) {
    return norm;
  }
  const suffix = `/${norm.replace(/^\.\//, '')}`;
  for (const kp of knownPaths) {
    if (kp.endsWith(suffix)) {
      return kp;
    }
  }
  return norm;
}

/**
 * Extracts file rename (`mv` / `git mv`) and delete (`rm` / `git rm`) operations
 * from a successful shell command string.
 */
export function extractShellFsOps(
  command: string,
  knownPaths: ReadonlySet<string> = new Set(),
): ShellFsOp[] {
  const ops: ShellFsOp[] = [];
  for (const tokens of tokenizeShellCommands(command)) {
    if (tokens.length < 2) continue;

    let cmd = tokens[0];
    let argStart = 1;
    const git = cmd === 'git' && (tokens[1] === 'mv' || tokens[1] === 'rm');
    if (git) {
      cmd = tokens[1];
      argStart = 2;
    }

    if (cmd !== 'mv' && cmd !== 'rm') {
      continue;
    }

    const positional: string[] = [];
    let afterDoubleDash = false;
    for (let i = argStart; i < tokens.length; i += 1) {
      const tok = tokens[i] ?? '';
      if (!afterDoubleDash && tok === '--') {
        afterDoubleDash = true;
        continue;
      }
      if (!afterDoubleDash && tok.startsWith('-')) {
        if (git && (tok === '--cached' || tok === '--dry-run' || tok === '-n')) {
          positional.length = 0;
          break;
        }
        continue;
      }
      positional.push(tok);
    }

    if (cmd === 'mv' && positional.length === 2) {
      const srcRaw = positional[0];
      const dstRaw = positional[1];
      if (srcRaw && dstRaw) {
        const src = resolveAgainstKnown(srcRaw, knownPaths);
        let dst = normalizeFilePath(dstRaw);
        // If src resolved to an absolute prefix and dst is relative, preserve root dir
        if (
          src !== normalizeFilePath(srcRaw) &&
          !dst.startsWith('/') &&
          !/^[A-Za-z]:\//.test(dst)
        ) {
          const cleanSrcRaw = normalizeFilePath(srcRaw).replace(/^\.\//, '');
          if (src.endsWith(`/${cleanSrcRaw}`)) {
            const rootPrefix = src.slice(0, src.length - cleanSrcRaw.length);
            dst = normalizeFilePath(`${rootPrefix}${dst.replace(/^\.\//, '')}`);
          }
        }
        ops.push({ kind: 'rename', sourcePath: src, targetPath: dst });
      }
    } else if (cmd === 'rm' && positional.length >= 1) {
      for (const target of positional) {
        ops.push({ kind: 'delete', sourcePath: resolveAgainstKnown(target, knownPaths) });
      }
    }
  }

  return ops;
}
