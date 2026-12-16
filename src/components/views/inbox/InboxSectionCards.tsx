import { ChevronDown, ChevronUp, CreditCard } from 'lucide-react';
import type { EntityRecord, OrderRecord } from '../../../types/domain';
import {
  buildActionInbox,
  foldInboxInTransit,
  IN_TRANSIT_FOLD_LIMIT,
  type InboxSectionKey,
} from '../../../lib/statusEngine';
import { summarizePendingRefunds } from '../../../lib/refundEstimator';
import { useI18n, type Locale } from '../../../i18n';
import { InboxTaskRow } from './InboxTaskRow';
import {
  resolveExpiringSoonQuickAction,
  resolveInboxRowTracking,
  resolveInTransitQuickAction,
  resolveKeepOrReturnQuickAction,
  resolveParcelScopedUnitChips,
  resolveReturnDropoffQuickAction,
  resolveReturnProcessingQuickAction,
  resolveReturnScopedUnitChips,
  resolveUnshippedQuickAction,
  type InboxActionEffect,
  type InboxLookups,
} from './inboxQuickActions';

type ActionInboxModel = ReturnType<typeof buildActionInbox>;

interface SharedSectionProps {
  controlsId: string;
  inbox: ActionInboxModel;
  lookups: InboxLookups;
  entityMap: ReadonlyMap<string, EntityRecord>;
  locale: Locale;
  canEdit: boolean;
  isBusy: boolean;
  inTransitExpanded: boolean;
  getOrderTitle: (order: OrderRecord) => string;
  onToggleInTransitExpanded: () => void;
  onOpenOrderDetail: (orderId: string) => void;
  onOpenShipmentDetail: (shipmentId: string) => void;
  onOpenReturnDetail: (returnId: string) => void;
  onExecuteAction: (effect: InboxActionEffect) => void;
}

function ExpiringSoonSectionCard(props: SharedSectionProps) {
  const { controlsId, inbox, lookups, locale, canEdit, isBusy, getOrderTitle } = props;
  return (
    <div id={controlsId} className="ios-card divide-y divide-black/[0.06] overflow-hidden">
      {inbox.sections.expiring_soon.map((entry) => {
        const title = getOrderTitle(entry.order);
        const orderItems = lookups.itemsByOrder.get(entry.order.order_id) ?? [];
        const orderReturns = lookups.returnsByOrder.get(entry.order.order_id) ?? [];
        const action = resolveExpiringSoonQuickAction(
          entry,
          orderItems,
          orderReturns,
          lookups.returnById,
          title,
          locale,
        );
        return (
          <InboxTaskRow
            key={entry.order.order_id}
            testId={`inbox-row-expiring_soon-${entry.order.order_id}`}
            section="expiring_soon"
            title={title}
            steppers={entry.steppers}
            unitBreakdown={entry.unitBreakdown}
            tracking={null}
            countdown={entry.countdown}
            action={action}
            canEdit={canEdit}
            disabled={isBusy}
            onActivate={() => props.onOpenOrderDetail(entry.order.order_id)}
            onAction={props.onExecuteAction}
          />
        );
      })}
    </div>
  );
}

function KeepOrReturnSectionCard(props: SharedSectionProps) {
  const { controlsId, inbox, locale, canEdit, isBusy, getOrderTitle } = props;
  return (
    <div id={controlsId} className="ios-card divide-y divide-black/[0.06] overflow-hidden">
      {inbox.sections.keep_or_return.map((entry) => {
        const title = getOrderTitle(entry.order);
        const action = resolveKeepOrReturnQuickAction(entry, locale);
        return (
          <InboxTaskRow
            key={entry.order.order_id}
            testId={`inbox-row-keep_or_return-${entry.order.order_id}`}
            section="keep_or_return"
            title={title}
            steppers={[]}
            unitBreakdown={entry.unitBreakdown}
            tracking={null}
            countdown={entry.countdown}
            action={action}
            canEdit={canEdit}
            disabled={isBusy}
            onActivate={() => props.onOpenOrderDetail(entry.order.order_id)}
            onAction={props.onExecuteAction}
          />
        );
      })}
    </div>
  );
}

