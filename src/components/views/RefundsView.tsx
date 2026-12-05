import { useMemo, useState } from 'react';
import { Check, ChevronRight, CreditCard, ExternalLink, Mail, Store } from 'lucide-react';
import type { OrderRecord, ReturnRecord } from '../../types/domain';
import { formatUsd } from '../../lib/id';
import { resolveTracking } from '../../lib/carrier';
import { isReturnSettled } from '../../lib/statusEngine';
import { summarizePendingRefunds } from '../../lib/refundEstimator';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { ReturnStatusBadge } from '../orders/StatusBadge';
import { RefundConfirmSheet } from '../forms/RefundConfirmSheet';

export function RefundsView() {
  const { locale, dict, fmt } = useI18n();
  const { activeWorkspace, snapshot, busyMessage, setSelectedOrderId } = useAppStore();
  const [showSettled, setShowSettled] = useState(false);
  const [confirmTarget, setConfirmTarget] = useState<{
    order: OrderRecord;
    ret: ReturnRecord;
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
    const itemsByReturn = new Map<string, number>();
    for (const it of snapshot.items) {
      if (it.return_id) {
        itemsByReturn.set(it.return_id, (itemsByReturn.get(it.return_id) ?? 0) + it.quantity);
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
          itemCount: number;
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
      bucket.entries.push({ ret, order, itemCount: itemsByReturn.get(ret.return_id) ?? 0 });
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
                {group.entries.map(({ ret, order, itemCount }) => {
                  const settled = isReturnSettled(ret);
                  const tracking = resolveTracking({
                    carrier: ret.carrier,
                    trackingNumber: ret.tracking_number,
                    trackingUrl: ret.tracking_url,
                  });

                  return (
                    <div key={ret.return_id} className="flex items-center gap-3 px-4 py-3.5">
                      {activeWorkspace.canEdit && !settled && (
                        <button
                          type="button"
                          disabled={Boolean(busyMessage)}
                          onClick={() => setConfirmTarget({ order, ret })}
                          title={dict.inbox.confirmRefundTitle}
                          aria-label={dict.inbox.confirmRefundTitle}
                          className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full border-[1.75px] border-[#5856D6]/50 text-transparent transition hover:border-[#34C759] hover:bg-[#34C759]/15 hover:text-[#34C759] active:scale-90"
                        >
                          <Check className="h-3.5 w-3.5 stroke-[3]" />
                        </button>
                      )}
                      {settled && (
                        <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full bg-[#34C759] text-white">
                          <Check className="h-3.5 w-3.5 stroke-[3]" />
                        </span>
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
                        <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12px] text-[#6E6E73]">
                          <span>{fmt(dict.inbox.itemsCount, { count: itemCount })}</span>
                          <span className="font-mono text-[#8E8E93]">{order.order_number}</span>
                          {tracking.url && (
                            <a
                              href={tracking.url}
                              target="_blank"
                              rel="noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-0.5 font-mono text-[#007AFF] hover:underline"
                            >
                              {tracking.carrier || dict.refunds.trackLink}
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          )}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <span
                          className={`text-[13px] font-semibold tabular-nums ${
                            ret.refund_amount !== null ? 'text-[#1C1C1E]' : 'text-[#8E8E93]'
                          }`}
                        >
                          {ret.refund_amount !== null
                            ? formatUsd(ret.refund_amount)
                            : dict.refunds.tbdShort}
                        </span>
                        <ChevronRight
                          onClick={() => setSelectedOrderId(order.order_id)}
                          className="h-4 w-4 cursor-pointer text-[#C7C7CC]"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      <RefundConfirmSheet
        open={Boolean(confirmTarget)}
        onClose={() => setConfirmTarget(null)}
        order={confirmTarget?.order ?? null}
        ret={confirmTarget?.ret ?? null}
      />
    </div>
  );
}
