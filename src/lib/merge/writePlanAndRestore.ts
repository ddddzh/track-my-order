import type {
  AttachmentRecord,
  DatabaseSnapshot,
  ItemRecord,
  OrderRecord,
  ReturnRecord,
  ShipmentRecord,
} from '../../types/domain';
import { createId, nowIso } from '../id';
import {
  attachmentRecordToMap,
  entityRecordToMap,
  isEntitiesInitialized,
  itemRecordToMap,
  orderRecordToMap,
  returnRecordToMap,
  shipmentRecordToMap,
  type SheetCellValue,
} from '../google/schema';
import type { CellPatchById, DataTabName } from '../google/sheetsClient';
import type { PendingDriveOp } from '../snapshotCache';
import {
  stringArraysEqual,
  type RemoteWritePlan,
  type RestoreDeletedPayload,
} from './mergePrimitives';

export function combineRestorePayloads(
  payloads: ReadonlyArray<RestoreDeletedPayload | undefined>,
): RestoreDeletedPayload | undefined {
  const valid = payloads.filter((p): p is RestoreDeletedPayload => Boolean(p));
  if (valid.length === 0) return undefined;
  if (valid.length === 1) return valid[0];

  const orders = new Map<string, OrderRecord>();
  const items = new Map<string, ItemRecord>();
  const shipments = new Map<string, ShipmentRecord>();
  const returns = new Map<string, ReturnRecord>();
  const rebindShipmentItems: Record<string, string[]> = {};
  const rebindReturnItems: Record<string, string[]> = {};

  for (const p of valid) {
    for (const o of p.orders) orders.set(o.order_id, o);
    for (const i of p.items) items.set(i.item_id, i);
    for (const s of p.shipments) shipments.set(s.shipment_id, s);
    for (const r of p.returns) returns.set(r.return_id, r);
    for (const [sid, ids] of Object.entries(p.rebindShipmentItems ?? {})) {
      rebindShipmentItems[sid] = Array.from(new Set([...(rebindShipmentItems[sid] ?? []), ...ids]));
    }
    for (const [rid, ids] of Object.entries(p.rebindReturnItems ?? {})) {
      rebindReturnItems[rid] = Array.from(new Set([...(rebindReturnItems[rid] ?? []), ...ids]));
    }
  }

  return {
    orders: Array.from(orders.values()),
    items: Array.from(items.values()),
    shipments: Array.from(shipments.values()),
    returns: Array.from(returns.values()),
    ...(Object.keys(rebindShipmentItems).length > 0 ? { rebindShipmentItems } : {}),
    ...(Object.keys(rebindReturnItems).length > 0 ? { rebindReturnItems } : {}),
  };
}

export interface MintRestoredRecordsResult extends RestoreDeletedPayload {
  reboundShipmentItemIds: Record<string, string[]>;
  reboundReturnItemIds: Record<string, string[]>;
}

function remapSurvivingOrMintedFk(
  oldId: string,
  mintedMap: ReadonlyMap<string, string>,
  survivingSet: ReadonlySet<string> | null,
): string {
  if (!oldId) return '';
  const minted = mintedMap.get(oldId);
  if (minted) return minted;
  return survivingSet?.has(oldId) ? oldId : '';
}

function remapRebindItemMap(
  input: Record<string, string[]> | undefined,
  idMap: ReadonlyMap<string, string>,
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [oldId, itemIds] of Object.entries(input ?? {})) {
    const newId = idMap.get(oldId);
    if (newId && itemIds.length > 0) {
      out[newId] = itemIds;
    }
  }
  return out;
}

