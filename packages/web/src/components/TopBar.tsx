import {
  ArrowClockwise,
  CaretDown,
  CaretRight,
  ClockCounterClockwise,
  DownloadSimple,
  GitDiff,
  Keyboard,
  Moon,
  Sun,
  TerminalWindow,
  WarningCircle,
} from '@phosphor-icons/react';
import { useEffect, useRef, useState } from 'react';
import { apiClient } from '../api/client.js';
import type { SessionSummary } from '../api/types.js';
import type { InspectorTab } from '../router.js';
import { AdapterBadge } from './AdapterBadge.js';

export interface TopBarProps {
  session?: SessionSummary;
  activeTab?: InspectorTab;
  findingCount?: number;
  theme: 'dark' | 'light';
  onGoHome: () => void;
  onSelectTab?: (tab: InspectorTab) => void;
  onRefresh?: () => void;
  onToggleTheme: () => void;
  onOpenShortcuts?: () => void;
}

const KBD_CLASS =
  'hidden xl:inline-flex items-center justify-center w-4 h-4 rounded bg-[var(--bg-canvas)] border border-[var(--border-subtle)] text-[9px] font-mono text-[var(--text-muted)] leading-none ml-0.5';

export function TopBar({
  session,
  activeTab,
  findingCount = 0,
  theme,
  onGoHome,
  onSelectTab,
  onRefresh,
  onToggleTheme,
  onOpenShortcuts,
}: TopBarProps) {
  const [exportOpen, setExportOpen] = useState(false);
  const exportRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!exportOpen) return undefined;
    const onPointerDown = (e: MouseEvent): void => {
      if (exportRef.current && !exportRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setExportOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [exportOpen]);

  return (
    <header className="h-11 shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 sm:px-3 flex items-center justify-between gap-2 sm:gap-3 relative z-30">
      <nav aria-label="Breadcrumb" className="flex-1 flex items-center gap-1 sm:gap-1.5 min-w-0">
        <button
          type="button"
          onClick={onGoHome}
          aria-label="ReplayLens home"
          className="pressable shrink-0 inline-flex items-center gap-1.5 px-1.5 py-1 rounded text-sm font-semibold tracking-tight text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer whitespace-nowrap"
        >
          <TerminalWindow
            size={16}
            weight="bold"
            className="text-[var(--accent)] shrink-0"
            aria-hidden="true"
          />
          <span className={session ? 'hidden sm:inline' : ''}>ReplayLens</span>
        </button>

        {session ? (
          <>
            <CaretRight
              size={12}
              className="text-[var(--text-muted)] shrink-0 hidden sm:inline"
              aria-hidden="true"
            />
            <span
              className="text-xs font-mono text-[var(--text-secondary)] truncate max-w-[140px] shrink-0 hidden md:inline"
              title={session.projectPath}
            >
              {session.projectName}
            </span>
            <CaretRight
              size={12}
              className="text-[var(--text-muted)] shrink-0 hidden md:inline"
              aria-hidden="true"
            />
            <span
              className="text-xs text-[var(--text-primary)] font-medium truncate min-w-0 hidden sm:inline"
              title={session.title ?? session.id}
            >
              {session.title ?? session.id}
            </span>
            <AdapterBadge adapter={session.adapter} className="hidden sm:inline-flex" />
          </>
        ) : null}
      </nav>

      {session && activeTab && onSelectTab ? (
        <div
          role="tablist"
          aria-label="Inspector views"
          className="shrink-0 flex items-center gap-0.5 sm:gap-1 bg-[var(--bg-canvas)] p-0.5 rounded-md border border-[var(--border-subtle)]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'timeline'}
            aria-label="Timeline"
            title="Timeline (1)"
            onClick={() => onSelectTab('timeline')}
            className={`pressable h-7 inline-flex items-center gap-1.5 px-2 sm:px-2.5 rounded text-xs font-medium cursor-pointer whitespace-nowrap ${
              activeTab === 'timeline'
                ? 'bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent)]/40'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] border border-transparent'
            }`}
          >
            <ClockCounterClockwise size={14} className="shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">Timeline</span>
            <kbd className={KBD_CLASS}>1</kbd>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'diff'}
            aria-label="Diff Scrubber"
            title="Diff Scrubber (2)"
            onClick={() => onSelectTab('diff')}
            className={`pressable h-7 inline-flex items-center gap-1.5 px-2 sm:px-2.5 rounded text-xs font-medium cursor-pointer whitespace-nowrap ${
              activeTab === 'diff'
                ? 'bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent)]/40'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] border border-transparent'
            }`}
          >
            <GitDiff size={14} className="shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">Diff</span>
            <kbd className={KBD_CLASS}>2</kbd>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'findings'}
            aria-label="Findings"
            title="Waste Findings (3)"
            onClick={() => onSelectTab('findings')}
            className={`pressable h-7 inline-flex items-center gap-1.5 px-2 sm:px-2.5 rounded text-xs font-medium cursor-pointer whitespace-nowrap ${
              activeTab === 'findings'
                ? 'bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent)]/40'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] border border-transparent'
            }`}
          >
            <WarningCircle size={14} className="shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">Findings</span>
            {findingCount > 0 ? (
              <span className="tabular-nums h-4 min-w-[18px] px-1 rounded-full inline-flex items-center justify-center text-[10px] font-mono font-semibold leading-none bg-[var(--sem-warn-bg)] text-[var(--sem-warn)]">
                {findingCount}
              </span>
            ) : null}
            <kbd className={KBD_CLASS}>3</kbd>
          </button>
        </div>
      ) : null}

      <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
        <span
          className={`${
            session ? 'hidden xl:inline-flex' : 'hidden md:inline-flex'
          } items-center px-2 py-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[11px] font-mono text-[var(--text-secondary)] whitespace-nowrap`}
        >
          127.0.0.1 · local-only
        </span>

        {session ? (
          <div ref={exportRef} className="relative">
            <button
              type="button"
              onClick={() => setExportOpen((prev) => !prev)}
              aria-haspopup="menu"
              aria-expanded={exportOpen}
              aria-label="Export HTML replay"
              title="Export self-contained offline HTML replay"
              className="pressable h-7 px-2 inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
            >
              <DownloadSimple size={14} aria-hidden="true" />
              <span className="hidden sm:inline">Export</span>
              <CaretDown size={11} className="text-[var(--text-muted)]" aria-hidden="true" />
            </button>

            {exportOpen ? (
              <div
                role="menu"
                aria-label="Export HTML options"
                className="absolute right-0 top-full mt-1 z-50 w-56 rounded border border-[var(--border-strong)] bg-[var(--bg-panel)] shadow-xl py-1"
              >
                <a
                  role="menuitem"
                  href={apiClient.getExportUrl(session.id, true)}
                  download
                  onClick={() => setExportOpen(false)}
                  className="block px-3 py-2 text-xs hover:bg-[var(--bg-hover)] text-[var(--text-primary)]"
                >
                  <div className="font-medium">Export HTML (Redacted)</div>
                  <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                    Replaces home &amp; project paths
                  </div>
                </a>
                <a
                  role="menuitem"
                  href={apiClient.getExportUrl(session.id, false)}
                  download
                  onClick={() => setExportOpen(false)}
                  className="block px-3 py-2 text-xs hover:bg-[var(--bg-hover)] text-[var(--text-primary)] border-t border-[var(--border-subtle)]"
                >
                  <div className="font-medium">Export HTML (Full)</div>
                  <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                    Keeps original local file paths
                  </div>
                </a>
              </div>
            ) : null}
          </div>
        ) : null}

        {session && onRefresh ? (
          <button
            type="button"
            onClick={onRefresh}
            aria-label="Refresh session"
            title="Refresh session from disk"
            className="pressable h-7 w-7 inline-flex items-center justify-center rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <ArrowClockwise size={15} aria-hidden="true" />
          </button>
        ) : null}

        {onOpenShortcuts ? (
          <button
            type="button"
            onClick={onOpenShortcuts}
            aria-label="Keyboard shortcuts"
            title="Keyboard shortcuts (?)"
            className="pressable h-7 w-7 inline-flex items-center justify-center rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <Keyboard size={16} aria-hidden="true" />
          </button>
        ) : null}
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          className="pressable h-7 w-7 inline-flex items-center justify-center rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
        >
          {theme === 'dark' ? (
            <Sun size={16} aria-hidden="true" />
          ) : (
            <Moon size={16} aria-hidden="true" />
          )}
        </button>
      </div>
    </header>
  );
}