function ReturnDropoffSectionCard(props: SharedSectionProps) {
  const { controlsId, inbox, lookups, locale, canEdit, isBusy, getOrderTitle } = props;
  return (
    <div id={controlsId} className="ios-card divide-y divide-black/[0.06] overflow-hidden">
      {inbox.sections.return_dropoff.map((entry) => {
        const title = getOrderTitle(entry.order);
        const orderItems = lookups.itemsByOrder.get(entry.order.order_id) ?? [];
        const rowUnitBreakdown =
          entry.kind === 'return'
            ? resolveReturnScopedUnitChips(entry.ret.return_id, orderItems, locale)
            : entry.unitBreakdown;
        const action = resolveReturnDropoffQuickAction(
          entry,
          orderItems,
          lookups.returnById,
          title,
          locale,
        );
        return (
          <InboxTaskRow
            key={entry.id}
            testId={`inbox-row-return_dropoff-${entry.id}`}
            section="return_dropoff"
            title={title}
            steppers={[entry.stepper]}
            unitBreakdown={rowUnitBreakdown}
            tracking={null}
            countdown={entry.countdown}
            action={action}
            canEdit={canEdit}
            disabled={isBusy}
            onActivate={() =>
              entry.kind === 'return'
                ? props.onOpenReturnDetail(entry.ret.return_id)
                : props.onOpenOrderDetail(entry.order.order_id)
            }
            onAction={props.onExecuteAction}
          />
        );
      })}
    </div>
  );
}

function UnshippedSectionCard(props: SharedSectionProps) {
  const { controlsId, inbox, lookups, locale, canEdit, isBusy, getOrderTitle } = props;
  return (
    <div id={controlsId} className="ios-card divide-y divide-black/[0.06] overflow-hidden">
      {inbox.sections.unshipped.map((entry) => {
        const title = getOrderTitle(entry.order);
        const orderItems = lookups.itemsByOrder.get(entry.order.order_id) ?? [];
        const rowUnitBreakdown =
          entry.kind === 'pending_shipment'
            ? resolveParcelScopedUnitChips(
                entry.shipment.shipment_id,
                'unshipped',
                orderItems,
                lookups.returnById,
                locale,
              )
            : entry.unitBreakdown;
        const action = resolveUnshippedQuickAction(
          entry,
          orderItems,
          lookups.shipmentById,
          lookups.returnById,
          title,
          locale,
        );
        return (
          <InboxTaskRow
            key={entry.id}
            testId={`inbox-row-unshipped-${entry.id}`}
            section="unshipped"
            title={title}
            steppers={[entry.stepper]}
            unitBreakdown={rowUnitBreakdown}
            tracking={null}
            countdown={null}
            action={action}
            canEdit={canEdit}
            disabled={isBusy}
            onActivate={() =>
              entry.kind === 'pending_shipment'
                ? props.onOpenShipmentDetail(entry.shipment.shipment_id)
                : props.onOpenOrderDetail(entry.order.order_id)
            }
            onAction={props.onExecuteAction}
          />
        );
      })}
    </div>
  );
}

function InTransitSectionCard(props: SharedSectionProps) {
  const { dict, fmt } = useI18n();
  const {
    controlsId,
    inbox,
    lookups,
    entityMap,
    locale,
    canEdit,
    isBusy,
    inTransitExpanded,
    getOrderTitle,
    onToggleInTransitExpanded,
  } = props;

  const foldedInTransit = foldInboxInTransit(
    inbox.sections.in_transit,
    inTransitExpanded,
    IN_TRANSIT_FOLD_LIMIT,
  );

  return (
    <div id={controlsId} className="ios-card overflow-hidden">
      <div className="divide-y divide-black/[0.06]">
        {foldedInTransit.visible.map((entry) => {
          const title = getOrderTitle(entry.order);
          const orderItems = lookups.itemsByOrder.get(entry.order.order_id) ?? [];
          const rowUnitBreakdown = resolveParcelScopedUnitChips(
            entry.shipment.shipment_id,
            'in_transit',
            orderItems,
            lookups.returnById,
            locale,
          );
          const tracking = resolveInboxRowTracking(
            'in_transit',
            { shipment: entry.shipment },
            entityMap,
          );
          const action = resolveInTransitQuickAction(entry, title, locale);
          return (
            <InboxTaskRow
              key={entry.shipment.shipment_id}
              testId={`inbox-row-in_transit-${entry.shipment.shipment_id}`}
              section="in_transit"
              title={title}
              steppers={[entry.stepper]}
              unitBreakdown={rowUnitBreakdown}
              tracking={tracking}
              countdown={null}
              action={action}
              canEdit={canEdit}
              disabled={isBusy}
              onActivate={() => props.onOpenShipmentDetail(entry.shipment.shipment_id)}
              onAction={props.onExecuteAction}
            />
          );
        })}
      </div>

      {foldedInTransit.totalCount > IN_TRANSIT_FOLD_LIMIT && (
        <button
          type="button"
          data-inbox-intransit-fold-toggle="true"
          aria-expanded={inTransitExpanded}
          onClick={onToggleInTransitExpanded}
          className="flex min-h-[40px] w-full items-center justify-center gap-1 border-t border-black/[0.06] bg-[#FAFAFC] px-4 py-2 text-[12.5px] font-semibold text-[#007AFF] transition-colors hover:bg-[#F2F2F7] active:bg-[#E5E5EA]/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#007AFF]/40 md:min-h-[36px]"
        >
          <span>
            {inTransitExpanded
              ? dict.inbox.showLessInTransit
              : fmt(dict.inbox.showAllInTransit, { count: foldedInTransit.totalCount })}
          </span>
          {inTransitExpanded ? (
            <ChevronUp className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} aria-hidden="true" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} aria-hidden="true" />
          )}
        </button>
      )}
    </div>
  );
}

