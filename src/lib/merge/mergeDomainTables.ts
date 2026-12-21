import type {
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

export function emitNotesMergedOnce(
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

export function mergeAddedPairWithNotes<T extends { updated_at: string; notes: string }>(
  lRec: T | undefined,
  rRec: T | undefined,
): { merged: T; didConcatenate: boolean } | null {
  if (lRec && !rRec) return { merged: lRec, didConcatenate: false };
  if (rRec && !lRec) return { merged: rRec, didConcatenate: false };
  if (!lRec || !rRec) return null;
  const preferLocal = isNewerOrEqual(lRec.updated_at, rRec.updated_at);
  const notesRes = mergeNotesField('', rRec.notes, lRec.notes);
  return {
    merged: { ...(preferLocal ? lRec : rRec), notes: notesRes.value },
    didConcatenate: notesRes.didConcatenate,
  };
}

function mergeExistingOrderTriplet(params: {
  bO: OrderRecord;
  rO: OrderRecord;
  lO: OrderRecord;
  finalizeEntityTuple: EntityTupleFinalizer;
  flags: NoticeEmissionFlags;
  uxNotices: MergeUxNotice[];
  now: string;
}): OrderRecord {
  const { bO, rO, lO, finalizeEntityTuple, flags, uxNotices, now } = params;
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
  return mergedOrder;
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
      const added = mergeAddedPairWithNotes(lO, rO);
      if (added) {
        let nextOrder = added.merged;
        if (lO && rO) {
          const preferLocal = isNewerOrEqual(lO.updated_at, rO.updated_at);
          emitNotesMergedOnce(added.didConcatenate, rO.merchant || rO.order_number, flags, uxNotices);
          nextOrder = {
            ...nextOrder,
            attachments_folder_id: mergeAdditiveStringField(
              '',
              rO.attachments_folder_id,
              lO.attachments_folder_id,
              preferLocal,
            ),
          };
        }
        mergedOrdersMap.set(orderId, applyOrderEntityTuples(nextOrder, finalizeEntityTuple));
      }
      continue;
    }

    if (!lO || !rO) continue;
    mergedOrdersMap.set(
      orderId,
      mergeExistingOrderTriplet({ bO, rO, lO, finalizeEntityTuple, flags, uxNotices, now }),
    );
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

function mergeExistingShipmentTriplet(params: {
  bS: ShipmentRecord;
  rS: ShipmentRecord;
  lS: ShipmentRecord;
  finalizeEntityTuple: EntityTupleFinalizer;
  flags: NoticeEmissionFlags;
  uxNotices: MergeUxNotice[];
  now: string;
}): ShipmentRecord {
  const { bS, rS, lS, finalizeEntityTuple, flags, uxNotices, now } = params;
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
  return mergedShipment;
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
      const added = mergeAddedPairWithNotes(lS, rS);
      if (added) {
        mergedShipmentsMap.set(shipmentId, applyShipmentCarrierTuple(added.merged, finalizeEntityTuple));
      }
      continue;
    }
    if (!lS || !rS) continue;
    mergedShipmentsMap.set(
      shipmentId,
      mergeExistingShipmentTriplet({ bS, rS, lS, finalizeEntityTuple, flags, uxNotices, now }),
    );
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

function mergeExistingReturnTriplet(params: {
  bR: ReturnRecord;
  rR: ReturnRecord;
  lR: ReturnRecord;
  finalizeEntityTuple: EntityTupleFinalizer;
  flags: NoticeEmissionFlags;
  uxNotices: MergeUxNotice[];
  now: string;
}): ReturnRecord {
  const { bR, rR, lR, finalizeEntityTuple, flags, uxNotices, now } = params;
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
  return mergedReturn;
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
      const added = mergeAddedPairWithNotes(lR, rR);
      if (added) {
        mergedReturnsMap.set(
          returnId,
          normalizeReturnModeInvariants(applyReturnCarrierTuple(added.merged, finalizeEntityTuple)),
        );
      }
      continue;
    }
    if (!lR || !rR) continue;
    mergedReturnsMap.set(
      returnId,
      mergeExistingReturnTriplet({ bR, rR, lR, finalizeEntityTuple, flags, uxNotices, now }),
    );
  }

  return mergedReturnsMap;
}
