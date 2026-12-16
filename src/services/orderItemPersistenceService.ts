import type {
  DatabaseMeta,
  DatabaseSnapshot,
  EntityRecord,
  EntityType,
  ItemRecord,
  OrderRecord,
  OrderStatusOverride,
  ReturnWindowAnchor,
  WorkspaceDescriptor,
} from '../types/domain';
import { buildOrderAttachmentsFolderName } from '../lib/attachmentNaming';
import { clearAttachmentPreviewCache } from '../lib/attachmentPreview';
import { createId, nowIso, todayDateString } from '../lib/id';
import { renameDriveFile, trashDriveFile } from '../lib/google/driveClient';
import {
  entityRecordToMap,
  isEntitiesInitialized,
  itemRecordToMap,
  orderRecordToMap,
  type SheetCellValue,
} from '../lib/google/schema';
import {
  appendRecordsRaw,
  deleteRowsById,
  patchMetaKeysRaw,
  updateCellsByIdRaw,
} from '../lib/google/sheetsClient';
import {
  evictOrderAttachmentFolderCache,
  reconcileIgnoredUnlinkedForCreatedEntities,
  resolveCanonicalMerchantForFolder,
  resolveOrStageEntity,
} from './workspaceCore';
import { buildNewItemRecords, type NewItemInput } from './itemPersistenceService';

export interface NewOrderInput {
  merchant: string;
  merchant_id?: string;
  title?: string;
  order_number: string;
  order_date: string;
  total_amount: number | null;
  card: string;
  payment_card_id?: string;
  return_window_days?: number | null;
  return_window_anchor?: ReturnWindowAnchor;
  return_deadline?: string;
  notes?: string;
  items: NewItemInput[];
}

interface OrderUpdatePatch {
  merchant?: string;
  merchant_id?: string;
  title?: string;
  order_number?: string;
  order_date?: string;
  total_amount?: number | null;
  card?: string;
  payment_card_id?: string;
  status_override?: OrderStatusOverride;
  return_window_days?: number | null;
  return_window_anchor?: ReturnWindowAnchor;
  return_deadline?: string;
  notes?: string;
}

function normalizeReturnWindowDays(days: number | null | undefined): number | null {
  return days && days > 0 ? Math.round(days) : null;
}

function reconcileOrderMeta(
  currentSnapshot: DatabaseSnapshot,
  entitiesReady: boolean,
  order: Pick<OrderRecord, 'merchant' | 'card'>,
  createdEntities: readonly EntityRecord[],
  now: string,
): { nextMeta: DatabaseMeta; metaPatch: Record<string, string> } {
  if (entitiesReady) {
    const res = reconcileIgnoredUnlinkedForCreatedEntities(
      currentSnapshot,
      true,
      createdEntities,
      now,
    );
    return { nextMeta: res.nextMeta ?? currentSnapshot.meta, metaPatch: res.metaPatch };
  }

  const metaPatch: Record<string, string> = {};
  let nextMeta = currentSnapshot.meta;
  const merchants = new Set(currentSnapshot.meta.saved_merchants);
  if (order.merchant) merchants.add(order.merchant);
  const cards = new Set(currentSnapshot.meta.saved_cards);
  if (order.card) cards.add(order.card);

  const merchantsChanged = merchants.size !== currentSnapshot.meta.saved_merchants.length;
  const cardsChanged = cards.size !== currentSnapshot.meta.saved_cards.length;
  if (merchantsChanged || cardsChanged) {
    const nextMerchants = Array.from(merchants);
    const nextCards = Array.from(cards);
    nextMeta = {
      ...currentSnapshot.meta,
      saved_merchants: nextMerchants,
      saved_cards: nextCards,
      updated_at: now,
    };
    if (merchantsChanged) metaPatch.saved_merchants = JSON.stringify(nextMerchants);
    if (cardsChanged) metaPatch.saved_cards = JSON.stringify(nextCards);
    metaPatch.updated_at = now;
  }
  return { nextMeta, metaPatch };
}

