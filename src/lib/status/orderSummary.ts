import { fmt, getDict, type Locale } from '../../i18n';
import type {
  DerivedOrderStatusCode,
  DerivedOrderSummary,
  ItemRecord,
  OrderRecord,
  OrderStatusOverride,
  ReturnMethod,
  ReturnRecord,
  ReturnStatus,
  ShipmentRecord,
} from '../../types/domain';
import type { UnitBreakdownKind } from '../stageStyles';

const MAIL_RETURN_STEPS: ReturnStatus[] = [
  'pending',
  'requested',
  'packed',
  'shipped',
  'delivered',
  'return_completed',
  'refunded',
];

const IN_STORE_RETURN_STEPS: ReturnStatus[] = [
  'pending',
  'return_completed',
  'refunded',
];

export function getReturnSteps(method: ReturnMethod): ReturnStatus[] {
  return method === 'in_store' ? IN_STORE_RETURN_STEPS : MAIL_RETURN_STEPS;
}

export function isReturnSettled(ret: Pick<ReturnRecord, 'status'>): boolean {
  return ret.status === 'refunded';
}

export function isDropoffReturnStatus(status: ReturnStatus): boolean {
  return status === 'pending' || status === 'requested' || status === 'packed';
}

export function isProcessingReturnStatus(status: ReturnStatus): boolean {
  return status === 'shipped' || status === 'delivered' || status === 'return_completed';
}

export interface ExtendedOrderSummary extends DerivedOrderSummary {
  /** Delivered items still awaiting keep/return decision */
  deliveredUndecidedUnits: number;
  /** Items marked return without a bound ReturnRecord */
  unboundReturnUnits: number;
  /** Active returns awaiting drop-off / mail-out (pending | requested | packed) */
  dropoffReturnCount: number;
  /** Active returns in transit, delivered to warehouse, or awaiting refund (shipped | delivered | return_completed) */
  awaitingRefundReturnCount: number;
  /** Alias for shippedUnits (active undecided items in transit) */
  inTransitUnits: number;
  /** Alias for keepUnits (active items marked keep) */
  keptUnits: number;
  /** Items bound to a settled (refunded) return */
  refundedUnits: number;
  /** Items in an active return (unbound + unrefunded return records) */
  activeReturnUnits: number;
  /** Cancelled item units */
  cancelledUnits: number;
}

type OrderSummaryBaseCounts = Omit<ExtendedOrderSummary, 'code' | 'label' | 'detail' | 'isSettled'>;

interface ResolvedOrderStatusDescriptor {
  code: DerivedOrderStatusCode;
  label: string;
  detail: string;
  isSettled: boolean;
}

interface MutableItemUnitCounters {
  totalUnits: number;
  activeUnits: number;
  cancelledUnits: number;
  unshippedUnits: number;
  shippedUnits: number;
  deliveredUnits: number;
  undecidedUnits: number;
  deliveredUndecidedUnits: number;
  keepUnits: number;
  returnUnits: number;
  unboundReturnUnits: number;
  activeReturnUnits: number;
  refundedUnits: number;
}

function accumulateActiveItemCounts(
  acc: MutableItemUnitCounters,
  item: ItemRecord,
  qty: number,
  shipment: ShipmentRecord | undefined,
  boundReturn: ReturnRecord | undefined,
): void {
  const isReturnItem = item.decision === 'return' || Boolean(boundReturn);
  const isKeepItem = !isReturnItem && item.decision === 'keep';
  const isDeliveredShipment = shipment?.status === 'delivered';

  // Decided items (keep/return) or items bound in ReturnItems are ALWAYS treated as delivered
  // so orders are never stuck in ordered/unshipped.
  if (isDeliveredShipment || isKeepItem || isReturnItem) {
    acc.deliveredUnits += qty;
  } else if (shipment?.status === 'shipped') {
    acc.shippedUnits += qty;
  } else {
    acc.unshippedUnits += qty;
  }

  if (isReturnItem) {
    acc.returnUnits += qty;
    if (!boundReturn) {
      acc.unboundReturnUnits += qty;
      acc.activeReturnUnits += qty;
    } else if (isReturnSettled(boundReturn)) {
      acc.refundedUnits += qty;
    } else {
      acc.activeReturnUnits += qty;
    }
    return;
  }

  if (isKeepItem) {
    acc.keepUnits += qty;
    return;
  }

  acc.undecidedUnits += qty;
  if (isDeliveredShipment) {
    acc.deliveredUndecidedUnits += qty;
  }
}

