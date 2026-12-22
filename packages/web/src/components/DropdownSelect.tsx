import { CaretDown, Check } from '@phosphor-icons/react';
import { useEffect, useId, useRef, useState } from 'react';

export interface DropdownOption {
  value: string;
  label: string;
  title?: string;
}

export interface DropdownSelectProps {
  ariaLabel: string;
  value: string;
  options: readonly DropdownOption[];
  onChange: (value: string) => void;
  size?: 'sm' | 'md';
  triggerClassName?: string;
}

/**
 * Accessible custom dropdown select with guaranteed cross-browser flexbox
 * vertical text centering, single Phosphor chevron, and full arrow-key navigation
 * (avoids Linux/Chromium native `<select>` baseline shift and duplicate arrow rendering).
 */
export function DropdownSelect({
  ariaLabel,
  value,
  options,
  onChange,
  size = 'sm',
  triggerClassName = '',
}: DropdownSelectProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const listboxId = useId();

  const selectedIndex = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const selected = options[selectedIndex] ?? options[0];

  const openMenu = (startIdx = selectedIndex): void => {
    setActiveIndex(options.length > 0 ? Math.min(Math.max(0, startIdx), options.length - 1) : 0);
    setOpen(true);
  };

  useEffect(() => {
    if (open) listRef.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    listRef.current?.children[activeIndex]?.scrollIntoView?.({ block: 'nearest' });
  }, [open, activeIndex]);

  useEffect(() => {
    if (!open) return undefined;
    const dismissOutside = (e: Event): void => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Tab') {
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }
      if (options.length === 0 || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex((prev) => (prev + 1) % options.length);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex((prev) => (prev - 1 + options.length) % options.length);
      } else if (e.key === 'Home') {
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        e.stopPropagation();
        setActiveIndex(options.length - 1);
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        const opt = options[activeIndex];
        if (opt) {
          onChange(opt.value);
        }
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', dismissOutside);
    document.addEventListener('focusin', dismissOutside);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', dismissOutside);
      document.removeEventListener('focusin', dismissOutside);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, activeIndex, options, onChange]);

  const heightClass = size === 'md' ? 'h-8' : 'h-7';
  const activeOptionId =
    open && options[activeIndex] ? `${listboxId}-opt-${activeIndex}` : undefined;

  return (
    <div
      ref={rootRef}
      data-state={open ? 'open' : 'closed'}
      className="relative inline-flex min-w-0"
    >
      <button
        ref={triggerRef}
        type="button"
        aria-label={selected ? `${ariaLabel}, ${selected.label}` : ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        onClick={() => (open ? setOpen(false) : openMenu(selectedIndex))}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            openMenu(selectedIndex);
          }
        }}
        title={selected?.title ?? selected?.label}
        className={`pressable ${heightClass} inline-flex items-center justify-between gap-2 px-2.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-hover)] text-xs font-mono leading-none text-[var(--text-primary)] cursor-pointer whitespace-nowrap ${triggerClassName}`}
      >
        <span className="truncate">{selected?.label ?? ''}</span>
        <CaretDown
          size={12}
          className={`shrink-0 text-[var(--text-muted)] transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {open ? (
        <ul
          ref={listRef}
          id={listboxId}
          role="listbox"
          tabIndex={-1}
          onKeyDown={(e) => e.stopPropagation()}
          aria-label={ariaLabel}
          aria-activedescendant={activeOptionId}
          className="absolute left-0 top-full mt-1 z-40 min-w-full max-w-[280px] max-h-64 overflow-y-auto rounded border border-[var(--border-strong)] bg-[var(--bg-panel)] shadow-xl py-1"
        >
          {options.map((opt, idx) => {
            const isSelected = opt.value === value;
            const isHighlighted = idx === activeIndex;
            return (
              <li
                key={opt.value}
                id={`${listboxId}-opt-${idx}`}
                role="option"
                aria-selected={isSelected}
                title={opt.title ?? opt.label}
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                  triggerRef.current?.focus();
                }}
                className={`px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs font-mono cursor-pointer ${
                  isSelected
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : isHighlighted
                      ? 'bg-[var(--bg-hover)] text-[var(--text-primary)]'
                      : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                }`}
              >
                <span className="truncate">{opt.label}</span>
                {isSelected ? <Check size={12} className="shrink-0" aria-hidden="true" /> : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
