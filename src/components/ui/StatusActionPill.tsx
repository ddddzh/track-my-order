interface StatusActionPillProps {
  statusLabel: string;
  actionLabel?: string | null;
  actionBg: string;
  actionColor: string;
  onAction?: () => void;
  disabled?: boolean;
  settled?: boolean;
}

/**
 * Pattern #5 + Scheme D (Tonal Surface) unified split-capsule control:
 * Left half: calm white surface with current status.
 * Right half: same-family soft tonal fill (pillBg + pillText) for the canonical next action.
 *   [ Current Status | → Next Action ]
 * When terminal/settled (no actionLabel), renders a calm neutral settled pill.
 */
export function StatusActionPill({
  statusLabel,
  actionLabel,
  actionBg,
  actionColor,
  onAction,
  disabled = false,
  settled = false,
}: StatusActionPillProps) {
  if (!actionLabel || !onAction) {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-black/[0.06] px-2.5 py-0.5 text-[11px] font-semibold text-[#48484A] whitespace-nowrap">
        {settled && <span>✓</span>}
        <span>{statusLabel}</span>
      </span>
    );
  }

  return (
    <div className="inline-flex shrink-0 items-center overflow-hidden rounded-full bg-white/95 text-[11px] shadow-[0_1px_2px_rgba(0,0,0,0.04)] ring-1 ring-black/[0.07]">
      <span className="whitespace-nowrap px-2.5 py-0.5 font-medium text-[#6E6E73]">
        {statusLabel}
      </span>
      <button
        type="button"
        disabled={disabled}
        onClick={(e) => {
          e.stopPropagation();
          onAction();
        }}
        style={{ backgroundColor: actionBg, color: actionColor }}
        className="whitespace-nowrap border-l border-black/[0.06] px-2.5 py-0.5 font-semibold transition hover:brightness-95 active:scale-[0.98] disabled:opacity-40"
      >
        → {actionLabel}
      </button>
    </div>
  );
}
