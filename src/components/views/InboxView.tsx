import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronRight,
  CreditCard,
  Package,
  RotateCcw,
  Sparkles,
  Truck,
} from 'lucide-react';
import type { ItemRecord, OrderRecord, ReturnRecord, ShipmentRecord } from '../../types/domain';
import type { ReturnTransitionDialogKind } from '../../lib/statusTransitions';
import { formatUsd } from '../../lib/id';
import { getOrderDisplayTitle, summarizeScopedItems } from '../../lib/orderTitle';
import { getCustomShipmentLabel } from '../../lib/stageStyles';
import { buildActionInbox } from '../../lib/statusEngine';
import { getReturnNextAction, getShipmentNextAction } from '../../lib/statusTransitions';
import { summarizePendingRefunds } from '../../lib/refundEstimator';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { OrderTitleText } from '../ui/OrderTitleText';
import { TrackingLinkWithCopy } from '../ui/TrackingLinkWithCopy';
import { ReturnStatusBadge, ReturnWindowBadge } from '../orders/StatusBadge';
import { RefundConfirmSheet } from '../forms/RefundConfirmSheet';
import { ShipmentTransitionSheet } from '../forms/ShipmentTransitionSheet';
import { ReturnTransitionSheet } from '../forms/ReturnTransitionSheet';

