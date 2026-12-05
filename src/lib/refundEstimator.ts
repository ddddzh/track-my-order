import type { ItemRecord, OrderRecord, ReturnRecord } from '../types/domain';
import { formatUsd } from './id';

export interface RefundSuggestion {
  label: string;
  amount: number;
  hint: string;
}

function roundCents(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Computes transparent, optional refund suggestions for a selected subset of return items
 * without ever forcing the user to calculate partial return math manually.
 */
export function computeRefundSuggestions(
  order: OrderRecord | undefined,
  allOrderItems: ItemRecord[],
  selectedBindings: Array<{ item: ItemRecord; bindQty: number }>,
): RefundSuggestion[] {
  if (!order || selectedBindings.length === 0) return [];

  const suggestions: RefundSuggestion[] = [];
  const activeItems = allOrderItems.filter((i) => i.decision !== 'cancelled');
  const totalActiveUnits = activeItems.reduce((sum, i) => sum + Math.max(1, i.quantity), 0);
  const selectedUnits = selectedBindings.reduce((sum, b) => sum + Math.max(1, b.bindQty), 0);

  // 1. Returning all active items -> Full order amount
  if (
    order.total_amount !== null &&
    totalActiveUnits > 0 &&
    selectedUnits >= totalActiveUnits
  ) {
    suggestions.push({
      label: `全额实付 ${formatUsd(order.total_amount)}`,
      amount: roundCents(order.total_amount),
      hint: '全部商品退回，等于订单实付总额',
    });
    return suggestions;
  }

  // 2. Unit-price based calculation (if user filled optional unit_price on selected items)
  const allSelectedHavePrice = selectedBindings.every(
    (b) => b.item.unit_price !== null && b.item.unit_price > 0,
  );
  if (allSelectedHavePrice) {
    const selectedPriceSum = roundCents(
      selectedBindings.reduce((sum, b) => sum + (b.item.unit_price ?? 0) * b.bindQty, 0),
    );

    const allOrderHavePrice = activeItems.every(
      (i) => i.unit_price !== null && i.unit_price > 0,
    );

    if (allOrderHavePrice && order.total_amount !== null) {
      const orderPriceSum = activeItems.reduce(
        (sum, i) => sum + (i.unit_price ?? 0) * Math.max(1, i.quantity),
        0,
      );
      if (orderPriceSum > 0) {
        const ratio = order.total_amount / orderPriceSum;
        const proRated = roundCents(selectedPriceSum * ratio);
        if (Math.abs(proRated - selectedPriceSum) >= 0.01) {
          suggestions.push({
            label: `含税/折扣比例估算 ${formatUsd(proRated)}`,
            amount: proRated,
            hint: `按订单实付比例 (${(ratio * 100).toFixed(1)}%) 折算`,
          });
        }
      }
    }

    suggestions.push({
      label: `单价小计 ${formatUsd(selectedPriceSum)}`,
      amount: selectedPriceSum,
      hint: '所选商品标价之和（未含税费/折扣）',
    });
  }

  // 3. Equal per-unit reference (especially handy for multi-size identical items like Soccer.com cleats!)
  if (order.total_amount !== null && totalActiveUnits > 0 && selectedUnits < totalActiveUnits) {
    const uniqueProductNames = new Set(activeItems.map((i) => i.name.trim().toLowerCase()));
    const avgShare = roundCents((order.total_amount * selectedUnits) / totalActiveUnits);
    suggestions.push({
      label:
        uniqueProductNames.size === 1
          ? `同款均摊 ${formatUsd(avgShare)} (${selectedUnits}/${totalActiveUnits})`
          : `按件均摊参考 ${formatUsd(avgShare)} (${selectedUnits}/${totalActiveUnits})`,
      amount: avgShare,
      hint:
        uniqueProductNames.size === 1
          ? '整单为同款不同尺码，按件数精确均摊'
          : '各商品单价不同时仅供参考，建议留空等入账再填',
    });
  }

  return suggestions;
}

export interface PendingRefundAggregate {
  knownTotalUsd: number;
  knownCount: number;
  unknownCount: number;
  totalCount: number;
  displayTotal: string;
  displaySubtext: string;
}

/**
 * Honestly summarizes pending refunds when some partial returns do not yet have an exact amount.
 * Never misleadingly displays "$0.00" when unestimated partial returns exist.
 */
export function summarizePendingRefunds(returns: ReturnRecord[]): PendingRefundAggregate {
  let knownTotalUsd = 0;
  let knownCount = 0;
  let unknownCount = 0;

  for (const r of returns) {
    if (r.refund_amount !== null && r.refund_amount > 0) {
      knownTotalUsd += r.refund_amount;
      knownCount++;
    } else {
      unknownCount++;
    }
  }

  knownTotalUsd = roundCents(knownTotalUsd);
  const totalCount = returns.length;

  let displayTotal = '—';
  let displaySubtext = '';

  if (totalCount === 0) {
    displayTotal = formatUsd(0);
    displaySubtext = '暂无待入账退款';
  } else if (knownCount === 0) {
    displayTotal = '金额待核对';
    displaySubtext = `${unknownCount} 笔退货未填预估金额（以账单实际入账为准）`;
  } else if (unknownCount === 0) {
    displayTotal = formatUsd(knownTotalUsd);
    displaySubtext = `${knownCount} 笔待入账退款`;
  } else {
    displayTotal = `${formatUsd(knownTotalUsd)}+`;
    displaySubtext = `已估 ${knownCount} 笔 · 另有 ${unknownCount} 笔金额待入账核对`;
  }

  return {
    knownTotalUsd,
    knownCount,
    unknownCount,
    totalCount,
    displayTotal,
    displaySubtext,
  };
}
