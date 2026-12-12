import type { CSSProperties, KeyboardEvent, MouseEvent } from 'react';
import {
  QUICK_ACTION_BUTTON_STYLES,
  type QuickActionTone,
} from '../../lib/stageStyles';

export type QuickActionButtonLayout = 'inline' | 'mobile-2line' | 'mobile-1line';

export interface QuickActionButtonB54Props {
  /** Pure text label ONLY (no icon, no `→` prefix). */
  label: string;
  tone: QuickActionTone;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
  ariaLabel?: string;
  /**
   * Layout mode:
   * - `'inline'` (default): Desktop inline tactile button
   * - `'mobile-2line'`: LM 375px mobile right-bottom fixed `96px` width + 2-line spanning height (`self-stretch min-h-[45px]`)
   * - `'mobile-1line'`: LM 375px mobile right-bottom fixed `96px` width + 1-line spanning height (`self-stretch min-h-[40px]`)
   */
  layout?: QuickActionButtonLayout;
  className?: string;
}

const LAYOUT_CLASSES: Record<QuickActionButtonLayout, string> = {
  inline:
    'inline-flex min-h-[40px] md:min-h-[30px] shrink-0 items-center justify-center px-3 py-1.5 whitespace-nowrap leading-none',
  'mobile-2line':
    'inline-flex w-[96px] min-h-[45px] shrink-0 self-stretch items-center justify-center px-2 py-1.5 text-center leading-tight',
  'mobile-1line':
    'inline-flex w-[96px] min-h-[40px] shrink-0 self-stretch items-center justify-center px-2 py-1.5 text-center leading-tight',
};

/**
 * Locked `B5-4` tactile light-pastel quick action button:
 * - `rounded-[8px]`, pure text ONLY (NO action icon, NO `→` prefix).
 * - Exact light pastel fill + `1px` translucent tonal border + top inner white highlight
 *   + `1.5px` tonal bottom relief lip (`active:translate-y-[1px]`) from `QUICK_ACTION_BUTTON_STYLES`.
 * - Calls `e.stopPropagation()` on click and keyboard activation so nested rows never double-trigger.
 * - Supports both desktop inline mode and `LM` 375px mobile mode (`w-[96px] shrink-0`, `>= 40px` hit target).
 */
export function QuickActionButtonB54({
  label,
  tone,
  onClick,
  disabled = false,
  title,
  ariaLabel,
  layout = 'inline',
  className = '',
}: QuickActionButtonB54Props) {
  const token = QUICK_ACTION_BUTTON_STYLES[tone];

  const buttonStyle = {
    '--b54-bg': token.bg,
    '--b54-hover-bg': token.hoverBg,
    '--b54-color': token.color,
    '--b54-border': token.border,
    '--b54-shadow': token.boxShadow,
    '--b54-active-shadow': token.activeBoxShadow,
  } as CSSProperties;

  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (!disabled) {
      onClick();
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
      e.stopPropagation();
    }
  };

  return (
    <button
      type="button"
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      data-b54-button="true"
      data-b54-tone={tone}
      data-b54-layout={layout}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      style={buttonStyle}
      className={`b54-btn rounded-[8px] text-[12px] font-semibold tracking-[-0.01em] active:translate-y-[1px] disabled:active:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007AFF]/40 disabled:cursor-not-allowed disabled:opacity-45 ${LAYOUT_CLASSES[layout]} ${className}`}
    >
      {label}
    </button>
  );
}
