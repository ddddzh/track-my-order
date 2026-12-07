export interface FixedStatusSlot {
  label: string;
  count: number;
  bg: string;
  text: string;
}

/**
 * Fixed-position status counters for each lifecycle zone.
 * Slots never shift horizontally; zero counts render in soft gray-30 placeholder style.
 */
export function FixedStatusSlots({ slots }: { slots: FixedStatusSlot[] }) {
  const minW = slots.length >= 5 ? '50px' : '56px';
  return (
    <div
      className="grid shrink-0 gap-1 text-center"
      style={{ gridTemplateColumns: `repeat(${slots.length}, minmax(${minW}, auto))` }}
    >
      {slots.map((slot) => {
        if (slot.count > 0) {
          return (
            <div
              key={slot.label}
              style={{ backgroundColor: slot.bg, color: slot.text }}
              className="whitespace-nowrap rounded-lg px-2 py-0.5 text-[11px] font-semibold tabular-nums"
            >
              {slot.label} {slot.count}
            </div>
          );
        }
        return (
          <div
            key={slot.label}
            style={{
              backgroundColor: 'rgba(60, 60, 67, 0.05)',
              color: 'rgba(60, 60, 67, 0.34)',
            }}
            className="whitespace-nowrap rounded-lg px-2 py-0.5 text-[11px] tabular-nums"
          >
            {slot.label} 0
          </div>
        );
      })}
    </div>
  );
}
