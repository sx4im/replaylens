import {
  ArrowClockwise,
  FolderOpen,
  GitBranch,
  MagnifyingGlass,
  WarningCircle,
} from '@phosphor-icons/react';
import { useMemo, useState } from 'react';
import type { SessionListItem } from '../api/types.js';
import {
  formatBytes,
  formatCost,
  formatDuration,
  formatTimestamp,
  formatTokens,
  totalTokens,
} from '../utils/format.js';
import { AdapterBadge, formatAdapterLabel } from './AdapterBadge.js';
import { DropdownSelect } from './DropdownSelect.js';

export type SessionSortKey = 'newest' | 'cost' | 'tokens' | 'findings';

export interface SessionListProps {
  sessions: SessionListItem[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onRefresh?: () => void;
  onSelectSession: (sessionId: string) => void;
}

export function SessionList({
  sessions,
  loading,
  error,
  onRetry,
  onRefresh,
  onSelectSession,
}: SessionListProps) {
  const [query, setQuery] = useState('');
  const [projectFilter, setProjectFilter] = useState<string | null>(null);
  const [adapterFilter, setAdapterFilter] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<SessionSortKey>('newest');

  const adapters = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of sessions) {
      counts.set(s.adapter, (counts.get(s.adapter) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [sessions]);

  const projects = useMemo(() => {
    const names = new Set<string>();
    for (const s of sessions) {
      names.add(s.projectName);
    }
    return Array.from(names).sort();
  }, [sessions]);

  // A disk refresh can remove a filter option and the whole group of filter buttons.
  if (!loading && !error) {
    if (adapterFilter !== null && !adapters.some(([id]) => id === adapterFilter))
      setAdapterFilter(null);
    if (projectFilter !== null && !projects.includes(projectFilter)) setProjectFilter(null);
  }

  const visibleSessions = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = sessions.filter((s) => {
      if (adapterFilter !== null && s.adapter !== adapterFilter) return false;
      if (projectFilter !== null && s.projectName !== projectFilter) return false;
      if (!needle) return true;
      const hay =
        `${s.projectName} ${s.projectPath} ${s.title ?? ''} ${s.id} ${s.gitBranch ?? ''} ${s.adapter} ${formatAdapterLabel(s.adapter)}`.toLowerCase();
      return hay.includes(needle);
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === 'cost') {
        return (b.totals.costUsd ?? -1) - (a.totals.costUsd ?? -1);
      }
      if (sortBy === 'tokens') {
        return totalTokens(b.totals.usage) - totalTokens(a.totals.usage);
      }
      if (sortBy === 'findings') {
        return b.findingCount - a.findingCount;
      }
      const ta = a.startedAt ? Date.parse(a.startedAt) : a.mtimeMs;
      const tb = b.startedAt ? Date.parse(b.startedAt) : b.mtimeMs;
      return tb - ta;
    });
  }, [sessions, query, adapterFilter, projectFilter, sortBy]);

  if (loading) {
    return (
      <section
        data-state="loading"
        aria-label="Loading sessions"
        className="max-w-7xl mx-auto w-full px-4 py-6"
      >
        <div className="h-7 w-48 rounded bg-[var(--bg-elevated)] mb-4" />
        <div className="border border-[var(--border-subtle)] rounded-md overflow-hidden bg-[var(--bg-panel)] divide-y divide-[var(--border-subtle)]">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="h-14 px-4 flex items-center justify-between gap-4">
              <div className="space-y-1.5 flex-1">
                <div className="h-3.5 w-64 rounded bg-[var(--bg-elevated)]" />
                <div className="h-2.5 w-40 rounded bg-[var(--bg-elevated)]" />
              </div>
              <div className="h-3.5 w-24 rounded bg-[var(--bg-elevated)]" />
              <div className="h-3.5 w-16 rounded bg-[var(--bg-elevated)]" />
            </div>
          ))}
        </div>
      </section>
    );
  }

  if (error) {
    return (
      <section
        data-state="error"
        aria-label="Sessions error"
        className="max-w-3xl mx-auto w-full px-4 py-12"
      >
        <div className="border border-[var(--sem-error)]/40 bg-[var(--sem-error-bg)] rounded-md p-5 flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-sm font-semibold text-[var(--text-primary)]">
              Could not load local sessions
            </h1>
            <p className="text-xs text-[var(--text-secondary)] font-mono">{error}</p>
          </div>
          <button
            type="button"
            onClick={onRetry}
            className="pressable inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium bg-[var(--bg-panel)] border border-[var(--border-strong)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer shrink-0"
          >
            <ArrowClockwise size={14} aria-hidden="true" />
            Retry
          </button>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Sessions"
      data-state={visibleSessions.length > 0 ? 'ready' : 'empty'}
      className="max-w-7xl mx-auto w-full px-4 py-5 flex flex-col gap-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-base font-semibold tracking-tight text-[var(--text-primary)]">
            Local Agent Sessions
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">
            {sessions.length} {sessions.length === 1 ? 'session' : 'sessions'} discovered on disk
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="relative flex items-center">
            <span className="sr-only">Search sessions</span>
            <MagnifyingGlass
              size={14}
              className="absolute left-2.5 text-[var(--text-muted)] pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter by project, title, branch…"
              className="h-8 pl-8 pr-3 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] w-60"
            />
          </label>

          <div className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
            <span>Sort</span>
            <DropdownSelect
              ariaLabel="Sort sessions"
              size="md"
              value={sortBy}
              options={[
                { value: 'newest', label: 'Newest' },
                { value: 'cost', label: 'Highest cost' },
                { value: 'tokens', label: 'Most tokens' },
                { value: 'findings', label: 'Most findings' },
              ]}
              onChange={(val) => setSortBy(val as SessionSortKey)}
              triggerClassName="bg-[var(--bg-panel)] min-w-[120px]"
            />
          </div>

          <button
            type="button"
            onClick={onRefresh ?? onRetry}
            aria-label="Refresh sessions"
            title="Rescan local sessions"
            className="pressable h-8 px-2.5 inline-flex items-center gap-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)] text-xs text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
          >
            <ArrowClockwise size={14} aria-hidden="true" />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>
      </div>

      {adapters.length > 1 ? (
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Filter by adapter"
        >
          <button
            type="button"
            aria-pressed={adapterFilter === null}
            onClick={() => setAdapterFilter(null)}
            className={`pressable px-2.5 py-1 rounded text-xs font-mono cursor-pointer border ${
              adapterFilter === null
                ? 'bg-[var(--bg-elevated)] text-[var(--accent)] border-[var(--accent)]/40'
                : 'bg-[var(--bg-panel)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            All agents ({sessions.length})
          </button>
          {adapters.map(([adapterId, count]) => (
            <button
              key={adapterId}
              type="button"
              aria-pressed={adapterFilter === adapterId}
              onClick={() => setAdapterFilter(adapterId)}
              className={`pressable px-2.5 py-1 rounded text-xs font-mono cursor-pointer border ${
                adapterFilter === adapterId
                  ? adapterId === 'codex'
                    ? 'bg-[var(--bg-elevated)] text-[var(--sem-success)] border-[var(--sem-success)]/40'
                    : 'bg-[var(--bg-elevated)] text-[var(--accent)] border-[var(--accent)]/40'
                  : 'bg-[var(--bg-panel)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              {formatAdapterLabel(adapterId)} ({count})
            </button>
          ))}
        </div>
      ) : null}

      {projects.length > 1 ? (
        <div
          className="flex flex-wrap items-center gap-1.5"
          role="group"
          aria-label="Filter by project"
        >
          <button
            type="button"
            aria-pressed={projectFilter === null}
            onClick={() => setProjectFilter(null)}
            className={`pressable px-2.5 py-1 rounded text-xs font-mono cursor-pointer border ${
              projectFilter === null
                ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]/40'
                : 'bg-[var(--bg-panel)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]'
            }`}
          >
            All ({sessions.length})
          </button>
          {projects.map((proj) => (
            <button
              key={proj}
              type="button"
              aria-pressed={projectFilter === proj}
              onClick={() => setProjectFilter(proj)}
              className={`pressable px-2.5 py-1 rounded text-xs font-mono cursor-pointer border ${
                projectFilter === proj
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)] border-[var(--accent)]/40'
                  : 'bg-[var(--bg-panel)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:bg-[var(--bg-hover)]'
              }`}
            >
              {proj}
            </button>
          ))}
        </div>
      ) : null}

      {sessions.length === 0 ? (
        <div className="border border-[var(--border-subtle)] rounded-md bg-[var(--bg-panel)] p-8 text-center space-y-2">
          <FolderOpen size={24} className="mx-auto text-[var(--text-muted)]" aria-hidden="true" />
          <h2 className="text-sm font-medium text-[var(--text-primary)]">No sessions found</h2>
          <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
            ReplayLens looks in{' '}
            <code className="font-mono text-[var(--text-primary)]">~/.claude/projects</code> and{' '}
            <code className="font-mono text-[var(--text-primary)]">~/.codex/sessions</code> by
            default. Use <code className="font-mono">--dir</code> to scan another folder.
          </p>
          <pre className="inline-block max-w-full whitespace-pre-wrap mt-2 px-3 py-1.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-xs font-mono text-[var(--accent)]">
            npx replaylens --dir /path/to/sessions
          </pre>
          <p className="text-xs text-[var(--text-secondary)] max-w-md mx-auto">
            Open a single OpenCode session export with{' '}
            <code className="font-mono text-[var(--accent)]">replaylens ./opencode.json</code>.
          </p>
        </div>
      ) : visibleSessions.length === 0 ? (
        <div className="border border-[var(--border-subtle)] rounded-md bg-[var(--bg-panel)] p-8 text-center text-xs text-[var(--text-secondary)]">
          No sessions match the current search filter.
        </div>
      ) : (
        <div className="border border-[var(--border-subtle)] rounded-md overflow-x-auto bg-[var(--bg-panel)]">
          <table className="w-full text-left border-collapse max-lg:block">
            <thead className="max-lg:sr-only">
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[11px] font-mono uppercase tracking-wider text-[var(--text-secondary)]">
                <th className="py-2.5 px-3 font-medium">Project / Session</th>
                <th className="py-2.5 px-3 font-medium">Started</th>
                <th className="py-2.5 px-3 font-medium text-right">Duration</th>
                <th className="py-2.5 px-3 font-medium text-right">Steps</th>
                <th className="py-2.5 px-3 font-medium text-right">Tokens</th>
                <th className="py-2.5 px-3 font-medium text-right">Cost</th>
                <th className="py-2.5 px-3 font-medium text-right">Findings</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)] max-lg:block">
              {visibleSessions.map((session) => {
                const tokTotal = totalTokens(session.totals.usage);
                return (
                  <tr
                    key={session.id}
                    onClick={() => onSelectSession(session.id)}
                    className="hover:bg-[var(--bg-hover)] cursor-pointer focus-within:bg-[var(--bg-selected)] max-lg:flex max-lg:flex-wrap max-lg:items-center max-lg:gap-x-3 max-lg:gap-y-1.5 max-lg:p-3 max-lg:[&>td]:p-0"
                  >
                    <td className="py-2.5 px-3 max-w-md max-lg:max-w-full max-lg:basis-full min-w-0">
                      <div className="flex items-center gap-2 min-w-0 max-sm:flex-wrap">
                        <AdapterBadge adapter={session.adapter} />
                        <button
                          type="button"
                          aria-label={`Open ${session.title ?? session.id} · ${session.projectName} · ${formatAdapterLabel(session.adapter)}`}
                          className="cursor-pointer text-left text-xs font-semibold text-[var(--text-primary)] truncate max-sm:order-first max-sm:w-full"
                        >
                          {session.title ?? session.id}
                        </button>
                        {session.gitBranch ? (
                          <span className="inline-flex max-w-[55%] items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[10px] font-mono text-[var(--text-secondary)] shrink-0">
                            <GitBranch size={10} className="shrink-0" aria-hidden="true" />
                            <span className="truncate" title={session.gitBranch}>
                              {session.gitBranch}
                            </span>
                          </span>
                        ) : null}
                      </div>
                      <div className="text-[11px] font-mono text-[var(--text-muted)] truncate mt-0.5">
                        {session.projectName} · {formatBytes(session.fileSizeBytes)}
                      </div>
                    </td>
                    <td
                      className="py-2.5 px-3 text-xs font-mono text-[var(--text-secondary)] whitespace-nowrap"
                      title={session.startedAt ?? undefined}
                    >
                      {formatTimestamp(session.startedAt)}
                    </td>
                    <td className="py-2.5 px-3 text-xs font-mono tabular-nums text-right text-[var(--text-secondary)] whitespace-nowrap">
                      {formatDuration(session.durationMs)}
                    </td>
                    <td className="py-2.5 px-3 text-xs font-mono tabular-nums text-right text-[var(--text-primary)]">
                      {session.totals.steps.toLocaleString()}
                      <span className="lg:hidden"> steps</span>
                    </td>
                    <td className="py-2.5 px-3 text-xs font-mono tabular-nums text-right text-[var(--text-secondary)]">
                      {formatTokens(tokTotal)}
                      <span className="lg:hidden"> tok</span>
                    </td>
                    <td className="py-2.5 px-3 text-xs font-mono tabular-nums text-right text-[var(--text-primary)] whitespace-nowrap">
                      {formatCost(session.totals.costUsd, session.totals.hasUnknownModelCost)}
                    </td>
                    <td className="py-2.5 px-3 text-xs font-mono tabular-nums text-right whitespace-nowrap">
                      {session.findingCount > 0 ? (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[var(--sem-warn-bg)] text-[var(--sem-warn)]">
                          <WarningCircle size={12} aria-hidden="true" />
                          {session.findingCount}
                        </span>
                      ) : (
                        <span className="text-[var(--text-muted)]">0</span>
                      )}
                      <span className="lg:hidden">
                        {' '}
                        {session.findingCount === 1 ? 'finding' : 'findings'}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
