import type {
  AttachmentRecord,
  DatabaseMeta,
  DatabaseSnapshot,
  ItemRecord,
  ReturnRecord,
  ShipmentRecord,
} from '../../types/domain';
import { buildAttachmentFileName } from '../attachmentNaming';
import { SCHEMA_VERSION } from '../google/schema';
import type { WorkspaceSyncMeta } from '../snapshotCache';
import type { WorkingLocalTables } from './mergeEntitiesAndResurrection';
import {
  attachmentRecordEqual,
  mergeNotesField,
  mergeScalarField,
  type MergeUxNotice,
} from './mergePrimitives';

export function resolveSplitLineagePhaseC(params: {
  baseItemsById: ReadonlyMap<string, ItemRecord>;
  remoteItemsById: ReadonlyMap<string, ItemRecord>;
  syncMeta: WorkspaceSyncMeta;
  tables: WorkingLocalTables;
  uxNotices: MergeUxNotice[];
}): Set<string> {
  const { baseItemsById, remoteItemsById, syncMeta, tables } = params;

  const resolveRootSplitParent = (itemId: string): string | null => {
    let cur: string | undefined = syncMeta.splitLineage[itemId];
    if (!cur) return null;
    const visited = new Set<string>([itemId]);
    while (cur && !baseItemsById.has(cur)) {
      if (visited.has(cur)) return null;
      visited.add(cur);
      cur = syncMeta.splitLineage[cur];
    }
    return cur && baseItemsById.has(cur) ? cur : null;
  };

  const childrenByRootParent = new Map<string, string[]>();
  for (const childId of Object.keys(syncMeta.splitLineage)) {
    if (baseItemsById.has(childId)) continue;
    const rootId = resolveRootSplitParent(childId);
    if (!rootId) continue;
    const list = childrenByRootParent.get(rootId) ?? [];
    list.push(childId);
    childrenByRootParent.set(rootId, list);
  }

  const localItemsById = new Map(tables.items.map((i) => [i.item_id, i]));
  const droppedSplitChildIds = new Set<string>();
  const revertedSplitParentIds = new Set<string>();
  const remotelyDeletedSplitParentIds = new Set<string>();

  for (const [rootParentId, childIds] of childrenByRootParent.entries()) {
    const bParent = baseItemsById.get(rootParentId);
    const rParent = remoteItemsById.get(rootParentId);
    if (!bParent) continue;

    if (!rParent) {
      for (const cid of childIds) droppedSplitChildIds.add(cid);
      const localParent = localItemsById.get(rootParentId);
      const localChildren = childIds
        .map((cid) => localItemsById.get(cid))
        .filter((i): i is ItemRecord => Boolean(i));
      // Only emit item-level restore when parent Order was not already remotely deleted in Phase B
      if (localParent || localChildren.length > 0) {
        remotelyDeletedSplitParentIds.add(rootParentId);
        const splitFamilyItems = [...(localParent ? [localParent] : []), ...localChildren];
        params.uxNotices.push({
          kind: 'local_edit_dropped_by_remote_delete',
          label: localParent?.name || bParent.name,
          restorePayload: { orders: [], items: splitFamilyItems, shipments: [], returns: [] },
        });
      }
      continue;
    }

    const remoteTouchedSplitCriticalFields =
      rParent.quantity !== bParent.quantity ||
      rParent.shipment_id !== bParent.shipment_id ||
      rParent.return_id !== bParent.return_id ||
      (rParent.decision === 'cancelled' && bParent.decision !== 'cancelled');

    if (remoteTouchedSplitCriticalFields) {
      revertedSplitParentIds.add(rootParentId);
      for (const cid of childIds) droppedSplitChildIds.add(cid);
    }
  }

  if (revertedSplitParentIds.size > 0 || remotelyDeletedSplitParentIds.size > 0) {
    tables.items = tables.items
      .filter(
        (i) =>
          !droppedSplitChildIds.has(i.item_id) && !remotelyDeletedSplitParentIds.has(i.item_id),
      )
      .map((i) => {
        if (!revertedSplitParentIds.has(i.item_id)) return i;
        const bParent = baseItemsById.get(i.item_id);
        if (!bParent) return i;
        return {
          ...i,
          quantity: bParent.quantity,
          shipment_id: bParent.shipment_id,
          return_id: bParent.return_id,
          decision: bParent.decision,
        };
      });
    if (revertedSplitParentIds.size > 0) {
      params.uxNotices.push({ kind: 'split_conflict_reverted' });
    }
  }

  return droppedSplitChildIds;
}

