import { getDict, type Locale } from '../../i18n';
import type {
  EntityRecord,
  ItemRecord,
  OrderRecord,
  ReturnRecord,
  ShipmentRecord,
} from '../../types/domain';
import { buildEntityMap, resolveOrderPaymentCard } from '../google/schema';
import {
  computeReturnWindow,
  diffDaysFromToday,
  evaluateS5aCountdown,
  isValidIsoDate,
  needsReturnAction,
  type ReturnWindowInfo,
} from '../returnWindow';
import {
  computeInboxBadgeCount,
  countUniqueInboxOrders,
  type ActionInboxBuckets,
  type ActionInboxSections,
  type InboxExpiringSoonEntry,
  type InboxInTransitEntry,
  type InboxKeepOrReturnEntry,
  type InboxReturnDropoffEntry,
  type InboxReturnProcessingCardGroup,
  type InboxReturnProcessingEntry,
  type InboxUnshippedEntry,
  type IndexedInboxRecords,
  type OrderInboxMeta,
} from './actionInboxTypes';
import {
  deriveDeliveryStepper,
  deriveOrderSectionSteppers,
  deriveReturnStepper,
} from './microSteppers';
import { classifyOrderSection } from './ordersClassification';
import {
  deriveOrderSummary,
  deriveUnitBreakdown,
  isDropoffReturnStatus,
  isReturnSettled,
} from './orderSummary';

function isItemDecidedOrBoundInReturn(
  item: ItemRecord,
  returnById: ReadonlyMap<string, ReturnRecord>,
): boolean {
  if (item.decision !== 'undecided') return true;
  return Boolean(item.return_id && returnById.has(item.return_id));
}

/**
 * Returns true if a parcel has >= 1 bound item and ALL bound items already have
 * keep / return / cancelled decisions (or are bound in a ReturnRecord).
 */
function isShipmentFullyDecided(
  boundItems: readonly ItemRecord[],
  returnById: ReadonlyMap<string, ReturnRecord>,
): boolean {
  return (
    boundItems.length > 0 &&
    boundItems.every((item) => isItemDecidedOrBoundInReturn(item, returnById))
  );
}

function pushToMapList<T>(map: Map<string, T[]>, key: string, item: T): void {
  const existing = map.get(key);
  if (existing) existing.push(item);
  else map.set(key, [item]);
}

function indexInboxRecords(
  orders: readonly OrderRecord[],
  items: readonly ItemRecord[],
  shipments: readonly ShipmentRecord[],
  returns: readonly ReturnRecord[],
): IndexedInboxRecords {
  const orderMap = new Map(orders.map((o) => [o.order_id, o]));
  const shipmentById = new Map(shipments.map((s) => [s.shipment_id, s]));
  const returnById = new Map(returns.map((r) => [r.return_id, r]));

  const itemsByOrder = new Map<string, ItemRecord[]>();
  const itemsByShipmentList = new Map<string, ItemRecord[]>();
  const itemsByShipmentQty = new Map<string, number>();
  const itemsByReturnQty = new Map<string, number>();

  for (const item of items) {
    const qty = Math.max(1, Number(item.quantity) || 1);
    pushToMapList(itemsByOrder, item.order_id, item);

    if (item.shipment_id) {
      pushToMapList(itemsByShipmentList, item.shipment_id, item);
      itemsByShipmentQty.set(
        item.shipment_id,
        (itemsByShipmentQty.get(item.shipment_id) ?? 0) + qty,
      );
    }
    if (item.return_id) {
      itemsByReturnQty.set(item.return_id, (itemsByReturnQty.get(item.return_id) ?? 0) + qty);
    }
  }

  const shipmentsByOrder = new Map<string, ShipmentRecord[]>();
  for (const s of shipments) pushToMapList(shipmentsByOrder, s.order_id, s);

  const returnsByOrder = new Map<string, ReturnRecord[]>();
  for (const r of returns) pushToMapList(returnsByOrder, r.order_id, r);

  return {
    orderMap,
    shipmentById,
    returnById,
    itemsByOrder,
    itemsByShipmentList,
    itemsByShipmentQty,
    itemsByReturnQty,
    shipmentsByOrder,
    returnsByOrder,
  };
}

