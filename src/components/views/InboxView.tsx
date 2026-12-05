import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronRight,
  CreditCard,
  ExternalLink,
  Package,
  RotateCcw,
  Sparkles,
  Truck,
} from 'lucide-react';
import type { OrderRecord, ReturnRecord } from '../../types/domain';
import { formatUsd } from '../../lib/id';
import { resolveTracking } from '../../lib/carrier';
import { buildActionInbox } from '../../lib/statusEngine';
import { summarizePendingRefunds } from '../../lib/refundEstimator';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { ReturnStatusBadge, ReturnWindowBadge } from '../orders/StatusBadge';
import { RefundConfirmSheet } from '../forms/RefundConfirmSheet';

export function InboxView() {
  const { locale, dict, fmt } = useI18n();
  const {
    activeWorkspace,
    snapshot,
    busyMessage,
    setSelectedOrderId,
    updateShipmentStatus,
    setItemsDecision,
  } = useAppStore();

  const [confirmRefund, setConfirmRefund] = useState<{
    order: OrderRecord;
    ret: ReturnRecord;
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
                onClick={() => setSelectedOrderId(order.order_id)}
                className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-black/[0.02] active:bg-black/[0.04]"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[15px] font-semibold text-[#1C1C1E]">
                      {order.merchant}
                    </span>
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
              const undecidedIds = snapshot.items
                .filter((i) => i.order_id === order.order_id && i.decision === 'undecided')
                .map((i) => i.item_id);
              return (
                <div
                  key={order.order_id}
                  className="flex items-center justify-between gap-3 px-4 py-3.5"
                >
                  <button
                    type="button"
                    onClick={() => setSelectedOrderId(order.order_id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[15px] font-semibold text-[#1C1C1E]">
                        {order.merchant}
                      </span>
                      <span className="text-[13px] tabular-nums text-[#8E8E93]">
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

      {/* Priority 3: In-transit Forward Shipments */}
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
              const tracking = resolveTracking({
                carrier: shipment.carrier,
                trackingNumber: shipment.tracking_number,
                trackingUrl: shipment.tracking_url,
              });
              return (
                <div key={shipment.shipment_id} className="flex items-center gap-3 px-4 py-3.5">
                  {canEdit && (
                    <button
                      type="button"
                      disabled={Boolean(busyMessage)}
                      onClick={() => updateShipmentStatus(shipment.shipment_id, 'delivered')}
                      title={dict.inbox.markDeliveredTitle}
                      aria-label={dict.inbox.markDeliveredTitle}
                      className="group flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full border-[1.75px] border-[#007AFF]/50 text-transparent transition hover:border-[#34C759] hover:bg-[#34C759]/15 hover:text-[#34C759] active:scale-90"
                    >
                      <Check className="h-3.5 w-3.5 stroke-[3]" />
                    </button>
                  )}

                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => setSelectedOrderId(order.order_id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') setSelectedOrderId(order.order_id);
                    }}
                    className="min-w-0 flex-1 cursor-pointer"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[15px] font-semibold text-[#1C1C1E]">
                        {order.merchant}
                      </span>
                      <span className="rounded-md bg-[#F2F2F7] px-1.5 py-0.5 text-[11px] font-medium text-[#48484A]">
                        {fmt(dict.inbox.parcelSummary, {
                          label: shipment.label || dict.detail.parcelFallback,
                          count: itemCount,
                        })}
                      </span>
                      {shipment.ship_date && (
                        <span className="text-[12px] tabular-nums text-[#8E8E93]">
                          {fmt(dict.inbox.shippedOn, { date: shipment.ship_date })}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-[12px]">
                      {tracking.carrier && (
                        <span className="font-semibold text-[#007AFF]">{tracking.carrier}</span>
                      )}
                      {tracking.url ? (
                        <a
                          href={tracking.url}
                          target="_blank"
                          rel="noreferrer"
                          onClick={(e) => e.stopPropagation()}
                          className="inline-flex items-center gap-1 truncate font-mono text-[#6E6E73] hover:text-[#007AFF]"
                        >
                          <span className="truncate">{tracking.trackingNumber}</span>
                          <ExternalLink className="h-3 w-3 shrink-0" />
                        </a>
                      ) : (
                        <span className="font-mono text-[#8E8E93]">
                          {tracking.trackingNumber || dict.app.noTracking}
                        </span>
                      )}
                    </div>
                  </div>

                  <ChevronRight
                    onClick={() => setSelectedOrderId(order.order_id)}
                    className="h-4 w-4 shrink-0 cursor-pointer text-[#C7C7CC]"
                  />
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Priority 4: Pending Return Dropoff / Mailout */}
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
            {inbox.pendingDropoffReturns.map(({ order, ret, itemCount }) => (
              <button
                key={ret.return_id}
                type="button"
                onClick={() => setSelectedOrderId(order.order_id)}
                className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left hover:bg-black/[0.02]"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[15px] font-semibold text-[#1C1C1E]">
                      {order.merchant}
                    </span>
                    <ReturnStatusBadge status={ret.status} />
                  </div>
                  <p className="mt-0.5 text-[13px] text-[#6E6E73]">
                    {ret.return_method === 'in_store'
                      ? dict.status.returnMethod.in_store
                      : dict.status.returnMethod.mail}{' '}
                    · {fmt(dict.inbox.itemsCount, { count: itemCount })} ·{' '}
                    {ret.refund_amount !== null
                      ? fmt(dict.inbox.returnEstAmount, { amount: formatUsd(ret.refund_amount) })
                      : dict.inbox.returnTbdAmount}
                  </p>
                </div>
                <ChevronRight className="h-4 w-4 shrink-0 text-[#C7C7CC]" />
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Priority 5: Awaiting Credit Card Refund (grouped by card with honest unknown-amount summary!) */}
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
                  {group.entries.map(({ order, ret, itemCount }) => (
                    <div key={ret.return_id} className="flex items-center gap-3 px-4 py-3.5">
                      {canEdit && (
                        <button
                          type="button"
                          disabled={Boolean(busyMessage)}
                          onClick={() => setConfirmRefund({ order, ret })}
                          title={dict.inbox.confirmRefundTitle}
                          aria-label={dict.inbox.confirmRefundTitle}
                          className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full border-[1.75px] border-[#5856D6]/50 text-transparent transition hover:border-[#34C759] hover:bg-[#34C759]/15 hover:text-[#34C759] active:scale-90"
                        >
                          <Check className="h-3.5 w-3.5 stroke-[3]" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setSelectedOrderId(order.order_id)}
                        className="min-w-0 flex-1 text-left"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[15px] font-semibold text-[#1C1C1E]">
                            {order.merchant}
                          </span>
                          <ReturnStatusBadge status={ret.status} />
                        </div>
                        <p className="mt-0.5 text-[12px] text-[#6E6E73]">
                          {order.order_number} · {fmt(dict.inbox.itemsCount, { count: itemCount })} ·{' '}
                          {ret.refund_amount !== null
                            ? formatUsd(ret.refund_amount)
                            : dict.inbox.returnTbdAmount}
                        </p>
                      </button>
                      <ChevronRight
                        onClick={() => setSelectedOrderId(order.order_id)}
                        className="h-4 w-4 shrink-0 cursor-pointer text-[#C7C7CC]"
                      />
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      <RefundConfirmSheet
        open={Boolean(confirmRefund)}
        onClose={() => setConfirmRefund(null)}
        order={confirmRefund?.order ?? null}
        ret={confirmRefund?.ret ?? null}
      />
    </div>
  );
}
