import type {
  DatabaseSnapshot,
  EntityRecord,
  ItemRecord,
  OrderRecord,
  ReturnRecord,
  ReturnStatus,
  ShipmentRecord,
} from '../../../types/domain';
import type { ReturnTransitionDialogKind } from '../../../lib/statusTransitions';
import { getReturnNextAction, getShipmentNextAction } from '../../../lib/statusTransitions';
import { resolveReturnCarrier, resolveShipmentCarrier } from '../../../lib/google/schema';
import { getReturnActionTone, type QuickActionTone } from '../../../lib/stageStyles';
import {
  isDropoffReturnStatus,
  isReturnSettled,
  type InboxExpiringSoonEntry,
  type InboxInTransitEntry,
  type InboxKeepOrReturnEntry,
  type InboxReturnDropoffEntry,
  type InboxReturnProcessingEntry,
  type InboxSectionKey,
  type InboxUnshippedEntry,
  type UnitBreakdownChip,
} from '../../../lib/statusEngine';
import { getDict, type Locale } from '../../../i18n';
import type { QuickActionButtonLayout } from '../../ui/QuickActionButtonB54';

export interface InboxRowTracking {
  carrier: string;
  trackingNumber: string;
  trackingUrl: string;
}

export type InboxActionEffect =
  | { type: 'keep_all'; itemIds: string[] }
  | { type: 'create_return'; order: OrderRecord; preselectedItemIds: string[] }
  | { type: 'create_shipment'; orderId: string; preselectedItemIds: string[] }
  | {
      type: 'shipment_transition';
      shipment: ShipmentRecord;
      targetStatus: 'shipped' | 'delivered';
      orderTitle: string;
    }
  | {
      type: 'return_direct_status';
      returnId: string;
      nextStatus: ReturnStatus;
      recordDate: boolean;
    }
  | {
      type: 'return_transition_sheet';
      ret: ReturnRecord;
      dialogKind: Exclude<ReturnTransitionDialogKind, 'none' | 'refunded'>;
      orderTitle: string;
    }
  | {
      type: 'refund_confirm_sheet';
      order: OrderRecord;
      ret: ReturnRecord;
      orderTitle: string;
    };

export interface InboxActionDescriptor {
  label: string;
  tooltip: string;
  tone: QuickActionTone;
  effect: InboxActionEffect;
}

export interface InboxLookups {
  orderById: Map<string, OrderRecord>;
  itemsByOrder: Map<string, ItemRecord[]>;
  shipmentsByOrder: Map<string, ShipmentRecord[]>;
  returnsByOrder: Map<string, ReturnRecord[]>;
  shipmentById: Map<string, ShipmentRecord>;
  returnById: Map<string, ReturnRecord>;
}

export function buildInboxLookups(snapshot: DatabaseSnapshot | null): InboxLookups {
  const itemsByOrder = new Map<string, ItemRecord[]>();
  const shipmentsByOrder = new Map<string, ShipmentRecord[]>();
  const returnsByOrder = new Map<string, ReturnRecord[]>();
  const shipmentById = new Map<string, ShipmentRecord>();
  const returnById = new Map<string, ReturnRecord>();
  const orderById = new Map<string, OrderRecord>();

  for (const order of snapshot?.orders ?? []) {
    orderById.set(order.order_id, order);
  }
  for (const item of snapshot?.items ?? []) {
    const list = itemsByOrder.get(item.order_id);
    if (list) list.push(item);
    else itemsByOrder.set(item.order_id, [item]);
  }
  for (const shipment of snapshot?.shipments ?? []) {
    shipmentById.set(shipment.shipment_id, shipment);
    const list = shipmentsByOrder.get(shipment.order_id);
    if (list) list.push(shipment);
    else shipmentsByOrder.set(shipment.order_id, [shipment]);
  }
  for (const ret of snapshot?.returns ?? []) {
    returnById.set(ret.return_id, ret);
    const list = returnsByOrder.get(ret.order_id);
    if (list) list.push(ret);
    else returnsByOrder.set(ret.order_id, [ret]);
  }

  return {
    orderById,
    itemsByOrder,
    shipmentsByOrder,
    returnsByOrder,
    shipmentById,
    returnById,
  };
}

const RETURN_STATUS_RANK: Record<ReturnStatus, number> = {
  pending: 0,
  requested: 1,
  packed: 2,
  shipped: 3,
  delivered: 4,
  return_completed: 5,
  refunded: 6,
};

