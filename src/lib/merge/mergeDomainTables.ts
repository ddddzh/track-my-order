import type {
  ItemDecision,
  ItemRecord,
  OrderRecord,
  ReturnRecord,
  ReturnStatus,
  ShipmentRecord,
  ShipmentStatus,
} from '../../types/domain';
import type { EntityTupleFinalizer } from './mergeEntities';
import {
  IN_STORE_VALID_RETURN_STATUSES,
  isNewerOrEqual,
  itemRecordEqual,
  mergeAdditiveStringField,
  mergeNotesField,
  mergeScalarField,
  orderRecordEqual,
  pickTupleWinner,
  RETURN_STATUS_RANK,
  returnRecordEqual,
  SHIPMENT_STATUS_RANK,
  shipmentRecordEqual,
  type MergeUxNotice,
  type NoticeEmissionFlags,
} from './mergePrimitives';

function emitNotesMergedOnce(
  didConcatenate: boolean,
  label: string | undefined,
  flags: NoticeEmissionFlags,
  uxNotices: MergeUxNotice[],
): void {
  if (!didConcatenate || flags.didEmitNotesNotice) return;
  flags.didEmitNotesNotice = true;
  uxNotices.push({ kind: 'notes_merged', label });
}

function applyOrderEntityTuples(
  order: OrderRecord,
  finalizeEntityTuple: EntityTupleFinalizer,
): OrderRecord {
  const mTuple = finalizeEntityTuple(order.merchant, order.merchant_id);
  const cTuple = finalizeEntityTuple(order.card, order.payment_card_id);
  if (
    mTuple.display === order.merchant &&
    mTuple.id === (order.merchant_id ?? '') &&
    cTuple.display === order.card &&
    cTuple.id === (order.payment_card_id ?? '')
  ) {
    return order;
  }
  return {
    ...order,
    merchant: mTuple.display,
    merchant_id: mTuple.id,
    card: cTuple.display,
    payment_card_id: cTuple.id,
  };
}

function applyShipmentCarrierTuple(
  shipment: ShipmentRecord,
  finalizeEntityTuple: EntityTupleFinalizer,
): ShipmentRecord {
  const carTuple = finalizeEntityTuple(shipment.carrier, shipment.carrier_id);
  if (carTuple.display === shipment.carrier && carTuple.id === (shipment.carrier_id ?? '')) {
    return shipment;
  }
  return { ...shipment, carrier: carTuple.display, carrier_id: carTuple.id };
}

function applyReturnCarrierTuple(
  ret: ReturnRecord,
  finalizeEntityTuple: EntityTupleFinalizer,
): ReturnRecord {
  const carTuple = finalizeEntityTuple(ret.carrier, ret.carrier_id);
  if (carTuple.display === ret.carrier && carTuple.id === (ret.carrier_id ?? '')) {
    return ret;
  }
  return { ...ret, carrier: carTuple.display, carrier_id: carTuple.id };
}