export function dropEmptyLocalShellsPhaseE(params: {
  local: DatabaseSnapshot;
  baseShipmentsById: ReadonlyMap<string, ShipmentRecord>;
  remoteShipmentsById: ReadonlyMap<string, ShipmentRecord>;
  baseReturnsById: ReadonlyMap<string, ReturnRecord>;
  remoteReturnsById: ReadonlyMap<string, ReturnRecord>;
  mergedShipmentsMap: Map<string, ShipmentRecord>;
  mergedReturnsMap: Map<string, ReturnRecord>;
  mergedItemsMap: ReadonlyMap<string, ItemRecord>;
  uxNotices: MergeUxNotice[];
}): void {
  const mergedItems = Array.from(params.mergedItemsMap.values());
  let didDropEmptyShell = false;

  for (const [shipmentId] of Array.from(params.mergedShipmentsMap.entries())) {
    if (params.baseShipmentsById.has(shipmentId) || params.remoteShipmentsById.has(shipmentId)) continue;
    if (!params.local.items.some((i) => i.shipment_id === shipmentId)) continue;
    if (!mergedItems.some((i) => i.shipment_id === shipmentId)) {
      params.mergedShipmentsMap.delete(shipmentId);
      didDropEmptyShell = true;
    }
  }

  for (const [returnId] of Array.from(params.mergedReturnsMap.entries())) {
    if (params.baseReturnsById.has(returnId) || params.remoteReturnsById.has(returnId)) continue;
    if (!params.local.items.some((i) => i.return_id === returnId)) continue;
    if (!mergedItems.some((i) => i.return_id === returnId)) {
      params.mergedReturnsMap.delete(returnId);
      didDropEmptyShell = true;
    }
  }

  if (didDropEmptyShell) {
    params.uxNotices.push({ kind: 'empty_shell_dropped' });
  }
}

function mergeExistingAttachmentTriplet(
  bA: AttachmentRecord,
  rA: AttachmentRecord,
  lA: AttachmentRecord,
  autoReparentedAttachmentIds: Set<string>,
): AttachmentRecord {
  const targetChangedLocally = lA.target_type !== bA.target_type || lA.target_id !== bA.target_id;
  const targetChangedRemotely = rA.target_type !== bA.target_type || rA.target_id !== bA.target_id;
  const targetWinner = targetChangedLocally && !targetChangedRemotely ? lA : rA;

  const notesRes = mergeNotesField(bA.notes, rA.notes, lA.notes);
  const mergedCategory = mergeScalarField(bA.category, rA.category, lA.category, true);
  let candidateFileName = mergeScalarField(bA.file_name, rA.file_name, lA.file_name, true);
  if (targetWinner === rA && targetChangedRemotely && rA.target_type === 'order') {
    candidateFileName = buildAttachmentFileName({
      category: mergedCategory,
      targetType: 'order',
      targetSeq: undefined,
      attachmentId: rA.attachment_id,
      dateStr: rA.created_at,
      originalFileName: rA.file_name,
      mimeType: rA.mime_type,
    });
    if (
      candidateFileName !== rA.file_name &&
      rA.drive_file_id &&
      !rA.drive_file_id.startsWith('mem_')
    ) {
      autoReparentedAttachmentIds.add(rA.attachment_id);
    }
  }

  return {
    ...rA,
    target_type: targetWinner.target_type,
    target_id: targetWinner.target_id,
    category: mergedCategory,
    file_name: candidateFileName,
    notes: notesRes.value,
  };
}

