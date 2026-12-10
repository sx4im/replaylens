import { CaretDown, CaretRight, Check, Copy } from '@phosphor-icons/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatBytes } from '../utils/format.js';
import { TOKEN_CLASSES, tokenizeText, type HighlightLanguage } from '../utils/highlight.js';

const COLLAPSE_LINE_THRESHOLD = 35;
const COLLAPSE_CHAR_THRESHOLD = 4096;
const PREVIEW_LINES = 24;

type CopyStatus = 'idle' | 'copied' | 'failed';

export interface CodeBlockProps {
  title: string;
  content: string;
  language?: HighlightLanguage;
  defaultCollapsed?: boolean;
}

export function CodeBlock({
  title,
  content,
  language = 'plain',
  defaultCollapsed,
}: CodeBlockProps) {
  const lines = useMemo(() => content.split('\n'), [content]);
  const isLong = lines.length > COLLAPSE_LINE_THRESHOLD || content.length > COLLAPSE_CHAR_THRESHOLD;
  const initialExpanded = defaultCollapsed !== undefined ? !defaultCollapsed : !isLong;

  const [expanded, setExpanded] = useState(initialExpanded);
  const [copyStatus, setCopyStatus] = useState<CopyStatus>('idle');
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Reset collapse state cleanly whenever content or defaultCollapsed changes
  useEffect(() => {
    setExpanded(initialExpanded);
  }, [content, initialExpanded]);

  // Clean up pending clipboard feedback timer on unmount
  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const displayedText = useMemo(() => {
    if (expanded || !isLong) {
      return content;
    }
    const sliced = lines.slice(0, PREVIEW_LINES).join('\n');
    return sliced.length > COLLAPSE_CHAR_THRESHOLD
      ? `${sliced.slice(0, COLLAPSE_CHAR_THRESHOLD)}\n…`
      : sliced;
  }, [content, expanded, isLong, lines]);

  const tokens = useMemo(() => tokenizeText(displayedText, language), [displayedText, language]);

  const handleCopy = (): void => {
    if (!navigator.clipboard) {
      setCopyStatus('failed');
      return;
    }
    void navigator.clipboard
      .writeText(content)
      .then(() => {
        setCopyStatus('copied');
        if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => {
          setCopyStatus('idle');
          copyTimerRef.current = null;
        }, 1400);
      })
      .catch(() => {
        setCopyStatus('failed');
      });
  };

  return (
    <div
      data-state={expanded ? 'expanded' : 'collapsed'}
      className="border border-[var(--border-subtle)] rounded bg-[var(--bg-canvas)] overflow-hidden"
    >
      <div className="h-8 px-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {isLong ? (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              className="pressable inline-flex items-center gap-1 text-[11px] font-mono font-medium text-[var(--text-primary)] hover:text-[var(--accent)] cursor-pointer whitespace-nowrap"
            >
              {expanded ? (
                <CaretDown size={12} aria-hidden="true" />
              ) : (
                <CaretRight size={12} aria-hidden="true" />
              )}
              <span>{title}</span>
            </button>
          ) : (
            <span className="text-[11px] font-mono font-medium text-[var(--text-primary)] whitespace-nowrap">
              {title}
            </span>
          )}
          <span className="text-[10px] font-mono text-[var(--text-muted)] tabular-nums whitespace-nowrap">
            {lines.length} {lines.length === 1 ? 'line' : 'lines'} · {formatBytes(content.length)}
          </span>
        </div>

        <button
          type="button"
          onClick={handleCopy}
          aria-label={`Copy ${title}`}
          className="pressable inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-mono text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer shrink-0 whitespace-nowrap"
        >
          {copyStatus === 'copied' ? (
            <>
              <Check size={12} className="text-[var(--sem-success)]" aria-hidden="true" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy size={12} aria-hidden="true" />
              <span>{copyStatus === 'failed' ? 'Unavailable' : 'Copy'}</span>
            </>
          )}
        </button>
      </div>

      <pre className="p-2.5 text-xs font-mono leading-relaxed overflow-x-auto whitespace-pre-wrap break-words max-h-[520px] overflow-y-auto">
        {tokens.map((tok, i) => (
          <span key={i} className={TOKEN_CLASSES[tok.type]}>
            {tok.text}
          </span>
        ))}
      </pre>

      {isLong && !expanded ? (
        <div className="px-2.5 py-1.5 border-t border-[var(--border-subtle)] bg-[var(--bg-panel)] flex items-center justify-between gap-2">
          <span className="text-[11px] font-mono text-[var(--text-muted)]">
            Showing first {Math.min(PREVIEW_LINES, lines.length)} of {lines.length} lines
          </span>
          <button
            type="button"
            onClick={() => setExpanded(true)}
            className="pressable text-[11px] font-mono text-[var(--accent)] hover:underline cursor-pointer whitespace-nowrap"
          >
            Expand full output ({lines.length} lines)
          </button>
        </div>
      ) : null}
    </div>
  );
}
