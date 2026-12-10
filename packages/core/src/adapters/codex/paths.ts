import os from 'node:os';
import path from 'node:path';
import { normalizeFilePath } from '../claude-code/paths.js';

const ROLLOUT_FILENAME_RE = /^rollout-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-(.+)$/;
const WINDOWS_ABS_RE = /^[A-Za-z]:\//;

/**
 * Returns the default OpenAI Codex CLI sessions root directory.
 * Respects `$CODEX_HOME/sessions` when `CODEX_HOME` is set, otherwise `~/.codex/sessions`.
 */
export function defaultCodexSessionsDir(
  env: NodeJS.ProcessEnv = process.env,
  homeDir: string = os.homedir(),
): string {
  const codexHome = env['CODEX_HOME']?.trim();
  return codexHome ? path.join(codexHome, 'sessions') : path.join(homeDir, '.codex', 'sessions');
}

/**
 * Resolves a file path observed in Codex tool calls or `apply_patch` payloads
 * against an optional session working directory and normalizes separators.
 */
export function resolveCodexFilePath(rawPath: string, cwd?: string): string {
  const trimmed = rawPath.trim();
  if (trimmed.length === 0) {
    return '';
  }

  const forward = trimmed.replace(/\\/g, '/');
  const isAbsolute =
    forward.startsWith('/') || forward.startsWith('//') || WINDOWS_ABS_RE.test(forward);

  if (isAbsolute || !cwd || cwd.trim().length === 0) {
    return normalizeFilePath(trimmed);
  }

  const cleanRel = forward.replace(/^(?:\.\/)+/, '');
  const base = normalizeFilePath(cwd);
  if (base === '/' || (WINDOWS_ABS_RE.test(base) && base.endsWith('/'))) {
    return normalizeFilePath(`${base}${cleanRel}`);
  }
  return normalizeFilePath(`${base}/${cleanRel}`);
}

/**
 * Extracts a fallback session ID from a Codex rollout filename such as
 * `rollout-2026-04-12T10-00-00-01962a1b-4c2d-7e3f-8a9b-0c1d2e3f4a5b.jsonl`.
 */
export function extractCodexSessionIdFromFilename(fileName: string): string {
  const stem = fileName.endsWith('.jsonl') ? fileName.slice(0, -'.jsonl'.length) : fileName;
  const match = ROLLOUT_FILENAME_RE.exec(stem);
  return match?.[1] ?? stem;
}
