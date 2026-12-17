import type {
  AttachmentRecord,
  DatabaseSnapshot,
  ItemRecord,
  OrderRecord,
  ReturnRecord,
  ShipmentRecord,
} from '../../types/domain';
import {
  attachmentRecordEqual,
  itemRecordEqual,
  orderRecordEqual,
  returnRecordEqual,
  shipmentRecordEqual,
  type MergeUxNotice,
} from './mergePrimitives';

export interface WorkingLocalTables {
  orders: OrderRecord[];
  items: ItemRecord[];
  shipments: ShipmentRecord[];
  returns: ReturnRecord[];
  attachments: AttachmentRecord[];
  resurrectedAttachmentIds: Set<string>;
}

function hasSnapshotOrderAggregateDiff(params: {
  orderId: string;
  baseOrdersById: ReadonlyMap<string, OrderRecord>;
  targetOrdersById: ReadonlyMap<string, OrderRecord>;
  baseItemsById: ReadonlyMap<string, ItemRecord>;
  baseShipmentsById: ReadonlyMap<string, ShipmentRecord>;
  baseReturnsById: ReadonlyMap<string, ReturnRecord>;
  baseAttachmentsById: ReadonlyMap<string, AttachmentRecord>;
  items: readonly ItemRecord[];
  shipments: readonly ShipmentRecord[];
  returns: readonly ReturnRecord[];
  attachments: readonly AttachmentRecord[];
  extraPendingOrderIds?: ReadonlySet<string>;
}): boolean {
  const { orderId } = params;
  const bO = params.baseOrdersById.get(orderId);
  const tO = params.targetOrdersById.get(orderId);
  if (!bO || !tO) return false;
  if (!orderRecordEqual(bO, tO)) return true;

  for (const it of params.items) {
    if (it.order_id !== orderId) continue;
    const bIt = params.baseItemsById.get(it.item_id);
    if (!bIt || !itemRecordEqual(bIt, it)) return true;
  }
  for (const shp of params.shipments) {
    if (shp.order_id !== orderId) continue;
    const bShp = params.baseShipmentsById.get(shp.shipment_id);
    if (!bShp || !shipmentRecordEqual(bShp, shp)) return true;
  }
  for (const ret of params.returns) {
    if (ret.order_id !== orderId) continue;
    const bRet = params.baseReturnsById.get(ret.return_id);
    if (!bRet || !returnRecordEqual(bRet, ret)) return true;
  }
  for (const att of params.attachments) {
    if (att.order_id !== orderId) continue;
    const bAtt = params.baseAttachmentsById.get(att.attachment_id);
    if (!bAtt || !attachmentRecordEqual(bAtt, att)) return true;
  }
  return Boolean(params.extraPendingOrderIds?.has(orderId));
}

function resurrectBaseOrderChildren(
  orderId: string,
  base: DatabaseSnapshot,
  tables: WorkingLocalTables,
): void {
  for (const bItem of base.items) {
    if (bItem.order_id === orderId && !tables.items.some((i) => i.item_id === bItem.item_id)) {
      tables.items.push(bItem);
    }
  }
  for (const bShp of base.shipments) {
    if (bShp.order_id === orderId && !tables.shipments.some((s) => s.shipment_id === bShp.shipment_id)) {
      tables.shipments.push(bShp);
    }
  }
  for (const bRet of base.returns) {
    if (bRet.order_id === orderId && !tables.returns.some((r) => r.return_id === bRet.return_id)) {
      tables.returns.push(bRet);
    }
  }
  for (const bAtt of base.attachments) {
    if (bAtt.order_id === orderId && !tables.attachments.some((a) => a.attachment_id === bAtt.attachment_id)) {
      tables.attachments.push(bAtt);
    }
  }
}

