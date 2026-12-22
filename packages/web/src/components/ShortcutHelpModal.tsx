import { X } from '@phosphor-icons/react';
import { useEffect, useRef } from 'react';

export interface ShortcutHelpModalProps {
  open: boolean;
  onClose: () => void;
}

const SHORTCUTS: Array<{ keys: string[]; description: string }> = [
  { keys: ['j', '↓'], description: 'Select next step in timeline' },
  { keys: ['k', '↑'], description: 'Select previous step in timeline' },
  { keys: ['g', 'G'], description: 'Jump to first / last step' },
  { keys: ['/'], description: 'Focus timeline search box' },
  { keys: ['1', '2', '3'], description: 'Switch Timeline / Diff Scrubber / Findings' },
  { keys: ['[', ']'], description: 'Scrub to previous / next file mutation in Diff Scrubber' },
  { keys: ['?'], description: 'Toggle keyboard shortcuts help' },
  { keys: ['Esc'], description: 'Close modal or blur search input' },
];

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function ShortcutHelpModal({ open, onClose }: ShortcutHelpModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const priorFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    priorFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeBtnRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== 'Tab' || !dialogRef.current) return;
      const focusables = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (!first || !last) return;

      if (e.shiftKey) {
        if (
          document.activeElement === first ||
          !dialogRef.current.contains(document.activeElement)
        ) {
          e.preventDefault();
          last.focus();
        }
      } else if (
        document.activeElement === last ||
        !dialogRef.current.contains(document.activeElement)
      ) {
        e.preventDefault();
        first.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      if (priorFocusRef.current && priorFocusRef.current.isConnected) {
        priorFocusRef.current.focus();
      }
      priorFocusRef.current = null;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md max-h-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] shadow-2xl overflow-y-auto"
      >
        <div className="sticky top-0 bg-[var(--bg-panel)] px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <h2
            id="shortcuts-modal-title"
            className="text-sm font-semibold text-[var(--text-primary)]"
          >
            Keyboard Shortcuts
          </h2>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label="Close keyboard shortcuts"
            className="pressable p-1 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
          >
            <X size={15} aria-hidden="true" />
          </button>
        </div>

        <ul className="divide-y divide-[var(--border-subtle)]">
          {SHORTCUTS.map((item) => (
            <li
              key={item.description}
              className="px-4 py-2.5 flex items-center justify-between gap-4"
            >
              <span className="text-xs text-[var(--text-secondary)]">{item.description}</span>
              <span className="flex items-center gap-1 shrink-0">
                {item.keys.map((k) => (
                  <kbd
                    key={k}
                    className="px-1.5 py-0.5 rounded border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[11px] font-mono text-[var(--text-primary)]"
                  >
                    {k}
                  </kbd>
                ))}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