export function mintRestoredRecordsWithFreshIds(
  payload: RestoreDeletedPayload,
  now = nowIso(),
  currentSnapshot?: DatabaseSnapshot | null,
): MintRestoredRecordsResult {
  const orderIdMap = new Map<string, string>();
  const shipmentIdMap = new Map<string, string>();
  const returnIdMap = new Map<string, string>();

  const survivingOrders = currentSnapshot
    ? new Set(currentSnapshot.orders.map((o) => o.order_id))
    : null;
  const survivingShipments = currentSnapshot
    ? new Set(currentSnapshot.shipments.map((s) => s.shipment_id))
    : null;
  const survivingReturns = currentSnapshot
    ? new Set(currentSnapshot.returns.map((r) => r.return_id))
    : null;

  for (const o of payload.orders) {
    orderIdMap.set(o.order_id, createId('ord'));
  }

  const hasValidParentOrder = (orderId: string): boolean =>
    orderIdMap.has(orderId) || !survivingOrders || survivingOrders.has(orderId);

  const validShipments = payload.shipments.filter((s) => hasValidParentOrder(s.order_id));
  for (const s of validShipments) shipmentIdMap.set(s.shipment_id, createId('shp'));

  const validReturns = payload.returns.filter((r) => hasValidParentOrder(r.order_id));
  for (const r of validReturns) returnIdMap.set(r.return_id, createId('ret'));

  const validItems = payload.items.filter((i) => hasValidParentOrder(i.order_id));

  const orders: OrderRecord[] = payload.orders.map((o) => ({
    ...o,
    order_id: orderIdMap.get(o.order_id) ?? createId('ord'),
    attachments_folder_id: '',
    created_at: now,
    updated_at: now,
  }));

  const shipments: ShipmentRecord[] = validShipments.map((s) => ({
    ...s,
    shipment_id: shipmentIdMap.get(s.shipment_id) ?? createId('shp'),
    order_id: orderIdMap.get(s.order_id) ?? s.order_id,
    updated_at: now,
  }));

  const returns: ReturnRecord[] = validReturns.map((r) => ({
    ...r,
    return_id: returnIdMap.get(r.return_id) ?? createId('ret'),
    order_id: orderIdMap.get(r.order_id) ?? r.order_id,
    updated_at: now,
  }));

  const items: ItemRecord[] = validItems.map((i) => {
    const resolvedShipmentId = remapSurvivingOrMintedFk(i.shipment_id, shipmentIdMap, survivingShipments);
    const resolvedReturnId = remapSurvivingOrMintedFk(i.return_id, returnIdMap, survivingReturns);
    const decision =
      i.return_id && !resolvedReturnId && i.decision === 'return' ? 'undecided' : i.decision;

    return {
      ...i,
      item_id: createId('itm'),
      order_id: orderIdMap.get(i.order_id) ?? i.order_id,
      shipment_id: resolvedShipmentId,
      return_id: resolvedReturnId,
      decision,
      updated_at: now,
    };
  });

  return {
    orders,
    items,
    shipments,
    returns,
    reboundShipmentItemIds: remapRebindItemMap(payload.rebindShipmentItems, shipmentIdMap),
    reboundReturnItemIds: remapRebindItemMap(payload.rebindReturnItems, returnIdMap),
  };
}

function computeTabDiff<T>(
  tab: DataTabName,
  remoteRows: readonly T[],
  mergedRows: readonly T[],
  getId: (row: T) => string,
  toMap: (row: T) => Record<string, SheetCellValue>,
  appends: Partial<Record<DataTabName, Array<Record<string, SheetCellValue>>>>,
  cellUpdates: CellPatchById[],
  deletes: Partial<Record<DataTabName, string[]>>,
): void {
  const remoteById = new Map(remoteRows.map((r) => [getId(r), r]));
  const mergedById = new Map(mergedRows.map((r) => [getId(r), r]));

  const tabAppends: Array<Record<string, SheetCellValue>> = [];
  for (const row of mergedRows) {
    const id = getId(row);
    const rem = remoteById.get(id);
    if (!rem) {
      tabAppends.push(toMap(row));
      continue;
    }

    const remCells = toMap(rem);
    const mergedCells = toMap(row);
    const dirtyCells: Record<string, SheetCellValue> = {};
    let hasNonTimestampChange = false;

    for (const [col, val] of Object.entries(mergedCells)) {
      if (col === 'updated_at' || col === 'created_at') continue;
      if (String(remCells[col] ?? '') !== String(val ?? '')) {
        dirtyCells[col] = val;
        hasNonTimestampChange = true;
      }
    }

    if (hasNonTimestampChange) {
      if ('updated_at' in mergedCells) {
        dirtyCells.updated_at = mergedCells.updated_at;
      }
      cellUpdates.push({ tab, id, cells: dirtyCells });
    }
  }

  if (tabAppends.length > 0) appends[tab] = tabAppends;

  const tabDeletes: string[] = [];
  for (const rem of remoteRows) {
    const id = getId(rem);
    if (!mergedById.has(id)) tabDeletes.push(id);
  }
  if (tabDeletes.length > 0) deletes[tab] = tabDeletes;
}

function computeMetaPatch(
  remote: DatabaseSnapshot,
  merged: DatabaseSnapshot,
  now: string,
): Record<string, string> {
  const metaPatch: Record<string, string> = {};
  if (merged.meta.root_folder_id !== remote.meta.root_folder_id && merged.meta.root_folder_id) {
    metaPatch.root_folder_id = merged.meta.root_folder_id;
  }
  if (
    merged.meta.attachments_folder_id !== remote.meta.attachments_folder_id &&
    merged.meta.attachments_folder_id
  ) {
    metaPatch.attachments_folder_id = merged.meta.attachments_folder_id;
  }
  if (
    merged.meta.images_folder_id !== remote.meta.images_folder_id &&
    merged.meta.images_folder_id
  ) {
    metaPatch.images_folder_id = merged.meta.images_folder_id;
  }
  if (!stringArraysEqual(merged.meta.ignored_unlinked, remote.meta.ignored_unlinked)) {
    metaPatch.ignored_unlinked = JSON.stringify(merged.meta.ignored_unlinked ?? []);
  }
  if (!isEntitiesInitialized(merged)) {
    if (!stringArraysEqual(merged.meta.saved_merchants, remote.meta.saved_merchants)) {
      metaPatch.saved_merchants = JSON.stringify(merged.meta.saved_merchants);
    }
    if (!stringArraysEqual(merged.meta.saved_cards, remote.meta.saved_cards)) {
      metaPatch.saved_cards = JSON.stringify(merged.meta.saved_cards);
    }
    if (!stringArraysEqual(merged.meta.saved_carriers, remote.meta.saved_carriers)) {
      metaPatch.saved_carriers = JSON.stringify(merged.meta.saved_carriers ?? []);
    }
  }
  if (Object.keys(metaPatch).length > 0) {
    metaPatch.updated_at = now;
  }
  return metaPatch;
}

