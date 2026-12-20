import type { ItemRecord, OrderRecord, ReturnRecord } from '../types/domain';
import { fmt, getDict, type Locale } from '../i18n';
import { formatUsd } from './id';

interface RefundSuggestion {
  label: string;
  amount: number;
  hint: string;
}

function roundCents(n: number): number {
  return Math.round(n * 100) / 100;
}

export function computeRefundSuggestions(
  order: OrderRecord | undefined,
  allOrderItems: ItemRecord[],
  selectedBindings: Array<{ item: ItemRecord; bindQty: number }>,
  locale?: Locale,
): RefundSuggestion[] {
  if (!order || selectedBindings.length === 0) return [];
  const validBindings = selectedBindings
    .map((b) => ({ item: b.item, bindQty: Math.round(b.bindQty) }))
    .filter((b) => b.bindQty > 0);
  if (validBindings.length === 0) return [];
  const re = getDict(locale).refundEstimator;

  const suggestions: RefundSuggestion[] = [];
  const activeItems = allOrderItems.filter((i) => i.decision !== 'cancelled');
  const totalActiveUnits = activeItems.reduce((sum, i) => sum + Math.max(1, i.quantity), 0);
  const selectedUnits = validBindings.reduce((sum, b) => sum + b.bindQty, 0);

  if (
    order.total_amount !== null &&
    totalActiveUnits > 0 &&
    selectedUnits >= totalActiveUnits
  ) {
    suggestions.push({
      label: fmt(re.fullOrder, { amount: formatUsd(order.total_amount) }),
      amount: roundCents(order.total_amount),
      hint: re.fullOrderHint,
    });
    return suggestions;
  }

  const allSelectedHavePrice = validBindings.every(
    (b) => b.item.unit_price !== null && b.item.unit_price > 0,
  );
  if (allSelectedHavePrice) {
    const selectedPriceSum = roundCents(
      validBindings.reduce((sum, b) => sum + (b.item.unit_price ?? 0) * b.bindQty, 0),
    );

    const allOrderHavePrice = activeItems.every(
      (i) => i.unit_price !== null && i.unit_price >= 0,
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
            label: fmt(re.proRated, { amount: formatUsd(proRated) }),
            amount: proRated,
            hint: fmt(re.proRatedHint, { pct: (ratio * 100).toFixed(1) }),
          });
        }
      }
    }

    suggestions.push({
      label: fmt(re.subtotal, { amount: formatUsd(selectedPriceSum) }),
      amount: selectedPriceSum,
      hint: re.subtotalHint,
    });
  }

  if (order.total_amount !== null && totalActiveUnits > 0 && selectedUnits < totalActiveUnits) {
    const uniqueProductNames = new Set(activeItems.map((i) => i.name.trim().toLowerCase()));
    const avgShare = roundCents((order.total_amount * selectedUnits) / totalActiveUnits);
    const vars = {
      amount: formatUsd(avgShare),
      selected: selectedUnits,
      total: totalActiveUnits,
    };
    suggestions.push({
      label:
        uniqueProductNames.size === 1
          ? fmt(re.equalSameProduct, vars)
          : fmt(re.equalAverage, vars),
      amount: avgShare,
      hint: uniqueProductNames.size === 1 ? re.equalSameProductHint : re.equalAverageHint,
    });
  }

  return suggestions;
}

interface PendingRefundAggregate {
  knownTotalUsd: number;
  knownCount: number;
  unknownCount: number;
  totalCount: number;
  displayTotal: string;
  displaySubtext: string;
}

export function summarizePendingRefunds(
  returns: ReturnRecord[],
  locale?: Locale,
): PendingRefundAggregate {
  const re = getDict(locale).refundEstimator;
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
    displaySubtext = re.noPending;
  } else if (knownCount === 0) {
    displayTotal = re.amountTbd;
    displaySubtext = fmt(re.amountTbdSub, { count: unknownCount });
  } else if (unknownCount === 0) {
    displayTotal = formatUsd(knownTotalUsd);
    displaySubtext = fmt(re.knownOnlySub, { count: knownCount });
  } else {
    displayTotal = `${formatUsd(knownTotalUsd)}+`;
    displaySubtext = fmt(re.mixedSub, { known: knownCount, unknown: unknownCount });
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