function inspectOrderUndecidedItems(
  orderItems: readonly ItemRecord[],
  shipmentById: ReadonlyMap<string, ShipmentRecord>,
  returnById: ReadonlyMap<string, ReturnRecord>,
): { deliveredUndecidedItemIds: string[]; unassignedUndecidedUnits: number } {
  const deliveredUndecidedItemIds: string[] = [];
  let unassignedUndecidedUnits = 0;

  for (const item of orderItems) {
    if (isItemDecidedOrBoundInReturn(item, returnById)) continue;
    const qty = Math.max(1, Number(item.quantity) || 1);
    const shp = item.shipment_id ? shipmentById.get(item.shipment_id) : undefined;
    if (shp?.status === 'delivered') {
      deliveredUndecidedItemIds.push(item.item_id);
    } else if (!shp) {
      unassignedUndecidedUnits += qty;
    }
  }

  return { deliveredUndecidedItemIds, unassignedUndecidedUnits };
}

function computeDaysSinceOrder(orderDate: string, nowMs: number): number | null {
  if (!orderDate || !isValidIsoDate(orderDate)) return null;
  const diff = diffDaysFromToday(orderDate, nowMs);
  return diff !== null ? Math.max(0, -diff) : null;
}

function collectOrderLevelInboxEntries(
  orders: readonly OrderRecord[],
  indexed: IndexedInboxRecords,
  nowMs: number,
  locale?: Locale,
) {
  const orderMetaMap = new Map<string, OrderInboxMeta>();
  const expiringSoon: InboxExpiringSoonEntry[] = [];
  const returnWindowAlerts: ActionInboxBuckets['returnWindowAlerts'] = [];
  const keepOrReturn: InboxKeepOrReturnEntry[] = [];
  const pendingDecisionOrders: ActionInboxBuckets['pendingDecisionOrders'] = [];
  const unboundReturnDropoffs: InboxReturnDropoffEntry[] = [];
  const unassignedUnshipped: InboxUnshippedEntry[] = [];

  for (const order of orders) {
    if (order.status_override) continue;
    const orderItems = indexed.itemsByOrder.get(order.order_id) ?? [];
    const orderShipments = indexed.shipmentsByOrder.get(order.order_id) ?? [];
    const orderReturns = indexed.returnsByOrder.get(order.order_id) ?? [];
    const summary = deriveOrderSummary(order, orderItems, orderShipments, orderReturns, locale);
    const windowInfo = computeReturnWindow(order, orderShipments, nowMs, locale);
    const countdown = evaluateS5aCountdown(windowInfo, summary, locale);
    const unitBreakdown = deriveUnitBreakdown(summary, locale);
    const { deliveredUndecidedItemIds, unassignedUndecidedUnits } = inspectOrderUndecidedItems(
      orderItems,
      indexed.shipmentById,
      indexed.returnById,
    );

    orderMetaMap.set(order.order_id, {
      order,
      summary,
      windowInfo,
      countdown,
      unitBreakdown,
      deliveredUndecidedItemIds,
      unassignedUndecidedUnits,
    });

    if (
      needsReturnAction(summary) &&
      (windowInfo.s5aTier === 'urgent' || windowInfo.s5aTier === 'expired')
    ) {
      const section = classifyOrderSection(summary);
      expiringSoon.push({
        order,
        summary,
        windowInfo,
        countdown,
        unitBreakdown,
        steppers: deriveOrderSectionSteppers(section, summary, orderReturns, locale),
        deliveredUndecidedItemIds,
      });
      returnWindowAlerts.push({ order, summary, windowInfo });
    }

    if (summary.isSettled) continue;

    if (summary.deliveredUndecidedUnits > 0) {
      const daysSinceOrder = computeDaysSinceOrder(order.order_date, nowMs);
      keepOrReturn.push({
        order,
        summary,
        windowInfo,
        countdown,
        daysSinceOrder,
        deliveredUndecidedItemIds,
        unitBreakdown,
      });
      pendingDecisionOrders.push({ order, summary, windowInfo, daysSinceOrder });
    }

    if (summary.unboundReturnUnits > 0) {
      unboundReturnDropoffs.push({
        kind: 'unbound_return',
        id: `unbound:${order.order_id}`,
        order,
        ret: null,
        itemCount: summary.unboundReturnUnits,
        summary,
        windowInfo,
        countdown,
        stepper: deriveReturnStepper({ return_method: 'mail', status: 'pending' }, locale)!,
        unitBreakdown,
      });
    }

    if (unassignedUndecidedUnits > 0) {
      unassignedUnshipped.push({
        kind: 'unassigned_order',
        id: `unshipped:${order.order_id}`,
        order,
        shipment: null,
        itemCount: unassignedUndecidedUnits,
        summary,
        stepper: deriveDeliveryStepper('ordered', locale),
        unitBreakdown,
      });
    }
  }

  const byDaysRemainingAsc = (
    a: { windowInfo: ReturnWindowInfo },
    b: { windowInfo: ReturnWindowInfo },
  ) => (a.windowInfo.daysRemaining ?? 999) - (b.windowInfo.daysRemaining ?? 999);

  expiringSoon.sort(byDaysRemainingAsc);
  returnWindowAlerts.sort(byDaysRemainingAsc);

  return {
    orderMetaMap,
    expiringSoon,
    returnWindowAlerts,
    keepOrReturn,
    pendingDecisionOrders,
    unboundReturnDropoffs,
    unassignedUnshipped,
  };
}

