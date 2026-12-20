import type {
  AttachmentCategory,
  AttachmentRecord,
  AttachmentTargetType,
  DatabaseMeta,
  DatabaseSnapshot,
  OrderRecord,
  WorkspaceDescriptor,
} from '../types/domain';
import { compressAttachmentFile } from '../lib/attachmentCompression';
import { buildAttachmentFileName } from '../lib/attachmentNaming';
import {
  clearAttachmentPreviewCache,
  setLocalAttachmentPreviewUrl,
} from '../lib/attachmentPreview';
import { createId, nowIso } from '../lib/id';
import {
  DriveApiError,
  getDrivePreviewUrl,
  renameDriveFile,
  trashDriveFile,
  tryGetDriveFileMetadata,
  uploadFileToFolder,
  type DriveFileMeta,
} from '../lib/google/driveClient';
import {
  isMissingDriveScopeError,
  isOfflineOrAuthDeferrableError,
} from '../lib/google/networkError';
import { attachmentRecordToMap, type SheetCellValue } from '../lib/google/schema';
import {
  appendRecordsRaw,
  deleteRowsById,
  updateCellsByIdRaw,
} from '../lib/google/sheetsClient';
import {
  ensureAttachmentsRootFolder,
  ensureOrderAttachmentsFolder,
  isOrderAttachmentFolderVerified,
  markOrderAttachmentFolderVerified,
} from './workspaceCore';

export interface UploadAttachmentItemInput {
  /** Optional client-side draft ID for idempotent partial-failure pruning on retry. */
  clientDraftId?: string;
  file: File;
  /** Optional already-compressed file (from UI pre-compression) to avoid double Canvas encoding. */
  precompressedFile?: File;
  targetType: AttachmentTargetType;
  targetId: string;
  category: AttachmentCategory;
  notes?: string;
  dateStr?: string;
}

interface BatchAttachmentUploadResult {
  uploaded: AttachmentRecord[];
  uploadedDraftIds: string[];
  queuedCount?: number;
  failed: Array<{
    fileName: string;
    reason: string;
    clientDraftId?: string;
    deferrable?: boolean;
  }>;
  updatedOrder?: OrderRecord;
  updatedMeta?: DatabaseMeta;
}

interface UploadOrderAttachmentsOptions {
  uploadedBy: string;
  overrideAttachmentsRootId?: string;
  snapshot?: DatabaseSnapshot;
}

interface UploadFolderCursor {
  orderFolderId: string;
  uploadTargetFolderId: string;
  folderConfirmedTrashed: boolean;
  updatedOrder?: OrderRecord;
  updatedMeta?: DatabaseMeta;
  activeOrder: OrderRecord;
  activeMeta: DatabaseMeta;
}

function resolveTargetSequenceNumber(
  targetType: AttachmentTargetType,
  targetId: string,
  orderId: string,
  snapshot?: DatabaseSnapshot,
): number | undefined {
  if (!snapshot || !targetId) return undefined;
  if (targetType === 'shipment') {
    const orderShipments = snapshot.shipments.filter((s) => s.order_id === orderId);
    const idx = orderShipments.findIndex((s) => s.shipment_id === targetId);
    return idx >= 0 ? idx + 1 : undefined;
  }
  if (targetType === 'return') {
    const orderReturns = snapshot.returns.filter((r) => r.order_id === orderId);
    const idx = orderReturns.findIndex((r) => r.return_id === targetId);
    return idx >= 0 ? idx + 1 : undefined;
  }
  if (targetType === 'item') {
    const orderItems = snapshot.items.filter((i) => i.order_id === orderId);
    const idx = orderItems.findIndex((i) => i.item_id === targetId);
    return idx >= 0 ? idx + 1 : undefined;
  }
  return undefined;
}

function tryCacheLocalPreviewUrl(driveFileId: string, file: File): void {
  if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    try {
      setLocalAttachmentPreviewUrl(driveFileId, URL.createObjectURL(file));
    } catch {
      // ignore in non-browser test runtimes
    }
  }
}