export function mergeOrdersTable(params: {
  baseOrdersById: ReadonlyMap<string, OrderRecord>;
  remoteOrdersById: ReadonlyMap<string, OrderRecord>;
  workingLocalOrders: readonly OrderRecord[];
  finalizeEntityTuple: EntityTupleFinalizer;
  flags: NoticeEmissionFlags;
  uxNotices: MergeUxNotice[];
  now: string;
}): Map<string, OrderRecord> {
  const { baseOrdersById, remoteOrdersById, finalizeEntityTuple, flags, uxNotices, now } = params;
  const finalLocalOrdersById = new Map(params.workingLocalOrders.map((o) => [o.order_id, o]));
  const mergedOrdersMap = new Map<string, OrderRecord>();
  const allOrderIds = new Set<string>([
    ...baseOrdersById.keys(),
    ...remoteOrdersById.keys(),
    ...finalLocalOrdersById.keys(),
  ]);

  for (const orderId of allOrderIds) {
    const bO = baseOrdersById.get(orderId);
    const rO = remoteOrdersById.get(orderId);
    const lO = finalLocalOrdersById.get(orderId);

    if (!bO) {
      if (lO && !rO) mergedOrdersMap.set(orderId, applyOrderEntityTuples(lO, finalizeEntityTuple));
      else if (rO && !lO) mergedOrdersMap.set(orderId, applyOrderEntityTuples(rO, finalizeEntityTuple));
      else if (lO && rO) {
        const preferLocal = isNewerOrEqual(lO.updated_at, rO.updated_at);
        const notesRes = mergeNotesField('', rO.notes, lO.notes);
        emitNotesMergedOnce(notesRes.didConcatenate, rO.merchant || rO.order_number, flags, uxNotices);
        const folderId = mergeAdditiveStringField('', rO.attachments_folder_id, lO.attachments_folder_id, preferLocal);
        mergedOrdersMap.set(
          orderId,
          applyOrderEntityTuples(
            {
              ...(preferLocal ? lO : rO),
              attachments_folder_id: folderId,
              notes: notesRes.value,
            },
            finalizeEntityTuple,
          ),
        );
      }
      continue;
    }

    if (!lO || !rO) continue;

    const preferLocal = isNewerOrEqual(lO.updated_at, rO.updated_at);
    const merchantWinner = pickTupleWinner(
      lO.merchant !== bO.merchant || (lO.merchant_id ?? '') !== (bO.merchant_id ?? ''),
      rO.merchant !== bO.merchant || (rO.merchant_id ?? '') !== (bO.merchant_id ?? ''),
      preferLocal,
      lO,
      rO,
    );
    const cardWinner = pickTupleWinner(
      lO.card !== bO.card || (lO.payment_card_id ?? '') !== (bO.payment_card_id ?? ''),
      rO.card !== bO.card || (rO.payment_card_id ?? '') !== (bO.payment_card_id ?? ''),
      preferLocal,
      lO,
      rO,
    );

    const notesRes = mergeNotesField(bO.notes, rO.notes, lO.notes);
    emitNotesMergedOnce(notesRes.didConcatenate, merchantWinner.merchant || rO.order_number, flags, uxNotices);

    const mTuple = finalizeEntityTuple(merchantWinner.merchant, merchantWinner.merchant_id);
    const cTuple = finalizeEntityTuple(cardWinner.card, cardWinner.payment_card_id);

    const mergedOrder: OrderRecord = {
      ...rO,
      merchant: mTuple.display,
      merchant_id: mTuple.id,
      card: cTuple.display,
      payment_card_id: cTuple.id,
      title: mergeScalarField(bO.title, rO.title, lO.title, preferLocal),
      order_number: mergeScalarField(bO.order_number, rO.order_number, lO.order_number, preferLocal),
      order_date: mergeScalarField(bO.order_date, rO.order_date, lO.order_date, preferLocal),
      total_amount: mergeScalarField(bO.total_amount, rO.total_amount, lO.total_amount, preferLocal),
      status_override: mergeScalarField(bO.status_override, rO.status_override, lO.status_override, preferLocal),
      return_window_days: mergeScalarField(bO.return_window_days, rO.return_window_days, lO.return_window_days, preferLocal),
      return_window_anchor: mergeScalarField(bO.return_window_anchor, rO.return_window_anchor, lO.return_window_anchor, preferLocal),
      return_deadline: mergeAdditiveStringField(bO.return_deadline, rO.return_deadline, lO.return_deadline, preferLocal),
      attachments_folder_id: mergeAdditiveStringField(bO.attachments_folder_id, rO.attachments_folder_id, lO.attachments_folder_id, false),
      notes: notesRes.value,
      created_at: rO.created_at || lO.created_at,
      updated_at: rO.updated_at,
    };

    if (!orderRecordEqual(mergedOrder, rO)) mergedOrder.updated_at = now;
    mergedOrdersMap.set(orderId, mergedOrder);
  }

  return mergedOrdersMap;
}

