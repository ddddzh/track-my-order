import type {
  DatabaseMeta,
  ItemDecision,
  ItemRecord,
  OrderRecord,
  WorkspaceDescriptor,
} from '../types/domain';
import { createId, nowIso } from '../lib/id';
import { compressImageToDataUrl, compressImageToFile } from '../lib/itemImage';
import { uploadFileToFolder } from '../lib/google/driveClient';
import { itemRecordToMap, type SheetCellValue } from '../lib/google/schema';
import {
  appendRecordsRaw,
  deleteRowsById,
  updateCellsByIdRaw,
  type CellPatchById,
} from '../lib/google/sheetsClient';
import {
  ensureAttachmentsRootFolder,
  ensureImagesRootFolder,
  ensureOrderAttachmentsFolder,
} from './workspaceCore';

export interface NewItemInput {
  category?: string;
  name: string;
  variant?: string;
  sku?: string;
  size?: string;
  quantity?: number;
  unit_price?: number | null;
  image_url?: string;
  notes?: string;
}

type ItemUpdatePatch = Partial<
  Pick<
    ItemRecord,
    | 'category'
    | 'name'
    | 'variant'
    | 'sku'
    | 'size'
    | 'quantity'
    | 'unit_price'
    | 'image_url'
    | 'decision'
    | 'notes'
  >
>;

function normalizeUnitPrice(price: number | null | undefined): number | null {
  return price !== undefined && price !== null && Number.isFinite(price) ? price : null;
}

export function buildNewItemRecords(
  orderId: string,
  items: readonly NewItemInput[],
  now: string,
): ItemRecord[] {
  return items
    .filter((it) => it.name.trim())
    .map((it) => ({
      item_id: createId('itm'),
      order_id: orderId,
      category: (it.category ?? '').trim(),
      name: it.name.trim(),
      variant: (it.variant ?? '').trim(),
      sku: (it.sku ?? '').trim(),
      size: (it.size ?? '').trim(),
      quantity: Math.max(1, Math.round(it.quantity ?? 1)),
      unit_price: normalizeUnitPrice(it.unit_price),
      image_url: (it.image_url ?? '').trim(),
      shipment_id: '',
      decision: 'undecided',
      return_id: '',
      notes: (it.notes ?? '').trim(),
      updated_at: now,
    }));
}

export async function persistAddItemsToOrder(
  workspace: WorkspaceDescriptor,
  orderId: string,
  newItems: NewItemInput[],
): Promise<ItemRecord[]> {
  const records = buildNewItemRecords(orderId, newItems, nowIso());
  if (workspace.mode === 'google' && records.length > 0) {
    await appendRecordsRaw(workspace.id, 'Items', records.map(itemRecordToMap));
  }
  return records;
}

function buildUpdatedItemAndCells(
  existing: ItemRecord,
  patch: ItemUpdatePatch,
  now: string,
): { updatedMain: ItemRecord; mainCells: Record<string, SheetCellValue> } {
  const nextImageUrl =
    patch.image_url !== undefined ? patch.image_url.trim() : existing.image_url;
  const updatedMain: ItemRecord = {
    ...existing,
    category: patch.category !== undefined ? patch.category.trim() : existing.category,
    name: patch.name !== undefined ? patch.name.trim() : existing.name,
    variant: patch.variant !== undefined ? patch.variant.trim() : existing.variant,
    sku: patch.sku !== undefined ? patch.sku.trim() : existing.sku,
    size: patch.size !== undefined ? patch.size.trim() : existing.size,
    quantity:
      patch.quantity !== undefined ? Math.max(1, Math.round(patch.quantity)) : existing.quantity,
    unit_price: patch.unit_price !== undefined ? patch.unit_price : existing.unit_price,
    image_url: nextImageUrl,
    decision: patch.decision !== undefined ? patch.decision : existing.decision,
    return_id:
      patch.decision !== undefined && patch.decision !== 'return' ? '' : existing.return_id,
    notes: patch.notes !== undefined ? patch.notes.trim() : existing.notes,
    updated_at: now,
  };

  const mainCells: Record<string, SheetCellValue> = { updated_at: now };
  const textKeys = ['category', 'name', 'variant', 'sku', 'size', 'image_url', 'notes'] as const;
  for (const key of textKeys) {
    if (patch[key] !== undefined) mainCells[key] = updatedMain[key];
  }
  if (patch.quantity !== undefined) mainCells.quantity = updatedMain.quantity;
  if (patch.unit_price !== undefined) {
    mainCells.unit_price = updatedMain.unit_price === null ? '' : updatedMain.unit_price;
  }
  if (patch.decision !== undefined) {
    mainCells.decision = updatedMain.decision;
    if (patch.decision !== 'return') mainCells.return_id = '';
  }

  return { updatedMain, mainCells };
}

