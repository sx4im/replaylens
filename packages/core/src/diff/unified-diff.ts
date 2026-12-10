/**
 * Pure unified line-diff generator with huge-file truncation safeguards.
 */

/** Single line within a unified diff hunk. */
export interface DiffLine {
  type: 'context' | 'add' | 'delete';
  oldLineNumber: number | null;
  newLineNumber: number | null;
  content: string;
}

/** Single unified diff hunk with 1-based line ranges. */
export interface DiffHunk {
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

/** Result of {@link computeUnifiedDiff}. */
export interface DiffResult {
  hunks: DiffHunk[];
  additions: number;
  deletions: number;
  isTruncated?: boolean;
}

/** Configuration limits for {@link computeUnifiedDiff}. */
export interface DiffOptions {
  contextLines?: number;
  maxBytes?: number;
  maxLines?: number;
}

/** Default per-file byte limit before diffing switches to truncated summary mode. */
export const MAX_DIFF_BYTES = 512 * 1024;
/** Default per-file line limit before diffing switches to truncated summary mode. */
export const MAX_DIFF_LINES = 8_000;
const MAX_LCS_CELLS = 4_000_000;

function splitLines(text: string): string[] {
  if (text.length === 0) return [];
  const normalized = text.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  // Drop trailing empty element from terminating newline so line counts match POSIX semantics
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines;
}

interface RawOp {
  type: 'context' | 'add' | 'delete';
  oldLineNumber: number | null;
  newLineNumber: number | null;
  content: string;
}

function diffMiddleLcs(
  a: readonly string[],
  b: readonly string[],
  oldBase: number,
  newBase: number,
): { ops: RawOp[]; truncated: boolean } {
  const m = a.length;
  const n = b.length;
  if (m === 0 && n === 0) {
    return { ops: [], truncated: false };
  }
  if (m === 0) {
    return {
      ops: b.map((content, j) => ({
        type: 'add',
        oldLineNumber: null,
        newLineNumber: newBase + j + 1,
        content,
      })),
      truncated: false,
    };
  }
  if (n === 0) {
    return {
      ops: a.map((content, i) => ({
        type: 'delete',
        oldLineNumber: oldBase + i + 1,
        newLineNumber: null,
        content,
      })),
      truncated: false,
    };
  }

  // Guard against quadratic memory/time explosion on huge divergent blocks
  if (m * n > MAX_LCS_CELLS) {
    const ops: RawOp[] = [];
    const cap = 200;
    for (let i = 0; i < Math.min(m, cap); i += 1) {
      ops.push({
        type: 'delete',
        oldLineNumber: oldBase + i + 1,
        newLineNumber: null,
        content: a[i] ?? '',
      });
    }
    for (let j = 0; j < Math.min(n, cap); j += 1) {
      ops.push({
        type: 'add',
        oldLineNumber: null,
        newLineNumber: newBase + j + 1,
        content: b[j] ?? '',
      });
    }
    return { ops, truncated: true };
  }

  // Standard bottom-up LCS table stored flat in Int32Array for speed & low GC
  const stride = n + 1;
  const dp = new Int32Array((m + 1) * stride);
  for (let i = m - 1; i >= 0; i -= 1) {
    const row = i * stride;
    const nextRow = (i + 1) * stride;
    const ai = a[i];
    for (let j = n - 1; j >= 0; j -= 1) {
      if (ai === b[j]) {
        dp[row + j] = (dp[nextRow + j + 1] ?? 0) + 1;
      } else {
        const down = dp[nextRow + j] ?? 0;
        const right = dp[row + j + 1] ?? 0;
        dp[row + j] = down >= right ? down : right;
      }
    }
  }

  const ops: RawOp[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      ops.push({
        type: 'context',
        oldLineNumber: oldBase + i + 1,
        newLineNumber: newBase + j + 1,
        content: a[i] ?? '',
      });
      i += 1;
      j += 1;
    } else if ((dp[(i + 1) * stride + j] ?? 0) >= (dp[i * stride + j + 1] ?? 0)) {
      ops.push({
        type: 'delete',
        oldLineNumber: oldBase + i + 1,
        newLineNumber: null,
        content: a[i] ?? '',
      });
      i += 1;
    } else {
      ops.push({
        type: 'add',
        oldLineNumber: null,
        newLineNumber: newBase + j + 1,
        content: b[j] ?? '',
      });
      j += 1;
    }
  }
  while (i < m) {
    ops.push({
      type: 'delete',
      oldLineNumber: oldBase + i + 1,
      newLineNumber: null,
      content: a[i] ?? '',
    });
    i += 1;
  }
  while (j < n) {
    ops.push({
      type: 'add',
      oldLineNumber: null,
      newLineNumber: newBase + j + 1,
      content: b[j] ?? '',
    });
    j += 1;
  }
  return { ops, truncated: false };
}

