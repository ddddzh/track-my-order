import { useMemo, useState } from 'react';
import { Check, ChevronRight, CreditCard, Mail, Store } from 'lucide-react';
import type { ItemRecord, OrderRecord, ReturnRecord } from '../../types/domain';
import type { ReturnTransitionDialogKind } from '../../lib/statusTransitions';
import { formatUsd } from '../../lib/id';
import { getOrderDisplayTitle, summarizeScopedItems } from '../../lib/orderTitle';
import { isReturnSettled } from '../../lib/statusEngine';
import { getReturnNextAction } from '../../lib/statusTransitions';
import { summarizePendingRefunds } from '../../lib/refundEstimator';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { OrderTitleText } from '../ui/OrderTitleText';
import { TrackingLinkWithCopy } from '../ui/TrackingLinkWithCopy';
import { ReturnStatusBadge } from '../orders/StatusBadge';
import { RefundConfirmSheet } from '../forms/RefundConfirmSheet';
import { ReturnTransitionSheet } from '../forms/ReturnTransitionSheet';

export function RefundsView() {
  const { locale, dict, fmt } = useI18n();
  const {
    activeWorkspace,
    snapshot,
    busyMessage,
    openReturnDetail,
    updateReturnStatus,
  } = useAppStore();
  const [showSettled, setShowSettled] = useState(false);

  const [returnTransition, setReturnTransition] = useState<{
    ret: ReturnRecord;
    dialogKind: Exclude<ReturnTransitionDialogKind, 'none' | 'refunded'>;
    orderTitle: string;
  } | null>(null);

  const [confirmTarget, setConfirmTarget] = useState<{
    order: OrderRecord;
    ret: ReturnRecord;
    orderTitle: string;
  } | null>(null);

  const grouped = useMemo(() => {
    if (!snapshot) {
      return {
        activeAgg: summarizePendingRefunds([], locale),
        settledCount: 0,
        cards: [],
      };
    }

    const orderMap = new Map(snapshot.orders.map((o) => [o.order_id, o]));
    const itemsByOrder = new Map<string, ItemRecord[]>();
    const itemsByReturn = new Map<string, ItemRecord[]>();

    for (const it of snapshot.items) {
      const oList = itemsByOrder.get(it.order_id) ?? [];
      oList.push(it);
      itemsByOrder.set(it.order_id, oList);

      if (it.return_id) {
        const rList = itemsByReturn.get(it.return_id) ?? [];
        rList.push(it);
        itemsByReturn.set(it.return_id, rList);
      }
    }

    const activeReturns: ReturnRecord[] = [];
    let settledCount = 0;

    const byCard = new Map<
      string,
      {
        card: string;
        activeRets: ReturnRecord[];
        entries: Array<{
          ret: ReturnRecord;
          order: OrderRecord;
          orderTitle: string;
          itemCount: number;
          itemsPreview: string;
        }>;
      }
    >();

    for (const ret of snapshot.returns) {
      const order = orderMap.get(ret.order_id);
      if (!order) continue;
      const settled = isReturnSettled(ret);
      if (settled) {
        settledCount++;
        if (!showSettled) continue;
      } else {
        activeReturns.push(ret);
      }

      const card = order.card || dict.app.unknownCard;
      const bucket = byCard.get(card) ?? { card, activeRets: [], entries: [] };
      if (!settled) bucket.activeRets.push(ret);
      const retItems = itemsByReturn.get(ret.return_id) ?? [];
      const orderItems = itemsByOrder.get(order.order_id) ?? [];
      bucket.entries.push({
        ret,
        order,
        orderTitle: getOrderDisplayTitle(order, orderItems),
        itemCount: retItems.reduce((s, i) => s + i.quantity, 0),
        itemsPreview: summarizeScopedItems(retItems),
      });
      byCard.set(card, bucket);
    }

    return {
      activeAgg: summarizePendingRefunds(activeReturns, locale),
      settledCount,
      cards: Array.from(byCard.values()).map((b) => ({
        card: b.card,
        agg: summarizePendingRefunds(b.activeRets, locale),
        entries: b.entries,
      })),
    };
  }, [snapshot, showSettled, locale, dict.app.unknownCard]);

  if (!activeWorkspace || !snapshot) return null;

  const triggerReturnNextAction = (order: OrderRecord, ret: ReturnRecord, orderTitle: string) => {
    const action = getReturnNextAction(ret);
    if (!action) return;
    if (action.dialog === 'none') {
      void updateReturnStatus(ret.return_id, action.nextStatus, {
        recordDate: action.recordDate,
      });
    } else if (action.dialog === 'refunded') {
      setConfirmTarget({ order, ret, orderTitle });
    } else {
      setReturnTransition({ ret, dialogKind: action.dialog, orderTitle });
    }
  };

  return (
    <div className="space-y-5">
      <div className="hidden lg:flex lg:items-end lg:justify-between">
        <div>
          <h1 className="text-[28px] font-bold tracking-tight text-[#1C1C1E]">
            {dict.nav.refunds}
          </h1>
          <p className="mt-0.5 text-[14px] text-[#8E8E93]">{dict.refunds.subtitle}</p>
        </div>
      </div>

      <div className="ios-card flex flex-col justify-between gap-4 p-4 sm:flex-row sm:items-center">
        <div>
          <p className="text-[12px] font-medium text-[#8E8E93]">{dict.refunds.pendingHeader}</p>
          <p className="mt-0.5 text-[26px] font-bold tabular-nums tracking-tight text-[#5856D6]">
            {grouped.activeAgg.displayTotal}
          </p>
          <p className="text-[12px] text-[#6E6E73]">
            {fmt(dict.refunds.settledSummary, {
              sub: grouped.activeAgg.displaySubtext,
              count: grouped.settledCount,
            })}
          </p>
        </div>

        <div className="grid grid-cols-2 rounded-[10px] bg-[#E5E5EA]/70 p-0.5 text-[13px] font-medium sm:w-56">
          <button
            type="button"
            onClick={() => setShowSettled(false)}
            className={`rounded-[8px] py-1.5 transition ${
              !showSettled ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm' : 'text-[#6E6E73]'
            }`}
          >
            {fmt(dict.refunds.tabPending, { count: grouped.activeAgg.totalCount })}
          </button>
          <button
            type="button"
            onClick={() => setShowSettled(true)}
            className={`rounded-[8px] py-1.5 transition ${
              showSettled ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm' : 'text-[#6E6E73]'
            }`}
          >
            {dict.refunds.tabAll}
          </button>
        </div>
      </div>

      {grouped.cards.length === 0 ? (
        <div className="ios-card px-6 py-12 text-center text-[14px] text-[#8E8E93]">
          {showSettled ? dict.refunds.emptyAll : dict.refunds.emptyPending}
        </div>
      ) : (
        <div className="space-y-4">
          {grouped.cards.map((group) => (
            <section key={group.card}>
              <div className="mb-1.5 flex items-center justify-between px-1 text-[13px] font-semibold text-[#6E6E73]">
                <span className="inline-flex items-center gap-1.5">
                  <CreditCard className="h-4 w-4 text-[#5856D6]" />
                  {group.card}
                </span>
                {group.agg.totalCount > 0 && (
                  <span className="tabular-nums text-[#5856D6]">{group.agg.displayTotal}</span>
                )}
              </div>

              <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
                {group.entries.map(({ ret, order, orderTitle, itemCount, itemsPreview }) => {
                  const settled = isReturnSettled(ret);
                  const nextAction = getReturnNextAction(ret);

                  return (
                    <div
                      key={ret.return_id}
                      className="flex flex-col gap-2.5 px-4 py-3.5 transition hover:bg-black/[0.015] sm:flex-row sm:items-center sm:gap-3"
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-3">
                        {settled && (
                          <span className="mt-0.5 flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full bg-[#E6E6EB] text-[#48484A]">
                            <Check className="h-3.5 w-3.5 stroke-[2.5]" />
                          </span>
                        )}

                        <div
                          role="button"
                          tabIndex={0}
                          onClick={() => openReturnDetail(ret.return_id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') openReturnDetail(ret.return_id);
                          }}
                          className="min-w-0 flex-1 cursor-pointer"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <OrderTitleText title={orderTitle} className="text-[14px] leading-snug" />
                            <ReturnStatusBadge status={ret.status} />
                            <span className="inline-flex items-center gap-1 text-[11px] text-[#8E8E93]">
                              {ret.return_method === 'in_store' ? (
                                <>
                                  <Store className="h-3 w-3" /> {dict.status.returnMethod.inStoreShort}
                                </>
                              ) : (
                                <>
                                  <Mail className="h-3 w-3" /> {dict.status.returnMethod.mailShort}
                                </>
                              )}
                            </span>
                          </div>
                          {itemsPreview && (
                            <p className="mt-0.5 truncate text-[12px] text-[#6E6E73]">
                              {itemsPreview}
                            </p>
                          )}
                          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12px] text-[#8E8E93]">
                            <span>{fmt(dict.inbox.itemsCount, { count: itemCount })}</span>
                            {order.order_number && (
                              <span className="font-mono">{order.order_number}</span>
                            )}
                            <span
                              className={`font-semibold tabular-nums ${
                                ret.refund_amount !== null ? 'text-[#1C1C1E]' : 'text-[#8E8E93]'
                              }`}
                            >
                              {ret.refund_amount !== null
                                ? formatUsd(ret.refund_amount)
                                : dict.refunds.tbdShort}
                            </span>
                            {(ret.tracking_number || ret.tracking_url) && (
                              <TrackingLinkWithCopy
                                carrier={ret.carrier}
                                trackingNumber={ret.tracking_number}
                                trackingUrl={ret.tracking_url}
                                compact
                                linkColor="#5B21B6"
                              />
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center justify-end gap-2">
                        {activeWorkspace.canEdit && !settled && nextAction && (
                          <button
                            type="button"
                            disabled={Boolean(busyMessage)}
                            onClick={() => triggerReturnNextAction(order, ret, orderTitle)}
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
            </section>
          ))}
        </div>
      )}

      <ReturnTransitionSheet
        open={Boolean(returnTransition)}
        onClose={() => setReturnTransition(null)}
        ret={returnTransition?.ret ?? null}
        dialogKind={returnTransition?.dialogKind ?? null}
        orderTitle={returnTransition?.orderTitle}
      />

      <RefundConfirmSheet
        open={Boolean(confirmTarget)}
        onClose={() => setConfirmTarget(null)}
        order={confirmTarget?.order ?? null}
        ret={confirmTarget?.ret ?? null}
        orderTitle={confirmTarget?.orderTitle}
      />
    </div>
  );
}