function ReturnProcessingSectionCard(props: SharedSectionProps) {
  const { controlsId, inbox, lookups, entityMap, locale, canEdit, isBusy, getOrderTitle } = props;
  return (
    <div id={controlsId} className="space-y-3">
      {inbox.sections.return_processing.map((group) => {
        const groupAgg = summarizePendingRefunds(
          group.entries.map((e) => e.ret),
          locale,
        );
        return (
          <div
            key={group.groupKey}
            data-inbox-card-group={group.groupKey}
            data-inbox-card-entity-id={group.entityId || undefined}
            className="ios-card overflow-hidden"
          >
            <div
              data-inbox-card-group-header="true"
              className="flex items-center justify-between gap-2 border-b border-black/[0.06] bg-[#FAFAFC] px-3.5 py-2 md:px-4"
            >
              <div className="flex min-w-0 items-center gap-2">
                <CreditCard
                  className="h-3.5 w-3.5 shrink-0 text-[#4338CA]"
                  strokeWidth={1.9}
                  aria-hidden="true"
                />
                <span className="min-w-0 truncate text-[12px] font-semibold text-[#3A3A3C]">
                  {group.cardName}
                </span>
                <span
                  data-card-group-count="true"
                  className="inline-flex h-[18px] min-w-[20px] shrink-0 items-center justify-center rounded-full bg-[#E0E7FF] px-1.5 text-[11px] font-semibold tabular-nums leading-none text-[#4338CA]"
                >
                  {group.entries.length}
                </span>
              </div>
              {groupAgg.knownCount > 0 && (
                <span
                  data-card-group-refund-total="true"
                  className="hidden shrink-0 text-[12px] font-semibold tabular-nums text-[#4338CA] md:inline"
                >
                  {groupAgg.displayTotal}
                </span>
              )}
            </div>

            <div className="divide-y divide-black/[0.06]">
              {group.entries.map((entry) => {
                const title = getOrderTitle(entry.order);
                const orderItems = lookups.itemsByOrder.get(entry.order.order_id) ?? [];
                const rowUnitBreakdown = resolveReturnScopedUnitChips(
                  entry.ret.return_id,
                  orderItems,
                  locale,
                );
                const tracking = resolveInboxRowTracking(
                  'return_processing',
                  { ret: entry.ret },
                  entityMap,
                );
                const action = resolveReturnProcessingQuickAction(entry, title, locale);
                return (
                  <InboxTaskRow
                    key={entry.ret.return_id}
                    testId={`inbox-row-return_processing-${entry.ret.return_id}`}
                    section="return_processing"
                    title={title}
                    steppers={[entry.stepper]}
                    unitBreakdown={rowUnitBreakdown}
                    tracking={tracking}
                    countdown={null}
                    action={action}
                    canEdit={canEdit}
                    disabled={isBusy}
                    onActivate={() => props.onOpenReturnDetail(entry.ret.return_id)}
                    onAction={props.onExecuteAction}
                  />
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function InboxSectionBody(
  props: SharedSectionProps & { sectionKey: InboxSectionKey },
) {
  switch (props.sectionKey) {
    case 'expiring_soon':
      return <ExpiringSoonSectionCard {...props} />;
    case 'keep_or_return':
      return <KeepOrReturnSectionCard {...props} />;
    case 'return_dropoff':
      return <ReturnDropoffSectionCard {...props} />;
    case 'unshipped':
      return <UnshippedSectionCard {...props} />;
    case 'in_transit':
      return <InTransitSectionCard {...props} />;
    case 'return_processing':
      return <ReturnProcessingSectionCard {...props} />;
  }
}
