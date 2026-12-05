import type {
  DerivedOrderSummary,
  ItemRecord,
  OrderRecord,
  ReturnMethod,
  ReturnRecord,
  ReturnStatus,
  ShipmentRecord,
  ShipmentStatus,
} from '../types/domain';
import { fmt, getDict, type Locale } from '../i18n';
import { computeReturnWindow, type ReturnWindowInfo } from './returnWindow';

export function getShipmentStatusLabel(status: ShipmentStatus, locale?: Locale): string {
  return getDict(locale).status.shipment[status];
}

export function getReturnStatusLabel(status: ReturnStatus, locale?: Locale): string {
  return getDict(locale).status.returnStatus[status];
}

export const MAIL_RETURN_STEPS: ReturnStatus[] = [
  'pending',
  'requested',
  'packed',
  'shipped',
  'delivered',
  'return_completed',
  'refunded',
];

export const IN_STORE_RETURN_STEPS: ReturnStatus[] = [
  'pending',
  'return_completed',
  'refunded',
];

export function getReturnSteps(method: ReturnMethod): ReturnStatus[] {
  return method === 'in_store' ? IN_STORE_RETURN_STEPS : MAIL_RETURN_STEPS;
}

export function isReturnSettled(ret: ReturnRecord): boolean {
  return ret.status === 'refunded';
}