async function prepareAttachmentFileForUpload(
  item: UploadAttachmentItemInput,
  attachmentId: string,
  orderId: string,
  snapshot?: DatabaseSnapshot,
): Promise<{ finalFile: File; deterministicFileName: string }> {
  const finalFile =
    item.precompressedFile ?? (await compressAttachmentFile(item.file, item.category)).file;
  const targetSeq = resolveTargetSequenceNumber(item.targetType, item.targetId, orderId, snapshot);
  const deterministicFileName = buildAttachmentFileName({
    category: item.category,
    targetType: item.targetType,
    targetSeq,
    attachmentId,
    dateStr: item.dateStr,
    originalFileName: finalFile.name,
    mimeType: finalFile.type,
  });
  return { finalFile, deterministicFileName };
}

async function uploadOrderAttachmentsInMemory(
  order: OrderRecord,
  items: readonly UploadAttachmentItemInput[],
  options: UploadOrderAttachmentsOptions,
  now: string,
): Promise<BatchAttachmentUploadResult> {
  const uploaded: AttachmentRecord[] = [];
  const uploadedDraftIds: string[] = [];

  for (const item of items) {
    const attachmentId = createId('att');
    const { finalFile, deterministicFileName } = await prepareAttachmentFileForUpload(
      item,
      attachmentId,
      order.order_id,
      options.snapshot,
    );
    const driveFileId = `mem_${attachmentId}`;
    tryCacheLocalPreviewUrl(driveFileId, finalFile);
    uploaded.push({
      attachment_id: attachmentId,
      order_id: order.order_id,
      target_type: item.targetType,
      target_id: item.targetId,
      category: item.category,
      file_name: deterministicFileName,
      mime_type: finalFile.type || 'application/octet-stream',
      file_size: finalFile.size,
      drive_file_id: driveFileId,
      web_view_link: '',
      uploaded_by: options.uploadedBy || 'user@local',
      created_at: now,
      notes: (item.notes ?? '').trim(),
    });
    if (item.clientDraftId) {
      uploadedDraftIds.push(item.clientDraftId);
    }
  }

  return { uploaded, uploadedDraftIds, failed: [] };
}

async function initVerifiedOrderUploadCursor(
  workspace: WorkspaceDescriptor,
  meta: DatabaseMeta,
  order: OrderRecord,
  options: UploadOrderAttachmentsOptions,
): Promise<UploadFolderCursor> {
  const resolvedFolder = await ensureOrderAttachmentsFolder(workspace, meta, order, {
    overrideAttachmentsRootId: options.overrideAttachmentsRootId,
    entities: options.snapshot?.entities,
  });

  const cursor: UploadFolderCursor = {
    orderFolderId: resolvedFolder.folderId,
    uploadTargetFolderId: resolvedFolder.folderId,
    folderConfirmedTrashed: false,
    updatedOrder: resolvedFolder.updatedOrder,
    updatedMeta: resolvedFolder.updatedMeta,
    activeOrder: resolvedFolder.updatedOrder ?? order,
    activeMeta: resolvedFolder.updatedMeta ?? meta,
  };

  if (cursor.orderFolderId && !isOrderAttachmentFolderVerified(cursor.orderFolderId)) {
    const folderMeta = await tryGetDriveFileMetadata(cursor.orderFolderId);
    if (folderMeta?.trashed) {
      cursor.folderConfirmedTrashed = true;
      const recovered = await ensureOrderAttachmentsFolder(
        workspace,
        cursor.activeMeta,
        cursor.activeOrder,
        {
          overrideAttachmentsRootId: options.overrideAttachmentsRootId,
          entities: options.snapshot?.entities,
          forceRecover: true,
        },
      );
      cursor.orderFolderId = recovered.folderId;
      cursor.uploadTargetFolderId = recovered.folderId;
      cursor.updatedOrder = recovered.updatedOrder ?? cursor.updatedOrder;
      cursor.updatedMeta = recovered.updatedMeta ?? cursor.updatedMeta;
      cursor.activeOrder = cursor.updatedOrder ?? cursor.activeOrder;
      cursor.activeMeta = cursor.updatedMeta ?? cursor.activeMeta;
    } else if (folderMeta && !folderMeta.trashed) {
      markOrderAttachmentFolderVerified(cursor.orderFolderId);
    }
  }

  return cursor;
}

