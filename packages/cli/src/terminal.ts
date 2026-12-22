import { stripVTControlCharacters } from 'node:util';

/** Keep transcript text on one terminal line. Machine-readable JSON retains the original data. */
export function terminalLine(text: string): string {
  return stripVTControlCharacters(text).replace(/[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/gu, ' ');
}
