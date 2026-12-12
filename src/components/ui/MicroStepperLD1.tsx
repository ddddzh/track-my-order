import { Fragment } from 'react';
import { Package, Store, Truck } from 'lucide-react';
import {
  COMPLETED_OUTCOME_STYLES,
  STEPPER_STAGE_STYLES,
  type CompletedOutcomeKey,
} from '../../lib/stageStyles';
import {
  getCompletedOutcomeLabel,
  type MicroStepperDescriptor,
  type StepperChannel,
  type StepperIconKind,
} from '../../lib/statusEngine';
import { useI18n } from '../../i18n';

export type MicroStepperSize = 'desktop' | 'mobile' | 'responsive';

export interface MicroStepperLD1Props {
  descriptor: MicroStepperDescriptor;
  /**
   * Fixed-slot geometry mode:
   * - `'responsive'` (default): mobile (`38px` rail + `106px` tag) scaling cleanly to desktop (`44px` rail + `114px` tag, total `196px`)
   * - `'desktop'`: locked `196px` column (`18px` icon + `10px` gap + `44px` rail + `10px` gap + `114px` tag)
   * - `'mobile'`: locked `178px` compact row (`18px` icon + `8px` gap + `38px` rail + `8px` gap + `106px` tag)
   */
  size?: MicroStepperSize;
  className?: string;
}

const SIZE_CLASSES: Record<
  MicroStepperSize,
  { container: string; rail: string; tag: string }
> = {
  desktop: {
    container: 'w-[196px] gap-[10px]',
    rail: 'w-[44px]',
    tag: 'w-[114px]',
  },
  mobile: {
    container: 'w-[178px] gap-[8px]',
    rail: 'w-[38px]',
    tag: 'w-[106px]',
  },
  responsive: {
    container: 'w-[178px] gap-[8px] md:w-[196px] md:gap-[10px]',
    rail: 'w-[38px] md:w-[44px]',
    tag: 'w-[106px] md:w-[114px]',
  },
};

function ChannelIcon({ icon, color }: { icon: StepperIconKind; color: string }) {
  const props = {
    className: 'h-3.5 w-3.5 shrink-0',
    strokeWidth: 1.9,
    style: { color },
    'aria-hidden': true as const,
  };

  if (icon === 'truck') {
    return <Truck {...props} />;
  }
  if (icon === 'storefront') {
    return <Store {...props} />;
  }
  // Mail Return MUST use Parcel Box (`Package`), NEVER an envelope icon.
  return <Package {...props} />;
}

/**
 * Locked `LD1 + S1` fixed-geometry micro-stepper:
 * 1) `[18px monochrome SVG channel icon]`: Truck (Deliveries), Parcel Box (Mail Return), Storefront (In-Store S1).
 * 2) `[44px desktop / 38px mobile dot-rail]`: connected 2/3-step nodes with S3d 22% future opacity,
 *    or centered 1-node solid line (`━━◉━━`) in the exact same rail width for 1-step In-Store (`S1`).
 * 3) `[114px desktop / 106px mobile flat status tag]`: `rounded-[5px]`, borderless, ZERO drop-shadow,
 *    `S2a` soft pastel fill + deep text (unified Return purple/indigo across Mail & In-Store).
 * Accessibility: uses `role="img" aria-label="..."` (NEVER `role="status"`).
 */
export function MicroStepperLD1({
  descriptor,
  size = 'responsive',
  className = '',
}: MicroStepperLD1Props) {
  const activeStyle = STEPPER_STAGE_STYLES[descriptor.activePaletteKey];
  const dims = SIZE_CLASSES[size];
  const isSingle = descriptor.isSingleStep || descriptor.steps.length <= 1;

  return (
    <div
      role="img"
      aria-label={descriptor.ariaLabel}
      data-ld1-stepper="true"
      data-ld1-channel={descriptor.channel}
      data-ld1-icon={descriptor.icon}
      data-ld1-section={descriptor.section}
      className={`inline-flex shrink-0 items-center ${dims.container} ${className}`}
    >
      {/* Slot 1: 18px monochrome SVG channel icon */}
      <span
        className="inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center"
        aria-hidden="true"
      >
        <ChannelIcon icon={descriptor.icon} color={activeStyle.iconColor} />
      </span>

      {/* Slot 2: 44px desktop / 38px mobile dot-rail */}
      {isSingle ? (
        <span
          aria-hidden="true"
          data-ld1-rail="single"
          className={`inline-flex h-[14px] shrink-0 items-center ${dims.rail}`}
        >
          <span
            className="h-[2px] flex-1 rounded-l-full"
            style={{ backgroundColor: activeStyle.dotColor }}
          />
          <span
            data-step-key={descriptor.activeStepKey}
            data-step-state="active"
            className="inline-flex h-[10px] w-[10px] shrink-0 items-center justify-center rounded-full"
            style={{ backgroundColor: activeStyle.futureColor }}
          >
            <span
              className="h-[6px] w-[6px] rounded-full"
              style={{ backgroundColor: activeStyle.dotColor }}
            />
          </span>
          <span
            className="h-[2px] flex-1 rounded-r-full"
            style={{ backgroundColor: activeStyle.dotColor }}
          />
        </span>
      ) : (
        <span
          aria-hidden="true"
          data-ld1-rail="multi"
          className={`inline-flex h-[14px] shrink-0 items-center ${dims.rail}`}
        >
          {descriptor.steps.map((step, idx) => {
            const stepStyle = STEPPER_STAGE_STYLES[step.paletteKey];
            const isFuture = step.state === 'future';
            const isActive = step.state === 'active';
            const nextStep = descriptor.steps[idx + 1];
            const nextStyle = nextStep ? STEPPER_STAGE_STYLES[nextStep.paletteKey] : null;
            const segmentColor =
              nextStep && nextStyle
                ? nextStep.state === 'future'
                  ? nextStyle.futureColor
                  : nextStyle.dotColor
                : null;

            return (
              <Fragment key={step.key}>
                {isActive ? (
                  <span
                    data-step-key={step.key}
                    data-step-state="active"
                    className="inline-flex h-[10px] w-[10px] shrink-0 items-center justify-center rounded-full"
                    style={{ backgroundColor: stepStyle.futureColor }}
                  >
                    <span
                      className="h-[6px] w-[6px] rounded-full"
                      style={{ backgroundColor: stepStyle.dotColor }}
                    />
                  </span>
                ) : (
                  <span
                    data-step-key={step.key}
                    data-step-state={step.state}
                    className="h-[6px] w-[6px] shrink-0 rounded-full"
                    style={{
                      backgroundColor: isFuture ? stepStyle.futureColor : stepStyle.dotColor,
                    }}
                  />
                )}
                {segmentColor && (
                  <span
                    data-rail-segment={nextStep.state}
                    className="h-[2px] flex-1"
                    style={{ backgroundColor: segmentColor }}
                  />
                )}
              </Fragment>
            );
          })}
        </span>
      )}

      {/* Slot 3: 114px desktop / 106px mobile flat status tag (borderless, zero shadow) */}
      <span
        aria-hidden="true"
        data-ld1-tag="true"
        title={descriptor.activeLabel}
        style={{
          backgroundColor: activeStyle.tagBg,
          color: activeStyle.tagText,
        }}
        className={`inline-flex h-[22px] shrink-0 items-center justify-center rounded-[5px] px-1.5 text-[11px] font-semibold tracking-[-0.01em] leading-[1.3] shadow-none ${dims.tag}`}
      >
        <span className="min-w-0 truncate leading-[1.3]">{descriptor.activeLabel}</span>
      </span>
    </div>
  );
}