export function InboxView() {
  const { locale, dict, fmt } = useI18n();
  const {
    activeWorkspace,
    snapshot,
    busyMessage,
    openOrderDetail,
    openShipmentDetail,
    openReturnDetail,
    updateReturnStatus,
    setItemsDecision,
  } = useAppStore();

  const [shipmentTransition, setShipmentTransition] = useState<{
    shipment: ShipmentRecord;
    targetStatus: 'shipped' | 'delivered';
    orderTitle: string;
  } | null>(null);

  const [returnTransition, setReturnTransition] = useState<{
    ret: ReturnRecord;
    dialogKind: Exclude<ReturnTransitionDialogKind, 'none' | 'refunded'>;
    orderTitle: string;
  } | null>(null);

  const [confirmRefund, setConfirmRefund] = useState<{
    order: OrderRecord;
    ret: ReturnRecord;
    orderTitle: string;
  } | null>(null);

  const inbox = useMemo(() => {
    if (!snapshot) return null;
    return buildActionInbox(
      snapshot.orders,
      snapshot.items,
      snapshot.shipments,
      snapshot.returns,
      undefined,
      locale,
    );
  }, [snapshot, locale]);

  const itemMaps = useMemo(() => {
    const byOrder = new Map<string, ItemRecord[]>();
    const byShipment = new Map<string, ItemRecord[]>();
    const byReturn = new Map<string, ItemRecord[]>();

    for (const item of snapshot?.items ?? []) {
      const oList = byOrder.get(item.order_id) ?? [];
      oList.push(item);
      byOrder.set(item.order_id, oList);

      if (item.shipment_id) {
        const sList = byShipment.get(item.shipment_id) ?? [];
        sList.push(item);
        byShipment.set(item.shipment_id, sList);
      }
      if (item.return_id) {
        const rList = byReturn.get(item.return_id) ?? [];
        rList.push(item);
        byReturn.set(item.return_id, rList);
      }
    }
    return { byOrder, byShipment, byReturn };
  }, [snapshot?.items]);

  const shipmentSeqMap = useMemo(() => {
    const seqMap = new Map<string, number>();
    const countByOrder = new Map<string, number>();
    for (const s of snapshot?.shipments ?? []) {
      const next = (countByOrder.get(s.order_id) ?? 0) + 1;
      countByOrder.set(s.order_id, next);
      seqMap.set(s.shipment_id, next);
    }
    return seqMap;
  }, [snapshot?.shipments]);

  const refundsByCard = useMemo(() => {
    if (!inbox) return [];
    const grouped = new Map<
      string,
      { card: string; entries: typeof inbox.awaitingRefundReturns }
    >();
    for (const entry of inbox.awaitingRefundReturns) {
      const card = entry.order.card || dict.app.unknownCard;
      const bucket = grouped.get(card) ?? { card, entries: [] };
      bucket.entries.push(entry);
      grouped.set(card, bucket);
    }
    return Array.from(grouped.values()).map((g) => ({
      ...g,
      agg: summarizePendingRefunds(
        g.entries.map((e) => e.ret),
        locale,
      ),
    }));
  }, [inbox, locale, dict.app.unknownCard]);

  if (!activeWorkspace || !snapshot || !inbox) return null;

  const canEdit = activeWorkspace.canEdit;
  const totalActions =
    inbox.returnWindowAlerts.length +
    inbox.pendingDecisionOrders.length +
    inbox.inTransitShipments.length +
    inbox.pendingDropoffReturns.length +
    inbox.awaitingRefundReturns.length;

  const getTitle = (order: OrderRecord) =>
    getOrderDisplayTitle(order, itemMaps.byOrder.get(order.order_id) ?? []);

  const triggerReturnNextAction = (order: OrderRecord, ret: ReturnRecord) => {
    const action = getReturnNextAction(ret);
    if (!action) return;
    const orderTitle = getTitle(order);
    if (action.dialog === 'none') {
      void updateReturnStatus(ret.return_id, action.nextStatus, {
        recordDate: action.recordDate,
      });
    } else if (action.dialog === 'refunded') {
      setConfirmRefund({ order, ret, orderTitle });
    } else {
      setReturnTransition({ ret, dialogKind: action.dialog, orderTitle });
    }
  };

  return (
    <div className="space-y-6">
      <div className="hidden lg:flex lg:items-end lg:justify-between">
        <div>
          <h1 className="text-[28px] font-bold tracking-tight text-[#1C1C1E]">{dict.nav.inbox}</h1>
          <p className="mt-0.5 text-[14px] text-[#8E8E93]">{dict.inbox.subtitle}</p>
        </div>
        <span className="rounded-full bg-white px-3 py-1 text-[13px] font-semibold text-[#6E6E73] shadow-sm ring-1 ring-black/[0.06]">
          {fmt(dict.inbox.pendingCount, { count: totalActions })}
        </span>
      </div>

      {totalActions === 0 && (
        <div className="ios-card px-6 py-14 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#34C759]/15 text-[#34C759]">
            <Sparkles className="h-6 w-6" />
          </div>
          <h2 className="mt-3 text-[17px] font-semibold text-[#1C1C1E]">
            {dict.inbox.allClearTitle}
          </h2>
          <p className="mt-1 text-[13px] text-[#8E8E93]">{dict.inbox.allClearSub}</p>
        </div>
      )}

      {/* Priority 1: Return Window N-10 Alerts */}
      {inbox.returnWindowAlerts.length > 0 && (
        <section>
          <div className="mb-2 flex items-center gap-1.5 px-1 text-[13px] font-semibold text-[#FF9500]">
            <AlertTriangle className="h-4 w-4" />
            <span>{dict.inbox.sectionAlerts}</span>
            <span className="ml-auto text-[12px] font-medium tabular-nums">
              {inbox.returnWindowAlerts.length}
            </span>
          </div>
          <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
            {inbox.returnWindowAlerts.map(({ order, summary, windowInfo }) => (
              <button
                key={order.order_id}
                type="button"
                onClick={() => openOrderDetail(order.order_id)}
                className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-black/[0.02] active:bg-black/[0.04]"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <OrderTitleText title={getTitle(order)} className="text-[14px] leading-snug" />
                    <ReturnWindowBadge info={windowInfo} />
                  </div>
                  <p className="truncate text-[13px] text-[#6E6E73]">
                    {summary.detail} · {windowInfo.summaryText}
                  </p>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-[#C7C7CC]" />
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Priority 2: Delivered, Pending Try-on Decision */}
      {inbox.pendingDecisionOrders.length > 0 && (
        <section>
          <div className="mb-2 flex items-center gap-1.5 px-1 text-[13px] font-semibold text-[#6E6E73]">
            <Package className="h-4 w-4 text-[#FF9500]" />
            <span>{dict.inbox.sectionDecide}</span>
            <span className="ml-auto text-[12px] tabular-nums">
              {inbox.pendingDecisionOrders.length}
            </span>
          </div>
          <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
            {inbox.pendingDecisionOrders.map(({ order, summary, windowInfo }) => {
              const undecidedIds = (itemMaps.byOrder.get(order.order_id) ?? [])
                .filter((i) => i.decision === 'undecided')
                .map((i) => i.item_id);
              return (
                <div
                  key={order.order_id}
                  className="flex items-center justify-between gap-3 px-4 py-3.5"
                >
                  <button
                    type="button"
                    onClick={() => openOrderDetail(order.order_id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <OrderTitleText
                        title={getTitle(order)}
                        className="text-[14px] leading-snug"
                      />
                      <span className="text-[12px] tabular-nums text-[#8E8E93]">
                        {formatUsd(order.total_amount)}
                      </span>
                      <ReturnWindowBadge info={windowInfo} />
                    </div>
                    <p className="mt-0.5 truncate text-[13px] text-[#6E6E73]">
                      {fmt(dict.inbox.undecidedHint, { count: summary.undecidedUnits })}
                    </p>
                  </button>

                  {canEdit && (
                    <button
                      type="button"
                      disabled={Boolean(busyMessage)}
                      onClick={() => setItemsDecision(undecidedIds, 'keep')}
                      className="shrink-0 rounded-full bg-[#34C759]/14 px-3 py-1.5 text-[12px] font-semibold text-[#1E8739] transition hover:bg-[#34C759]/22 active:scale-95"
                    >
                      {dict.inbox.keepAll}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Priority 3: In-transit Forward Shipments -> Click opens FOCUSED ShipmentDetailSheet */}
      {inbox.inTransitShipments.length > 0 && (
        <section>
          <div className="mb-2 flex items-center gap-1.5 px-1 text-[13px] font-semibold text-[#6E6E73]">
            <Truck className="h-4 w-4 text-[#007AFF]" />
            <span>{dict.inbox.sectionInTransit}</span>
            <span className="ml-auto text-[12px] tabular-nums">
              {inbox.inTransitShipments.length}
            </span>
          </div>
          <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
            {inbox.inTransitShipments.map(({ order, shipment, itemCount }) => {
              const orderTitle = getTitle(order);
              const parcelItems = itemMaps.byShipment.get(shipment.shipment_id) ?? [];
              const itemsPreview = summarizeScopedItems(parcelItems);
              const nextAction = getShipmentNextAction(shipment.status);
              const seqNumber = shipmentSeqMap.get(shipment.shipment_id) ?? 1;
              const customLabel = getCustomShipmentLabel(shipment);
              const parcelBadgeLabel = customLabel ? `#${seqNumber} ${customLabel}` : `#${seqNumber}`;

              return (
                <div
                  key={shipment.shipment_id}
                  className="flex flex-col gap-2.5 px-4 py-3.5 transition hover:bg-black/[0.015] sm:flex-row sm:items-center sm:gap-3"
                >
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => openShipmentDetail(shipment.shipment_id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') openShipmentDetail(shipment.shipment_id);
                    }}
                    className="min-w-0 flex-1 cursor-pointer"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <OrderTitleText title={orderTitle} className="text-[14px] leading-snug" />
                      <span className="rounded-md bg-[#F2F2F7] px-1.5 py-0.5 text-[11px] font-semibold text-[#48484A]">
                        {fmt(dict.inbox.parcelSummary, {
                          label: parcelBadgeLabel,
                          count: itemCount,
                        })}
                      </span>
                    </div>
                    {itemsPreview && (
                      <p className="mt-0.5 truncate text-[12px] text-[#6E6E73]">{itemsPreview}</p>
                    )}
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px]">
                      <TrackingLinkWithCopy
                        carrier={shipment.carrier}
                        trackingNumber={shipment.tracking_number}
                        trackingUrl={shipment.tracking_url}
                        compact
                        linkColor="#1D4ED8"
                      />
                      {shipment.ship_date && (
                        <span className="tabular-nums text-[#8E8E93]">
                          · {fmt(dict.inbox.shippedOn, { date: shipment.ship_date })}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center justify-end gap-2">
                    {canEdit && nextAction && (
                      <button
                        type="button"
                        disabled={Boolean(busyMessage)}
                        onClick={() =>
                          setShipmentTransition({
                            shipment,
                            targetStatus: nextAction.nextStatus as 'shipped' | 'delivered',
                            orderTitle,
                          })
                        }
                        className="rounded-full bg-[#2563EB]/12 px-3 py-1.5 text-[12px] font-semibold text-[#1D4ED8] transition hover:bg-[#2563EB]/20 active:scale-95 disabled:opacity-40"
                      >
                        {dict.transitions.shipment[nextAction.labelKey]}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openShipmentDetail(shipment.shipment_id)}
                      aria-label={dict.detail.parcelDetailTitle}
                      className="rounded-full p-1 text-[#C7C7CC] hover:bg-black/[0.04]"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Priority 4: Pending Return Dropoff / Mailout -> Click opens FOCUSED ReturnDetailSheet */}
      {inbox.pendingDropoffReturns.length > 0 && (
        <section>
          <div className="mb-2 flex items-center gap-1.5 px-1 text-[13px] font-semibold text-[#6E6E73]">
            <RotateCcw className="h-4 w-4 text-[#5856D6]" />
            <span>{dict.inbox.sectionDropoff}</span>
            <span className="ml-auto text-[12px] tabular-nums">
              {inbox.pendingDropoffReturns.length}
            </span>
          </div>
          <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
            {inbox.pendingDropoffReturns.map(({ order, ret, itemCount }) => {
              const orderTitle = getTitle(order);
              const retItems = itemMaps.byReturn.get(ret.return_id) ?? [];
              const itemsPreview = summarizeScopedItems(retItems);
              const nextAction = getReturnNextAction(ret);

              return (
                <div
                  key={ret.return_id}
                  className="flex items-center gap-3 px-4 py-3.5 transition hover:bg-black/[0.015]"
                >
                  <button
                    type="button"
                    onClick={() => openReturnDetail(ret.return_id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <OrderTitleText title={orderTitle} className="text-[14px] leading-snug" />
                      <ReturnStatusBadge status={ret.status} />
                    </div>
                    {itemsPreview && (
                      <p className="mt-0.5 truncate text-[12px] text-[#6E6E73]">{itemsPreview}</p>
                    )}
                    <p className="mt-0.5 text-[12px] text-[#8E8E93]">
                      {ret.return_method === 'in_store'
                        ? dict.status.returnMethod.in_store
                        : dict.status.returnMethod.mail}{' '}
                      · {fmt(dict.inbox.itemsCount, { count: itemCount })} ·{' '}
                      {ret.refund_amount !== null
                        ? fmt(dict.inbox.returnEstAmount, { amount: formatUsd(ret.refund_amount) })
                        : dict.inbox.returnTbdAmount}
                    </p>
                  </button>

                  <div className="flex shrink-0 items-center gap-2">
                    {canEdit && nextAction && (
                      <button
                        type="button"
                        disabled={Boolean(busyMessage)}
                        onClick={() => triggerReturnNextAction(order, ret)}
                        className="rounded-full bg-[#5856D6]/12 px-3 py-1.5 text-[12px] font-semibold text-[#5856D6] transition hover:bg-[#5856D6]/20 active:scale-95 disabled:opacity-40"
                      >
                        {dict.transitions.ret[nextAction.labelKey]}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openReturnDetail(ret.return_id)}
                      aria-label={dict.detail.returnDetailTitle}
                      className="rounded-full p-1 text-[#C7C7CC] hover:bg-black/[0.04]"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Priority 5: Awaiting Credit Card Refund (grouped by card) */}
      {refundsByCard.length > 0 && (
        <section>
          <div className="mb-2 flex items-center gap-1.5 px-1 text-[13px] font-semibold text-[#6E6E73]">
            <CreditCard className="h-4 w-4 text-[#5856D6]" />
            <span>{dict.inbox.sectionRefunds}</span>
            <span className="ml-auto text-[12px] tabular-nums">
              {inbox.awaitingRefundReturns.length}
            </span>
          </div>
          <div className="space-y-3">
            {refundsByCard.map((group) => (
              <div key={group.card} className="ios-card overflow-hidden">
                <div className="flex items-center justify-between border-b border-black/[0.05] bg-[#FAFAFC] px-4 py-2.5 text-[12px] font-semibold text-[#48484A]">
                  <span>{group.card}</span>
                  <span className="tabular-nums text-[#5856D6]">{group.agg.displayTotal}</span>
                </div>
                <div className="divide-y divide-black/[0.06]">
                  {group.entries.map(({ order, ret, itemCount }) => {
                    const orderTitle = getTitle(order);
                    const retItems = itemMaps.byReturn.get(ret.return_id) ?? [];
                    const itemsPreview = summarizeScopedItems(retItems);
                    const nextAction = getReturnNextAction(ret);

                    return (
                      <div key={ret.return_id} className="flex items-center gap-3 px-4 py-3.5">
                        <button
                          type="button"
                          onClick={() => openReturnDetail(ret.return_id)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <OrderTitleText
                              title={orderTitle}
                              className="text-[14px] leading-snug"
                            />
                            <ReturnStatusBadge status={ret.status} />
                          </div>
                          {itemsPreview && (
                            <p className="mt-0.5 truncate text-[12px] text-[#6E6E73]">
                              {itemsPreview}
                            </p>
                          )}
                          <p className="mt-0.5 text-[12px] text-[#8E8E93]">
                            {order.order_number ? `${order.order_number} · ` : ''}
                            {fmt(dict.inbox.itemsCount, { count: itemCount })} ·{' '}
                            {ret.refund_amount !== null
                              ? formatUsd(ret.refund_amount)
                              : dict.inbox.returnTbdAmount}
                          </p>
                        </button>

                        <div className="flex shrink-0 items-center gap-2">
                          {canEdit && nextAction && (
                            <button
                              type="button"
                              disabled={Boolean(busyMessage)}
                              onClick={() => triggerReturnNextAction(order, ret)}
                              className="rounded-full bg-[#6D28D9]/12 px-3 py-1.5 text-[12px] font-semibold text-[#5B21B6] transition hover:bg-[#6D28D9]/20 active:scale-95 disabled:opacity-40"
                            >
                              {dict.transitions.ret[nextAction.labelKey]}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openReturnDetail(ret.return_id)}
                            aria-label={dict.detail.returnDetailTitle}
                            className="rounded-full p-1 text-[#C7C7CC] hover:bg-black/[0.04]"
                          >
                            <ChevronRight className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <ShipmentTransitionSheet
        open={Boolean(shipmentTransition)}
        onClose={() => setShipmentTransition(null)}
        shipment={shipmentTransition?.shipment ?? null}
        targetStatus={shipmentTransition?.targetStatus ?? null}
        orderTitle={shipmentTransition?.orderTitle}
      />

      <ReturnTransitionSheet
        open={Boolean(returnTransition)}
        onClose={() => setReturnTransition(null)}
        ret={returnTransition?.ret ?? null}
        dialogKind={returnTransition?.dialogKind ?? null}
        orderTitle={returnTransition?.orderTitle}
      />

      <RefundConfirmSheet
        open={Boolean(confirmRefund)}
        onClose={() => setConfirmRefund(null)}
        order={confirmRefund?.order ?? null}
        ret={confirmRefund?.ret ?? null}
        orderTitle={confirmRefund?.orderTitle}
      />
    </div>
  );
}