function buildHunks(ops: readonly RawOp[], contextLines: number): DiffHunk[] {
  const changeIndices: number[] = [];
  for (let i = 0; i < ops.length; i += 1) {
    if (ops[i]?.type !== 'context') {
      changeIndices.push(i);
    }
  }
  if (changeIndices.length === 0) {
    return [];
  }

  const ranges: Array<{ start: number; end: number }> = [];
  for (const idx of changeIndices) {
    const start = Math.max(0, idx - contextLines);
    const end = Math.min(ops.length - 1, idx + contextLines);
    const prev = ranges[ranges.length - 1];
    if (prev && start <= prev.end + 1) {
      prev.end = Math.max(prev.end, end);
    } else {
      ranges.push({ start, end });
    }
  }

  return ranges.map(({ start, end }) => {
    const lines = ops.slice(start, end + 1);
    let oldStart = 0;
    let newStart = 0;
    let oldLines = 0;
    let newLines = 0;

    for (const line of lines) {
      if (line.oldLineNumber !== null) {
        if (oldStart === 0) oldStart = line.oldLineNumber;
        oldLines += 1;
      }
      if (line.newLineNumber !== null) {
        if (newStart === 0) newStart = line.newLineNumber;
        newLines += 1;
      }
    }

    return { oldStart, oldLines, newStart, newLines, lines };
  });
}

/**
 * Computes a structured unified diff between `before` and `after` strings.
 * Pass `null` for `before` (created file) or `after` (deleted file).
 */
export function computeUnifiedDiff(
  before: string | null,
  after: string | null,
  opts: DiffOptions = {},
): DiffResult {
  const contextLines = opts.contextLines ?? 3;
  const maxBytes = opts.maxBytes ?? MAX_DIFF_BYTES;
  const maxLines = opts.maxLines ?? MAX_DIFF_LINES;

  if (before === after) {
    return { hunks: [], additions: 0, deletions: 0 };
  }

  const beforeStr = before ?? '';
  const afterStr = after ?? '';
  let isTruncated = false;

  let oldLinesAll = splitLines(beforeStr);
  let newLinesAll = splitLines(afterStr);

  if (
    beforeStr.length > maxBytes ||
    afterStr.length > maxBytes ||
    oldLinesAll.length > maxLines ||
    newLinesAll.length > maxLines
  ) {
    isTruncated = true;
    oldLinesAll = oldLinesAll.slice(0, Math.min(oldLinesAll.length, 200));
    newLinesAll = newLinesAll.slice(0, Math.min(newLinesAll.length, 200));
  }

  // Trim identical prefix and suffix to keep LCS strictly on the changed span
  let prefix = 0;
  while (
    prefix < oldLinesAll.length &&
    prefix < newLinesAll.length &&
    oldLinesAll[prefix] === newLinesAll[prefix]
  ) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < oldLinesAll.length - prefix &&
    suffix < newLinesAll.length - prefix &&
    oldLinesAll[oldLinesAll.length - 1 - suffix] === newLinesAll[newLinesAll.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const ops: RawOp[] = [];
  for (let i = 0; i < prefix; i += 1) {
    ops.push({
      type: 'context',
      oldLineNumber: i + 1,
      newLineNumber: i + 1,
      content: oldLinesAll[i] ?? '',
    });
  }

  const midA = oldLinesAll.slice(prefix, oldLinesAll.length - suffix);
  const midB = newLinesAll.slice(prefix, newLinesAll.length - suffix);
  const middle = diffMiddleLcs(midA, midB, prefix, prefix);
  if (middle.truncated) {
    isTruncated = true;
  }
  for (const op of middle.ops) {
    ops.push(op);
  }

  for (let k = 0; k < suffix; k += 1) {
    const oldIdx = oldLinesAll.length - suffix + k;
    const newIdx = newLinesAll.length - suffix + k;
    ops.push({
      type: 'context',
      oldLineNumber: oldIdx + 1,
      newLineNumber: newIdx + 1,
      content: oldLinesAll[oldIdx] ?? '',
    });
  }

  let additions = 0;
  let deletions = 0;
  for (const op of ops) {
    if (op.type === 'add') additions += 1;
    else if (op.type === 'delete') deletions += 1;
  }

  return {
    hunks: buildHunks(ops, contextLines),
    additions,
    deletions,
    ...(isTruncated ? { isTruncated: true } : {}),
  };
}
