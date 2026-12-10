import { normalizeFilePath } from '../adapters/claude-code/paths.js';
import type { ShellFsOp } from './reconstruct.js';

function tokenizeShellSegment(segment: string): string[] {
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i] ?? '';
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else if (ch === '\\' && quote === '"' && i + 1 < segment.length) {
        i += 1;
        current += segment[i] ?? '';
      } else {
        current += ch;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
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
  const segments = command.split(/(?:&&|\|\||;)/);

  for (const rawSeg of segments) {
    const tokens = tokenizeShellSegment(rawSeg.trim());
    if (tokens.length < 2) continue;

    let cmd = tokens[0];
    let argStart = 1;
    if (cmd === 'git' && (tokens[1] === 'mv' || tokens[1] === 'rm')) {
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