function aggregateOrderUnitCounts(
  orderItems: readonly ItemRecord[],
  orderShipments: readonly ShipmentRecord[],
  orderReturns: readonly ReturnRecord[],
): OrderSummaryBaseCounts {
  const shipmentById = new Map(orderShipments.map((s) => [s.shipment_id, s]));
  const returnById = new Map(orderReturns.map((r) => [r.return_id, r]));

  const acc: MutableItemUnitCounters = {
    totalUnits: 0,
    activeUnits: 0,
    cancelledUnits: 0,
    unshippedUnits: 0,
    shippedUnits: 0,
    deliveredUnits: 0,
    undecidedUnits: 0,
    deliveredUndecidedUnits: 0,
    keepUnits: 0,
    returnUnits: 0,
    unboundReturnUnits: 0,
    activeReturnUnits: 0,
    refundedUnits: 0,
  };

  for (const item of orderItems) {
    const qty = Math.max(1, Number(item.quantity) || 1);
    acc.totalUnits += qty;

    if (item.decision === 'cancelled') {
      acc.cancelledUnits += qty;
      continue;
    }

    acc.activeUnits += qty;
    const shipment = item.shipment_id ? shipmentById.get(item.shipment_id) : undefined;
    const boundReturn = item.return_id ? returnById.get(item.return_id) : undefined;
    accumulateActiveItemCounts(acc, item, qty, shipment, boundReturn);
  }

  const shipmentCount = orderShipments.length;
  const deliveredShipmentCount = orderShipments.filter((s) => s.status === 'delivered').length;
  const returnCount = orderReturns.length;
  const unrefundedReturns = orderReturns.filter((r) => !isReturnSettled(r));

  return {
    ...acc,
    inTransitUnits: acc.shippedUnits,
    keptUnits: acc.keepUnits,
    shipmentCount,
    deliveredShipmentCount,
    returnCount,
    unrefundedReturnCount: unrefundedReturns.length,
    dropoffReturnCount: unrefundedReturns.filter((r) => isDropoffReturnStatus(r.status)).length,
    awaitingRefundReturnCount: unrefundedReturns.filter((r) => isProcessingReturnStatus(r.status))
      .length,
  };
}

type StatusOrderDict = ReturnType<typeof getDict>['status']['order'];
type StatusDetailDict = ReturnType<typeof getDict>['status']['orderDetail'];

function resolveOverrideStatus(
  override: OrderStatusOverride,
  stOrder: StatusOrderDict,
  stDetail: StatusDetailDict,
): ResolvedOrderStatusDescriptor | null {
  if (override === 'cancelled') {
    return {
      code: 'cancelled',
      label: stOrder.cancelled,
      detail: stDetail.manualCancelled,
      isSettled: true,
    };
  }
  if (override === 'archived') {
    return {
      code: 'archived',
      label: stOrder.archived,
      detail: stDetail.manualArchived,
      isSettled: true,
    };
  }
  return null;
}

function resolvePreDeliveryStatus(
  counts: OrderSummaryBaseCounts,
  stOrder: StatusOrderDict,
  stDetail: StatusDetailDict,
): ResolvedOrderStatusDescriptor | null {
  if (counts.activeUnits === 0) {
    if (counts.totalUnits > 0) {
      return {
        code: 'cancelled',
        label: stOrder.cancelled,
        detail: stDetail.allCancelled,
        isSettled: true,
      };
    }
    return {
      code: 'ordered',
      label: stOrder.ordered,
      detail: stDetail.noItems,
      isSettled: false,
    };
  }

  if (counts.shippedUnits === 0 && counts.deliveredUnits === 0) {
    return {
      code: 'ordered',
      label: stOrder.ordered,
      detail: fmt(stDetail.awaitingShip, { units: counts.activeUnits }),
      isSettled: false,
    };
  }

  if (counts.unshippedUnits === 0 && counts.shippedUnits === 0) {
    return null;
  }

  if (counts.deliveredUnits > 0) {
    const parts: string[] = [];
    if (counts.shipmentCount > 0) {
      parts.push(
        fmt(stDetail.partialDelivered, {
          delivered: counts.deliveredShipmentCount,
          total: counts.shipmentCount,
        }),
      );
    }
    if (counts.unshippedUnits > 0) {
      parts.push(fmt(stDetail.partialUnshippedSuffix, { units: counts.unshippedUnits }));
    }
    return {
      code: 'partially_delivered',
      label: stOrder.partially_delivered,
      detail: parts.join(' · ') || fmt(stDetail.awaitingShip, { units: counts.unshippedUnits }),
      isSettled: false,
    };
  }

  if (counts.unshippedUnits > 0) {
    return {
      code: 'partially_shipped',
      label: stOrder.partially_shipped,
      detail: fmt(stDetail.partialShipped, {
        shipped: counts.shippedUnits,
        active: counts.activeUnits,
        unshipped: counts.unshippedUnits,
      }),
      isSettled: false,
    };
  }

  return {
    code: 'in_transit',
    label: stOrder.in_transit,
    detail:
      counts.shipmentCount > 1
        ? fmt(stDetail.multiInTransit, { count: counts.shipmentCount })
        : stDetail.singleInTransit,
    isSettled: false,
  };
}

function buildReturnInProgressDetail(
  counts: OrderSummaryBaseCounts,
  stDetail: StatusDetailDict,
): string {
  if (counts.unboundReturnUnits > 0) {
    return fmt(stDetail.unboundReturns, { count: counts.unboundReturnUnits });
  }
  if (counts.dropoffReturnCount > 0 && counts.awaitingRefundReturnCount > 0) {
    return fmt(stDetail.returnMix, {
      dropoff: counts.dropoffReturnCount,
      refund: counts.awaitingRefundReturnCount,
    });
  }
  if (counts.dropoffReturnCount > 0) {
    return fmt(stDetail.returnDropoff, { count: counts.dropoffReturnCount });
  }
  return fmt(stDetail.returnRefund, { count: counts.awaitingRefundReturnCount });
}

