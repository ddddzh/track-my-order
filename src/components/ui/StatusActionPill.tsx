import type { CSSProperties, KeyboardEvent, MouseEvent } from 'react';
import { Check } from 'lucide-react';
import {
  QUICK_ACTION_BUTTON_STYLES,
  hexToRgba,
  type QuickActionTone,
} from '../../lib/stageStyles';

export {
  QuickActionButtonB54,
  type QuickActionButtonB54Props,
  type QuickActionButtonLayout,
} from './QuickActionButtonB54';

export interface StatusActionPillProps {
  statusLabel?: string | null;
  actionLabel?: string | null;
  actionBg?: string;
  actionColor?: string;
  tone?: QuickActionTone;
  onAction?: () => void;
  disabled?: boolean;
  settled?: boolean;
}

/**
 * Backward-compatible status + next-action control used by detail sheets.
 * Routes both `tone` and legacy `actionBg` / `actionColor` callers through the locked
 * `B5-4` tonal recipe (`.b54-btn` CSS vars, 1px translucent tonal border, inner highlight,
 * 1.5px tonal bottom relief lip, pure text with no `→` prefix, and >=40px mobile touch target).
 */
export function StatusActionPill({
  statusLabel,
  actionLabel,
  actionBg,
  actionColor,
  tone,
  onAction,
  disabled = false,
  settled = false,
}: StatusActionPillProps) {
  if (!actionLabel || !onAction) {
    if (!statusLabel) return null;
    return (
      <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-[5px] bg-[#F2F3F6] px-2.5 py-0.5 text-[11px] font-semibold text-[#52525B] shadow-none">
        {settled && <Check className="h-3 w-3 shrink-0" strokeWidth={2.2} aria-hidden="true" />}
        <span>{statusLabel}</span>
      </span>
    );
  }

  const token = tone ? QUICK_ACTION_BUTTON_STYLES[tone] : null;
  const resolvedBg = token?.bg ?? actionBg ?? QUICK_ACTION_BUTTON_STYLES.blue.bg;
  const resolvedColor = token?.color ?? actionColor ?? QUICK_ACTION_BUTTON_STYLES.blue.color;
  const tonalBorder = `1px solid ${hexToRgba(resolvedColor, 0.14)}`;
  const tonalLip = hexToRgba(resolvedColor, 0.22);

  const actionStyle = {
    '--b54-bg': resolvedBg,
    '--b54-hover-bg': token?.hoverBg ?? resolvedBg,
    '--b54-color': resolvedColor,
    '--b54-border': token?.border ?? tonalBorder,
    '--b54-shadow':
      token?.boxShadow ??
      `inset 0 1px 0 rgba(255,255,255,0.65), 0 1.5px 0 ${tonalLip}, 0 2px 4px rgba(0,0,0,0.04)`,
    '--b54-active-shadow':
      token?.activeBoxShadow ??
      `inset 0 1px 0 rgba(255,255,255,0.45), 0 0.5px 0 ${tonalLip}`,
  } as CSSProperties;

  const handleClick = (e: MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (!disabled) {
      onAction();
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
      e.stopPropagation();
    }
  };

  return (
    <div className="inline-flex shrink-0 items-center gap-1.5 text-[11px]">
      {statusLabel && (
        <span
          data-status-action-prefix="true"
          className="whitespace-nowrap rounded-[5px] bg-[#F2F3F6] px-2 py-1 font-medium leading-none text-[#52525B] shadow-none"
        >
          {statusLabel}
        </span>
      )}
      <button
        type="button"
        disabled={disabled}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        style={actionStyle}
        className={`b54-btn ${
          token ? '' : 'hover:brightness-95'
        } inline-flex min-h-[40px] md:min-h-[28px] shrink-0 items-center justify-center whitespace-nowrap rounded-[8px] px-2.5 py-1 text-[11.5px] font-semibold leading-none active:translate-y-[1px] disabled:active:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007AFF]/40 disabled:cursor-not-allowed disabled:opacity-45`}
      >
        {actionLabel}
      </button>
    </div>
  );
}