export async function persistUpdateItem(
  workspace: WorkspaceDescriptor,
  existing: ItemRecord,
  patch: ItemUpdatePatch,
  siblingItemsToSyncImage: ItemRecord[] = [],
): Promise<ItemRecord[]> {
  const now = nowIso();
  const { updatedMain, mainCells } = buildUpdatedItemAndCells(existing, patch, now);
  const allUpdated: ItemRecord[] = [updatedMain];
  const cellUpdates: CellPatchById[] = [
    { tab: 'Items', id: updatedMain.item_id, cells: mainCells },
  ];

  if (patch.image_url !== undefined && siblingItemsToSyncImage.length > 0) {
    for (const sib of siblingItemsToSyncImage) {
      if (sib.item_id === existing.item_id) continue;
      allUpdated.push({ ...sib, image_url: updatedMain.image_url, updated_at: now });
      cellUpdates.push({
        tab: 'Items',
        id: sib.item_id,
        cells: { image_url: updatedMain.image_url, updated_at: now },
      });
    }
  }

  if (workspace.mode === 'google') {
    await updateCellsByIdRaw(workspace.id, cellUpdates);
  }
  return allUpdated;
}

function buildItemImageFileName(compressedFileName: string, merchant?: string): string {
  const safeMerchant = merchant
    ? merchant.replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 20)
    : '';
  const prefix = safeMerchant ? `${safeMerchant}_` : '';
  const dotIdx = compressedFileName.lastIndexOf('.');
  const ext = dotIdx >= 0 ? compressedFileName.slice(dotIdx + 1) || 'jpg' : 'jpg';
  return `${prefix}item_${Date.now().toString(36)}.${ext}`;
}

/**
 * Uploads a product thumbnail image once:
 * - In non-Google mode: compresses into a lightweight JPEG data URL for instant offline preview.
 * - In Google mode: compresses the image (<=400px, quality 0.70), uploads into `<root>/images/`
 *   (lazily creating `images/` if needed, or falling back to `attachments/` if unavailable),
 *   and returns `drive:<fileId>` so multiple sizes of the same product share one Drive file.
 */
export async function persistUploadItemImage(
  workspace: WorkspaceDescriptor,
  meta: DatabaseMeta,
  file: File,
  order?: OrderRecord,
): Promise<{
  imageUrl: string;
  updatedOrder?: OrderRecord;
  updatedMeta?: DatabaseMeta;
}> {
  if (workspace.mode !== 'google') {
    const dataUrl = await compressImageToDataUrl(file);
    return { imageUrl: dataUrl };
  }

  const now = nowIso();
  const compressedFile = await compressImageToFile(file, { maxDim: 400, quality: 0.7 });
  const fileName = buildItemImageFileName(compressedFile.name, order?.merchant);

  const imagesRes = await ensureImagesRootFolder(workspace, meta, now);
  if (imagesRes.imagesFolderId) {
    const uploaded = await uploadFileToFolder(imagesRes.imagesFolderId, compressedFile, fileName);
    return {
      imageUrl: `drive:${uploaded.id}`,
      updatedMeta: imagesRes.updatedMeta,
    };
  }

  let targetFolderId = '';
  let updatedOrder: OrderRecord | undefined;
  let updatedMeta = imagesRes.updatedMeta;

  if (order) {
    const resolvedFolder = await ensureOrderAttachmentsFolder(workspace, meta, order);
    targetFolderId = resolvedFolder.folderId;
    updatedOrder = resolvedFolder.updatedOrder;
    updatedMeta = resolvedFolder.updatedMeta ?? updatedMeta;
  } else {
    const rootRes = await ensureAttachmentsRootFolder(workspace, meta, now);
    targetFolderId = rootRes.attachmentsRootId;
    updatedMeta = rootRes.updatedMeta ?? updatedMeta;
  }

  const uploaded = await uploadFileToFolder(targetFolderId, compressedFile, fileName);
  return {
    imageUrl: `drive:${uploaded.id}`,
    updatedOrder,
    updatedMeta,
  };
}

export async function persistDeleteItems(
  workspace: WorkspaceDescriptor,
  itemIds: string[],
): Promise<void> {
  if (workspace.mode === 'google' && itemIds.length > 0) {
    await deleteRowsById(workspace.id, 'Items', itemIds);
  }
}

export async function persistItemDecisions(
  workspace: WorkspaceDescriptor,
  itemsToUpdate: ItemRecord[],
  decision: ItemDecision,
): Promise<ItemRecord[]> {
  const now = nowIso();
  const updated = itemsToUpdate.map((item) => ({
    ...item,
    decision,
    return_id: decision === 'return' ? item.return_id : '',
    updated_at: now,
  }));

  if (workspace.mode === 'google' && updated.length > 0) {
    await updateCellsByIdRaw(
      workspace.id,
      updated.map((item) => ({
        tab: 'Items',
        id: item.item_id,
        cells: {
          decision: item.decision,
          return_id: item.return_id,
          updated_at: now,
        },
      })),
    );
  }
  return updated;
}