function mergeMonotonicStatus<S extends string>(params: {
  baseStatus: S;
  remoteStatus: S;
  localStatus: S;
  rankMap: Record<S, number>;
  preferLocal: boolean;
  remoteLabel: string | undefined;
  flags: NoticeEmissionFlags;
  uxNotices: MergeUxNotice[];
}): S {
  const { baseStatus, remoteStatus, localStatus, rankMap, preferLocal } = params;
  if (localStatus === baseStatus || localStatus === remoteStatus) return remoteStatus;
  if (remoteStatus === baseStatus) return localStatus;

  const bRank = rankMap[baseStatus];
  const lRank = rankMap[localStatus];
  const rRank = rankMap[remoteStatus];
  if (lRank > bRank && rRank > bRank) {
    if (rRank > lRank) {
      if (!params.flags.didEmitStatusNotice) {
        params.flags.didEmitStatusNotice = true;
        params.uxNotices.push({ kind: 'status_advanced_remotely', label: params.remoteLabel });
      }
      return remoteStatus;
    }
    if (lRank > rRank) return localStatus;
  }
  return preferLocal ? localStatus : remoteStatus;
}

export function mergeShipmentsTable(params: {
  baseShipmentsById: ReadonlyMap<string, ShipmentRecord>;
  remoteShipmentsById: ReadonlyMap<string, ShipmentRecord>;
  workingLocalShipments: readonly ShipmentRecord[];
  survivingOrderIds: ReadonlySet<string>;
  finalizeEntityTuple: EntityTupleFinalizer;
  flags: NoticeEmissionFlags;
  uxNotices: MergeUxNotice[];
  now: string;
}): Map<string, ShipmentRecord> {
  const { baseShipmentsById, remoteShipmentsById, finalizeEntityTuple, flags, uxNotices, now } = params;
  const finalLocalShipmentsById = new Map(params.workingLocalShipments.map((s) => [s.shipment_id, s]));
  const mergedShipmentsMap = new Map<string, ShipmentRecord>();
  const allShipmentIds = new Set<string>([
    ...baseShipmentsById.keys(),
    ...remoteShipmentsById.keys(),
    ...finalLocalShipmentsById.keys(),
  ]);

  for (const shipmentId of allShipmentIds) {
    const bS = baseShipmentsById.get(shipmentId);
    const rS = remoteShipmentsById.get(shipmentId);
    const lS = finalLocalShipmentsById.get(shipmentId);

    const parentOrderId = rS?.order_id ?? lS?.order_id ?? bS?.order_id ?? '';
    if (!params.survivingOrderIds.has(parentOrderId)) continue;

    if (!bS) {
      if (lS && !rS) mergedShipmentsMap.set(shipmentId, applyShipmentCarrierTuple(lS, finalizeEntityTuple));
      else if (rS && !lS) mergedShipmentsMap.set(shipmentId, applyShipmentCarrierTuple(rS, finalizeEntityTuple));
      else if (lS && rS) {
        const preferLocal = isNewerOrEqual(lS.updated_at, rS.updated_at);
        const notesRes = mergeNotesField('', rS.notes, lS.notes);
        mergedShipmentsMap.set(
          shipmentId,
          applyShipmentCarrierTuple({ ...(preferLocal ? lS : rS), notes: notesRes.value }, finalizeEntityTuple),
        );
      }
      continue;
    }
    if (!lS || !rS) continue;

    const preferLocal = isNewerOrEqual(lS.updated_at, rS.updated_at);
    const carrierWinner = pickTupleWinner(
      lS.carrier !== bS.carrier || (lS.carrier_id ?? '') !== (bS.carrier_id ?? ''),
      rS.carrier !== bS.carrier || (rS.carrier_id ?? '') !== (bS.carrier_id ?? ''),
      preferLocal,
      lS,
      rS,
    );
    const mergedStatus = mergeMonotonicStatus<ShipmentStatus>({
      baseStatus: bS.status,
      remoteStatus: rS.status,
      localStatus: lS.status,
      rankMap: SHIPMENT_STATUS_RANK,
      preferLocal,
      remoteLabel: rS.tracking_number || rS.label,
      flags,
      uxNotices,
    });
    const notesRes = mergeNotesField(bS.notes, rS.notes, lS.notes);
    emitNotesMergedOnce(notesRes.didConcatenate, rS.tracking_number || rS.label, flags, uxNotices);

    const carTuple = finalizeEntityTuple(carrierWinner.carrier, carrierWinner.carrier_id);
    const mergedShipment: ShipmentRecord = {
      ...rS,
      label: mergeScalarField(bS.label, rS.label, lS.label, preferLocal),
      carrier: carTuple.display,
      carrier_id: carTuple.id,
      tracking_number: mergeAdditiveStringField(bS.tracking_number, rS.tracking_number, lS.tracking_number, preferLocal),
      tracking_url: mergeAdditiveStringField(bS.tracking_url, rS.tracking_url, lS.tracking_url, preferLocal),
      status: mergedStatus,
      ship_date: mergeAdditiveStringField(bS.ship_date, rS.ship_date, lS.ship_date, preferLocal),
      deliver_date: mergeAdditiveStringField(bS.deliver_date, rS.deliver_date, lS.deliver_date, preferLocal),
      notes: notesRes.value,
      updated_at: rS.updated_at,
    };

    if (!shipmentRecordEqual(mergedShipment, rS)) mergedShipment.updated_at = now;
    mergedShipmentsMap.set(shipmentId, mergedShipment);
  }

  return mergedShipmentsMap;
}