function pickLeastProgressedReturn(returns: readonly ReturnRecord[]): ReturnRecord | null {
  if (returns.length === 0) return null;
  let chosen = returns[0];
  for (let i = 1; i < returns.length; i += 1) {
    if (RETURN_STATUS_RANK[returns[i].status] < RETURN_STATUS_RANK[chosen.status]) {
      chosen = returns[i];
    }
  }
  return chosen;
}

/**
 * Resolves the canonical `U4b` tracking pill payload for an Inbox row:
 * - Shown ONLY in `in_transit` (forward shipped parcel with tracking) and
 *   `return_processing` (mail return with tracking).
 * - NEVER shown in `expiring_soon`, `keep_or_return`, `return_dropoff`, or `unshipped`.
 */
export function resolveInboxRowTracking(
  section: InboxSectionKey,
  source: { shipment?: ShipmentRecord | null; ret?: ReturnRecord | null },
  entityMap: ReadonlyMap<string, EntityRecord>,
): InboxRowTracking | null {
  if (section === 'in_transit') {
    const shipment = source.shipment;
    if (!shipment) return null;
    const trackingNumber = shipment.tracking_number.trim();
    const trackingUrl = shipment.tracking_url.trim();
    if (!trackingNumber && !trackingUrl) return null;
    const resolvedCarrier = resolveShipmentCarrier(shipment, entityMap);
    return {
      carrier: resolvedCarrier.groupKey !== 'unknown' ? resolvedCarrier.displayName : '',
      trackingNumber,
      trackingUrl,
    };
  }

  if (section === 'return_processing') {
    const ret = source.ret;
    if (!ret || ret.return_method !== 'mail') return null;
    const trackingNumber = ret.tracking_number.trim();
    const trackingUrl = ret.tracking_url.trim();
    if (!trackingNumber && !trackingUrl) return null;
    const resolvedCarrier = resolveReturnCarrier(ret, entityMap);
    return {
      carrier: resolvedCarrier.groupKey !== 'unknown' ? resolvedCarrier.displayName : '',
      trackingNumber,
      trackingUrl,
    };
  }

  return null;
}

/**
 * Builds scoped `C1` unit breakdown chips for a single parcel row (`In Transit` or
 * `Unshipped` pending shipment), counting only that parcel's still-undecided bound units.
 */
export function resolveParcelScopedUnitChips(
  shipmentId: string,
  kind: 'in_transit' | 'unshipped',
  orderItems: readonly ItemRecord[],
  returnById: ReadonlyMap<string, ReturnRecord>,
  locale?: Locale,
): UnitBreakdownChip[] {
  let count = 0;
  for (const item of orderItems) {
    if (item.shipment_id !== shipmentId) continue;
    if (item.decision !== 'undecided') continue;
    if (item.return_id && returnById.has(item.return_id)) continue;
    count += Math.max(1, Number(item.quantity) || 1);
  }
  if (count <= 0) return [];
  const label = getDict(locale).status.unitChip[kind];
  return [
    {
      kind,
      label,
      count,
      text: `${label} ×${count}`,
      emphasis: 'accent',
    },
  ];
}

/**
 * Builds scoped `C1` unit breakdown chips for a single return row (`Return Drop-off`
 * `kind: 'return'` or `Return Processing`), counting only non-cancelled units bound
 * to that `return_id`.
 */
export function resolveReturnScopedUnitChips(
  returnId: string,
  orderItems: readonly ItemRecord[],
  locale?: Locale,
): UnitBreakdownChip[] {
  let count = 0;
  for (const item of orderItems) {
    if (item.return_id !== returnId) continue;
    if (item.decision === 'cancelled') continue;
    count += Math.max(1, Number(item.quantity) || 1);
  }
  if (count <= 0) return [];
  const label = getDict(locale).status.unitChip.return;
  return [
    {
      kind: 'return',
      label,
      count,
      text: `${label} ×${count}`,
      emphasis: 'accent',
    },
  ];
}

function resolveShipmentQuickAction(
  shipment: ShipmentRecord,
  orderTitle: string,
  locale?: Locale,
): InboxActionDescriptor | null {
  const next = getShipmentNextAction(shipment.status);
  if (!next) return null;
  const dict = getDict(locale);
  const label =
    next.labelKey === 'markShipped'
      ? dict.inbox.markShippedAction
      : dict.inbox.markDeliveredAction;
  return {
    label,
    tooltip: dict.transitions.shipment[next.labelKey],
    tone: 'blue',
    effect: {
      type: 'shipment_transition',
      shipment,
      targetStatus: next.nextStatus as 'shipped' | 'delivered',
      orderTitle,
    },
  };
}

