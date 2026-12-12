export {
  CompletedOutcomeTag,
  MicroStepperLD1,
  MicroStepperStackLD1,
  type CompletedOutcomeTagProps,
  type MicroStepperLD1Props,
  type MicroStepperSize,
  type MicroStepperStackLD1Props,
} from './MicroStepperLD1';

export interface FixedStatusSlot {
  label: string;
  count: number;
  bg: string;
  text: string;
}

/**
 * Legacy fixed-position status counters for detail lifecycle zones.
 * Preserved for backward compatibility alongside `MicroStepperLD1`.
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
              className="whitespace-nowrap rounded-[5px] px-2 py-0.5 text-[11px] font-semibold tabular-nums shadow-none"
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
            className="whitespace-nowrap rounded-[5px] px-2 py-0.5 text-[11px] tabular-nums shadow-none"
          >
            {slot.label} 0
          </div>
        );
      })}
    </div>
  );
}