function collectShipmentInboxEntries(
  shipments: readonly ShipmentRecord[],
  indexed: IndexedInboxRecords,
  orderMetaMap: ReadonlyMap<string, OrderInboxMeta>,
  locale?: Locale,
) {
  const pendingShipmentUnshipped: InboxUnshippedEntry[] = [];
  const inTransit: InboxInTransitEntry[] = [];
  const inTransitShipments: ActionInboxBuckets['inTransitShipments'] = [];

  for (const shipment of shipments) {
    const order = indexed.orderMap.get(shipment.order_id);
    if (!order || order.status_override) continue;
    const meta = orderMetaMap.get(order.order_id);
    if (!meta || meta.summary.isSettled) continue;

    const boundItems = indexed.itemsByShipmentList.get(shipment.shipment_id) ?? [];
    if (isShipmentFullyDecided(boundItems, indexed.returnById)) {
      continue;
    }

    const itemCount = indexed.itemsByShipmentQty.get(shipment.shipment_id) ?? 0;

    if (shipment.status === 'pending') {
      pendingShipmentUnshipped.push({
        kind: 'pending_shipment',
        id: shipment.shipment_id,
        order,
        shipment,
        itemCount,
        summary: meta.summary,
        stepper: deriveDeliveryStepper('ordered', locale),
        unitBreakdown: meta.unitBreakdown,
      });
    } else if (shipment.status === 'shipped') {
      inTransitShipments.push({ order, shipment, itemCount });
      inTransit.push({
        order,
        shipment,
        itemCount,
        summary: meta.summary,
        stepper: deriveDeliveryStepper('in_transit', locale),
        unitBreakdown: meta.unitBreakdown,
      });
    }
  }

  return { pendingShipmentUnshipped, inTransit, inTransitShipments };
}