function reconcileShipmentDeletes(params: {
  remote: DatabaseSnapshot;
  remotelyDeletedOrderIds: ReadonlySet<string>;
  baseItemsById: ReadonlyMap<string, ItemRecord>;
  baseShipmentsById: ReadonlyMap<string, ShipmentRecord>;
  remoteShipmentsById: ReadonlyMap<string, ShipmentRecord>;
  baseAttachmentsById: ReadonlyMap<string, AttachmentRecord>;
  tables: WorkingLocalTables;
  uxNotices: MergeUxNotice[];
}): void {
  const { tables, baseItemsById, baseAttachmentsById } = params;
  const localShipmentsMap = new Map(tables.shipments.map((s) => [s.shipment_id, s]));

  for (const [shipmentId, baseShp] of params.baseShipmentsById) {
    if (params.remotelyDeletedOrderIds.has(baseShp.order_id)) continue;
    const inLocal = localShipmentsMap.has(shipmentId);
    const remoteShp = params.remoteShipmentsById.get(shipmentId);

    if (!inLocal && remoteShp) {
      const remoteBoundNewItem = params.remote.items.some(
        (ri) => ri.shipment_id === shipmentId && baseItemsById.get(ri.item_id)?.shipment_id !== shipmentId,
      );
      if (!shipmentRecordEqual(baseShp, remoteShp) || remoteBoundNewItem) {
        tables.shipments.push(baseShp);
        localShipmentsMap.set(shipmentId, baseShp);
        tables.items = tables.items.map((item) =>
          baseItemsById.get(item.item_id)?.shipment_id === shipmentId && item.shipment_id === ''
            ? { ...item, shipment_id: shipmentId }
            : item,
        );
        tables.attachments = tables.attachments.map((att) => {
          const bAtt = baseAttachmentsById.get(att.attachment_id);
          if (bAtt?.target_type === 'shipment' && bAtt.target_id === shipmentId && att.target_type === 'order') {
            tables.resurrectedAttachmentIds.add(att.attachment_id);
            return { ...att, target_type: 'shipment', target_id: shipmentId, file_name: bAtt.file_name };
          }
          return att;
        });
        params.uxNotices.push({
          kind: 'delete_cancelled_by_remote_edit',
          label: remoteShp.tracking_number || remoteShp.label || shipmentId,
        });
      }
      continue;
    }

    if (inLocal && !remoteShp) {
      const localShp = localShipmentsMap.get(shipmentId)!;
      const localBoundItems = tables.items.filter((i) => i.shipment_id === shipmentId);
      const localNewlyBound = localBoundItems.some(
        (i) => baseItemsById.get(i.item_id)?.shipment_id !== shipmentId,
      );
      if (!shipmentRecordEqual(baseShp, localShp) || localNewlyBound) {
        params.uxNotices.push({
          kind: 'local_edit_dropped_by_remote_delete',
          label: localShp.tracking_number || localShp.label || shipmentId,
          restorePayload: {
            orders: [],
            items: [],
            shipments: [localShp],
            returns: [],
            ...(localBoundItems.length > 0
              ? { rebindShipmentItems: { [localShp.shipment_id]: localBoundItems.map((i) => i.item_id) } }
              : {}),
          },
        });
      }
      tables.shipments = tables.shipments.filter((s) => s.shipment_id !== shipmentId);
      localShipmentsMap.delete(shipmentId);
    }
  }
}

function reconcileReturnDeletes(params: {
  remote: DatabaseSnapshot;
  remotelyDeletedOrderIds: ReadonlySet<string>;
  baseItemsById: ReadonlyMap<string, ItemRecord>;
  baseReturnsById: ReadonlyMap<string, ReturnRecord>;
  remoteReturnsById: ReadonlyMap<string, ReturnRecord>;
  baseAttachmentsById: ReadonlyMap<string, AttachmentRecord>;
  tables: WorkingLocalTables;
  uxNotices: MergeUxNotice[];
}): void {
  const { tables, baseItemsById, baseAttachmentsById } = params;
  const localReturnsMap = new Map(tables.returns.map((r) => [r.return_id, r]));

  for (const [returnId, baseRet] of params.baseReturnsById) {
    if (params.remotelyDeletedOrderIds.has(baseRet.order_id)) continue;
    const inLocal = localReturnsMap.has(returnId);
    const remoteRet = params.remoteReturnsById.get(returnId);

    if (!inLocal && remoteRet) {
      const remoteBoundNewItem = params.remote.items.some(
        (ri) => ri.return_id === returnId && baseItemsById.get(ri.item_id)?.return_id !== returnId,
      );
      if (!returnRecordEqual(baseRet, remoteRet) || remoteBoundNewItem) {
        tables.returns.push(baseRet);
        localReturnsMap.set(returnId, baseRet);
        tables.items = tables.items.map((item) =>
          baseItemsById.get(item.item_id)?.return_id === returnId && item.return_id === ''
            ? { ...item, return_id: returnId, decision: item.decision === 'undecided' ? 'return' : item.decision }
            : item,
        );
        tables.attachments = tables.attachments.map((att) => {
          const bAtt = baseAttachmentsById.get(att.attachment_id);
          if (bAtt?.target_type === 'return' && bAtt.target_id === returnId && att.target_type === 'order') {
            tables.resurrectedAttachmentIds.add(att.attachment_id);
            return { ...att, target_type: 'return', target_id: returnId, file_name: bAtt.file_name };
          }
          return att;
        });
        params.uxNotices.push({
          kind: 'delete_cancelled_by_remote_edit',
          label: remoteRet.rma_number || remoteRet.tracking_number || returnId,
        });
      }
      continue;
    }

    if (inLocal && !remoteRet) {
      const localRet = localReturnsMap.get(returnId)!;
      const localBoundItems = tables.items.filter((i) => i.return_id === returnId);
      const localNewlyBound = localBoundItems.some(
        (i) => baseItemsById.get(i.item_id)?.return_id !== returnId,
      );
      if (!returnRecordEqual(baseRet, localRet) || localNewlyBound) {
        params.uxNotices.push({
          kind: 'local_edit_dropped_by_remote_delete',
          label: localRet.rma_number || localRet.tracking_number || returnId,
          restorePayload: {
            orders: [],
            items: [],
            shipments: [],
            returns: [localRet],
            ...(localBoundItems.length > 0
              ? { rebindReturnItems: { [localRet.return_id]: localBoundItems.map((i) => i.item_id) } }
              : {}),
          },
        });
      }
      tables.returns = tables.returns.filter((r) => r.return_id !== returnId);
      localReturnsMap.delete(returnId);
    }
  }
}

