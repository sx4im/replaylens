import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useKeyboardNav } from '../hooks/useKeyboardNav.js';
import { ShortcutHelpModal } from './ShortcutHelpModal.js';

function relativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
  const toLinear = (c: number): number =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function KeyboardHarness(props: {
  onNext: () => void;
  onPrev: () => void;
  onSearch: () => void;
  onHelp: () => void;
}) {
  useKeyboardNav({
    enabled: true,
    onNextStep: props.onNext,
    onPrevStep: props.onPrev,
    onFirstStep: vi.fn(),
    onLastStep: vi.fn(),
    onFocusSearch: props.onSearch,
    onEscape: vi.fn(),
    onSelectTab: vi.fn(),
    onToggleHelp: props.onHelp,
  });
  return (
    <div>
      <input aria-label="search-box" />
    </div>
  );
}

describe('Accessibility, WCAG AA contrast, and keyboard navigation (T-035)', () => {
  afterEach(cleanup);

  it('meets WCAG AA (>= 4.5:1) contrast for all text and semantic tokens in dark and light themes', () => {
    const darkBgs = ['#0a0b0d', '#111318', '#181b22', '#132535'];
    const darkFgs = ['#f1f5f9', '#a1abbc', '#8f9bb0', '#38bdf8', '#34d399', '#fbbf24', '#fb7185'];
    for (const bg of darkBgs) {
      for (const fg of darkFgs) {
        expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5);
      }
    }

    const lightBgs = ['#f8f9fb', '#ffffff', '#f1f3f7', '#e0f2fe'];
    const lightFgs = ['#0f172a', '#475569', '#5b6778', '#0369a1', '#036d50', '#92400e', '#be123c'];
    for (const bg of lightBgs) {
      for (const fg of lightFgs) {
        expect(contrastRatio(fg, bg)).toBeGreaterThanOrEqual(4.5);
      }
    }
    // Light text on the blended warning pill and added diff line backgrounds.
    expect(contrastRatio('#92400e', '#e7dfdd')).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio('#036d50', '#ddebe9')).toBeGreaterThanOrEqual(4.5);
  });

  it('handles j/k/slash/? shortcuts and ignores them while typing in an input', () => {
    const onNext = vi.fn();
    const onPrev = vi.fn();
    const onSearch = vi.fn();
    const onHelp = vi.fn();
    render(<KeyboardHarness onNext={onNext} onPrev={onPrev} onSearch={onSearch} onHelp={onHelp} />);

    fireEvent.keyDown(window, { key: 'j' });
    fireEvent.keyDown(window, { key: 'k' });
    fireEvent.keyDown(window, { key: '/' });
    fireEvent.keyDown(window, { key: '?' });
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(onPrev).toHaveBeenCalledTimes(1);
    expect(onSearch).toHaveBeenCalledTimes(1);
    expect(onHelp).toHaveBeenCalledTimes(1);

    // Typing inside input must NOT fire navigation shortcuts
    const input = screen.getByLabelText('search-box');
    fireEvent.keyDown(input, { key: 'j' });
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it('renders ShortcutHelpModal as an accessible dialog, focuses close on open, and restores focus on close', () => {
    const trigger = document.createElement('button');
    trigger.textContent = 'Trigger';
    document.body.appendChild(trigger);
    trigger.focus();

    const onClose = vi.fn();
    const { rerender } = render(<ShortcutHelpModal open={true} onClose={onClose} />);
    const dialog = screen.getByRole('dialog', { name: 'Keyboard Shortcuts' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');

    const closeBtn = screen.getByRole('button', { name: 'Close keyboard shortcuts' });
    expect(document.activeElement).toBe(closeBtn);

    fireEvent.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);

    rerender(<ShortcutHelpModal open={false} onClose={onClose} />);
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });
});