function resolveReturnQuickAction(
  order: OrderRecord,
  ret: ReturnRecord,
  orderTitle: string,
  locale?: Locale,
): InboxActionDescriptor | null {
  const next = getReturnNextAction(ret);
  if (!next) return null;
  const dict = getDict(locale);

  const labelByKey = {
    markRequested: dict.inbox.markRequestedAction,
    markPacked: dict.inbox.markPackedAction,
    markShipped: dict.inbox.markMailedAction,
    markDelivered: dict.inbox.markDeliveredAction,
    markCompleted: dict.inbox.markProcessedAction,
    markInStoreCompleted: dict.inbox.markInStoreDoneAction,
    markRefunded: dict.inbox.markRefundedAction,
  } as const;
  const label = labelByKey[next.labelKey];
  const tone = getReturnActionTone(ret.status);
  const tooltip = dict.transitions.ret[next.labelKey];

  if (next.dialog === 'none') {
    return {
      label,
      tooltip,
      tone,
      effect: {
        type: 'return_direct_status',
        returnId: ret.return_id,
        nextStatus: next.nextStatus,
        recordDate: next.recordDate,
      },
    };
  }

  if (next.dialog === 'refunded') {
    return {
      label,
      tooltip,
      tone,
      effect: {
        type: 'refund_confirm_sheet',
        order,
        ret,
        orderTitle,
      },
    };
  }

  return {
    label,
    tooltip,
    tone,
    effect: {
      type: 'return_transition_sheet',
      ret,
      dialogKind: next.dialog,
      orderTitle,
    },
  };
}

export function resolveExpiringSoonQuickAction(
  entry: InboxExpiringSoonEntry,
  orderItems: readonly ItemRecord[],
  orderReturns: readonly ReturnRecord[],
  returnById: ReadonlyMap<string, ReturnRecord>,
  orderTitle: string,
  locale?: Locale,
): InboxActionDescriptor | null {
  const dict = getDict(locale);

  if (entry.deliveredUndecidedItemIds.length > 0) {
    return {
      label: dict.inbox.keepAll,
      tooltip: dict.inbox.keepAll,
      tone: 'green',
      effect: {
        type: 'keep_all',
        itemIds: entry.deliveredUndecidedItemIds,
      },
    };
  }

  const activeDropoffs = orderReturns.filter(
    (r) => !isReturnSettled(r) && isDropoffReturnStatus(r.status),
  );
  const primaryMail = pickLeastProgressedReturn(
    activeDropoffs.filter((r) => r.return_method === 'mail'),
  );
  if (primaryMail) {
    return resolveReturnQuickAction(entry.order, primaryMail, orderTitle, locale);
  }

  if (entry.summary.unboundReturnUnits > 0) {
    const preselectedItemIds = orderItems
      .filter((i) => i.decision === 'return' && (!i.return_id || !returnById.has(i.return_id)))
      .map((i) => i.item_id);
    return {
      label: dict.inbox.createReturnAction,
      tooltip: dict.inbox.createReturnAction,
      tone: 'purple',
      effect: {
        type: 'create_return',
        order: entry.order,
        preselectedItemIds,
      },
    };
  }

  const primaryStore = pickLeastProgressedReturn(
    activeDropoffs.filter((r) => r.return_method === 'in_store'),
  );
  if (primaryStore) {
    return resolveReturnQuickAction(entry.order, primaryStore, orderTitle, locale);
  }

  return null;
}

export function resolveKeepOrReturnQuickAction(
  entry: InboxKeepOrReturnEntry,
  locale?: Locale,
): InboxActionDescriptor | null {
  if (entry.deliveredUndecidedItemIds.length === 0) return null;
  const dict = getDict(locale);
  return {
    label: dict.inbox.keepAll,
    tooltip: dict.inbox.keepAll,
    tone: 'green',
    effect: {
      type: 'keep_all',
      itemIds: entry.deliveredUndecidedItemIds,
    },
  };
}

export function resolveReturnDropoffQuickAction(
  entry: InboxReturnDropoffEntry,
  orderItems: readonly ItemRecord[],
  returnById: ReadonlyMap<string, ReturnRecord>,
  orderTitle: string,
  locale?: Locale,
): InboxActionDescriptor | null {
  if (entry.kind === 'return') {
    return resolveReturnQuickAction(entry.order, entry.ret, orderTitle, locale);
  }
  const dict = getDict(locale);
  const preselectedItemIds = orderItems
    .filter((i) => i.decision === 'return' && (!i.return_id || !returnById.has(i.return_id)))
    .map((i) => i.item_id);
  return {
    label: dict.inbox.createReturnAction,
    tooltip: dict.inbox.createReturnAction,
    tone: 'purple',
    effect: {
      type: 'create_return',
      order: entry.order,
      preselectedItemIds,
    },
  };
}