function collectReturnInboxEntries(
  returns: readonly ReturnRecord[],
  indexed: IndexedInboxRecords,
  orderMetaMap: ReadonlyMap<string, OrderInboxMeta>,
  entityMap: ReadonlyMap<string, EntityRecord>,
  unknownCardLabel: string,
  locale?: Locale,
) {
  const boundReturnDropoffs: InboxReturnDropoffEntry[] = [];
  const pendingDropoffReturns: ActionInboxBuckets['pendingDropoffReturns'] = [];
  const awaitingRefundReturns: ActionInboxBuckets['awaitingRefundReturns'] = [];
  const returnProcessingEntries: InboxReturnProcessingEntry[] = [];
  const cardGroupMap = new Map<string, InboxReturnProcessingCardGroup>();

  for (const ret of returns) {
    const order = indexed.orderMap.get(ret.order_id);
    if (!order || order.status_override || isReturnSettled(ret)) continue;
    const meta = orderMetaMap.get(order.order_id);
    if (!meta) continue;

    const itemCount = indexed.itemsByReturnQty.get(ret.return_id) ?? 0;
    const stepper = deriveReturnStepper(ret, locale);
    if (!stepper) continue;

    if (isDropoffReturnStatus(ret.status)) {
      pendingDropoffReturns.push({ order, ret, itemCount });
      boundReturnDropoffs.push({
        kind: 'return',
        id: ret.return_id,
        order,
        ret,
        itemCount,
        summary: meta.summary,
        windowInfo: meta.windowInfo,
        countdown: meta.countdown,
        stepper,
        unitBreakdown: meta.unitBreakdown,
      });
      continue;
    }

    awaitingRefundReturns.push({ order, ret, itemCount });
    const cardGroup = resolveOrderPaymentCard(order, entityMap, unknownCardLabel);
    const entry: InboxReturnProcessingEntry = {
      order,
      ret,
      itemCount,
      summary: meta.summary,
      stepper,
      unitBreakdown: meta.unitBreakdown,
      cardGroup,
    };
    returnProcessingEntries.push(entry);

    const existingGroup = cardGroupMap.get(cardGroup.groupKey);
    if (existingGroup) {
      existingGroup.entries.push(entry);
    } else {
      cardGroupMap.set(cardGroup.groupKey, {
        groupKey: cardGroup.groupKey,
        entityId: cardGroup.entityId,
        cardName: cardGroup.displayName,
        isLinked: cardGroup.isLinked,
        entries: [entry],
      });
    }
  }

  const returnProcessingGroups = Array.from(cardGroupMap.values()).sort((a, b) => {
    if (a.groupKey === 'unknown' && b.groupKey === 'unknown') return 0;
    if (a.groupKey === 'unknown') return 1;
    if (b.groupKey === 'unknown') return -1;
    return a.cardName.localeCompare(b.cardName);
  });

  return {
    boundReturnDropoffs,
    pendingDropoffReturns,
    awaitingRefundReturns,
    returnProcessingEntries,
    returnProcessingGroups,
  };
}

export function buildActionInbox(
  orders: OrderRecord[],
  items: ItemRecord[],
  shipments: ShipmentRecord[],
  returns: ReturnRecord[],
  nowMs: number = Date.now(),
  locale?: Locale,
  entities: readonly EntityRecord[] = [],
): ActionInboxBuckets {
  const dict = getDict(locale);
  const entityMap = buildEntityMap(entities);
  const indexed = indexInboxRecords(orders, items, shipments, returns);

  const orderPass = collectOrderLevelInboxEntries(orders, indexed, nowMs, locale);
  const shipmentPass = collectShipmentInboxEntries(
    shipments,
    indexed,
    orderPass.orderMetaMap,
    locale,
  );
  const returnPass = collectReturnInboxEntries(
    returns,
    indexed,
    orderPass.orderMetaMap,
    entityMap,
    dict.app.unknownCard,
    locale,
  );

  const returnDropoff: InboxReturnDropoffEntry[] = [
    ...orderPass.unboundReturnDropoffs,
    ...returnPass.boundReturnDropoffs,
  ];
  const unshipped: InboxUnshippedEntry[] = [
    ...orderPass.unassignedUnshipped,
    ...shipmentPass.pendingShipmentUnshipped,
  ];

  const sections: ActionInboxSections = {
    expiring_soon: orderPass.expiringSoon,
    keep_or_return: orderPass.keepOrReturn,
    return_dropoff: returnDropoff,
    unshipped,
    in_transit: shipmentPass.inTransit,
    return_processing: returnPass.returnProcessingGroups,
  };

  return {
    returnWindowAlerts: orderPass.returnWindowAlerts,
    inTransitShipments: shipmentPass.inTransitShipments,
    pendingDecisionOrders: orderPass.pendingDecisionOrders,
    pendingDropoffReturns: returnPass.pendingDropoffReturns,
    awaitingRefundReturns: returnPass.awaitingRefundReturns,
    sections,
    returnProcessingEntries: returnPass.returnProcessingEntries,
    badgeCount: computeInboxBadgeCount(sections),
    uniqueOrderCount: countUniqueInboxOrders([
      orderPass.expiringSoon,
      orderPass.keepOrReturn,
      returnDropoff,
      unshipped,
      shipmentPass.inTransit,
      returnPass.returnProcessingEntries,
    ]),
    hasUrgent: orderPass.expiringSoon.length > 0,
  };
}
