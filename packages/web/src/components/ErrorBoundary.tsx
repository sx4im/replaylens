import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Top-level React error boundary preventing an unhandled render exception
 * from blanking the entire DevTools window.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public override state: ErrorBoundaryState = { error: null };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  public override componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Error is rendered in fallback UI; ReplayLens never reports errors externally.
  }

  public override render(): ReactNode {
    if (this.state.error) {
      return (
        <div
          role="alert"
          className="h-full min-h-screen flex items-center justify-center p-6 bg-[var(--bg-canvas)] text-[var(--text-primary)]"
        >
          <div className="max-w-lg w-full rounded-md border border-[var(--sem-error)]/40 bg-[var(--bg-panel)] p-5 space-y-3">
            <h1 className="text-sm font-semibold text-[var(--text-primary)]">
              ReplayLens encountered an unexpected UI error
            </h1>
            <p className="text-xs font-mono text-[var(--text-secondary)] break-words">
              {this.state.error.message || 'Unknown render error'}
            </p>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="pressable px-3 py-1.5 rounded text-xs font-medium bg-[var(--accent-soft)] text-[var(--accent)] border border-[var(--accent)]/40 hover:bg-[var(--accent)]/20 cursor-pointer"
              >
                Reload ReplayLens
              </button>
              <a
                href="/"
                className="px-3 py-1.5 rounded text-xs font-medium bg-[var(--bg-elevated)] text-[var(--text-secondary)] border border-[var(--border-subtle)] hover:text-[var(--text-primary)]"
              >
                Back to Sessions
              </a>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
