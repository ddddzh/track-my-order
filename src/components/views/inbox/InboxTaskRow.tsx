import type { S5aCountdownDisplay } from '../../../lib/returnWindow';
import type {
  InboxSectionKey,
  MicroStepperDescriptor,
  UnitBreakdownChip,
} from '../../../lib/statusEngine';
import { OrderTitleText } from '../../ui/OrderTitleText';
import { MicroStepperStackLD1 } from '../../ui/MicroStepperLD1';
import { UnitChipsC1 } from '../../ui/UnitChipsC1';
import { QuickActionButtonB54, type QuickActionButtonLayout } from '../../ui/QuickActionButtonB54';
import { TrackingLinkWithCopy } from '../../ui/TrackingLinkWithCopy';
import { ReturnCountdownS5a } from '../../ui/ReturnCountdownS5a';
import { InteractiveRow, RowChevronU2b } from '../../ui/RowChevronU2b';
import {
  resolveMobileButtonLayout,
  type InboxActionDescriptor,
  type InboxActionEffect,
  type InboxRowTracking,
} from './inboxQuickActions';

interface InboxRowContentProps {
  section: InboxSectionKey;
  title: string;
  steppers: readonly MicroStepperDescriptor[];
  visibleChips: readonly UnitBreakdownChip[];
  tracking: InboxRowTracking | null;
  countdown: S5aCountdownDisplay | null;
  hasVisibleCountdown: boolean;
  action: InboxActionDescriptor | null;
  canEdit: boolean;
  disabled: boolean;
  onAction: (effect: InboxActionEffect) => void;
}

function InboxTaskRowDesktop({
  section,
  title,
  steppers,
  visibleChips,
  tracking,
  countdown,
  hasVisibleCountdown,
  action,
  canEdit,
  disabled,
  onAction,
}: InboxRowContentProps) {
  const hasSteppers = steppers.length > 0;
  const hasMeta = visibleChips.length > 0 || Boolean(tracking);

  return (
    <div
      data-inbox-row-desktop="true"
      data-inbox-section={section}
      className="hidden items-center gap-3 md:flex"
    >
      <div className={`min-w-0 flex-1 ${hasMeta ? 'space-y-1.5' : ''}`}>
        <OrderTitleText
          title={title}
          className="block truncate text-[14.5px] leading-snug tracking-tight text-[#1C1C1E]"
        />
        {hasMeta && (
          <div data-inbox-meta="desktop" className="flex min-w-0 flex-wrap items-center gap-1.5">
            <UnitChipsC1 chips={visibleChips} />
            {tracking && (
              <TrackingLinkWithCopy
                carrier={tracking.carrier}
                trackingNumber={tracking.trackingNumber}
                trackingUrl={tracking.trackingUrl}
                compact
                truncate
              />
            )}
          </div>
        )}
      </div>

      <div
        data-inbox-status-col="true"
        data-inbox-section={section}
        data-status-empty={hasSteppers ? 'false' : 'true'}
        className="flex w-[196px] shrink-0 items-center justify-end"
      >
        {hasSteppers && <MicroStepperStackLD1 steppers={steppers} size="desktop" />}
      </div>

      <div data-inbox-right-cluster="desktop" className="flex shrink-0 items-center gap-2.5">
        <div
          data-inbox-countdown-slot="desktop"
          className="flex w-[90px] shrink-0 items-center justify-end"
        >
          {hasVisibleCountdown && countdown && <ReturnCountdownS5a countdown={countdown} />}
        </div>

        {canEdit && (
          <div
            data-inbox-action-slot="desktop"
            className="flex w-[104px] shrink-0 items-center justify-end"
          >
            {action && (
              <QuickActionButtonB54
                label={action.label}
                tone={action.tone}
                title={action.tooltip}
                layout="inline"
                disabled={disabled}
                onClick={() => onAction(action.effect)}
              />
            )}
          </div>
        )}

        <div className="flex w-[16px] shrink-0 items-center justify-end">
          <RowChevronU2b size="md" />
        </div>
      </div>
    </div>
  );
}

