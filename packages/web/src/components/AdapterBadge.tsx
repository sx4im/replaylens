export function formatAdapterLabel(adapter: string): string {
  if (adapter === 'claude-code') return 'Claude Code';
  if (adapter === 'codex') return 'Codex';
  if (adapter === 'opencode') return 'OpenCode';
  const cleaned = adapter.trim();
  if (!cleaned) return 'Agent';
  return cleaned
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => `${part.slice(0, 1).toUpperCase()}${part.slice(1)}`)
    .join(' ');
}

export interface AdapterBadgeProps {
  adapter: string;
  className?: string;
}

/**
 * Compact adapter badge for built-in and custom adapters.
 * Uses semantic foreground tokens on `--bg-elevated` (verified >= 4.5:1 in dark & light themes).
 */
export function AdapterBadge({ adapter, className = '' }: AdapterBadgeProps) {
  const label = formatAdapterLabel(adapter);
  const toneClass =
    adapter === 'codex'
      ? 'text-[var(--sem-success)] border-[var(--sem-success)]/40'
      : adapter === 'claude-code'
        ? 'text-[var(--accent)] border-[var(--accent)]/40'
        : 'text-[var(--text-secondary)] border-[var(--border-subtle)]';

  return (
    <span
      data-adapter={adapter}
      className={`inline-flex items-center px-1.5 py-0.5 rounded bg-[var(--bg-elevated)] border text-[10px] font-mono font-medium leading-none whitespace-nowrap shrink-0 ${toneClass} ${className}`.trim()}
    >
      {label}
    </span>
  );
}
