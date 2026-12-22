import { useEffect } from 'react';
import type { InspectorTab } from '../router.js';

export interface KeyboardNavHandlers {
  enabled: boolean;
  timelineActive?: boolean;
  /** When true (e.g., ShortcutHelpModal is open), only Escape and ? are active. */
  modalOpen?: boolean;
  onNextStep: () => void;
  onPrevStep: () => void;
  onFirstStep: () => void;
  onLastStep: () => void;
  onFocusSearch: () => void;
  onEscape: () => void;
  onSelectTab: (tab: InspectorTab) => void;
  onToggleHelp: () => void;
  onPrevDiffStep?: () => void;
  onNextDiffStep?: () => void;
}

export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

/**
 * Global DevTools keyboard navigation hook.
 * Respects input focus so typing in search/select controls is never hijacked.
 */
export function useKeyboardNav(handlers: KeyboardNavHandlers): void {
  useEffect(() => {
    if (!handlers.enabled) return;

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }

      if (e.key === 'Escape') {
        if (
          document.activeElement instanceof HTMLElement &&
          isEditableTarget(document.activeElement)
        ) {
          document.activeElement.blur();
        }
        handlers.onEscape();
        return;
      }

      if (isEditableTarget(e.target)) {
        return;
      }

      if (handlers.modalOpen) {
        if (e.key === '?') {
          e.preventDefault();
          handlers.onToggleHelp();
        }
        return;
      }

      if (
        handlers.timelineActive === false &&
        ['j', 'k', 'g', 'G', 'ArrowDown', 'ArrowUp'].includes(e.key)
      ) {
        return;
      }

      switch (e.key) {
        case 'j':
        case 'ArrowDown':
          e.preventDefault();
          handlers.onNextStep();
          break;
        case 'k':
        case 'ArrowUp':
          e.preventDefault();
          handlers.onPrevStep();
          break;
        case 'g':
          e.preventDefault();
          handlers.onFirstStep();
          break;
        case 'G':
          e.preventDefault();
          handlers.onLastStep();
          break;
        case '/':
          e.preventDefault();
          handlers.onFocusSearch();
          break;
        case '1':
          e.preventDefault();
          handlers.onSelectTab('timeline');
          break;
        case '2':
          e.preventDefault();
          handlers.onSelectTab('diff');
          break;
        case '3':
          e.preventDefault();
          handlers.onSelectTab('findings');
          break;
        case '?':
          e.preventDefault();
          handlers.onToggleHelp();
          break;
        case '[':
          if (handlers.onPrevDiffStep) {
            e.preventDefault();
            handlers.onPrevDiffStep();
          }
          break;
        case ']':
          if (handlers.onNextDiffStep) {
            e.preventDefault();
            handlers.onNextDiffStep();
          }
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handlers]);
}
