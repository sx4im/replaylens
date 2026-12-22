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
  const exportTrigger = useRef<HTMLButtonElement | null>(null);

  function closeExportMenu(): void {
    setExportOpen(false);
    exportTrigger.current?.focus();
  }

  useEffect(() => {
    if (!exportOpen) return undefined;
    exportRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onPointerDown = (e: MouseEvent): void => {
      if (exportRef.current && !exportRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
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
              className="text-[var(--text-muted)] shrink-0 hidden md:inline"
              aria-hidden="true"
            />
            <span
              className="text-xs font-mono text-[var(--text-secondary)] truncate max-w-[140px] shrink-0 hidden lg:inline"
              title={session.projectPath}
            >
              {session.projectName}
            </span>
            <CaretRight
              size={12}
              className="text-[var(--text-muted)] shrink-0 hidden lg:inline"
              aria-hidden="true"
            />
            <span
              className="text-xs text-[var(--text-primary)] font-medium truncate min-w-0 hidden md:inline"
              title={session.title ?? session.id}
            >
              {session.title ?? session.id}
            </span>
            <span className="hidden lg:inline-flex">
              <AdapterBadge adapter={session.adapter} />
            </span>
          </>
        ) : null}
      </nav>

      {session && activeTab && onSelectTab ? (
        <div
          role="tablist"
          aria-label="Inspector views"
          onKeyDown={(event) => {
            if (event.metaKey || event.altKey || event.ctrlKey) return;
            const tabs = Array.from(
              event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'),
            );
            const index = tabs.indexOf(event.target as HTMLButtonElement);
            if (index < 0) return;
            let next: number;
            switch (event.key) {
              case 'Home':
                next = 0;
                break;
              case 'End':
                next = tabs.length - 1;
                break;
              case 'ArrowLeft':
                next = (index + tabs.length - 1) % tabs.length;
                break;
              case 'ArrowRight':
                next = (index + 1) % tabs.length;
                break;
              default:
                return;
            }
            event.preventDefault();
            tabs[next]?.focus();
            tabs[next]?.click();
          }}
          className="shrink-0 flex items-center gap-0.5 sm:gap-1 bg-[var(--bg-canvas)] p-0.5 rounded-md border border-[var(--border-subtle)]"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'timeline'}
            tabIndex={activeTab === 'timeline' ? 0 : -1}
            aria-label="Timeline"
            aria-keyshortcuts="1"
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
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'diff'}
            tabIndex={activeTab === 'diff' ? 0 : -1}
            aria-label="Diff Scrubber"
            aria-keyshortcuts="2"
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
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'findings'}
            tabIndex={activeTab === 'findings' ? 0 : -1}
            aria-label={findingCount > 0 ? `Findings, ${findingCount} total` : 'Findings'}
            aria-keyshortcuts="3"
            title="Waste Findings (3)"
            onClick={() => onSelectTab('findings')}
            className={`pressable h-7 inline-flex items-center gap-1.5 px-2 sm:px-2.5 rounded text-xs font-medium cursor-pointer whitespace-nowrap ${
              activeTab === 'findings'
                ? 'bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent)]/40'
                : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] border border-transparent'
            }`}
          >
            <WarningCircle size={14} className="shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">Findings </span>
            {findingCount > 0 ? (
              <span className="tabular-nums h-4 min-w-[18px] px-1 rounded-full inline-flex items-center justify-center text-[10px] font-mono font-semibold leading-none bg-[var(--sem-warn-bg)] text-[var(--sem-warn)]">
                {findingCount}
              </span>
            ) : null}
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
          <div
            ref={exportRef}
            className="relative"
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setExportOpen(false);
            }}
            onKeyDown={(event) => {
              if (!exportOpen) return;
              event.stopPropagation();
              if (event.key === 'Escape') {
                event.preventDefault();
                closeExportMenu();
              } else if (event.key === ' ' && event.target instanceof HTMLAnchorElement) {
                event.preventDefault();
                event.target.click();
              } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                event.preventDefault();
                const items = Array.from(
                  event.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]'),
                );
                const current = items.findIndex((item) => item === event.target);
                const next =
                  event.key === 'ArrowDown'
                    ? (items[current + 1] ?? items[0])
                    : (items[current - 1] ?? items.at(-1));
                next?.focus();
              }
            }}
          >
            <button
              ref={exportTrigger}
              type="button"
              onClick={() => setExportOpen((prev) => !prev)}
              aria-haspopup="menu"
              aria-expanded={exportOpen}
              aria-label="Export HTML summary or replay"
              title="Export an offline HTML summary or replay"
              className="pressable h-7 px-2 inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] text-xs font-medium text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
            >
              <DownloadSimple size={14} aria-hidden="true" />
              <span className="hidden sm:inline">Export</span>
              <CaretDown
                size={11}
                className="hidden sm:inline text-[var(--text-muted)]"
                aria-hidden="true"
              />
            </button>

            {exportOpen ? (
              <div
                role="menu"
                aria-label="Export HTML options"
                className="fixed right-2 top-11 sm:absolute sm:right-0 sm:top-full mt-1 z-50 w-64 max-w-[calc(100vw-1rem)] max-h-[calc(100dvh-4rem)] overflow-y-auto rounded border border-[var(--border-strong)] bg-[var(--bg-panel)] shadow-xl py-1"
              >
                <a
                  role="menuitem"
                  href={apiClient.getSummaryExportUrl(session.id)}
                  download
                  onClick={closeExportMenu}
                  className="block px-3 py-2 text-xs hover:bg-[var(--bg-hover)] text-[var(--text-primary)]"
                >
                  <div className="font-medium">Export summary only</div>
                  <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                    Counts, tokens and estimated costs without transcript text
                  </div>
                </a>
                <p
                  id="export-privacy-note"
                  className="px-3 py-2 text-xs text-[var(--sem-warn)] border-y border-[var(--border-subtle)]"
                >
                  Both replays can contain secrets in prompts and tool output. Review each replay
                  before sharing.
                </p>
                <a
                  role="menuitem"
                  aria-describedby="export-privacy-note"
                  href={apiClient.getExportUrl(session.id, true, { redactSecrets: true })}
                  download
                  onClick={closeExportMenu}
                  className="block px-3 py-2 text-xs hover:bg-[var(--bg-hover)] text-[var(--text-primary)]"
                >
                  <div className="font-medium">Export HTML (Redacted)</div>
                  <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                    Masks home and project paths and common credential patterns
                  </div>
                </a>
                <a
                  role="menuitem"
                  aria-describedby="export-privacy-note"
                  href={apiClient.getExportUrl(session.id, false)}
                  download
                  onClick={closeExportMenu}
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
