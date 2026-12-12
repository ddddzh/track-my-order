import { UNIT_CHIP_STYLES } from '../../lib/stageStyles';
import type { UnitBreakdownChip } from '../../lib/statusEngine';

export interface UnitChipC1Props {
  chip: UnitBreakdownChip;
  className?: string;
}

/**
 * Single locked `C1` unit breakdown capsule (`Label ×N`):
 * - `rounded-full`, `21px` height, `11px` text, borderless, zero shadow.
 * - Selective accent pastel for active states (`pending`, `return`, `in_transit`, `unshipped`)
 *   vs quiet light gray (`#F2F3F6` bg / `#71717A` label / `#52525B` semibold count) for settled (`keep`, `refunded`).
 */
export function UnitChipC1({ chip, className = '' }: UnitChipC1Props) {
  if (chip.count <= 0) return null;

  const style = UNIT_CHIP_STYLES[chip.kind];
  const isAccent = style.emphasis === 'accent';

  return (
    <span
      data-c1-chip={chip.kind}
      data-c1-emphasis={style.emphasis}
      style={{ backgroundColor: style.bg }}
      className={`inline-flex h-[21px] shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2 text-[11px] leading-none shadow-none ${className}`}
    >
      <span
        style={{ color: style.labelColor }}
        className={isAccent ? 'font-medium' : 'font-normal'}
      >
        {chip.label}
      </span>
      <span
        style={{ color: style.countColor }}
        className={`tabular-nums ${isAccent ? 'font-bold' : 'font-semibold'}`}
      >
        ×{chip.count}
      </span>
    </span>
  );
}

export interface UnitChipsC1Props {
  chips: readonly UnitBreakdownChip[];
  className?: string;
}

/**
 * Renders a row of `C1` unit breakdown chips (`Label ×N`).
 * Returns `null` when empty (e.g. single-item unsplit orders or cancelled orders).
 */
export function UnitChipsC1({ chips, className = '' }: UnitChipsC1Props) {
  const visible = chips.filter((chip) => chip.count > 0);
  if (visible.length === 0) return null;

  return (
    <div
      data-c1-chips="true"
      className={`flex flex-wrap items-center gap-1.5 ${className}`}
    >
      {visible.map((chip) => (
        <UnitChipC1 key={chip.kind} chip={chip} />
      ))}
    </div>
  );
}
