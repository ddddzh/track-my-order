import type {
  DatabaseMeta,
  DatabaseSnapshot,
  EntityRecord,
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
  itemRecordToMap,
  orderRecordToMap,
  type SheetCellValue,
} from '../lib/google/schema';
import {
  appendRecordsRaw,
  deleteRowsById,
  updateCellsByIdRaw,
} from '../lib/google/sheetsClient';
import {
  evictOrderAttachmentFolderCache,
  resolveCanonicalMerchantForFolder,
  resolveLinkedPaymentCard,
  resolveOrCreateNamedEntity,
} from './workspaceCore';
import { buildNewItemRecords, type NewItemInput } from './itemPersistenceService';

export interface NewOrderInput {
  merchant: string;
  merchant_id?: string;
  title?: string;
  order_number: string;
  order_date: string;
  total_amount: number | null;
  card?: string;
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

/**
 * Derives the per-merchant default return policy when a brand-new (first-time) merchant
 * is created from an order submission:
 * - Positive `days` -> `{ days, anchor: anchor || 'delivery' }`
 * - Explicit `0` or `null` without a one-off `return_deadline` -> `{ days: 0, anchor: '' }` (No Returns)
 * - Unspecified (`undefined`) or one-off fixed `return_deadline` -> `{ days: null, anchor: '' }`
 */
function deriveFirstTimeMerchantPolicy(
  days: number | null | undefined,
  anchor: ReturnWindowAnchor | undefined,
  deadline: string | undefined,
): { days: number | null; anchor: ReturnWindowAnchor } {
  if (days === undefined && anchor === undefined) {
    return { days: null, anchor: '' };
  }
  if (typeof days === 'number' && Number.isFinite(days) && days > 0) {
    const validAnchor: ReturnWindowAnchor =
      anchor === 'order' || anchor === 'shipment' || anchor === 'delivery' ? anchor : 'delivery';
    return { days: Math.round(days), anchor: validAnchor };
  }
  if ((days === 0 || days === null) && !(deadline ?? '').trim()) {
    return { days: 0, anchor: '' };
  }
  return { days: null, anchor: '' };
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
  const entityPool: EntityRecord[] = [...(currentSnapshot.entities ?? [])];
  const createdEntities: EntityRecord[] = [];

  const firstTimePolicy = deriveFirstTimeMerchantPolicy(
    input.return_window_days,
    input.return_window_anchor,
    input.return_deadline,
  );
  const resolvedMerchant = resolveOrCreateNamedEntity(
    entityPool,
    'merchant',
    input.merchant,
    input.merchant_id,
    now,
    firstTimePolicy,
  );
  if (resolvedMerchant.created) {
    createdEntities.push(resolvedMerchant.created);
  }

  const resolvedCard = resolveLinkedPaymentCard(entityPool, input.payment_card_id);

  const order: OrderRecord = {
    order_id: orderId,
    merchant: resolvedMerchant.name,
    merchant_id: resolvedMerchant.entity_id,
    title: (input.title ?? '').trim(),
    order_number: input.order_number.trim(),
    order_date: input.order_date.trim() || todayDateString(),
    total_amount: input.total_amount,
    card: resolvedCard.name,
    payment_card_id: resolvedCard.entity_id,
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

  if (workspace.mode === 'google') {
    if (createdEntities.length > 0) {
      await appendRecordsRaw(workspace.id, 'Entities', createdEntities.map(entityRecordToMap));
    }
    await appendRecordsRaw(workspace.id, 'Orders', [orderRecordToMap(order)]);
    if (items.length > 0) {
      await appendRecordsRaw(workspace.id, 'Items', items.map(itemRecordToMap));
    }
  }

  return { order, items, nextMeta: currentSnapshot.meta, createdEntities };
}

function resolvePatchedMerchantField(params: {
  existingMerchant: string;
  existingMerchantId: string | undefined;
  patchMerchant: string | undefined;
  patchMerchantId: string | undefined;
  firstTimePolicy: { days: number | null; anchor: ReturnWindowAnchor };
  entityPool: EntityRecord[];
  createdEntities: EntityRecord[];
  orderPatchCells: Record<string, SheetCellValue>;
  now: string;
}): { merchant: string; merchantId: string } {
  const {
    existingMerchant,
    existingMerchantId,
    patchMerchant,
    patchMerchantId,
    firstTimePolicy,
    entityPool,
    createdEntities,
    orderPatchCells,
    now,
  } = params;

  if (patchMerchant === undefined && patchMerchantId === undefined) {
    return { merchant: existingMerchant, merchantId: existingMerchantId ?? '' };
  }

  const trimmedText = patchMerchant !== undefined ? patchMerchant.trim() : existingMerchant;
  let nextMerchant = existingMerchant;
  let nextMerchantId = existingMerchantId ?? '';

  if (patchMerchantId !== undefined && patchMerchantId.trim()) {
    const resolved = resolveOrCreateNamedEntity(
      entityPool,
      'merchant',
      trimmedText,
      patchMerchantId,
      now,
      firstTimePolicy,
    );
    nextMerchant = resolved.name;
    nextMerchantId = resolved.entity_id;
    if (resolved.created) createdEntities.push(resolved.created);
  } else if (patchMerchant !== undefined) {
    if (!trimmedText) {
      nextMerchant = '';
      nextMerchantId = '';
    } else {
      const resolved = resolveOrCreateNamedEntity(
        entityPool,
        'merchant',
        trimmedText,
        undefined,
        now,
        firstTimePolicy,
      );
      nextMerchant = resolved.name;
      nextMerchantId = resolved.entity_id;
      if (resolved.created) createdEntities.push(resolved.created);
    }
  } else if (patchMerchantId === '') {
    nextMerchant = '';
    nextMerchantId = '';
  }

  orderPatchCells.merchant_id = nextMerchantId;
  orderPatchCells.merchant = nextMerchant;
  return { merchant: nextMerchant, merchantId: nextMerchantId };
}

function resolvePatchedPaymentCardField(params: {
  existingCard: string;
  existingCardId: string | undefined;
  patchCardId: string | undefined;
  entityPool: readonly EntityRecord[];
  orderPatchCells: Record<string, SheetCellValue>;
}): { card: string; paymentCardId: string } {
  const { existingCard, existingCardId, patchCardId, entityPool, orderPatchCells } = params;
  // N3: Untouched payment_card_id passes through unchanged (including dangling IDs).
  if (patchCardId === undefined) {
    return { card: existingCard, paymentCardId: existingCardId ?? '' };
  }
  const resolved = resolveLinkedPaymentCard(entityPool, patchCardId);
  orderPatchCells.payment_card_id = resolved.entity_id;
  orderPatchCells.card = resolved.name;
  return { card: resolved.name, paymentCardId: resolved.entity_id };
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

export async function syncSingleOrderDriveFolderOnUpdate(
  existing: OrderRecord,
  order: OrderRecord,
  prevEntities: readonly EntityRecord[] | undefined,
  nextEntities: readonly EntityRecord[] | undefined,
): Promise<void> {
  if (!order.attachments_folder_id) return;
  const oldMerchant = resolveCanonicalMerchantForFolder(existing, prevEntities);
  const newMerchant = resolveCanonicalMerchantForFolder(order, nextEntities);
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
  const entityPool: EntityRecord[] = [...(currentSnapshot.entities ?? [])];
  const createdEntities: EntityRecord[] = [];
  const orderPatchCells: Record<string, SheetCellValue> = { updated_at: now };

  const scalarFields = applyScalarOrderPatch(existing, patch, orderPatchCells);
  const firstTimePolicy = deriveFirstTimeMerchantPolicy(
    scalarFields.return_window_days,
    scalarFields.return_window_anchor,
    scalarFields.return_deadline,
  );

  const merchantRes = resolvePatchedMerchantField({
    existingMerchant: existing.merchant,
    existingMerchantId: existing.merchant_id,
    patchMerchant: patch.merchant,
    patchMerchantId: patch.merchant_id,
    firstTimePolicy,
    entityPool,
    createdEntities,
    orderPatchCells,
    now,
  });

  const cardRes = resolvePatchedPaymentCardField({
    existingCard: existing.card,
    existingCardId: existing.payment_card_id,
    patchCardId: patch.payment_card_id,
    entityPool,
    orderPatchCells,
  });

  const order: OrderRecord = {
    ...existing,
    merchant: merchantRes.merchant,
    merchant_id: merchantRes.merchantId,
    card: cardRes.card,
    payment_card_id: cardRes.paymentCardId,
    ...scalarFields,
    updated_at: now,
  };

  if (workspace.mode === 'google') {
    if (createdEntities.length > 0) {
      await appendRecordsRaw(workspace.id, 'Entities', createdEntities.map(entityRecordToMap));
    }
    await updateCellsByIdRaw(workspace.id, [
      { tab: 'Orders', id: order.order_id, cells: orderPatchCells },
    ]);
    await syncSingleOrderDriveFolderOnUpdate(existing, order, currentSnapshot.entities, entityPool);
  }

  return { order, nextMeta: currentSnapshot.meta, createdEntities };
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

  // Delete in referential child-before-parent order (`Attachments` -> `Items` -> `Shipments` -> `Returns` -> `Orders`)
  await deleteRowsById(workspace.id, 'Attachments', attIds);
  await deleteRowsById(workspace.id, 'Items', itemIds);
  await deleteRowsById(workspace.id, 'Shipments', shipmentIds);
  await deleteRowsById(workspace.id, 'Returns', returnIds);
  await deleteRowsById(workspace.id, 'Orders', [orderId]);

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