function InboxTaskRowMobile({
  section,
  title,
  steppers,
  visibleChips,
  tracking,
  countdown,
  hasVisibleCountdown,
  action,
  canEdit,
  disabled,
  leftLineCount,
  mobileButtonLayout,
  onAction,
}: InboxRowContentProps & {
  leftLineCount: number;
  mobileButtonLayout: QuickActionButtonLayout;
}) {
  const hasSteppers = steppers.length > 0;
  const hasMeta = visibleChips.length > 0 || Boolean(tracking);
  const showAction = canEdit && Boolean(action);
  const showMobileRow2 = leftLineCount > 0 || showAction;

  return (
    <div data-inbox-row-mobile="true" data-inbox-section={section} className="block md:hidden">
      <div data-lm-row="1" className="flex items-center justify-between gap-2">
        <div data-lm-title-group="true" className="flex min-w-0 flex-1 items-center gap-0.5">
          <OrderTitleText
            title={title}
            className="min-w-0 truncate text-[14px] leading-snug tracking-tight text-[#1C1C1E]"
          />
          <RowChevronU2b size="sm" />
        </div>
        {hasVisibleCountdown && countdown && (
          <div data-lm-countdown-slot="true" className="flex shrink-0 items-center justify-end">
            <ReturnCountdownS5a countdown={countdown} />
          </div>
        )}
      </div>

      {showMobileRow2 && (
        <div
          data-lm-row="2"
          data-lm-left-lines={leftLineCount}
          className="mt-2 flex items-stretch justify-between gap-2"
        >
          <div className="flex min-w-0 flex-1 flex-col justify-center gap-1.5">
            {hasSteppers && <MicroStepperStackLD1 steppers={steppers} size="mobile" />}
            {hasMeta && (
              <div data-inbox-meta="mobile" className="flex min-w-0 flex-wrap items-center gap-1.5">
                <UnitChipsC1 chips={visibleChips} />
                {tracking && (
                  <TrackingLinkWithCopy
                    carrier={tracking.carrier}
                    trackingNumber={tracking.trackingNumber}
                    trackingUrl={tracking.trackingUrl}
                    compact
                    truncate
                  />
                )}
              </div>
            )}
          </div>

          {showAction && action && (
            <QuickActionButtonB54
              label={action.label}
              tone={action.tone}
              title={action.tooltip}
              layout={mobileButtonLayout}
              disabled={disabled}
              onClick={() => onAction(action.effect)}
            />
          )}
        </div>
      )}
    </div>
  );
}

interface InboxTaskRowProps {
  testId: string;
  section: InboxSectionKey;
  title: string;
  steppers: readonly MicroStepperDescriptor[];
  unitBreakdown: readonly UnitBreakdownChip[];
  tracking?: InboxRowTracking | null;
  countdown?: S5aCountdownDisplay | null;
  action?: InboxActionDescriptor | null;
  canEdit: boolean;
  disabled: boolean;
  onActivate: () => void;
  onAction: (effect: InboxActionEffect) => void;
}

export function InboxTaskRow({
  testId,
  section,
  title,
  steppers,
  unitBreakdown,
  tracking = null,
  countdown = null,
  action = null,
  canEdit,
  disabled,
  onActivate,
  onAction,
}: InboxTaskRowProps) {
  const visibleChips = unitBreakdown.filter((chip) => chip.count > 0);
  const hasMeta = visibleChips.length > 0 || Boolean(tracking);
  const hasVisibleCountdown = Boolean(
    countdown && countdown.visible && countdown.tier && countdown.label,
  );
  const { leftLineCount, buttonLayout: mobileButtonLayout } = resolveMobileButtonLayout(
    steppers.length,
    hasMeta,
  );

  const contentProps: InboxRowContentProps = {
    section,
    title,
    steppers,
    visibleChips,
    tracking,
    countdown,
    hasVisibleCountdown,
    action,
    canEdit,
    disabled,
    onAction,
  };

  return (
    <InteractiveRow
      onActivate={onActivate}
      ariaLabel={title}
      data-testid={testId}
      className="px-3.5 py-3 text-left transition-colors hover:bg-black/[0.02] active:bg-black/[0.035] md:px-4 md:py-3.5"
    >
      <InboxTaskRowDesktop {...contentProps} />
      <InboxTaskRowMobile
        {...contentProps}
        leftLineCount={leftLineCount}
        mobileButtonLayout={mobileButtonLayout}
      />
    </InteractiveRow>
  );
}
