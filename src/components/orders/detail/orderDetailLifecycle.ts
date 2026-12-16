import type { ItemRecord, ReturnRecord, ShipmentRecord } from '../../../types/domain';
import type { deriveOrderSummary } from '../../../lib/statusEngine';
import type { useI18n } from '../../../i18n';
import { isReturnSettled } from '../../../lib/statusEngine';
import {
  DECIDE_THEME,
  KEPT_THEME,
  RETURN_STAGE_THEMES,
  SHIPMENT_STAGE_THEMES,
  UNSHIPPED_THEME,
} from '../../../lib/stageStyles';

export const HAIRLINE_CARD_SHADOW =
  '0 0 0 0.5px rgba(60, 60, 67, 0.10), 0 1px 2px rgba(0, 0, 0, 0.03)';

export interface OrderDetailLifecycleGroups {
  shipmentMap: Map<string, ShipmentRecord>;
  shipmentIndexMap: Map<string, number>;
  unshippedItems: ItemRecord[];
  unassignedUnshippedUnits: number;
  activeShipments: Array<{ shipment: ShipmentRecord; seq: number; items: ItemRecord[] }>;
  deliveredShipments: Array<{ shipment: ShipmentRecord; seq: number; items: ItemRecord[] }>;
  deliveredToDecideItems: ItemRecord[];
  keptItems: ItemRecord[];
  unfiledReturnItems: ItemRecord[];
  activeReturnGroups: Array<{ ret: ReturnRecord; seq: number; items: ItemRecord[] }>;
  settledReturnGroups: Array<{ ret: ReturnRecord; seq: number; items: ItemRecord[] }>;
  cancelledItems: ItemRecord[];
}

export interface DetailStatusSlot {
  label: string;
  count: number;
  bg: string;
  text: string;
}

/**
 * Partitions an order's items, shipments, and returns into the 3 detail-sheet macro zones,
 * strictly aligned with `deriveOrderSummary`:
 * items already marked `keep`/`return` OR bound in `ReturnItems` (`item.return_id` resolving
 * to a `ReturnRecord`) are NEVER counted as unshipped.
 */
export function deriveOrderDetailLifecycle(
  items: readonly ItemRecord[],
  shipments: readonly ShipmentRecord[],
  returns: readonly ReturnRecord[],
): OrderDetailLifecycleGroups {
  const shipmentMap = new Map(shipments.map((s) => [s.shipment_id, s]));
  const returnMap = new Map(returns.map((r) => [r.return_id, r]));

  const shipmentIndexMap = new Map<string, number>();
  shipments.forEach((s, idx) => shipmentIndexMap.set(s.shipment_id, idx + 1));

  const allItemsByShipment = new Map<string, ItemRecord[]>();
  const activeItemsByShipment = new Map<string, ItemRecord[]>();
  const returnItemsByReturnId = new Map<string, ItemRecord[]>();

  const unshippedItems: ItemRecord[] = [];
  const deliveredToDecideItems: ItemRecord[] = [];
  const keptItems: ItemRecord[] = [];
  const unfiledReturnItems: ItemRecord[] = [];
  const cancelledItems: ItemRecord[] = [];

  for (const item of items) {
    if (item.shipment_id && shipmentMap.has(item.shipment_id)) {
      const allList = allItemsByShipment.get(item.shipment_id) ?? [];
      allList.push(item);
      allItemsByShipment.set(item.shipment_id, allList);
    }

    if (item.decision === 'cancelled') {
      cancelledItems.push(item);
      continue;
    }

    const boundReturn = item.return_id ? returnMap.get(item.return_id) : undefined;
    const isReturnItem = item.decision === 'return' || Boolean(boundReturn);
    const isKeepItem = !isReturnItem && item.decision === 'keep';

    if (isReturnItem) {
      if (boundReturn) {
        const list = returnItemsByReturnId.get(boundReturn.return_id) ?? [];
        list.push(item);
        returnItemsByReturnId.set(boundReturn.return_id, list);
      } else {
        unfiledReturnItems.push(item);
      }
      continue;
    }

    if (isKeepItem) {
      keptItems.push(item);
      continue;
    }

    // decision === 'undecided' and NOT bound in any ReturnRecord
    const shp = item.shipment_id ? shipmentMap.get(item.shipment_id) : undefined;
    if (!shp) {
      unshippedItems.push(item);
    } else if (shp.status === 'delivered') {
      // Pool all delivered undecided items into the unified "To Decide" card;
      // item.shipment_id remains untouched so rolling back the shipment pulls them back automatically.
      deliveredToDecideItems.push(item);
    } else {
      const list = activeItemsByShipment.get(shp.shipment_id) ?? [];
      list.push(item);
      activeItemsByShipment.set(shp.shipment_id, list);
    }
  }

  const activeShipments: Array<{ shipment: ShipmentRecord; seq: number; items: ItemRecord[] }> = [];
  const deliveredShipments: Array<{ shipment: ShipmentRecord; seq: number; items: ItemRecord[] }> = [];

  shipments.forEach((shipment, idx) => {
    const seq = idx + 1;
    if (shipment.status === 'delivered') {
      deliveredShipments.push({
        shipment,
        seq,
        items: allItemsByShipment.get(shipment.shipment_id) ?? [],
      });
    } else {
      activeShipments.push({
        shipment,
        seq,
        items: activeItemsByShipment.get(shipment.shipment_id) ?? [],
      });
    }
  });

  const activeReturnGroups: Array<{ ret: ReturnRecord; seq: number; items: ItemRecord[] }> = [];
  const settledReturnGroups: Array<{ ret: ReturnRecord; seq: number; items: ItemRecord[] }> = [];
  returns.forEach((ret, idx) => {
    const seq = idx + 1;
    const rItems = returnItemsByReturnId.get(ret.return_id) ?? [];
    if (isReturnSettled(ret)) {
      settledReturnGroups.push({ ret, seq, items: rItems });
    } else {
      activeReturnGroups.push({ ret, seq, items: rItems });
    }
  });

  const unassignedUnshippedUnits = unshippedItems.reduce(
    (sum, item) => sum + Math.max(1, Number(item.quantity) || 1),
    0,
  );

  return {
    shipmentMap,
    shipmentIndexMap,
    unshippedItems,
    unassignedUnshippedUnits,
    activeShipments,
    deliveredShipments,
    deliveredToDecideItems,
    keptItems,
    unfiledReturnItems,
    activeReturnGroups,
    settledReturnGroups,
    cancelledItems,
  };
}