export function resolveUnshippedQuickAction(
  entry: InboxUnshippedEntry,
  orderItems: readonly ItemRecord[],
  shipmentById: ReadonlyMap<string, ShipmentRecord>,
  returnById: ReadonlyMap<string, ReturnRecord>,
  orderTitle: string,
  locale?: Locale,
): InboxActionDescriptor | null {
  if (entry.kind === 'pending_shipment') {
    return resolveShipmentQuickAction(entry.shipment, orderTitle, locale);
  }
  const dict = getDict(locale);
  const preselectedItemIds = orderItems
    .filter(
      (i) =>
        i.decision === 'undecided' &&
        !(i.return_id && returnById.has(i.return_id)) &&
        !(i.shipment_id && shipmentById.has(i.shipment_id)),
    )
    .map((i) => i.item_id);
  return {
    label: dict.detail.addShipment,
    tooltip: dict.detail.addShipment,
    tone: 'blue',
    effect: {
      type: 'create_shipment',
      orderId: entry.order.order_id,
      preselectedItemIds,
    },
  };
}

export function resolveInTransitQuickAction(
  entry: InboxInTransitEntry,
  orderTitle: string,
  locale?: Locale,
): InboxActionDescriptor | null {
  return resolveShipmentQuickAction(entry.shipment, orderTitle, locale);
}

export function resolveReturnProcessingQuickAction(
  entry: InboxReturnProcessingEntry,
  orderTitle: string,
  locale?: Locale,
): InboxActionDescriptor | null {
  return resolveReturnQuickAction(entry.order, entry.ret, orderTitle, locale);
}

export function resolveMobileButtonLayout(
  stepperCount: number,
  hasMetaLine: boolean,
): { leftLineCount: number; buttonLayout: QuickActionButtonLayout } {
  const leftLineCount = stepperCount + (hasMetaLine ? 1 : 0);
  return {
    leftLineCount,
    buttonLayout: leftLineCount >= 2 ? 'mobile-2line' : 'mobile-1line',
  };
}

export interface InboxActionHandlers {
  setItemsDecision: (itemIds: string[], decision: 'keep') => void;
  updateReturnStatus: (
    returnId: string,
    nextStatus: ReturnStatus,
    options: { recordDate: boolean },
  ) => void;
  openCreateReturn: (payload: { order: OrderRecord; preselectedItemIds: string[] }) => void;
  openCreateShipment: (payload: { orderId: string; preselectedItemIds: string[] }) => void;
  openShipmentTransition: (payload: {
    shipment: ShipmentRecord;
    targetStatus: 'shipped' | 'delivered';
    orderTitle: string;
  }) => void;
  openReturnTransition: (payload: {
    ret: ReturnRecord;
    dialogKind: Exclude<ReturnTransitionDialogKind, 'none' | 'refunded'>;
    orderTitle: string;
  }) => void;
  openConfirmRefund: (payload: {
    order: OrderRecord;
    ret: ReturnRecord;
    orderTitle: string;
  }) => void;
}

export function dispatchInboxActionEffect(
  effect: InboxActionEffect,
  handlers: InboxActionHandlers,
  options: { canEdit: boolean; isBusy: boolean },
): boolean {
  if (!options.canEdit || options.isBusy) return false;
  switch (effect.type) {
    case 'keep_all':
      handlers.setItemsDecision(effect.itemIds, 'keep');
      return true;
    case 'create_return':
      handlers.openCreateReturn({
        order: effect.order,
        preselectedItemIds: effect.preselectedItemIds,
      });
      return true;
    case 'create_shipment':
      handlers.openCreateShipment({
        orderId: effect.orderId,
        preselectedItemIds: effect.preselectedItemIds,
      });
      return true;
    case 'shipment_transition':
      handlers.openShipmentTransition({
        shipment: effect.shipment,
        targetStatus: effect.targetStatus,
        orderTitle: effect.orderTitle,
      });
      return true;
    case 'return_direct_status':
      handlers.updateReturnStatus(effect.returnId, effect.nextStatus, {
        recordDate: effect.recordDate,
      });
      return true;
    case 'return_transition_sheet':
      handlers.openReturnTransition({
        ret: effect.ret,
        dialogKind: effect.dialogKind,
        orderTitle: effect.orderTitle,
      });
      return true;
    case 'refund_confirm_sheet':
      handlers.openConfirmRefund({
        order: effect.order,
        ret: effect.ret,
        orderTitle: effect.orderTitle,
      });
      return true;
  }
}