export async function persistNewOrder(
  workspace: WorkspaceDescriptor,
  currentSnapshot: DatabaseSnapshot,
  input: NewOrderInput,
): Promise<{
  order: OrderRecord;
  items: ItemRecord[];
  nextMeta: DatabaseMeta;
  createdEntities: EntityRecord[];
}> {
  const now = nowIso();
  const orderId = createId('ord');
  const entitiesReady = isEntitiesInitialized(currentSnapshot);
  const entityPool: EntityRecord[] = [...(currentSnapshot.entities ?? [])];
  const createdEntities: EntityRecord[] = [];

  let merchantName = input.merchant.trim();
  let merchantId = (input.merchant_id ?? '').trim();
  let cardName = input.card.trim();
  let paymentCardId = (input.payment_card_id ?? '').trim();

  if (entitiesReady) {
    const resolvedMerchant = resolveOrStageEntity(
      entityPool,
      'merchant',
      merchantName,
      merchantId,
      now,
      true,
    );
    merchantName = resolvedMerchant.name;
    merchantId = resolvedMerchant.entity_id;
    if (resolvedMerchant.created) createdEntities.push(resolvedMerchant.created);

    const resolvedCard = resolveOrStageEntity(
      entityPool,
      'payment_card',
      cardName,
      paymentCardId,
      now,
      true,
    );
    cardName = resolvedCard.name;
    paymentCardId = resolvedCard.entity_id;
    if (resolvedCard.created) createdEntities.push(resolvedCard.created);
  }

  const order: OrderRecord = {
    order_id: orderId,
    merchant: merchantName,
    merchant_id: merchantId,
    merchant_raw: merchantName,
    title: (input.title ?? '').trim(),
    order_number: input.order_number.trim(),
    order_date: input.order_date.trim() || todayDateString(),
    total_amount: input.total_amount,
    card: cardName,
    payment_card_id: paymentCardId,
    card_raw: cardName,
    status_override: '',
    return_window_days: normalizeReturnWindowDays(input.return_window_days),
    return_window_anchor: input.return_window_anchor ?? '',
    return_deadline: (input.return_deadline ?? '').trim(),
    attachments_folder_id: '',
    notes: (input.notes ?? '').trim(),
    created_at: now,
    updated_at: now,
  };

  const items = buildNewItemRecords(orderId, input.items, now);
  const { nextMeta, metaPatch } = reconcileOrderMeta(
    currentSnapshot,
    entitiesReady,
    order,
    createdEntities,
    now,
  );

  if (workspace.mode === 'google') {
    if (createdEntities.length > 0) {
      await appendRecordsRaw(workspace.id, 'Entities', createdEntities.map(entityRecordToMap));
    }
    await appendRecordsRaw(workspace.id, 'Orders', [orderRecordToMap(order)]);
    if (items.length > 0) {
      await appendRecordsRaw(workspace.id, 'Items', items.map(itemRecordToMap));
    }
    if (Object.keys(metaPatch).length > 0) {
      await patchMetaKeysRaw(workspace.id, metaPatch);
    }
  }

  return { order, items, nextMeta, createdEntities };
}

function resolvePatchedOrderEntityField(params: {
  entityType: EntityType;
  existingText: string;
  existingId: string | undefined;
  existingRaw: string | undefined;
  patchText: string | undefined;
  patchId: string | undefined;
  entitiesReady: boolean;
  entityPool: EntityRecord[];
  createdEntities: EntityRecord[];
  orderPatchCells: Record<string, SheetCellValue>;
  textColumn: 'merchant' | 'card';
  idColumn: 'merchant_id' | 'payment_card_id';
  now: string;
}): { text: string; entityId: string; rawText: string | undefined } {
  const {
    entityType,
    existingText,
    existingId,
    existingRaw,
    patchText,
    patchId,
    entitiesReady,
    entityPool,
    createdEntities,
    orderPatchCells,
    textColumn,
    idColumn,
    now,
  } = params;

  let nextText = existingText;
  let nextId = existingId ?? '';
  let nextRaw = existingRaw;

  if (patchText === undefined && patchId === undefined) {
    return { text: nextText, entityId: nextId, rawText: nextRaw };
  }

  const trimmedText = patchText !== undefined ? patchText.trim() : existingText;
  if (!entitiesReady) {
    nextText = trimmedText;
    nextId = (patchId ?? existingId ?? '').trim();
    nextRaw = trimmedText;
    orderPatchCells[textColumn] = nextText;
    return { text: nextText, entityId: nextId, rawText: nextRaw };
  }

  if (patchId !== undefined && patchId.trim()) {
    const resolved = resolveOrStageEntity(entityPool, entityType, trimmedText, patchId, now, true);
    nextText = resolved.name;
    nextId = resolved.entity_id;
    nextRaw = resolved.name;
    if (resolved.created) createdEntities.push(resolved.created);
  } else if (patchText !== undefined) {
    if (!trimmedText) {
      nextText = '';
      nextId = '';
      nextRaw = '';
    } else {
      const resolved = resolveOrStageEntity(
        entityPool,
        entityType,
        trimmedText,
        undefined,
        now,
        true,
      );
      nextText = resolved.name;
      nextId = resolved.entity_id;
      nextRaw = resolved.name;
      if (resolved.created) createdEntities.push(resolved.created);
    }
  } else if (patchId === '') {
    nextId = '';
  }

  orderPatchCells[idColumn] = nextId;
  orderPatchCells[textColumn] = nextText;
  return { text: nextText, entityId: nextId, rawText: nextRaw };
}