export function mergeAttachmentsTable(params: {
  baseAttachmentsById: ReadonlyMap<string, AttachmentRecord>;
  remoteAttachmentsById: ReadonlyMap<string, AttachmentRecord>;
  workingLocalAttachments: readonly AttachmentRecord[];
  survivingOrderIds: ReadonlySet<string>;
  mergedShipmentsMap: ReadonlyMap<string, ShipmentRecord>;
  mergedReturnsMap: ReadonlyMap<string, ReturnRecord>;
  mergedItemsMap: ReadonlyMap<string, ItemRecord>;
}): {
  mergedAttachmentsMap: Map<string, AttachmentRecord>;
  autoReparentedAttachmentIds: Set<string>;
} {
  const finalLocalAttachmentsById = new Map(
    params.workingLocalAttachments.map((a) => [a.attachment_id, a]),
  );
  const mergedAttachmentsMap = new Map<string, AttachmentRecord>();
  const autoReparentedAttachmentIds = new Set<string>();
  const allAttachmentIds = new Set<string>([
    ...params.baseAttachmentsById.keys(),
    ...params.remoteAttachmentsById.keys(),
    ...finalLocalAttachmentsById.keys(),
  ]);

  const sanitizeAttachmentTarget = (att: AttachmentRecord): AttachmentRecord => {
    const validTarget =
      att.target_type === 'order' ||
      (att.target_type === 'shipment' && params.mergedShipmentsMap.has(att.target_id)) ||
      (att.target_type === 'return' && params.mergedReturnsMap.has(att.target_id)) ||
      (att.target_type === 'item' && params.mergedItemsMap.has(att.target_id));
    if (validTarget) return att;

    const nextFileName = buildAttachmentFileName({
      category: att.category,
      targetType: 'order',
      targetSeq: undefined,
      attachmentId: att.attachment_id,
      dateStr: att.created_at,
      originalFileName: att.file_name,
      mimeType: att.mime_type,
    });
    if (nextFileName !== att.file_name && att.drive_file_id && !att.drive_file_id.startsWith('mem_')) {
      autoReparentedAttachmentIds.add(att.attachment_id);
    }
    return { ...att, target_type: 'order', target_id: att.order_id, file_name: nextFileName };
  };

  for (const attachmentId of allAttachmentIds) {
    const bA = params.baseAttachmentsById.get(attachmentId);
    const rA = params.remoteAttachmentsById.get(attachmentId);
    const lA = finalLocalAttachmentsById.get(attachmentId);

    const parentOrderId = rA?.order_id ?? lA?.order_id ?? bA?.order_id ?? '';
    if (!params.survivingOrderIds.has(parentOrderId)) continue;

    if (!bA) {
      const source = rA ?? lA;
      if (source) mergedAttachmentsMap.set(attachmentId, sanitizeAttachmentTarget(source));
      continue;
    }
    if (!lA && rA) {
      if (!attachmentRecordEqual(bA, rA)) {
        mergedAttachmentsMap.set(attachmentId, sanitizeAttachmentTarget(rA));
      }
      continue;
    }
    if (!lA || !rA) continue;

    mergedAttachmentsMap.set(
      attachmentId,
      sanitizeAttachmentTarget(
        mergeExistingAttachmentTriplet(bA, rA, lA, autoReparentedAttachmentIds),
      ),
    );
  }

  return { mergedAttachmentsMap, autoReparentedAttachmentIds };
}

export function mergeDatabaseMetaPhaseF(
  remote: DatabaseSnapshot,
  local: DatabaseSnapshot,
): DatabaseMeta {
  return {
    schema_version: remote.meta.schema_version || local.meta.schema_version || SCHEMA_VERSION,
    root_folder_id: remote.meta.root_folder_id || local.meta.root_folder_id || '',
    attachments_folder_id:
      remote.meta.attachments_folder_id || local.meta.attachments_folder_id || '',
    images_folder_id: remote.meta.images_folder_id || local.meta.images_folder_id || '',
    created_at: remote.meta.created_at || local.meta.created_at,
    updated_at: remote.meta.updated_at,
  };
}
