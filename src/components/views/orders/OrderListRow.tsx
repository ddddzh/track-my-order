import { CreditCard } from 'lucide-react';
import type { EntityRecord } from '../../../types/domain';
import { formatUsd } from '../../../lib/id';
import type { ClassifiedOrderEntry, OrdersSectionKey } from '../../../lib/statusEngine';
import { OrderTitleText } from '../../ui/OrderTitleText';
import { CompletedOutcomeTag, MicroStepperStackLD1 } from '../../ui/MicroStepperLD1';
import { UnitChipsC1 } from '../../ui/UnitChipsC1';
import { TrackingLinkWithCopy } from '../../ui/TrackingLinkWithCopy';
import { ReturnCountdownS5a } from '../../ui/ReturnCountdownS5a';
import { InteractiveRow, RowChevronU2b } from '../../ui/RowChevronU2b';
import {
  buildCanonicalOrderTitle,
  hasDisplayableOrderAmount,
  selectOrderRowTracking,
} from './ordersViewHelpers';

interface OrderListRowProps {
  entry: ClassifiedOrderEntry;
  section: OrdersSectionKey;
  entityMap: ReadonlyMap<string, EntityRecord>;
  query: string;
  onOpenOrder: (orderId: string) => void;
}

export function OrderListRow({ entry, section, entityMap, query, onOpenOrder }: OrderListRowProps) {
  const displayTitle = buildCanonicalOrderTitle(entry.order, entry.items, entry.merchantGroup);
  const trackingInfo = selectOrderRowTracking(
    section,
    entry.shipments,
    entry.returns,
    entityMap,
    query,
  );
  const showCard = section === 'return_processing' && entry.cardGroup.groupKey !== 'unknown';
  const showAmount = hasDisplayableOrderAmount(entry.order.total_amount);
  const hasChips = entry.unitBreakdown.length > 0;
  const hasMeta = hasChips || Boolean(trackingInfo) || showCard;
  const hasStatusVisual =
    section === 'completed' ? Boolean(entry.completedOutcome) : entry.steppers.length > 0;
  const hasStatusMobile = section !== 'keep_or_return' && hasStatusVisual;

  return (
    <InteractiveRow
      onActivate={() => onOpenOrder(entry.order.order_id)}
      ariaLabel={displayTitle}
      data-testid={`order-row-${entry.order.order_id}`}
      className="grid grid-cols-[minmax(0,1fr)_auto_16px] md:grid-cols-[minmax(0,1fr)_196px_104px_16px] items-center gap-x-2 md:gap-x-4 gap-y-1.5 px-3.5 py-3 md:px-4 md:py-3.5 text-left transition-colors hover:bg-black/[0.02] active:bg-black/[0.035]"
    >
      <div
        className={`col-start-1 row-start-1 min-w-0 ${hasMeta ? 'md:self-end' : 'md:self-center'}`}
      >
        <OrderTitleText
          title={displayTitle}
          className="block truncate text-[14.5px] leading-snug tracking-tight text-[#1C1C1E]"
        />
      </div>

      <div
        data-orders-status-col="true"
        data-orders-section={section}
        data-status-empty={hasStatusVisual ? 'false' : 'true'}
        className={`col-start-1 row-start-2 min-w-0 md:col-start-2 md:row-start-1 ${
          hasMeta ? 'md:row-span-2' : 'md:row-span-1'
        } md:w-[196px] md:shrink-0 md:self-center ${
          hasStatusMobile
            ? 'flex items-center md:justify-end'
            : 'hidden md:flex md:items-center md:justify-end'
        }`}
      >
        {section === 'completed' ? (
          entry.completedOutcome ? (
            <CompletedOutcomeTag
              outcome={entry.completedOutcome}
              className="w-[106px] md:w-[114px]"
            />
          ) : null
        ) : entry.steppers.length > 0 ? (
          <MicroStepperStackLD1 steppers={entry.steppers} size="responsive" />
        ) : null}
      </div>

      {hasMeta && (
        <div
          data-orders-meta="true"
          className={`col-span-3 flex min-w-0 flex-wrap items-center gap-1.5 ${
            hasStatusMobile ? 'row-start-3' : 'row-start-2'
          } md:col-span-1 md:col-start-1 md:row-start-2 md:self-start`}
        >
          <UnitChipsC1 chips={entry.unitBreakdown} />

          {trackingInfo && (
            <div className="inline-flex max-w-full min-w-0 items-center gap-1">
              <TrackingLinkWithCopy
                carrier={trackingInfo.carrier}
                trackingNumber={trackingInfo.trackingNumber}
                trackingUrl={trackingInfo.trackingUrl}
                compact
                truncate
              />
              {trackingInfo.extraCount > 0 && (
                <span
                  data-tracking-extra-count={trackingInfo.extraCount}
                  className="inline-flex h-[21px] shrink-0 items-center rounded-[5px] bg-[#F2F3F6] px-1.5 text-[11px] font-medium tabular-nums text-[#71717A]"
                >
                  +{trackingInfo.extraCount}
                </span>
              )}
            </div>
          )}

          {showCard && (
            <span
              data-order-card="true"
              title={entry.cardGroup.displayName}
              className="inline-flex h-[21px] max-w-full min-w-0 items-center gap-1 rounded-[5px] bg-[#F2F3F6] px-2 text-[11px] font-medium text-[#52525B]"
            >
              <CreditCard
                className="h-3 w-3 shrink-0 text-[#71717A]"
                strokeWidth={1.85}
                aria-hidden="true"
              />
              <span className="min-w-0 truncate leading-[1.3]">
                {entry.cardGroup.displayName}
              </span>
            </span>
          )}
        </div>
      )}

      <div
        data-orders-right-col="true"
        className={`col-start-2 row-start-1 ${
          hasStatusMobile ? 'row-span-2' : 'row-span-1'
        } md:col-start-3 md:row-start-1 ${
          hasMeta ? 'md:row-span-2' : 'md:row-span-1'
        } flex flex-col items-end justify-center gap-1 md:w-[104px] md:shrink-0`}
      >
        {showAmount && (
          <span
            data-order-amount="true"
            className="whitespace-nowrap text-[14px] font-semibold tabular-nums tracking-tight text-[#1C1C1E]"
          >
            {formatUsd(entry.order.total_amount)}
          </span>
        )}
        <ReturnCountdownS5a countdown={entry.countdown} />
      </div>

      <div
        className={`col-start-3 row-start-1 ${
          hasStatusMobile ? 'row-span-2' : 'row-span-1'
        } md:col-start-4 md:row-start-1 ${
          hasMeta ? 'md:row-span-2' : 'md:row-span-1'
        } flex items-center justify-end`}
      >
        <RowChevronU2b size="md" />
      </div>
    </InteractiveRow>
  );
}
