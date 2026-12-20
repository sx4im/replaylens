import { useEffect, useRef, useState } from 'react';

type CopyStatus = 'idle' | 'copying' | 'copied' | 'failed';

/** Clipboard writes cannot be cancelled. Ignore completions after the displayed value changes. */
export function useClipboard(text: string) {
  const [status, setStatus] = useState<CopyStatus>('idle');
  const generation = useRef(0);

  useEffect(() => {
    setStatus('idle');
    return () => {
      generation.current += 1;
    };
  }, [text]);

  useEffect(() => {
    if (status !== 'copied' && status !== 'failed') return;
    const timer = setTimeout(() => setStatus('idle'), 1500);
    return () => clearTimeout(timer);
  }, [status]);

  async function copy() {
    const request = ++generation.current;
    setStatus('copying');
    try {
      await navigator.clipboard.writeText(text);
      if (request === generation.current) setStatus('copied');
    } catch {
      if (request === generation.current) setStatus('failed');
    }
  }

  return { status, copy };
}