export function deriveOrderSummary(
  order: OrderRecord,
  orderItems: ItemRecord[],
  orderShipments: ShipmentRecord[],
  orderReturns: ReturnRecord[],
  locale?: Locale,
): DerivedOrderSummary {
  const dict = getDict(locale);
  const stOrder = dict.status.order;
  const stDetail = dict.status.orderDetail;

  const shipmentById = new Map<string, ShipmentRecord>();
  for (const s of orderShipments) {
    shipmentById.set(s.shipment_id, s);
  }

  const returnById = new Map<string, ReturnRecord>();
  for (const r of orderReturns) {
    returnById.set(r.return_id, r);
  }

  let totalUnits = 0;
  let activeUnits = 0;
  let unshippedUnits = 0;
  let shippedUnits = 0;
  let deliveredUnits = 0;
  let undecidedUnits = 0;
  let keepUnits = 0;
  let returnUnits = 0;
  let unboundReturnUnits = 0;

  for (const item of orderItems) {
    const qty = Math.max(1, Number(item.quantity) || 1);
    totalUnits += qty;

    if (item.decision === 'cancelled') {
      continue;
    }

    activeUnits += qty;

    const shipment = item.shipment_id ? shipmentById.get(item.shipment_id) : undefined;
    if (!shipment || shipment.status === 'pending') {
      unshippedUnits += qty;
    } else if (shipment.status === 'shipped') {
      shippedUnits += qty;
    } else if (shipment.status === 'delivered') {
      deliveredUnits += qty;
    }

    if (item.decision === 'undecided') {
      undecidedUnits += qty;
    } else if (item.decision === 'keep') {
      keepUnits += qty;
    } else if (item.decision === 'return') {
      returnUnits += qty;
      if (!item.return_id || !returnById.has(item.return_id)) {
        unboundReturnUnits += qty;
      }
    }
  }

  const shipmentCount = orderShipments.length;
  const deliveredShipmentCount = orderShipments.filter((s) => s.status === 'delivered').length;
  const returnCount = orderReturns.length;
  const unrefundedReturns = orderReturns.filter((r) => !isReturnSettled(r));
  const unrefundedReturnCount = unrefundedReturns.length;

  const baseCounts = {
    totalUnits,
    activeUnits,
    unshippedUnits,
    shippedUnits,
    deliveredUnits,
    undecidedUnits,
    keepUnits,
    returnUnits,
    shipmentCount,
    deliveredShipmentCount,
    returnCount,
    unrefundedReturnCount,
  };

  if (order.status_override === 'cancelled') {
    return {
      ...baseCounts,
      code: 'cancelled',
      label: stOrder.cancelled,
      detail: stDetail.manualCancelled,
      isSettled: true,
    };
  }
  if (order.status_override === 'archived') {
    return {
      ...baseCounts,
      code: 'archived',
      label: stOrder.archived,
      detail: stDetail.manualArchived,
      isSettled: true,
    };
  }

  if (activeUnits === 0) {
    if (totalUnits > 0) {
      return {
        ...baseCounts,
        code: 'cancelled',
        label: stOrder.cancelled,
        detail: stDetail.allCancelled,
        isSettled: true,
      };
    }
    return {
      ...baseCounts,
      code: 'ordered',
      label: stOrder.ordered,
      detail: stDetail.noItems,
      isSettled: false,
    };
  }

  if (shippedUnits === 0 && deliveredUnits === 0) {
    return {
      ...baseCounts,
      code: 'ordered',
      label: stOrder.ordered,
      detail: fmt(stDetail.awaitingShip, { units: activeUnits }),
      isSettled: false,
    };
  }

  if (unshippedUnits > 0 || shippedUnits > 0) {
    if (deliveredUnits > 0) {
      const parts = [
        fmt(stDetail.partialDelivered, {
          delivered: deliveredShipmentCount,
          total: shipmentCount,
        }),
      ];
      if (unshippedUnits > 0) {
        parts.push(fmt(stDetail.partialUnshippedSuffix, { units: unshippedUnits }));
      }
      return {
        ...baseCounts,
        code: 'partially_delivered',
        label: stOrder.partially_delivered,
        detail: parts.join(' · '),
        isSettled: false,
      };
    }
    if (unshippedUnits > 0) {
      return {
        ...baseCounts,
        code: 'partially_shipped',
        label: stOrder.partially_shipped,
        detail: fmt(stDetail.partialShipped, {
          shipped: shippedUnits,
          active: activeUnits,
          unshipped: unshippedUnits,
        }),
        isSettled: false,
      };
    }
    return {
      ...baseCounts,
      code: 'in_transit',
      label: stOrder.in_transit,
      detail:
        shipmentCount > 1
          ? fmt(stDetail.multiInTransit, { count: shipmentCount })
          : stDetail.singleInTransit,
      isSettled: false,
    };
  }

  if (undecidedUnits > 0) {
    return {
      ...baseCounts,
      code: 'delivered_pending_decision',
      label: stOrder.delivered_pending_decision,
      detail: fmt(stDetail.pendingDecision, { undecided: undecidedUnits, active: activeUnits }),
      isSettled: false,
    };
  }

  if (unboundReturnUnits > 0 || unrefundedReturnCount > 0) {
    const waitingRefund = unrefundedReturns.filter(
      (r) => r.status === 'shipped' || r.status === 'delivered' || r.status === 'return_completed',
    ).length;
    const waitingDropoff = unrefundedReturns.filter(
      (r) => r.status === 'pending' || r.status === 'requested' || r.status === 'packed',
    ).length;

    let detail = '';
    if (unboundReturnUnits > 0) {
      detail = fmt(stDetail.unboundReturns, { count: unboundReturnUnits });
    } else if (waitingDropoff > 0 && waitingRefund > 0) {
      detail = fmt(stDetail.returnMix, { dropoff: waitingDropoff, refund: waitingRefund });
    } else if (waitingDropoff > 0) {
      detail = fmt(stDetail.returnDropoff, { count: waitingDropoff });
    } else {
      detail = fmt(stDetail.returnRefund, { count: waitingRefund });
    }

    return {
      ...baseCounts,
      code: 'return_in_progress',
      label:
        waitingRefund > 0 && waitingDropoff === 0 && unboundReturnUnits === 0
          ? stOrder.return_awaiting_refund
          : stOrder.return_in_progress,
      detail,
      isSettled: false,
    };
  }

  if (returnUnits === 0) {
    return {
      ...baseCounts,
      code: 'settled_kept',
      label: stOrder.settled_kept,
      detail: fmt(stDetail.allKept, { units: keepUnits }),
      isSettled: true,
    };
  }

  if (keepUnits > 0) {
    return {
      ...baseCounts,
      code: 'settled_partial_return_refunded',
      label: stOrder.settled_partial_return_refunded,
      detail: fmt(stDetail.partialRefunded, { kept: keepUnits, returned: returnUnits }),
      isSettled: true,
    };
  }

  return {
    ...baseCounts,
    code: 'settled_full_return_refunded',
    label: stOrder.settled_full_return_refunded,
    detail: fmt(stDetail.fullRefunded, { returned: returnUnits }),
    isSettled: true,
  };
}

export interface ActionInboxBuckets {
  returnWindowAlerts: Array<{
    order: OrderRecord;
    summary: DerivedOrderSummary;
    windowInfo: ReturnWindowInfo;
  }>;
  inTransitShipments: Array<{ order: OrderRecord; shipment: ShipmentRecord; itemCount: number }>;
  pendingDecisionOrders: Array<{
    order: OrderRecord;
    summary: DerivedOrderSummary;
    windowInfo: ReturnWindowInfo;
    daysSinceOrder: number | null;
  }>;
  pendingDropoffReturns: Array<{ order: OrderRecord; ret: ReturnRecord; itemCount: number }>;
  awaitingRefundReturns: Array<{ order: OrderRecord; ret: ReturnRecord; itemCount: number }>;
}

