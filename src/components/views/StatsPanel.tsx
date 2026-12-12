import { useMemo } from 'react';
import { CreditCard, Store } from 'lucide-react';
import type { DatabaseSnapshot } from '../../types/domain';
import {
  buildEntityMap,
  resolveOrderMerchant,
  resolveOrderPaymentCard,
} from '../../lib/google/schema';
import { formatUsd } from '../../lib/id';
import { isReturnSettled } from '../../lib/statusEngine';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';

export interface CardStatBucket {
  groupKey: string;
  entityId: string;
  card: string;
  isLinked: boolean;
  orders: number;
  spend: number;
  refunded: number;
  pendingReturns: number;
}

export interface MerchantStatBucket {
  groupKey: string;
  entityId: string;
  merchant: string;
  isLinked: boolean;
  orders: number;
  spend: number;
  units: number;
  returnedUnits: number;
}

export interface WorkspaceStatsSummary {
  orderCount: number;
  grossSpend: number;
  refundedTotal: number;
  netSpend: number;
  totalUnits: number;
  returnedUnits: number;
  cards: CardStatBucket[];
  merchants: MerchantStatBucket[];
}

/**
 * Pure canonical-entity-aggregated workspace statistics (Group 5 Constraint 9):
 * aggregates per-card and per-merchant metrics by canonical entity ID (`resolveOrderPaymentCard` /
 * `resolveOrderMerchant`), falling back to normalized raw text when unlinked.
 */
export function computeWorkspaceStats(
  snapshot: DatabaseSnapshot,
  labels: { unknownCard: string; unknownMerchant: string },
): WorkspaceStatsSummary {
  let grossSpend = 0;
  let refundedTotal = 0;
  let totalUnits = 0;
  let returnedUnits = 0;

  const entityMap = buildEntityMap(snapshot.entities ?? []);
  const orderMap = new Map(snapshot.orders.map((o) => [o.order_id, o]));
  const byCard = new Map<string, CardStatBucket>();
  const byMerchant = new Map<string, MerchantStatBucket>();

  for (const o of snapshot.orders) {
    if (o.status_override === 'cancelled') continue;
    const amt = o.total_amount ?? 0;
    grossSpend += amt;

    const resolvedCard = resolveOrderPaymentCard(o, entityMap, labels.unknownCard);
    const cardBucket = byCard.get(resolvedCard.groupKey) ?? {
      groupKey: resolvedCard.groupKey,
      entityId: resolvedCard.entityId,
      card: resolvedCard.displayName || labels.unknownCard,
      isLinked: resolvedCard.isLinked,
      orders: 0,
      spend: 0,
      refunded: 0,
      pendingReturns: 0,
    };
    cardBucket.orders += 1;
    cardBucket.spend += amt;
    byCard.set(resolvedCard.groupKey, cardBucket);

    const resolvedMerchant = resolveOrderMerchant(o, entityMap, labels.unknownMerchant);
    const merchantBucket = byMerchant.get(resolvedMerchant.groupKey) ?? {
      groupKey: resolvedMerchant.groupKey,
      entityId: resolvedMerchant.entityId,
      merchant: resolvedMerchant.displayName || labels.unknownMerchant,
      isLinked: resolvedMerchant.isLinked,
      orders: 0,
      spend: 0,
      units: 0,
      returnedUnits: 0,
    };
    merchantBucket.orders += 1;
    merchantBucket.spend += amt;
    byMerchant.set(resolvedMerchant.groupKey, merchantBucket);
  }

  for (const it of snapshot.items) {
    if (it.decision === 'cancelled') continue;
    const o = orderMap.get(it.order_id);
    if (!o || o.status_override === 'cancelled') continue;
    const qty = Math.max(1, it.quantity);
    totalUnits += qty;
    if (it.decision === 'return') returnedUnits += qty;

    const resolvedMerchant = resolveOrderMerchant(o, entityMap, labels.unknownMerchant);
    const merchantBucket = byMerchant.get(resolvedMerchant.groupKey);
    if (merchantBucket) {
      merchantBucket.units += qty;
      if (it.decision === 'return') merchantBucket.returnedUnits += qty;
    }
  }

  for (const r of snapshot.returns) {
    const o = orderMap.get(r.order_id);
    if (!o || o.status_override === 'cancelled') continue;
    const resolvedCard = resolveOrderPaymentCard(o, entityMap, labels.unknownCard);
    const cardBucket = byCard.get(resolvedCard.groupKey);
    if (isReturnSettled(r)) {
      const ref = r.refund_amount ?? 0;
      refundedTotal += ref;
      if (cardBucket) cardBucket.refunded += ref;
    } else if (cardBucket) {
      cardBucket.pendingReturns += 1;
    }
  }

  return {
    orderCount: snapshot.orders.filter((o) => o.status_override !== 'cancelled').length,
    grossSpend,
    refundedTotal,
    netSpend: Math.max(0, grossSpend - refundedTotal),
    totalUnits,
    returnedUnits,
    cards: Array.from(byCard.values()).sort(
      (a, b) => b.spend - a.spend || a.card.localeCompare(b.card),
    ),
    merchants: Array.from(byMerchant.values()).sort(
      (a, b) => b.spend - a.spend || a.merchant.localeCompare(b.merchant),
    ),
  };
}

export function StatsPanel() {
  const { dict, fmt } = useI18n();
  const { snapshot } = useAppStore();

  const stats = useMemo(
    () =>
      snapshot
        ? computeWorkspaceStats(snapshot, {
            unknownCard: dict.app.unknownCard,
            unknownMerchant: dict.app.unknownMerchant,
          })
        : null,
    [snapshot, dict.app.unknownCard, dict.app.unknownMerchant],
  );

  if (!stats) return null;

  return (
    <div data-testid="stats-panel" className="space-y-5">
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

      {/* By Credit Card (canonical entity ID aggregated) */}
      <section data-testid="stats-by-card">
        <h3 className="mb-1.5 flex items-center gap-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
          <CreditCard className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
          {dict.stats.byCard}
        </h3>
        <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
          {stats.cards.map((c) => (
            <div
              key={c.groupKey}
              data-stats-card-key={c.groupKey}
              className="flex items-center justify-between gap-3 px-4 py-3.5"
            >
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

      {/* By Merchant (canonical entity ID aggregated) */}
      <section data-testid="stats-by-merchant">
        <h3 className="mb-1.5 flex items-center gap-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
          <Store className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
          {dict.stats.byMerchant}
        </h3>
        <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
          {stats.merchants.map((m) => {
            const returnRate = m.units > 0 ? Math.round((m.returnedUnits / m.units) * 100) : 0;
            return (
              <div
                key={m.groupKey}
                data-stats-merchant-key={m.groupKey}
                className="flex items-center justify-between gap-3 px-4 py-3.5"
              >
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
                <div className="shrink-0 text-right">
                  <div className="text-[14px] font-bold tabular-nums text-[#1C1C1E]">
                    {formatUsd(m.spend)}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
