import type {
  ItemDecision,
  ItemRecord,
  ReturnRecord,
  ShipmentRecord,
} from '../../types/domain';
import { emitNotesMergedOnce, mergeAddedPairWithNotes } from './mergeDomainTables';
import {
  isNewerOrEqual,
  itemRecordEqual,
  mergeAdditiveStringField,
  mergeNotesField,
  mergeScalarField,
  type MergeUxNotice,
  type NoticeEmissionFlags,
} from './mergePrimitives';

function mergeItemReturnBinding(params: {
  bI: ItemRecord;
  rI: ItemRecord;
  lI: ItemRecord;
  mergedReturnsMap: ReadonlyMap<string, ReturnRecord>;
  preferLocal: boolean;
  flags: NoticeEmissionFlags;
  uxNotices: MergeUxNotice[];
}): { mergedReturnId: string; mergedDecision: ItemDecision } {
  const { bI, rI, lI, mergedReturnsMap, preferLocal } = params;
  const localChanged = lI.decision !== bI.decision || lI.return_id !== bI.return_id;
  const remoteChanged = rI.decision !== bI.decision || rI.return_id !== bI.return_id;

  if (!localChanged) return { mergedReturnId: rI.return_id, mergedDecision: rI.decision };
  if (!remoteChanged) {
    return {
      mergedReturnId: lI.decision === 'return' ? lI.return_id : '',
      mergedDecision: lI.decision,
    };
  }

  const remoteHasActiveReturn = Boolean(rI.return_id && mergedReturnsMap.has(rI.return_id));
  const localHasActiveReturn = Boolean(lI.return_id && mergedReturnsMap.has(lI.return_id));

  if (remoteHasActiveReturn && (!localHasActiveReturn || rI.return_id !== lI.return_id)) {
    if ((lI.decision !== 'return' || lI.return_id !== rI.return_id) && !params.flags.didEmitReturnBindingNotice) {
      params.flags.didEmitReturnBindingNotice = true;
      params.uxNotices.push({ kind: 'return_binding_preserved', label: rI.name });
    }
    return { mergedReturnId: rI.return_id, mergedDecision: 'return' };
  }
  if (localHasActiveReturn) {
    return { mergedReturnId: lI.return_id, mergedDecision: 'return' };
  }
  return { mergedReturnId: '', mergedDecision: preferLocal ? lI.decision : rI.decision };
}

function mergeExistingItemTriplet(params: {
  bI: ItemRecord;
  rI: ItemRecord;
  lI: ItemRecord;
  mergedShipmentsMap: ReadonlyMap<string, ShipmentRecord>;
  mergedReturnsMap: ReadonlyMap<string, ReturnRecord>;
  sanitizeItemBindings: (item: ItemRecord) => ItemRecord;
  flags: NoticeEmissionFlags;
  uxNotices: MergeUxNotice[];
  now: string;
}): ItemRecord {
  const { bI, rI, lI, mergedShipmentsMap, mergedReturnsMap, sanitizeItemBindings, flags, uxNotices, now } = params;
  const preferLocal = isNewerOrEqual(lI.updated_at, rI.updated_at);
  const mergedShipmentId =
    lI.shipment_id === bI.shipment_id || lI.shipment_id === rI.shipment_id
      ? rI.shipment_id
      : rI.shipment_id === bI.shipment_id
        ? lI.shipment_id
        : rI.shipment_id && mergedShipmentsMap.has(rI.shipment_id)
          ? rI.shipment_id
          : lI.shipment_id;
  const { mergedReturnId, mergedDecision } = mergeItemReturnBinding({
    bI,
    rI,
    lI,
    mergedReturnsMap,
    preferLocal,
    flags,
    uxNotices,
  });
  const notesRes = mergeNotesField(bI.notes, rI.notes, lI.notes);
  emitNotesMergedOnce(notesRes.didConcatenate, rI.name, flags, uxNotices);
  const mergedItem = sanitizeItemBindings({
    ...rI,
    category: mergeScalarField(bI.category, rI.category, lI.category, preferLocal),
    name: mergeScalarField(bI.name, rI.name, lI.name, preferLocal),
    variant: mergeScalarField(bI.variant, rI.variant, lI.variant, preferLocal),
    sku: mergeScalarField(bI.sku, rI.sku, lI.sku, preferLocal),
    size: mergeScalarField(bI.size, rI.size, lI.size, preferLocal),
    quantity: mergeScalarField(bI.quantity, rI.quantity, lI.quantity, preferLocal),
    unit_price: mergeScalarField(bI.unit_price, rI.unit_price, lI.unit_price, preferLocal),
    image_url: mergeAdditiveStringField(bI.image_url, rI.image_url, lI.image_url, preferLocal),
    shipment_id: mergedShipmentId,
    decision: mergedDecision,
    return_id: mergedReturnId,
    notes: notesRes.value,
    updated_at: rI.updated_at,
  });
  if (!itemRecordEqual(mergedItem, rI)) mergedItem.updated_at = now;
  return mergedItem;
}