export function buildActionInbox(
  orders: OrderRecord[],
  items: ItemRecord[],
  shipments: ShipmentRecord[],
  returns: ReturnRecord[],
  nowMs: number = Date.now(),
  locale?: Locale,
): ActionInboxBuckets {
  const orderMap = new Map(orders.map((o) => [o.order_id, o]));
  const itemsByOrder = new Map<string, ItemRecord[]>();
  const itemsByShipment = new Map<string, number>();
  const itemsByReturn = new Map<string, number>();

  for (const item of items) {
    const qty = Math.max(1, Number(item.quantity) || 1);
    const list = itemsByOrder.get(item.order_id) ?? [];
    list.push(item);
    itemsByOrder.set(item.order_id, list);

    if (item.shipment_id) {
      itemsByShipment.set(item.shipment_id, (itemsByShipment.get(item.shipment_id) ?? 0) + qty);
    }
    if (item.return_id) {
      itemsByReturn.set(item.return_id, (itemsByReturn.get(item.return_id) ?? 0) + qty);
    }
  }

  const shipmentsByOrder = new Map<string, ShipmentRecord[]>();
  for (const s of shipments) {
    const list = shipmentsByOrder.get(s.order_id) ?? [];
    list.push(s);
    shipmentsByOrder.set(s.order_id, list);
  }

  const returnsByOrder = new Map<string, ReturnRecord[]>();
  for (const r of returns) {
    const list = returnsByOrder.get(r.order_id) ?? [];
    list.push(r);
    returnsByOrder.set(r.order_id, list);
  }

  const inTransitShipments: ActionInboxBuckets['inTransitShipments'] = [];
  for (const shipment of shipments) {
    const order = orderMap.get(shipment.order_id);
    if (!order || order.status_override) continue;
    if (shipment.status === 'shipped') {
      inTransitShipments.push({
        order,
        shipment,
        itemCount: itemsByShipment.get(shipment.shipment_id) ?? 0,
      });
    }
  }

  const returnWindowAlerts: ActionInboxBuckets['returnWindowAlerts'] = [];
  const pendingDecisionOrders: ActionInboxBuckets['pendingDecisionOrders'] = [];

  for (const order of orders) {
    if (order.status_override) continue;
    const orderItems = itemsByOrder.get(order.order_id) ?? [];
    const orderShipments = shipmentsByOrder.get(order.order_id) ?? [];
    const orderReturns = returnsByOrder.get(order.order_id) ?? [];
    const summary = deriveOrderSummary(order, orderItems, orderShipments, orderReturns, locale);
    const windowInfo = computeReturnWindow(order, orderShipments, nowMs, locale);

    const hasPendingDropoffReturn = orderReturns.some(
      (r) => r.status === 'pending' || r.status === 'requested' || r.status === 'packed',
    );
    const needsReturnAction =
      !summary.isSettled && (summary.undecidedUnits > 0 || hasPendingDropoffReturn);

    if (
      needsReturnAction &&
      (windowInfo.urgency === 'urgent' || windowInfo.urgency === 'expired')
    ) {
      returnWindowAlerts.push({ order, summary, windowInfo });
    }

    if (summary.deliveredUnits > 0 && summary.undecidedUnits > 0) {
      let daysSinceOrder: number | null = null;
      if (order.order_date && /^\d{4}-\d{2}-\d{2}$/.test(order.order_date)) {
        const orderTs = Date.parse(`${order.order_date}T00:00:00Z`);
        if (!Number.isNaN(orderTs)) {
          daysSinceOrder = Math.max(0, Math.floor((nowMs - orderTs) / 86_400_000));
        }
      }
      pendingDecisionOrders.push({ order, summary, windowInfo, daysSinceOrder });
    }
  }

  returnWindowAlerts.sort(
    (a, b) => (a.windowInfo.daysRemaining ?? 999) - (b.windowInfo.daysRemaining ?? 999),
  );

  const pendingDropoffReturns: ActionInboxBuckets['pendingDropoffReturns'] = [];
  const awaitingRefundReturns: ActionInboxBuckets['awaitingRefundReturns'] = [];

  for (const ret of returns) {
    const order = orderMap.get(ret.order_id);
    if (!order || order.status_override) continue;
    if (isReturnSettled(ret)) continue;

    const itemCount = itemsByReturn.get(ret.return_id) ?? 0;
    if (ret.status === 'pending' || ret.status === 'requested' || ret.status === 'packed') {
      pendingDropoffReturns.push({ order, ret, itemCount });
    } else {
      awaitingRefundReturns.push({ order, ret, itemCount });
    }
  }

  return {
    returnWindowAlerts,
    inTransitShipments,
    pendingDecisionOrders,
    pendingDropoffReturns,
    awaitingRefundReturns,
  };
}