async function uploadDriveFileWith404Recovery(params: {
  workspace: WorkspaceDescriptor;
  cursor: UploadFolderCursor;
  finalFile: File;
  deterministicFileName: string;
  appProps: Record<string, string>;
  options: UploadOrderAttachmentsOptions;
  now: string;
}): Promise<DriveFileMeta> {
  const { workspace, cursor, finalFile, deterministicFileName, appProps, options, now } = params;
  try {
    return await uploadFileToFolder(
      cursor.uploadTargetFolderId,
      finalFile,
      deterministicFileName,
      appProps,
    );
  } catch (uploadErr) {
    if (!(uploadErr instanceof DriveApiError && uploadErr.status === 404)) {
      throw uploadErr;
    }

    const useCollaboratorRootFallback =
      Boolean(cursor.activeOrder.attachments_folder_id) &&
      workspace.isOwner === false &&
      !cursor.folderConfirmedTrashed;

    if (useCollaboratorRootFallback) {
      const rootResolved = await ensureAttachmentsRootFolder(
        workspace,
        cursor.activeMeta,
        now,
        options.overrideAttachmentsRootId,
      );
      cursor.updatedMeta = rootResolved.updatedMeta ?? cursor.updatedMeta;
      cursor.activeMeta = cursor.updatedMeta ?? cursor.activeMeta;
      cursor.uploadTargetFolderId = rootResolved.attachmentsRootId;
    } else {
      const recovered = await ensureOrderAttachmentsFolder(
        workspace,
        cursor.activeMeta,
        cursor.activeOrder,
        {
          overrideAttachmentsRootId: options.overrideAttachmentsRootId,
          entities: options.snapshot?.entities,
          forceRecover: true,
        },
      );
      cursor.orderFolderId = recovered.folderId;
      cursor.uploadTargetFolderId = recovered.folderId;
      cursor.updatedOrder = recovered.updatedOrder ?? cursor.updatedOrder;
      cursor.updatedMeta = recovered.updatedMeta ?? cursor.updatedMeta;
      cursor.activeOrder = cursor.updatedOrder ?? cursor.activeOrder;
      cursor.activeMeta = cursor.updatedMeta ?? cursor.activeMeta;
    }

    return uploadFileToFolder(
      cursor.uploadTargetFolderId,
      finalFile,
      deterministicFileName,
      appProps,
    );
  }
}

async function rollbackUncommittedDriveUploads(uploaded: readonly AttachmentRecord[]): Promise<void> {
  await Promise.all(
    uploaded.map(async (att) => {
      clearAttachmentPreviewCache(att.drive_file_id);
      if (att.drive_file_id && !att.drive_file_id.startsWith('mem_')) {
        try {
          await trashDriveFile(att.drive_file_id);
        } catch {
          // best-effort rollback
        }
      }
    }),
  );
}

/**
 * Compresses and uploads one or more attachments to an order's deterministic Google Drive folder,
 * naming each file by lifecycle stage + tag + target scope + date + short ID, and writing all
 * new `Attachments` rows in a single batched Sheets API append.
 */