export function mergeItemsTable(params: {
  baseItemsById: ReadonlyMap<string, ItemRecord>;
  remoteItemsById: ReadonlyMap<string, ItemRecord>;
  workingLocalItems: readonly ItemRecord[];
  survivingOrderIds: ReadonlySet<string>;
  droppedSplitChildIds: ReadonlySet<string>;
  mergedShipmentsMap: ReadonlyMap<string, ShipmentRecord>;
  mergedReturnsMap: ReadonlyMap<string, ReturnRecord>;
  flags: NoticeEmissionFlags;
  uxNotices: MergeUxNotice[];
  now: string;
}): Map<string, ItemRecord> {
  const { baseItemsById, remoteItemsById, mergedShipmentsMap, mergedReturnsMap, flags, uxNotices, now } = params;
  const finalLocalItemsById = new Map(params.workingLocalItems.map((i) => [i.item_id, i]));
  const mergedItemsMap = new Map<string, ItemRecord>();
  const allItemIds = new Set<string>([
    ...baseItemsById.keys(),
    ...remoteItemsById.keys(),
    ...finalLocalItemsById.keys(),
  ]);

  const sanitizeItemBindings = (item: ItemRecord): ItemRecord => {
    const validShipmentId = item.shipment_id && mergedShipmentsMap.has(item.shipment_id) ? item.shipment_id : '';
    const validReturnId = item.return_id && mergedReturnsMap.has(item.return_id) ? item.return_id : '';
    let decision: ItemDecision = item.decision;
    if (validReturnId) decision = 'return';
    else if (item.return_id && !validReturnId && decision === 'return') decision = 'undecided';
    return { ...item, shipment_id: validShipmentId, return_id: validReturnId, decision };
  };

  for (const itemId of allItemIds) {
    const bI = baseItemsById.get(itemId);
    const rI = remoteItemsById.get(itemId);
    const lI = finalLocalItemsById.get(itemId);
    const parentOrderId = rI?.order_id ?? lI?.order_id ?? bI?.order_id ?? '';
    if (!params.survivingOrderIds.has(parentOrderId)) continue;

    if (!bI) {
      if (params.droppedSplitChildIds.has(itemId)) continue;
      const added = mergeAddedPairWithNotes(lI, rI);
      if (added) mergedItemsMap.set(itemId, sanitizeItemBindings(added.merged));
      continue;
    }

    if (!lI && rI) {
      if (!itemRecordEqual(bI, rI)) {
        mergedItemsMap.set(itemId, sanitizeItemBindings(rI));
        uxNotices.push({ kind: 'delete_cancelled_by_remote_edit', label: rI.name });
      }
      continue;
    }
    if (lI && !rI) {
      if (!itemRecordEqual(bI, lI)) {
        uxNotices.push({
          kind: 'local_edit_dropped_by_remote_delete',
          label: lI.name,
          restorePayload: { orders: [], items: [lI], shipments: [], returns: [] },
        });
      }
      continue;
    }
    if (!lI || !rI) continue;

    mergedItemsMap.set(
      itemId,
      mergeExistingItemTriplet({
        bI,
        rI,
        lI,
        mergedShipmentsMap,
        mergedReturnsMap,
        sanitizeItemBindings,
        flags,
        uxNotices,
        now,
      }),
    );
  }

  return mergedItemsMap;
}