const CHANNEL_STACK_ORDER: Record<StepperChannel, number> = {
  delivery: 0,
  mail_return: 1,
  in_store_return: 2,
};

export interface MicroStepperStackLD1Props {
  steppers: readonly MicroStepperDescriptor[];
  size?: MicroStepperSize;
  className?: string;
}

/**
 * Stacks simultaneous Mail `LD1` directly above In-Store `LD1+S1` with 100% sub-slot alignment.
 * Renders `null` when `steppers` is empty (0-step sections such as `Keep or Return` and `Completed`).
 */
export function MicroStepperStackLD1({
  steppers,
  size = 'responsive',
  className = '',
}: MicroStepperStackLD1Props) {
  if (steppers.length === 0) return null;

  const ordered =
    steppers.length > 1
      ? [...steppers].sort(
          (a, b) => CHANNEL_STACK_ORDER[a.channel] - CHANNEL_STACK_ORDER[b.channel],
        )
      : steppers;

  return (
    <div
      data-ld1-stack="true"
      className={`inline-flex shrink-0 flex-col gap-1.5 ${className}`}
    >
      {ordered.map((descriptor, idx) => (
        <MicroStepperLD1
          key={`${descriptor.section}:${descriptor.channel}:${descriptor.activeStepKey}:${idx}`}
          descriptor={descriptor}
          size={size}
        />
      ))}
    </div>
  );
}

export interface CompletedOutcomeTagProps {
  outcome: CompletedOutcomeKey;
  /** Optional custom label; defaults to localized `getCompletedOutcomeLabel(outcome, locale)`. */
  label?: string;
  /** When true, aligns the flat tag inside the `196px` desktop / `178px` mobile status column. */
  alignInStatusColumn?: boolean;
  size?: MicroStepperSize;
  className?: string;
}

/**
 * 0-step terminal flat outcome badge for `Completed` and `Archive` orders:
 * - No dot-rail, borderless, ZERO drop-shadow (`S2a` flat tag surface).
 * - Consumes `COMPLETED_OUTCOME_STYLES` from `stageStyles.ts`.
 */
export function CompletedOutcomeTag({
  outcome,
  label,
  alignInStatusColumn = false,
  size = 'responsive',
  className = '',
}: CompletedOutcomeTagProps) {
  const { locale } = useI18n();
  const style = COMPLETED_OUTCOME_STYLES[outcome];
  const resolvedLabel = label ?? getCompletedOutcomeLabel(outcome, locale);
  const dims = SIZE_CLASSES[size];

  const badge = (
    <span
      data-completed-outcome={outcome}
      title={resolvedLabel}
      style={{
        backgroundColor: style.bg,
        color: style.text,
      }}
      className={`inline-flex h-[22px] shrink-0 items-center justify-center rounded-[5px] px-2 text-[11px] font-semibold tracking-[-0.01em] leading-[1.3] whitespace-nowrap shadow-none ${
        alignInStatusColumn ? dims.tag : ''
      } ${!alignInStatusColumn ? className : ''}`}
    >
      <span className="min-w-0 truncate leading-[1.3]">{resolvedLabel}</span>
    </span>
  );

  if (!alignInStatusColumn) {
    return badge;
  }

  return (
    <div
      data-completed-outcome-slot="true"
      className={`inline-flex shrink-0 items-center justify-end ${dims.container} ${className}`}
    >
      {badge}
    </div>
  );
}