export async function persistUploadOrderAttachments(
  workspace: WorkspaceDescriptor,
  meta: DatabaseMeta,
  order: OrderRecord,
  items: readonly UploadAttachmentItemInput[],
  options: UploadOrderAttachmentsOptions,
): Promise<BatchAttachmentUploadResult> {
  if (items.length === 0) {
    return { uploaded: [], uploadedDraftIds: [], failed: [] };
  }

  const now = nowIso();
  if (workspace.mode !== 'google') {
    return uploadOrderAttachmentsInMemory(order, items, options, now);
  }

  const cursor = await initVerifiedOrderUploadCursor(workspace, meta, order, options);
  const uploaded: AttachmentRecord[] = [];
  const uploadedDraftIds: string[] = [];
  const failed: BatchAttachmentUploadResult['failed'] = [];

  for (const item of items) {
    const attachmentId = createId('att');
    try {
      const { finalFile, deterministicFileName } = await prepareAttachmentFileForUpload(
        item,
        attachmentId,
        order.order_id,
        options.snapshot,
      );
      const driveMeta = await uploadDriveFileWith404Recovery({
        workspace,
        cursor,
        finalFile,
        deterministicFileName,
        appProps: {
          order_id: order.order_id,
          attachment_id: attachmentId,
          attachment_tag: item.category,
        },
        options,
        now,
      });

      tryCacheLocalPreviewUrl(driveMeta.id, finalFile);
      uploaded.push({
        attachment_id: attachmentId,
        order_id: order.order_id,
        target_type: item.targetType,
        target_id: item.targetId,
        category: item.category,
        file_name: driveMeta.name || deterministicFileName,
        mime_type: driveMeta.mimeType || finalFile.type || 'application/octet-stream',
        file_size: Number(driveMeta.size ?? finalFile.size) || 0,
        drive_file_id: driveMeta.id,
        web_view_link: driveMeta.webViewLink || getDrivePreviewUrl(driveMeta.id),
        uploaded_by: options.uploadedBy,
        created_at: now,
        notes: (item.notes ?? '').trim(),
      });
      if (item.clientDraftId) {
        uploadedDraftIds.push(item.clientDraftId);
      }
    } catch (err) {
      failed.push({
        fileName: item.file.name,
        reason: err instanceof Error ? err.message : String(err),
        clientDraftId: item.clientDraftId,
        deferrable: isOfflineOrAuthDeferrableError(err) || isMissingDriveScopeError(err),
      });
    }
  }

  if (uploaded.length > 0) {
    try {
      await appendRecordsRaw(
        workspace.id,
        'Attachments',
        uploaded.map(attachmentRecordToMap),
      );
    } catch (sheetErr) {
      await rollbackUncommittedDriveUploads(uploaded);
      throw sheetErr;
    }
  }

  return {
    uploaded,
    uploadedDraftIds,
    failed,
    updatedOrder: cursor.updatedOrder,
    updatedMeta: cursor.updatedMeta,
  };
}

export interface AttachmentUpdatePatch {
  category?: AttachmentCategory;
  target_type?: AttachmentTargetType;
  target_id?: string;
  notes?: string;
}

/**
 * Updates an attachment's tag, target scope, or notes in `Attachments`, and best-effort
 * renames the underlying Google Drive file to keep its deterministic lifecycle name synced.
 */
export async function persistUpdateAttachment(
  workspace: WorkspaceDescriptor,
  existing: AttachmentRecord,
  patch: AttachmentUpdatePatch,
  snapshot?: DatabaseSnapshot,
): Promise<AttachmentRecord> {
  const nextCategory = patch.category ?? existing.category;
  const nextTargetType = patch.target_type ?? existing.target_type;
  const nextTargetId = patch.target_id !== undefined ? patch.target_id.trim() : existing.target_id;
  const nextNotes = patch.notes !== undefined ? patch.notes.trim() : existing.notes;

  const semanticChanged =
    nextCategory !== existing.category ||
    nextTargetType !== existing.target_type ||
    nextTargetId !== existing.target_id;

  let nextFileName = existing.file_name;
  if (semanticChanged) {
    const targetSeq = resolveTargetSequenceNumber(
      nextTargetType,
      nextTargetId,
      existing.order_id,
      snapshot,
    );
    nextFileName = buildAttachmentFileName({
      category: nextCategory,
      targetType: nextTargetType,
      targetSeq,
      attachmentId: existing.attachment_id,
      dateStr: existing.created_at,
      originalFileName: existing.file_name,
      mimeType: existing.mime_type,
    });
  }

  const updated: AttachmentRecord = {
    ...existing,
    category: nextCategory,
    target_type: nextTargetType,
    target_id: nextTargetId,
    file_name: nextFileName,
    notes: nextNotes,
  };

  if (workspace.mode === 'google') {
    if (semanticChanged && existing.drive_file_id && nextFileName !== existing.file_name) {
      try {
        await renameDriveFile(existing.drive_file_id, nextFileName);
      } catch {
        // Best-effort: collaborators may lack rename permission on files uploaded by another user
      }
    }

    const cells: Record<string, SheetCellValue> = {};
    if (patch.category !== undefined) cells.category = updated.category;
    if (patch.target_type !== undefined) cells.target_type = updated.target_type;
    if (patch.target_id !== undefined) cells.target_id = updated.target_id;
    if (patch.notes !== undefined) cells.notes = updated.notes;
    if (nextFileName !== existing.file_name) cells.file_name = nextFileName;

    if (Object.keys(cells).length > 0) {
      await updateCellsByIdRaw(workspace.id, [
        { tab: 'Attachments', id: existing.attachment_id, cells },
      ]);
    }
  }

  return updated;
}