export function buildOrderDetailZoneSlots(
  d: ReturnType<typeof useI18n>['dict']['detail'],
  summary: ReturnType<typeof deriveOrderSummary>,
  lifecycleGroups: OrderDetailLifecycleGroups,
  returns: readonly ReturnRecord[],
): {
  fulfillmentSlots: DetailStatusSlot[];
  deliveredSlots: DetailStatusSlot[];
  returnSlots: DetailStatusSlot[];
} {
  const returnCountBy = (statuses: ReturnRecord['status'][]) =>
    returns.filter((r) => statuses.includes(r.status)).length;

  return {
    fulfillmentSlots: [
      {
        label: d.slotUnshipped,
        count: summary.unshippedUnits,
        bg: UNSHIPPED_THEME.pillBg,
        text: UNSHIPPED_THEME.pillText,
      },
      {
        label: d.slotInTransit,
        count: lifecycleGroups.activeShipments.length,
        bg: SHIPMENT_STAGE_THEMES.shipped.pillBg,
        text: SHIPMENT_STAGE_THEMES.shipped.pillText,
      },
      {
        label: d.slotDelivered,
        count: lifecycleGroups.deliveredShipments.length,
        bg: SHIPMENT_STAGE_THEMES.delivered.pillBg,
        text: SHIPMENT_STAGE_THEMES.delivered.pillText,
      },
    ],
    deliveredSlots: [
      {
        label: d.slotToDecide,
        count: summary.deliveredUndecidedUnits,
        bg: DECIDE_THEME.pillBg,
        text: DECIDE_THEME.pillText,
      },
      {
        label: d.slotKept,
        count: summary.keepUnits,
        bg: KEPT_THEME.pillBg,
        text: KEPT_THEME.pillText,
      },
    ],
    returnSlots: [
      {
        label: d.slotRetToMail,
        count: returnCountBy(['pending', 'requested', 'packed']),
        bg: RETURN_STAGE_THEMES.requested.pillBg,
        text: RETURN_STAGE_THEMES.requested.pillText,
      },
      {
        label: d.slotRetMailed,
        count: returnCountBy(['shipped']),
        bg: RETURN_STAGE_THEMES.shipped.pillBg,
        text: RETURN_STAGE_THEMES.shipped.pillText,
      },
      {
        label: d.slotRetDelivered,
        count: returnCountBy(['delivered']),
        bg: RETURN_STAGE_THEMES.delivered.pillBg,
        text: RETURN_STAGE_THEMES.delivered.pillText,
      },
      {
        label: d.slotRetReturned,
        count: returnCountBy(['return_completed']),
        bg: RETURN_STAGE_THEMES.return_completed.pillBg,
        text: RETURN_STAGE_THEMES.return_completed.pillText,
      },
      {
        label: d.slotRetRefunded,
        count: returnCountBy(['refunded']),
        bg: RETURN_STAGE_THEMES.refunded.pillBg,
        text: RETURN_STAGE_THEMES.refunded.pillText,
      },
    ],
  };
}