export function buildRemoteWritePlan(
  remote: DatabaseSnapshot,
  merged: DatabaseSnapshot,
  now = nowIso(),
): RemoteWritePlan {
  const appends: Partial<Record<DataTabName, Array<Record<string, SheetCellValue>>>> = {};
  const cellUpdates: CellPatchById[] = [];
  const deletes: Partial<Record<DataTabName, string[]>> = {};

  if (merged.hasEntitiesTab || remote.hasEntitiesTab) {
    computeTabDiff('Entities', remote.entities ?? [], merged.entities ?? [], (e) => e.entity_id, entityRecordToMap, appends, cellUpdates, deletes);
  }
  computeTabDiff('Orders', remote.orders, merged.orders, (o) => o.order_id, orderRecordToMap, appends, cellUpdates, deletes);
  computeTabDiff('Shipments', remote.shipments, merged.shipments, (s) => s.shipment_id, shipmentRecordToMap, appends, cellUpdates, deletes);
  computeTabDiff('Returns', remote.returns, merged.returns, (r) => r.return_id, returnRecordToMap, appends, cellUpdates, deletes);
  computeTabDiff('Items', remote.items, merged.items, (i) => i.item_id, itemRecordToMap, appends, cellUpdates, deletes);
  computeTabDiff('Attachments', remote.attachments, merged.attachments, (a) => a.attachment_id, attachmentRecordToMap, appends, cellUpdates, deletes);

  const metaPatch = computeMetaPatch(remote, merged, now);
  const isEmpty =
    Object.keys(appends).length === 0 &&
    cellUpdates.length === 0 &&
    Object.keys(deletes).length === 0 &&
    Object.keys(metaPatch).length === 0;

  return { appends, cellUpdates, deletes, metaPatch, isEmpty };
}

export function filterConfirmedDriveOps(params: {
  pendingDriveOps: readonly PendingDriveOp[];
  mergedOrdersMap: ReadonlyMap<string, OrderRecord>;
  mergedAttachmentsMap: ReadonlyMap<string, AttachmentRecord>;
  remoteAttachmentsById: ReadonlyMap<string, AttachmentRecord>;
  resurrectedAttachmentIds: ReadonlySet<string>;
  autoReparentedAttachmentIds: ReadonlySet<string>;
}): PendingDriveOp[] {
  const confirmedDriveOps: PendingDriveOp[] = [];
  const seenDriveOpKeys = new Set<string>();

  const pushUnique = (key: string, op: PendingDriveOp) => {
    if (seenDriveOpKeys.has(key)) return;
    seenDriveOpKeys.add(key);
    confirmedDriveOps.push(op);
  };

  for (const op of params.pendingDriveOps) {
    if (op.kind === 'trash_order_folder') {
      if (!params.mergedOrdersMap.has(op.orderId) && op.folderId) {
        pushUnique(`trash:${op.folderId}`, op);
      }
    } else if (op.kind === 'trash_attachment_file') {
      if (!params.mergedAttachmentsMap.has(op.attachmentId) && op.fileId) {
        pushUnique(`trash:${op.fileId}`, op);
      }
    } else if (op.kind === 'rename_order_folder') {
      const mOrder = params.mergedOrdersMap.get(op.orderId);
      if (mOrder?.attachments_folder_id) {
        pushUnique(`rename_order:${op.orderId}`, { ...op, folderId: mOrder.attachments_folder_id });
      }
    } else if (op.kind === 'rename_attachment_file') {
      const mAtt = params.mergedAttachmentsMap.get(op.attachmentId);
      const rAtt = params.remoteAttachmentsById.get(op.attachmentId);
      const shouldRename =
        Boolean(mAtt?.drive_file_id) &&
        (!params.resurrectedAttachmentIds.has(op.attachmentId) ||
          Boolean(rAtt && mAtt!.file_name !== rAtt.file_name));
      if (shouldRename && mAtt) {
        pushUnique(`rename_att:${op.attachmentId}`, { ...op, fileId: mAtt.drive_file_id });
      }
    }
  }

  for (const attachmentId of params.autoReparentedAttachmentIds) {
    const mAtt = params.mergedAttachmentsMap.get(attachmentId);
    if (mAtt?.drive_file_id) {
      pushUnique(`rename_att:${attachmentId}`, {
        kind: 'rename_attachment_file',
        attachmentId,
        fileId: mAtt.drive_file_id,
      });
    }
  }

  return confirmedDriveOps;
}
