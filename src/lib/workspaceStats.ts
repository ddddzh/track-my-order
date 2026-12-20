import type {
  DatabaseSnapshot,
  ItemRecord,
  OrderRecord,
  ReturnRecord,
  ShipmentRecord,
} from '../types/domain';
import {
  buildEntityMap,
  resolveOrderMerchant,
  resolveOrderPaymentCard,
} from './google/schema';
import { deriveOrderSummary, isReturnSettled } from './statusEngine';

export type StatsTimePeriod = 'month' | 'year' | 'all';

export interface CardStatBucket {
  groupKey: string;
  entityId: string;
  card: string;
  isLinked: boolean;
  orders: number;
  /** Gross order spend on this card (kept as `spend` for backwards compatibility) */
  spend: number;
  grossSpend: number;
  refunded: number;
  netSpend: number;
  finalSpend: number;
  pendingSpend: number;
  pendingReturns: number;
}

export interface MerchantStatBucket {
  groupKey: string;
  entityId: string;
  merchant: string;
  isLinked: boolean;
  orders: number;
  /** Gross order spend at this merchant (kept as `spend` for backwards compatibility) */
  spend: number;
  grossSpend: number;
  refunded: number;
  netSpend: number;
  finalSpend: number;
  pendingSpend: number;
  units: number;
  returnedUnits: number;
  returnRatePct: number;
}

export interface WorkspaceStatsSummary {
  period: StatsTimePeriod;
  referenceYear: string;
  referenceYearMonth: string;
  orderCount: number;
  settledOrderCount: number;
  activeOrderCount: number;
  grossSpend: number;
  refundedTotal: number;
  netSpend: number;
  finalSpend: number;
  pendingSpend: number;
  totalUnits: number;
  returnedUnits: number;
  blankSettledRefundCount: number;
  cards: CardStatBucket[];
  merchants: MerchantStatBucket[];
}