function applyScalarOrderPatch(
  existing: OrderRecord,
  patch: OrderUpdatePatch,
  orderPatchCells: Record<string, SheetCellValue>,
): Pick<
  OrderRecord,
  | 'title'
  | 'order_number'
  | 'order_date'
  | 'total_amount'
  | 'status_override'
  | 'return_window_days'
  | 'return_window_anchor'
  | 'return_deadline'
  | 'notes'
> {
  const title = patch.title !== undefined ? patch.title.trim() : existing.title;
  const order_number =
    patch.order_number !== undefined ? patch.order_number.trim() : existing.order_number;
  const order_date = patch.order_date !== undefined ? patch.order_date.trim() : existing.order_date;
  const total_amount =
    patch.total_amount !== undefined ? patch.total_amount : existing.total_amount;
  const status_override =
    patch.status_override !== undefined ? patch.status_override : existing.status_override;
  const return_window_days =
    patch.return_window_days !== undefined
      ? normalizeReturnWindowDays(patch.return_window_days)
      : existing.return_window_days;
  const return_window_anchor =
    patch.return_window_anchor !== undefined
      ? patch.return_window_anchor
      : existing.return_window_anchor;
  const return_deadline =
    patch.return_deadline !== undefined ? patch.return_deadline.trim() : existing.return_deadline;
  const notes = patch.notes !== undefined ? patch.notes.trim() : existing.notes;

  if (patch.title !== undefined) orderPatchCells.title = title;
  if (patch.order_number !== undefined) orderPatchCells.order_number = order_number;
  if (patch.order_date !== undefined) orderPatchCells.order_date = order_date;
  if (patch.total_amount !== undefined) {
    orderPatchCells.total_amount = total_amount === null ? '' : total_amount;
  }
  if (patch.status_override !== undefined) orderPatchCells.status_override = status_override;
  if (patch.return_window_days !== undefined) {
    orderPatchCells.return_window_days = return_window_days === null ? '' : return_window_days;
  }
  if (patch.return_window_anchor !== undefined) {
    orderPatchCells.return_window_anchor = return_window_anchor;
  }
  if (patch.return_deadline !== undefined) orderPatchCells.return_deadline = return_deadline;
  if (patch.notes !== undefined) orderPatchCells.notes = notes;

  return {
    title,
    order_number,
    order_date,
    total_amount,
    status_override,
    return_window_days,
    return_window_anchor,
    return_deadline,
    notes,
  };
}

async function syncSingleOrderDriveFolderOnUpdate(
  existing: OrderRecord,
  order: OrderRecord,
  prevEntities: readonly EntityRecord[] | undefined,
  createdEntities: readonly EntityRecord[],
): Promise<void> {
  if (!order.attachments_folder_id) return;
  const oldMerchant = resolveCanonicalMerchantForFolder(existing, prevEntities);
  const nextEntitiesPool =
    createdEntities.length > 0 ? [...(prevEntities ?? []), ...createdEntities] : prevEntities;
  const newMerchant = resolveCanonicalMerchantForFolder(order, nextEntitiesPool);
  const oldFolderName = buildOrderAttachmentsFolderName(existing, oldMerchant);
  const newFolderName = buildOrderAttachmentsFolderName(order, newMerchant);
  if (newFolderName === oldFolderName) return;
  try {
    await renameDriveFile(order.attachments_folder_id, newFolderName);
  } catch {
    // Best-effort: collaborators under drive.file may lack rename permission on owner-created folders
  }
}