export function resolveAggregateDeletesPhaseB(params: {
  base: DatabaseSnapshot;
  remote: DatabaseSnapshot;
  tables: WorkingLocalTables;
  uxNotices: MergeUxNotice[];
  pendingAttachmentOrderIds?: ReadonlySet<string>;
}): void {
  const { base, remote, tables, uxNotices } = params;
  const baseOrdersById = new Map(base.orders.map((o) => [o.order_id, o]));
  const remoteOrdersById = new Map(remote.orders.map((o) => [o.order_id, o]));
  const localOrdersById = new Map(tables.orders.map((o) => [o.order_id, o]));
  const baseItemsById = new Map(base.items.map((i) => [i.item_id, i]));
  const baseShipmentsById = new Map(base.shipments.map((s) => [s.shipment_id, s]));
  const remoteShipmentsById = new Map(remote.shipments.map((s) => [s.shipment_id, s]));
  const baseReturnsById = new Map(base.returns.map((r) => [r.return_id, r]));
  const remoteReturnsById = new Map(remote.returns.map((r) => [r.return_id, r]));
  const baseAttachmentsById = new Map(base.attachments.map((a) => [a.attachment_id, a]));

  const remotelyDeletedOrderIds = new Set<string>();

  for (const [orderId, baseOrder] of baseOrdersById) {
    const inLocal = localOrdersById.has(orderId);
    const remoteOrder = remoteOrdersById.get(orderId);

    if (!inLocal && remoteOrder) {
      const remoteActive = hasSnapshotOrderAggregateDiff({
        orderId,
        baseOrdersById,
        targetOrdersById: remoteOrdersById,
        baseItemsById,
        baseShipmentsById,
        baseReturnsById,
        baseAttachmentsById,
        items: remote.items,
        shipments: remote.shipments,
        returns: remote.returns,
        attachments: remote.attachments,
      });
      if (remoteActive) {
        tables.orders.push(baseOrder);
        localOrdersById.set(orderId, baseOrder);
        resurrectBaseOrderChildren(orderId, base, tables);
        uxNotices.push({
          kind: 'delete_cancelled_by_remote_edit',
          label: remoteOrder.merchant || remoteOrder.order_number || orderId,
        });
      }
    } else if (inLocal && !remoteOrder) {
      remotelyDeletedOrderIds.add(orderId);
      const localOrder = localOrdersById.get(orderId)!;
      const localActive = hasSnapshotOrderAggregateDiff({
        orderId,
        baseOrdersById,
        targetOrdersById: localOrdersById,
        baseItemsById,
        baseShipmentsById,
        baseReturnsById,
        baseAttachmentsById,
        items: tables.items,
        shipments: tables.shipments,
        returns: tables.returns,
        attachments: tables.attachments,
        extraPendingOrderIds: params.pendingAttachmentOrderIds,
      });
      if (localActive) {
        uxNotices.push({
          kind: 'local_edit_dropped_by_remote_delete',
          label: localOrder.merchant || localOrder.order_number || orderId,
          restorePayload: {
            orders: [localOrder],
            items: tables.items.filter((i) => i.order_id === orderId),
            shipments: tables.shipments.filter((s) => s.order_id === orderId),
            returns: tables.returns.filter((r) => r.order_id === orderId),
          },
        });
      }
    }
  }

  if (remotelyDeletedOrderIds.size > 0) {
    tables.orders = tables.orders.filter((o) => !remotelyDeletedOrderIds.has(o.order_id));
    tables.items = tables.items.filter((i) => !remotelyDeletedOrderIds.has(i.order_id));
    tables.shipments = tables.shipments.filter((s) => !remotelyDeletedOrderIds.has(s.order_id));
    tables.returns = tables.returns.filter((r) => !remotelyDeletedOrderIds.has(r.order_id));
    tables.attachments = tables.attachments.filter((a) => !remotelyDeletedOrderIds.has(a.order_id));
  }

  reconcileShipmentDeletes({
    remote,
    remotelyDeletedOrderIds,
    baseItemsById,
    baseShipmentsById,
    remoteShipmentsById,
    baseAttachmentsById,
    tables,
    uxNotices,
  });

  reconcileReturnDeletes({
    remote,
    remotelyDeletedOrderIds,
    baseItemsById,
    baseReturnsById,
    remoteReturnsById,
    baseAttachmentsById,
    tables,
    uxNotices,
  });
}