function resolvePostDeliveryStatus(
  counts: OrderSummaryBaseCounts,
  stOrder: StatusOrderDict,
  stDetail: StatusDetailDict,
): ResolvedOrderStatusDescriptor {
  if (counts.undecidedUnits > 0) {
    return {
      code: 'delivered_pending_decision',
      label: stOrder.delivered_pending_decision,
      detail: fmt(stDetail.pendingDecision, {
        undecided: counts.undecidedUnits,
        active: counts.activeUnits,
      }),
      isSettled: false,
    };
  }

  if (counts.unboundReturnUnits > 0 || counts.unrefundedReturnCount > 0) {
    const onlyAwaitingRefund =
      counts.awaitingRefundReturnCount > 0 &&
      counts.dropoffReturnCount === 0 &&
      counts.unboundReturnUnits === 0;

    return {
      code: 'return_in_progress',
      label: onlyAwaitingRefund ? stOrder.return_awaiting_refund : stOrder.return_in_progress,
      detail: buildReturnInProgressDetail(counts, stDetail),
      isSettled: false,
    };
  }

  if (counts.returnUnits === 0) {
    return {
      code: 'settled_kept',
      label: stOrder.settled_kept,
      detail: fmt(stDetail.allKept, { units: counts.keepUnits }),
      isSettled: true,
    };
  }

  if (counts.keepUnits > 0) {
    return {
      code: 'settled_partial_return_refunded',
      label: stOrder.settled_partial_return_refunded,
      detail: fmt(stDetail.partialRefunded, {
        keep: counts.keepUnits,
        returned: counts.returnUnits,
      }),
      isSettled: true,
    };
  }

  return {
    code: 'settled_full_return_refunded',
    label: stOrder.settled_full_return_refunded,
    detail: fmt(stDetail.fullRefunded, { returned: counts.returnUnits }),
    isSettled: true,
  };
}

export function deriveOrderSummary(
  order: OrderRecord,
  orderItems: ItemRecord[],
  orderShipments: ShipmentRecord[],
  orderReturns: ReturnRecord[],
  locale?: Locale,
): ExtendedOrderSummary {
  const dict = getDict(locale);
  const stOrder = dict.status.order;
  const stDetail = dict.status.orderDetail;

  const baseCounts = aggregateOrderUnitCounts(orderItems, orderShipments, orderReturns);
  const status =
    resolveOverrideStatus(order.status_override, stOrder, stDetail) ??
    resolvePreDeliveryStatus(baseCounts, stOrder, stDetail) ??
    resolvePostDeliveryStatus(baseCounts, stOrder, stDetail);

  return {
    ...baseCounts,
    ...status,
  };
}

export interface UnitBreakdownChip {
  kind: UnitBreakdownKind;
  label: string;
  count: number;
  /** Strictly `Label ×N` with multiplication sign `×` after label */
  text: string;
  emphasis: 'accent' | 'quiet';
}

/**
 * Derives `Label ×N` unit breakdown chips (`Pending ×3`, `Keep ×1`, `Return ×1`,
 * `Refunded ×3`, `Unshipped ×2`, `In Transit ×1`).
 * Emits chips uniformly including `×1` so single-item and multi-item rows share the same visual rhythm.
 * Empty (0 active units) and cancelled orders emit `[]`.
 */
export function deriveUnitBreakdown(
  summary: Pick<
    ExtendedOrderSummary,
    | 'code'
    | 'activeUnits'
    | 'deliveredUndecidedUnits'
    | 'activeReturnUnits'
    | 'inTransitUnits'
    | 'unshippedUnits'
    | 'keptUnits'
    | 'refundedUnits'
  >,
  locale?: Locale,
): UnitBreakdownChip[] {
  if (summary.code === 'cancelled') return [];

  const labels = getDict(locale).status.unitChip;
  const raw: Array<{ kind: UnitBreakdownKind; count: number; emphasis: 'accent' | 'quiet' }> = [
    { kind: 'pending', count: summary.deliveredUndecidedUnits, emphasis: 'accent' },
    { kind: 'return', count: summary.activeReturnUnits, emphasis: 'accent' },
    { kind: 'in_transit', count: summary.inTransitUnits, emphasis: 'accent' },
    { kind: 'unshipped', count: summary.unshippedUnits, emphasis: 'accent' },
    { kind: 'keep', count: summary.keptUnits, emphasis: 'quiet' },
    { kind: 'refunded', count: summary.refundedUnits, emphasis: 'quiet' },
  ];

  const nonZero = raw.filter((entry) => entry.count > 0);
  if (nonZero.length === 0) {
    return [];
  }

  return nonZero.map(({ kind, count, emphasis }) => {
    const label = labels[kind];
    return {
      kind,
      label,
      count,
      text: `${label} ×${count}`,
      emphasis,
    };
  });
}