function normalizeReturnModeInvariants(ret: ReturnRecord): ReturnRecord {
  if (ret.return_method !== 'in_store') return ret;
  const validStatus: ReturnStatus = IN_STORE_VALID_RETURN_STATUSES.has(ret.status)
    ? ret.status
    : 'pending';
  if (
    !ret.carrier &&
    !(ret.carrier_id ?? '') &&
    !ret.tracking_number &&
    !ret.tracking_url &&
    validStatus === ret.status
  ) {
    return ret;
  }
  return {
    ...ret,
    carrier: '',
    carrier_id: '',
    tracking_number: '',
    tracking_url: '',
    status: validStatus,
  };
}

export function mergeReturnsTable(params: {
  baseReturnsById: ReadonlyMap<string, ReturnRecord>;
  remoteReturnsById: ReadonlyMap<string, ReturnRecord>;
  workingLocalReturns: readonly ReturnRecord[];
  survivingOrderIds: ReadonlySet<string>;
  finalizeEntityTuple: EntityTupleFinalizer;
  flags: NoticeEmissionFlags;
  uxNotices: MergeUxNotice[];
  now: string;
}): Map<string, ReturnRecord> {
  const { baseReturnsById, remoteReturnsById, finalizeEntityTuple, flags, uxNotices, now } = params;
  const finalLocalReturnsById = new Map(params.workingLocalReturns.map((r) => [r.return_id, r]));
  const mergedReturnsMap = new Map<string, ReturnRecord>();
  const allReturnIds = new Set<string>([
    ...baseReturnsById.keys(),
    ...remoteReturnsById.keys(),
    ...finalLocalReturnsById.keys(),
  ]);

  for (const returnId of allReturnIds) {
    const bR = baseReturnsById.get(returnId);
    const rR = remoteReturnsById.get(returnId);
    const lR = finalLocalReturnsById.get(returnId);

    const parentOrderId = rR?.order_id ?? lR?.order_id ?? bR?.order_id ?? '';
    if (!params.survivingOrderIds.has(parentOrderId)) continue;

    if (!bR) {
      if (lR && !rR) {
        mergedReturnsMap.set(returnId, normalizeReturnModeInvariants(applyReturnCarrierTuple(lR, finalizeEntityTuple)));
      } else if (rR && !lR) {
        mergedReturnsMap.set(returnId, normalizeReturnModeInvariants(applyReturnCarrierTuple(rR, finalizeEntityTuple)));
      } else if (lR && rR) {
        const preferLocal = isNewerOrEqual(lR.updated_at, rR.updated_at);
        const notesRes = mergeNotesField('', rR.notes, lR.notes);
        mergedReturnsMap.set(
          returnId,
          normalizeReturnModeInvariants(
            applyReturnCarrierTuple({ ...(preferLocal ? lR : rR), notes: notesRes.value }, finalizeEntityTuple),
          ),
        );
      }
      continue;
    }
    if (!lR || !rR) continue;

    const preferLocal = isNewerOrEqual(lR.updated_at, rR.updated_at);
    const carrierWinner = pickTupleWinner(
      lR.carrier !== bR.carrier || (lR.carrier_id ?? '') !== (bR.carrier_id ?? ''),
      rR.carrier !== bR.carrier || (rR.carrier_id ?? '') !== (bR.carrier_id ?? ''),
      preferLocal,
      lR,
      rR,
    );
    const mergedStatus = mergeMonotonicStatus<ReturnStatus>({
      baseStatus: bR.status,
      remoteStatus: rR.status,
      localStatus: lR.status,
      rankMap: RETURN_STATUS_RANK,
      preferLocal,
      remoteLabel: rR.rma_number || rR.tracking_number,
      flags,
      uxNotices,
    });
    const notesRes = mergeNotesField(bR.notes, rR.notes, lR.notes);
    emitNotesMergedOnce(notesRes.didConcatenate, rR.rma_number || rR.tracking_number, flags, uxNotices);

    const retCarTuple = finalizeEntityTuple(carrierWinner.carrier, carrierWinner.carrier_id);
    const mergedReturn = normalizeReturnModeInvariants({
      ...rR,
      return_method: mergeScalarField(bR.return_method, rR.return_method, lR.return_method, preferLocal),
      rma_number: mergeAdditiveStringField(bR.rma_number, rR.rma_number, lR.rma_number, preferLocal),
      carrier: retCarTuple.display,
      carrier_id: retCarTuple.id,
      tracking_number: mergeAdditiveStringField(bR.tracking_number, rR.tracking_number, lR.tracking_number, preferLocal),
      tracking_url: mergeAdditiveStringField(bR.tracking_url, rR.tracking_url, lR.tracking_url, preferLocal),
      status: mergedStatus,
      requested_date: mergeAdditiveStringField(bR.requested_date, rR.requested_date, lR.requested_date, preferLocal),
      packed_date: mergeAdditiveStringField(bR.packed_date, rR.packed_date, lR.packed_date, preferLocal),
      ship_date: mergeAdditiveStringField(bR.ship_date, rR.ship_date, lR.ship_date, preferLocal),
      deliver_date: mergeAdditiveStringField(bR.deliver_date, rR.deliver_date, lR.deliver_date, preferLocal),
      completed_date: mergeAdditiveStringField(bR.completed_date, rR.completed_date, lR.completed_date, preferLocal),
      refunded_date: mergeAdditiveStringField(bR.refunded_date, rR.refunded_date, lR.refunded_date, preferLocal),
      refund_amount: mergeScalarField(bR.refund_amount, rR.refund_amount, lR.refund_amount, preferLocal),
      notes: notesRes.value,
      updated_at: rR.updated_at,
    });

    if (!returnRecordEqual(mergedReturn, rR)) mergedReturn.updated_at = now;
    mergedReturnsMap.set(returnId, mergedReturn);
  }

  return mergedReturnsMap;
}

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
      if (lI && !rI) mergedItemsMap.set(itemId, sanitizeItemBindings(lI));
      else if (rI && !lI) mergedItemsMap.set(itemId, sanitizeItemBindings(rI));
      else if (lI && rI) {
        const preferLocal = isNewerOrEqual(lI.updated_at, rI.updated_at);
        const notesRes = mergeNotesField('', rI.notes, lI.notes);
        mergedItemsMap.set(itemId, sanitizeItemBindings({ ...(preferLocal ? lI : rI), notes: notesRes.value }));
      }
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
    mergedItemsMap.set(itemId, mergedItem);
  }

  return mergedItemsMap;
}
