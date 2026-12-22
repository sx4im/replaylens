import { createOpenCodeSessionRef, decodeOpenCodeStream, type SessionRef } from '@replaylens/core';

export function isJsonPath(target: string | undefined): boolean {
  return target?.toLowerCase().endsWith('.json') === true;
}

export function openCodeInputError(target?: string, adapter?: string): string | undefined {
  if (target === '-' || isJsonPath(target)) {
    if (adapter && adapter !== 'all' && adapter !== 'opencode') {
      return 'OpenCode session exports require --adapter opencode or no adapter flag.';
    }
  } else if (adapter === 'opencode') {
    return 'OpenCode requires an exported session.json file or replaylens check - with piped JSON.';
  }
  return undefined;
}

/** Read one piped export. Validate the complete UTF-8 document before emitting a report. */
export async function readOpenCodeStdin(
  input: AsyncIterable<Uint8Array | string> | undefined,
  adapter?: string,
): Promise<SessionRef> {
  const error = openCodeInputError('-', adapter);
  if (error) throw new Error(error);
  if (!input && process.stdin.isTTY) {
    throw new Error('Pipe an OpenCode session export into replaylens check -');
  }
  const { document, fileSizeBytes } = await decodeOpenCodeStream(input ?? process.stdin);
  return createOpenCodeSessionRef(document, '-', fileSizeBytes, 0);
}
