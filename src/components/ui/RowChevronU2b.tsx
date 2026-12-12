import type { KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';

export interface RowChevronU2bProps {
  /** `'sm'` (14px, mobile inline title chevron) or `'md'` (16px, desktop trailing chevron). */
  size?: 'sm' | 'md';
  className?: string;
}

/**
 * Locked `U2b` trailing/inline monochrome SVG expand chevron:
 * - Zero helper text (never renders "tap to review").
 * - Shifts slightly right and turns `#007AFF` on desktop `group-hover`.
 */
export function RowChevronU2b({ size = 'md', className = '' }: RowChevronU2bProps) {
  const sizeClass = size === 'sm' ? 'h-3.5 w-3.5' : 'h-4 w-4';
  return (
    <ChevronRight
      data-u2b-chevron="true"
      aria-hidden="true"
      strokeWidth={2}
      className={`${sizeClass} shrink-0 text-[#C7C7CC] transition-all duration-150 md:group-hover:translate-x-0.5 md:group-hover:text-[#007AFF] ${className}`}
    />
  );
}

export interface MinimalElementNode {
  tagName?: string;
  getAttribute?: (name: string) => string | null;
  parentElement?: MinimalElementNode | null;
  parentNode?: MinimalElementNode | null;
}

const INTERACTIVE_TAGS = new Set([
  'BUTTON',
  'A',
  'INPUT',
  'SELECT',
  'TEXTAREA',
  'SUMMARY',
  'LABEL',
]);

const INTERACTIVE_ROLES = new Set([
  'button',
  'link',
  'menuitem',
  'checkbox',
  'radio',
  'switch',
  'tab',
]);

/**
 * Returns true if an event originated inside an interactive descendant strictly below
 * `currentTarget`, so an outer `<div role="button">` row never double-triggers when
 * inner buttons, links, inputs, or copy controls are activated.
 */
export function isEventFromNestedInteractive(
  target: MinimalElementNode | EventTarget | null,
  currentTarget: MinimalElementNode | EventTarget | null,
): boolean {
  let node = target as MinimalElementNode | null;
  while (node && node !== currentTarget) {
    const tag = typeof node.tagName === 'string' ? node.tagName.toUpperCase() : '';
    if (INTERACTIVE_TAGS.has(tag)) {
      return true;
    }
    if (typeof node.getAttribute === 'function') {
      const role = node.getAttribute('role')?.toLowerCase() ?? '';
      if (INTERACTIVE_ROLES.has(role)) {
        return true;
      }
      if (node.getAttribute('contenteditable') === 'true') {
        return true;
      }
      if (node.getAttribute('data-row-ignore-activate') === 'true') {
        return true;
      }
    }
    node = node.parentElement ?? node.parentNode ?? null;
  }
  return false;
}

export function shouldActivateRowClick(event: {
  defaultPrevented: boolean;
  target: MinimalElementNode | EventTarget | null;
  currentTarget: MinimalElementNode | EventTarget | null;
}): boolean {
  if (event.defaultPrevented) return false;
  return !isEventFromNestedInteractive(event.target, event.currentTarget);
}

export function shouldActivateRowKeyDown(event: {
  key: string;
  defaultPrevented: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  target: MinimalElementNode | EventTarget | null;
  currentTarget: MinimalElementNode | EventTarget | null;
}): boolean {
  if (event.defaultPrevented) return false;
  if (event.metaKey || event.ctrlKey || event.altKey) return false;
  if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar') {
    return false;
  }
  return !isEventFromNestedInteractive(event.target, event.currentTarget);
}

export interface InteractiveRowProps {
  onActivate: () => void;
  children?: ReactNode;
  ariaLabel?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
  'data-testid'?: string;
}

/**
 * Accessible `<div role="button" tabIndex={0}>` interactive row container paired with `U2b`:
 * - Guarantees inner `<button>` / `<a>` controls (quick actions, tracking links, copy buttons)
 *   are NEVER nested inside a native `<button>`.
 * - Ignores click and Enter/Space keyboard events originating from nested interactive descendants.
 * - Provides Tailwind `group` context for `RowChevronU2b` desktop hover shift + `#007AFF` tint.
 */
export function InteractiveRow({
  onActivate,
  children,
  ariaLabel,
  disabled = false,
  className = '',
  id,
  'data-testid': dataTestId,
}: InteractiveRowProps) {
  const handleClick = (e: MouseEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (shouldActivateRowClick(e)) {
      onActivate();
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (shouldActivateRowKeyDown(e)) {
      e.preventDefault();
      onActivate();
    }
  };

  return (
    <div
      id={id}
      data-testid={dataTestId}
      data-interactive-row="true"
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-label={ariaLabel}
      aria-disabled={disabled || undefined}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      className={`interactive-row focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#007AFF]/35 ${
        disabled ? 'cursor-default opacity-60' : 'group cursor-pointer'
      } ${className}`}
    >
      {children}
    </div>
  );
}