export interface ComputeWorkspaceStatsOptions {
  unknownCard: string;
  unknownMerchant: string;
  period?: StatsTimePeriod;
  /** Optional `YYYY-MM-DD` reference date for deterministic month/YTD slicing */
  referenceDate?: string;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function formatLocalIsoDate(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function orderMatchesStatsPeriod(
  orderDateRaw: string | undefined,
  period: StatsTimePeriod,
  referenceYear: string,
  referenceYearMonth: string,
): boolean {
  if (period === 'all') return true;
  const clean = (orderDateRaw ?? '').trim();
  if (!clean) return false;
  if (period === 'year') return clean.slice(0, 4) === referenceYear;
  return clean.slice(0, 7) === referenceYearMonth;
}

function groupByOrderId<T extends { order_id: string }>(records: readonly T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const rec of records) {
    const bucket = map.get(rec.order_id);
    if (bucket) {
      bucket.push(rec);
    } else {
      map.set(rec.order_id, [rec]);
    }
  }
  return map;
}

/**
 * Selects `'year'` (current YTD) when the workspace has at least one non-cancelled order in
 * `referenceDate`'s calendar year, falling back to `'all'` for older historical archive databases.
 */
export function resolveDefaultStatsPeriod(
  snapshot: DatabaseSnapshot | null,
  referenceDate = formatLocalIsoDate(),
): StatsTimePeriod {
  if (!snapshot || snapshot.orders.length === 0) return 'year';
  const refYear = referenceDate.slice(0, 4);
  const hasCurrentYearOrder = snapshot.orders.some(
    (o) => o.status_override !== 'cancelled' && (o.order_date ?? '').trim().slice(0, 4) === refYear,
  );
  return hasCurrentYearOrder ? 'year' : 'all';
}

function computeIncludedOrderMetrics(
  order: OrderRecord,
  orderItems: readonly ItemRecord[],
  orderShipments: readonly ShipmentRecord[],
  orderReturns: readonly ReturnRecord[],
): {
  isIncluded: boolean;
  isSettled: boolean;
  orderGross: number;
  orderRefunded: number;
  orderNet: number;
  orderFinal: number;
  orderPending: number;
  orderPendingReturns: number;
  orderBlankSettledRefunds: number;
  orderUnits: number;
  orderReturnedUnits: number;
} {
  if (order.status_override === 'cancelled') {
    return {
      isIncluded: false,
      isSettled: true,
      orderGross: 0,
      orderRefunded: 0,
      orderNet: 0,
      orderFinal: 0,
      orderPending: 0,
      orderPendingReturns: 0,
      orderBlankSettledRefunds: 0,
      orderUnits: 0,
      orderReturnedUnits: 0,
    };
  }

  const summary = deriveOrderSummary(order, [...orderItems], [...orderShipments], [...orderReturns]);
  if (summary.code === 'cancelled') {
    return {
      isIncluded: false,
      isSettled: true,
      orderGross: 0,
      orderRefunded: 0,
      orderNet: 0,
      orderFinal: 0,
      orderPending: 0,
      orderPendingReturns: 0,
      orderBlankSettledRefunds: 0,
      orderUnits: 0,
      orderReturnedUnits: 0,
    };
  }

  const orderGross = round2(Math.max(0, order.total_amount ?? 0));
  let orderRefunded = 0;
  let orderPendingReturns = 0;
  let orderBlankSettledRefunds = 0;

  for (const r of orderReturns) {
    if (isReturnSettled(r)) {
      if (r.refund_amount === null || r.refund_amount === undefined) {
        orderBlankSettledRefunds += 1;
      } else {
        orderRefunded = round2(orderRefunded + Math.max(0, r.refund_amount));
      }
    } else {
      orderPendingReturns += 1;
    }
  }

  const orderNet = round2(Math.max(0, orderGross - orderRefunded));
  const orderFinal = summary.isSettled ? orderNet : 0;
  const orderPending = summary.isSettled ? 0 : orderNet;

  let orderUnits = 0;
  let orderReturnedUnits = 0;
  for (const it of orderItems) {
    if (it.decision === 'cancelled') continue;
    const qty = Math.max(1, Number(it.quantity) || 1);
    orderUnits += qty;
    if (it.decision === 'return' || Boolean(it.return_id)) {
      orderReturnedUnits += qty;
    }
  }

  return {
    isIncluded: true,
    isSettled: summary.isSettled,
    orderGross,
    orderRefunded,
    orderNet,
    orderFinal,
    orderPending,
    orderPendingReturns,
    orderBlankSettledRefunds,
    orderUnits,
    orderReturnedUnits,
  };
}

/**
 * Pure 5-number closed-loop workspace statistics engine:
 * - Filters strictly by `order.order_date` (`month` | `year` | `all`).
 * - Excludes both manual `cancelled` and derived all-items-cancelled orders; includes `archived`.
 * - Guarantees `netSpend === round2(finalSpend + pendingSpend)` globally, per card, and per merchant.
 */
export function computeWorkspaceStats(
  snapshot: DatabaseSnapshot,
  options: ComputeWorkspaceStatsOptions,
): WorkspaceStatsSummary {
  const period: StatsTimePeriod = options.period ?? 'all';
  const refDate = (options.referenceDate ?? '').trim() || formatLocalIsoDate();
  const referenceYear = refDate.slice(0, 4);
  const referenceYearMonth = refDate.slice(0, 7);

  const entityMap = buildEntityMap(snapshot.entities ?? []);
  const itemsByOrder = groupByOrderId(snapshot.items);
  const shipmentsByOrder = groupByOrderId(snapshot.shipments);
  const returnsByOrder = groupByOrderId(snapshot.returns);

  let orderCount = 0;
  let settledOrderCount = 0;
  let activeOrderCount = 0;
  let grossSpend = 0;
  let refundedTotal = 0;
  let finalSpend = 0;
  let pendingSpend = 0;
  let totalUnits = 0;
  let returnedUnits = 0;
  let blankSettledRefundCount = 0;

  const byCard = new Map<string, CardStatBucket>();
  const byMerchant = new Map<string, MerchantStatBucket>();

  for (const order of snapshot.orders) {
    if (!orderMatchesStatsPeriod(order.order_date, period, referenceYear, referenceYearMonth)) {
      continue;
    }

    const metrics = computeIncludedOrderMetrics(
      order,
      itemsByOrder.get(order.order_id) ?? [],
      shipmentsByOrder.get(order.order_id) ?? [],
      returnsByOrder.get(order.order_id) ?? [],
    );
    if (!metrics.isIncluded) continue;

    orderCount += 1;
    if (metrics.isSettled) {
      settledOrderCount += 1;
    } else {
      activeOrderCount += 1;
    }

    grossSpend = round2(grossSpend + metrics.orderGross);
    refundedTotal = round2(refundedTotal + metrics.orderRefunded);
    finalSpend = round2(finalSpend + metrics.orderFinal);
    pendingSpend = round2(pendingSpend + metrics.orderPending);
    totalUnits += metrics.orderUnits;
    returnedUnits += metrics.orderReturnedUnits;
    blankSettledRefundCount += metrics.orderBlankSettledRefunds;

    const resolvedCard = resolveOrderPaymentCard(order, entityMap, options.unknownCard);
    const cardBucket = byCard.get(resolvedCard.groupKey) ?? {
      groupKey: resolvedCard.groupKey,
      entityId: resolvedCard.entityId,
      card: resolvedCard.displayName || options.unknownCard,
      isLinked: resolvedCard.isLinked,
      orders: 0,
      spend: 0,
      grossSpend: 0,
      refunded: 0,
      netSpend: 0,
      finalSpend: 0,
      pendingSpend: 0,
      pendingReturns: 0,
    };
    cardBucket.orders += 1;
    cardBucket.spend = round2(cardBucket.spend + metrics.orderGross);
    cardBucket.grossSpend = cardBucket.spend;
    cardBucket.refunded = round2(cardBucket.refunded + metrics.orderRefunded);
    cardBucket.finalSpend = round2(cardBucket.finalSpend + metrics.orderFinal);
    cardBucket.pendingSpend = round2(cardBucket.pendingSpend + metrics.orderPending);
    cardBucket.netSpend = round2(cardBucket.finalSpend + cardBucket.pendingSpend);
    cardBucket.pendingReturns += metrics.orderPendingReturns;
    byCard.set(resolvedCard.groupKey, cardBucket);

    const resolvedMerchant = resolveOrderMerchant(order, entityMap, options.unknownMerchant);
    const merchantBucket = byMerchant.get(resolvedMerchant.groupKey) ?? {
      groupKey: resolvedMerchant.groupKey,
      entityId: resolvedMerchant.entityId,
      merchant: resolvedMerchant.displayName || options.unknownMerchant,
      isLinked: resolvedMerchant.isLinked,
      orders: 0,
      spend: 0,
      grossSpend: 0,
      refunded: 0,
      netSpend: 0,
      finalSpend: 0,
      pendingSpend: 0,
      units: 0,
      returnedUnits: 0,
      returnRatePct: 0,
    };
    merchantBucket.orders += 1;
    merchantBucket.spend = round2(merchantBucket.spend + metrics.orderGross);
    merchantBucket.grossSpend = merchantBucket.spend;
    merchantBucket.refunded = round2(merchantBucket.refunded + metrics.orderRefunded);
    merchantBucket.finalSpend = round2(merchantBucket.finalSpend + metrics.orderFinal);
    merchantBucket.pendingSpend = round2(merchantBucket.pendingSpend + metrics.orderPending);
    merchantBucket.netSpend = round2(merchantBucket.finalSpend + merchantBucket.pendingSpend);
    merchantBucket.units += metrics.orderUnits;
    merchantBucket.returnedUnits += metrics.orderReturnedUnits;
    merchantBucket.returnRatePct =
      merchantBucket.units > 0
        ? Math.round((merchantBucket.returnedUnits / merchantBucket.units) * 100)
        : 0;
    byMerchant.set(resolvedMerchant.groupKey, merchantBucket);
  }

  return {
    period,
    referenceYear,
    referenceYearMonth,
    orderCount,
    settledOrderCount,
    activeOrderCount,
    grossSpend,
    refundedTotal,
    netSpend: round2(finalSpend + pendingSpend),
    finalSpend,
    pendingSpend,
    totalUnits,
    returnedUnits,
    blankSettledRefundCount,
    cards: Array.from(byCard.values()).sort(
      (a, b) => b.netSpend - a.netSpend || b.spend - a.spend || a.card.localeCompare(b.card),
    ),
    merchants: Array.from(byMerchant.values()).sort(
      (a, b) =>
        b.netSpend - a.netSpend || b.spend - a.spend || a.merchant.localeCompare(b.merchant),
    ),
  };
}
