import { useMemo } from 'react';
import { CreditCard, ShoppingBag } from 'lucide-react';
import { formatUsd } from '../../lib/id';
import { isReturnSettled } from '../../lib/statusEngine';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';

export function StatsPanel() {
  const { dict, fmt } = useI18n();
  const { snapshot } = useAppStore();

  const stats = useMemo(() => {
    if (!snapshot) return null;

    let grossSpend = 0;
    let refundedTotal = 0;
    let totalUnits = 0;
    let returnedUnits = 0;

    const orderMap = new Map(snapshot.orders.map((o) => [o.order_id, o]));
    const byCard = new Map<
      string,
      { card: string; orders: number; spend: number; refunded: number; pendingReturns: number }
    >();
    const byMerchant = new Map<
      string,
      { merchant: string; orders: number; spend: number; units: number; returnedUnits: number }
    >();

    for (const o of snapshot.orders) {
      if (o.status_override === 'cancelled') continue;
      const amt = o.total_amount ?? 0;
      grossSpend += amt;

      const cardKey = o.card || dict.app.unknownCard;
      const c = byCard.get(cardKey) ?? {
        card: cardKey,
        orders: 0,
        spend: 0,
        refunded: 0,
        pendingReturns: 0,
      };
      c.orders += 1;
      c.spend += amt;
      byCard.set(cardKey, c);

      const mKey = o.merchant || dict.app.unknownMerchant;
      const m = byMerchant.get(mKey) ?? {
        merchant: mKey,
        orders: 0,
        spend: 0,
        units: 0,
        returnedUnits: 0,
      };
      m.orders += 1;
      m.spend += amt;
      byMerchant.set(mKey, m);
    }

    for (const it of snapshot.items) {
      if (it.decision === 'cancelled') continue;
      const o = orderMap.get(it.order_id);
      if (!o || o.status_override === 'cancelled') continue;
      const qty = Math.max(1, it.quantity);
      totalUnits += qty;
      if (it.decision === 'return') returnedUnits += qty;

      const mKey = o.merchant || dict.app.unknownMerchant;
      const m = byMerchant.get(mKey);
      if (m) {
        m.units += qty;
        if (it.decision === 'return') m.returnedUnits += qty;
      }
    }

    for (const r of snapshot.returns) {
      const o = orderMap.get(r.order_id);
      if (!o) continue;
      const cardKey = o.card || dict.app.unknownCard;
      const c = byCard.get(cardKey);
      if (isReturnSettled(r)) {
        const ref = r.refund_amount ?? 0;
        refundedTotal += ref;
        if (c) c.refunded += ref;
      } else if (c) {
        c.pendingReturns += 1;
      }
    }

    return {
      orderCount: snapshot.orders.filter((o) => o.status_override !== 'cancelled').length,
      grossSpend,
      refundedTotal,
      netSpend: Math.max(0, grossSpend - refundedTotal),
      totalUnits,
      returnedUnits,
      cards: Array.from(byCard.values()).sort((a, b) => b.spend - a.spend),
      merchants: Array.from(byMerchant.values()).sort((a, b) => b.spend - a.spend),
    };
  }, [snapshot, dict.app.unknownCard, dict.app.unknownMerchant]);

  if (!stats) return null;

  return (
    <div className="space-y-5">
      {/* KPI strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="ios-card p-4">
          <div className="text-[12px] text-[#8E8E93]">{dict.stats.activeOrders}</div>
          <div className="mt-1 text-[22px] font-bold tabular-nums text-[#1C1C1E]">
            {stats.orderCount}
          </div>
          <div className="text-[11px] text-[#8E8E93]">
            {fmt(dict.stats.totalUnits, { count: stats.totalUnits })}
          </div>
        </div>
        <div className="ios-card p-4">
          <div className="text-[12px] text-[#8E8E93]">{dict.stats.grossSpend}</div>
          <div className="mt-1 text-[22px] font-bold tabular-nums text-[#1C1C1E]">
            {formatUsd(stats.grossSpend)}
          </div>
        </div>
        <div className="ios-card p-4">
          <div className="text-[12px] text-[#8E8E93]">{dict.stats.refunded}</div>
          <div className="mt-1 text-[22px] font-bold tabular-nums text-[#34C759]">
            {formatUsd(stats.refundedTotal)}
          </div>
        </div>
        <div className="ios-card p-4">
          <div className="text-[12px] text-[#8E8E93]">{dict.stats.netSpend}</div>
          <div className="mt-1 text-[22px] font-bold tabular-nums text-[#007AFF]">
            {formatUsd(stats.netSpend)}
          </div>
        </div>
      </div>

      {/* By Credit Card */}
      <section>
        <h3 className="mb-1.5 flex items-center gap-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
          <CreditCard className="h-3.5 w-3.5" />
          {dict.stats.byCard}
        </h3>
        <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
          {stats.cards.map((c) => (
            <div key={c.card} className="flex items-center justify-between gap-3 px-4 py-3.5">
              <div className="min-w-0">
                <div className="truncate text-[14px] font-semibold text-[#1C1C1E]">{c.card}</div>
                <div className="text-[12px] text-[#8E8E93]">
                  {fmt(dict.stats.cardOrders, { count: c.orders })}
                  {c.refunded > 0
                    ? fmt(dict.stats.cardRefunded, { amount: formatUsd(c.refunded) })
                    : ''}
                  {c.pendingReturns > 0
                    ? fmt(dict.stats.cardPendingReturns, { count: c.pendingReturns })
                    : ''}
                </div>
              </div>
              <div className="shrink-0 text-right">
                <div className="text-[14px] font-bold tabular-nums text-[#1C1C1E]">
                  {formatUsd(c.spend)}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* By Merchant */}
      <section>
        <h3 className="mb-1.5 flex items-center gap-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
          <ShoppingBag className="h-3.5 w-3.5" />
          {dict.stats.byMerchant}
        </h3>
        <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
          {stats.merchants.map((m) => {
            const returnRate = m.units > 0 ? Math.round((m.returnedUnits / m.units) * 100) : 0;
            return (
              <div key={m.merchant} className="flex items-center justify-between gap-3 px-4 py-3.5">
                <div className="min-w-0">
                  <div className="truncate text-[14px] font-semibold text-[#1C1C1E]">
                    {m.merchant}
                  </div>
                  <div className="text-[12px] text-[#8E8E93]">
                    {fmt(dict.stats.merchantSummary, { orders: m.orders, units: m.units })}
                    {m.returnedUnits > 0
                      ? fmt(dict.stats.merchantReturnRate, {
                          returned: m.returnedUnits,
                          rate: returnRate,
                        })
                      : ''}
                  </div>
                </div>
                <div className="shrink-0 text-[14px] font-bold tabular-nums text-[#1C1C1E]">
                  {formatUsd(m.spend)}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