/**
 * Deletes an attachment row from `Attachments` and best-effort moves the corresponding
 * Google Drive file to Drive Trash (recoverable for 30 days, per Decision 5-A).
 */
export async function persistDeleteAttachment(
  workspace: WorkspaceDescriptor,
  attachment: AttachmentRecord,
): Promise<{ trashedInDrive: boolean }> {
  let trashedInDrive = false;

  if (workspace.mode === 'google') {
    await deleteRowsById(workspace.id, 'Attachments', [attachment.attachment_id]);
    if (attachment.drive_file_id && !attachment.drive_file_id.startsWith('mem_')) {
      try {
        await trashDriveFile(attachment.drive_file_id);
        trashedInDrive = true;
      } catch {
        trashedInDrive = false;
      }
    }
  }

  clearAttachmentPreviewCache(attachment.drive_file_id);
  return { trashedInDrive };
}

/**
 * Safely re-parents attachments bound to a deleted Shipment, Return, or Item back to their parent
 * Order so proofs (receipts, photos, QR codes) are preserved instead of becoming orphaned,
 * stripping stale `_P1_`/`_R1_`/`_I1_` scope tokens from filenames (and best-effort renaming in Drive).
 */
export async function persistReparentAttachmentsToOrder(
  workspace: WorkspaceDescriptor,
  attachments: readonly AttachmentRecord[],
): Promise<AttachmentRecord[]> {
  if (attachments.length === 0) return [];
  const reparented = attachments.map((att) => {
    const nextFileName = buildAttachmentFileName({
      category: att.category,
      targetType: 'order',
      targetSeq: undefined,
      attachmentId: att.attachment_id,
      dateStr: att.created_at,
      originalFileName: att.file_name,
      mimeType: att.mime_type,
    });
    return {
      ...att,
      target_type: 'order' as const,
      target_id: att.order_id,
      file_name: nextFileName,
    };
  });

  if (workspace.mode === 'google') {
    await Promise.all(
      reparented.map(async (att, idx) => {
        const prev = attachments[idx];
        if (
          att.drive_file_id &&
          !att.drive_file_id.startsWith('mem_') &&
          att.file_name !== prev.file_name
        ) {
          try {
            await renameDriveFile(att.drive_file_id, att.file_name);
          } catch {
            // Best-effort: collaborators under drive.file may lack rename permission
          }
        }
      }),
    );

    await updateCellsByIdRaw(
      workspace.id,
      reparented.map((att, idx) => {
        const prev = attachments[idx];
        const cells: Record<string, SheetCellValue> = {
          target_type: 'order',
          target_id: att.order_id,
        };
        if (att.file_name !== prev.file_name) {
          cells.file_name = att.file_name;
        }
        return {
          tab: 'Attachments' as const,
          id: att.attachment_id,
          cells,
        };
      }),
    );
  }

  return reparented;
}