export async function persistUpdateOrder(
  workspace: WorkspaceDescriptor,
  currentSnapshot: DatabaseSnapshot,
  existing: OrderRecord,
  patch: OrderUpdatePatch,
): Promise<{
  order: OrderRecord;
  nextMeta: DatabaseMeta;
  createdEntities: EntityRecord[];
}> {
  const now = nowIso();
  const entitiesReady = isEntitiesInitialized(currentSnapshot);
  const entityPool: EntityRecord[] = [...(currentSnapshot.entities ?? [])];
  const createdEntities: EntityRecord[] = [];
  const orderPatchCells: Record<string, SheetCellValue> = { updated_at: now };

  const merchantRes = resolvePatchedOrderEntityField({
    entityType: 'merchant',
    existingText: existing.merchant,
    existingId: existing.merchant_id,
    existingRaw: existing.merchant_raw,
    patchText: patch.merchant,
    patchId: patch.merchant_id,
    entitiesReady,
    entityPool,
    createdEntities,
    orderPatchCells,
    textColumn: 'merchant',
    idColumn: 'merchant_id',
    now,
  });

  const cardRes = resolvePatchedOrderEntityField({
    entityType: 'payment_card',
    existingText: existing.card,
    existingId: existing.payment_card_id,
    existingRaw: existing.card_raw,
    patchText: patch.card,
    patchId: patch.payment_card_id,
    entitiesReady,
    entityPool,
    createdEntities,
    orderPatchCells,
    textColumn: 'card',
    idColumn: 'payment_card_id',
    now,
  });

  const scalarFields = applyScalarOrderPatch(existing, patch, orderPatchCells);

  const order: OrderRecord = {
    ...existing,
    merchant: merchantRes.text,
    merchant_id: merchantRes.entityId,
    merchant_raw: merchantRes.rawText,
    card: cardRes.text,
    payment_card_id: cardRes.entityId,
    card_raw: cardRes.rawText,
    ...scalarFields,
    updated_at: now,
  };

  const { nextMeta, metaPatch } = reconcileOrderMeta(
    currentSnapshot,
    entitiesReady,
    order,
    createdEntities,
    now,
  );

  if (workspace.mode === 'google') {
    if (createdEntities.length > 0) {
      await appendRecordsRaw(workspace.id, 'Entities', createdEntities.map(entityRecordToMap));
    }
    await updateCellsByIdRaw(workspace.id, [
      { tab: 'Orders', id: order.order_id, cells: orderPatchCells },
    ]);
    if (Object.keys(metaPatch).length > 0) {
      await patchMetaKeysRaw(workspace.id, metaPatch);
    }
    await syncSingleOrderDriveFolderOnUpdate(
      existing,
      order,
      currentSnapshot.entities,
      createdEntities,
    );
  }

  return { order, nextMeta, createdEntities };
}

export async function persistDeleteOrderCascade(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  orderId: string,
): Promise<void> {
  const targetOrder = snapshot.orders.find((o) => o.order_id === orderId);
  const orderAttachments = snapshot.attachments.filter((a) => a.order_id === orderId);

  for (const att of orderAttachments) {
    clearAttachmentPreviewCache(att.drive_file_id);
  }
  const cachedFolderId = evictOrderAttachmentFolderCache(
    workspace.id,
    orderId,
    targetOrder?.attachments_folder_id,
  );

  if (workspace.mode !== 'google') return;

  const itemIds = snapshot.items.filter((i) => i.order_id === orderId).map((i) => i.item_id);
  const shipmentIds = snapshot.shipments
    .filter((s) => s.order_id === orderId)
    .map((s) => s.shipment_id);
  const returnIds = snapshot.returns.filter((r) => r.order_id === orderId).map((r) => r.return_id);
  const attIds = orderAttachments.map((a) => a.attachment_id);

  await Promise.all([
    deleteRowsById(workspace.id, 'Items', itemIds),
    deleteRowsById(workspace.id, 'Shipments', shipmentIds),
    deleteRowsById(workspace.id, 'Returns', returnIds),
    deleteRowsById(workspace.id, 'Attachments', attIds),
    deleteRowsById(workspace.id, 'Orders', [orderId]),
  ]);

  const folderToTrash = targetOrder?.attachments_folder_id || cachedFolderId || '';
  let folderTrashed = false;
  if (folderToTrash) {
    try {
      await trashDriveFile(folderToTrash);
      folderTrashed = true;
    } catch {
      folderTrashed = false;
    }
  }
  if (!folderTrashed && orderAttachments.length > 0) {
    await Promise.all(
      orderAttachments.map(async (att) => {
        if (!att.drive_file_id || att.drive_file_id.startsWith('mem_')) return;
        try {
          await trashDriveFile(att.drive_file_id);
        } catch {
          // Best-effort
        }
      }),
    );
  }
}
