import type { DatabaseSnapshot } from '../types/domain';
import { nowIso } from './id';
import { cloneSyncMeta, createEmptySyncMeta, type WorkspaceSyncMeta } from './snapshotCache';
import {
  dropEmptyLocalShellsPhaseE,
  mergeAttachmentsTable,
  mergeDatabaseMetaPhaseF,
  resolveSplitLineagePhaseC,
} from './merge/mergeAttachmentsAndMeta';
import {
  mergeOrdersTable,
  mergeReturnsTable,
  mergeShipmentsTable,
} from './merge/mergeDomainTables';
import { mergeItemsTable } from './merge/mergeItemsTable';
import {
  mergeEntitiesPhaseA,
  resurrectReferencedDeletedEntities,
} from './merge/mergeEntities';
import {
  resolveAggregateDeletesPhaseB,
  type WorkingLocalTables,
} from './merge/mergeEntitiesAndResurrection';
import {
  countUnsyncedChanges,
  hasUnsyncedChanges,
  preserveOrderWithAdditions,
  snapshotsEqual,
  type MergeSnapshots3WayResult,
  type MergeUxNotice,
  type NoticeEmissionFlags,
  type RemoteWritePlan,
  type RestoreDeletedPayload,
} from './merge/mergePrimitives';
import {
  buildRemoteWritePlan,
  combineRestorePayloads,
  filterConfirmedDriveOps,
  mintRestoredRecordsWithFreshIds,
} from './merge/writePlanAndRestore';

export {
  buildRemoteWritePlan,
  combineRestorePayloads,
  countUnsyncedChanges,
  hasUnsyncedChanges,
  mintRestoredRecordsWithFreshIds,
  snapshotsEqual,
};

export type {
  MergeUxNotice,
  RemoteWritePlan,
  RestoreDeletedPayload,
};

function buildFastNoLocalChangesResult(
  remote: DatabaseSnapshot,
  local: DatabaseSnapshot,
  pendingAttachmentCount: number,
): MergeSnapshots3WayResult {
  return {
    mergedSnapshot: remote,
    remoteWritePlan: {
      appends: {},
      cellUpdates: [],
      deletes: {},
      metaPatch: {},
      isEmpty: true,
    },
    confirmedDriveOps: [],
    nextSyncMeta: {
      splitLineage: {},
      pendingDriveOps: [],
      pendingAttachmentCount,
    },
    uxNotices: [],
    remoteChangedFromLocal: !snapshotsEqual(local, remote),
  };
}

function indexBaseAndRemoteTables(base: DatabaseSnapshot, remote: DatabaseSnapshot) {
  return {
    baseOrdersById: new Map(base.orders.map((o) => [o.order_id, o])),
    remoteOrdersById: new Map(remote.orders.map((o) => [o.order_id, o])),
    baseItemsById: new Map(base.items.map((i) => [i.item_id, i])),
    remoteItemsById: new Map(remote.items.map((i) => [i.item_id, i])),
    baseShipmentsById: new Map(base.shipments.map((s) => [s.shipment_id, s])),
    remoteShipmentsById: new Map(remote.shipments.map((s) => [s.shipment_id, s])),
    baseReturnsById: new Map(base.returns.map((r) => [r.return_id, r])),
    remoteReturnsById: new Map(remote.returns.map((r) => [r.return_id, r])),
    baseAttachmentsById: new Map(base.attachments.map((a) => [a.attachment_id, a])),
    remoteAttachmentsById: new Map(remote.attachments.map((a) => [a.attachment_id, a])),
  };
}

/**
 * Domain-aware 3-way snapshot merge (`base`, `remote`, `local`, `syncMeta`).
 */
export function mergeSnapshots3Way(
  base: DatabaseSnapshot,
  remote: DatabaseSnapshot,
  local: DatabaseSnapshot,
  inputSyncMeta?: WorkspaceSyncMeta | null,
  now = nowIso(),
  options?: {
    pendingAttachmentOrderIds?: ReadonlySet<string>;
  },
): MergeSnapshots3WayResult {
  const syncMeta = inputSyncMeta ? cloneSyncMeta(inputSyncMeta) : createEmptySyncMeta();
  if (!hasUnsyncedChanges(base, local, { ...syncMeta, pendingAttachmentCount: 0 })) {
    return buildFastNoLocalChangesResult(remote, local, syncMeta.pendingAttachmentCount);
  }

  const uxNotices: MergeUxNotice[] = [];
  const phaseA = mergeEntitiesPhaseA(base, remote, local, now);
  const tables: WorkingLocalTables = {
    orders: phaseA.workingLocalOrders,
    items: local.items.map((i) => ({ ...i })),
    shipments: phaseA.workingLocalShipments,
    returns: phaseA.workingLocalReturns,
    attachments: local.attachments.map((a) => ({ ...a })),
    resurrectedAttachmentIds: new Set<string>(),
  };

  resolveAggregateDeletesPhaseB({
    base,
    remote,
    tables,
    uxNotices,
    pendingAttachmentOrderIds: options?.pendingAttachmentOrderIds,
  });

  const idx = indexBaseAndRemoteTables(base, remote);
  const droppedSplitChildIds = resolveSplitLineagePhaseC({
    baseItemsById: idx.baseItemsById,
    remoteItemsById: idx.remoteItemsById,
    syncMeta,
    tables,
    uxNotices,
  });

  const flags: NoticeEmissionFlags = {
    didEmitNotesNotice: false,
    didEmitStatusNotice: false,
    didEmitReturnBindingNotice: false,
  };

  const mergedOrdersMap = mergeOrdersTable({
    baseOrdersById: idx.baseOrdersById,
    remoteOrdersById: idx.remoteOrdersById,
    workingLocalOrders: tables.orders,
    finalizeEntityTuple: phaseA.finalizeEntityTuple,
    flags,
    uxNotices,
    now,
  });
  const survivingOrderIds = new Set(mergedOrdersMap.keys());

  const mergedShipmentsMap = mergeShipmentsTable({
    baseShipmentsById: idx.baseShipmentsById,
    remoteShipmentsById: idx.remoteShipmentsById,
    workingLocalShipments: tables.shipments,
    survivingOrderIds,
    finalizeEntityTuple: phaseA.finalizeEntityTuple,
    flags,
    uxNotices,
    now,
  });

  const mergedReturnsMap = mergeReturnsTable({
    baseReturnsById: idx.baseReturnsById,
    remoteReturnsById: idx.remoteReturnsById,
    workingLocalReturns: tables.returns,
    survivingOrderIds,
    finalizeEntityTuple: phaseA.finalizeEntityTuple,
    flags,
    uxNotices,
    now,
  });

  const mergedItemsMap = mergeItemsTable({
    baseItemsById: idx.baseItemsById,
    remoteItemsById: idx.remoteItemsById,
    workingLocalItems: tables.items,
    survivingOrderIds,
    droppedSplitChildIds,
    mergedShipmentsMap,
    mergedReturnsMap,
    flags,
    uxNotices,
    now,
  });

  dropEmptyLocalShellsPhaseE({
    local,
    baseShipmentsById: idx.baseShipmentsById,
    remoteShipmentsById: idx.remoteShipmentsById,
    baseReturnsById: idx.baseReturnsById,
    remoteReturnsById: idx.remoteReturnsById,
    mergedShipmentsMap,
    mergedReturnsMap,
    mergedItemsMap,
    uxNotices,
  });

  resurrectReferencedDeletedEntities({
    base,
    local,
    mergedEntities: phaseA.mergedEntities,
    mergedOrdersMap,
    mergedShipmentsMap,
    mergedReturnsMap,
    uxNotices,
  });

  const { mergedAttachmentsMap, autoReparentedAttachmentIds } = mergeAttachmentsTable({
    baseAttachmentsById: idx.baseAttachmentsById,
    remoteAttachmentsById: idx.remoteAttachmentsById,
    workingLocalAttachments: tables.attachments,
    survivingOrderIds,
    mergedShipmentsMap,
    mergedReturnsMap,
    mergedItemsMap,
  });

  const mergedSnapshot: DatabaseSnapshot = {
    meta: mergeDatabaseMetaPhaseF(remote, local),
    orders: preserveOrderWithAdditions(remote.orders, mergedOrdersMap, tables.orders, (o) => o.order_id, true),
    items: preserveOrderWithAdditions(remote.items, mergedItemsMap, tables.items, (i) => i.item_id),
    shipments: preserveOrderWithAdditions(remote.shipments, mergedShipmentsMap, tables.shipments, (s) => s.shipment_id),
    returns: preserveOrderWithAdditions(remote.returns, mergedReturnsMap, tables.returns, (r) => r.return_id),
    attachments: preserveOrderWithAdditions(remote.attachments, mergedAttachmentsMap, tables.attachments, (a) => a.attachment_id),
    entities: phaseA.mergedEntities,
    schemaMigrationStatus: remote.schemaMigrationStatus ?? local.schemaMigrationStatus,
  };

  const remoteWritePlan = buildRemoteWritePlan(remote, mergedSnapshot, now);
  if (!remoteWritePlan.isEmpty && Object.keys(remoteWritePlan.metaPatch).length > 0) {
    mergedSnapshot.meta = { ...mergedSnapshot.meta, updated_at: now };
  }

  const confirmedDriveOps = filterConfirmedDriveOps({
    pendingDriveOps: syncMeta.pendingDriveOps,
    mergedOrdersMap,
    mergedAttachmentsMap,
    remoteAttachmentsById: idx.remoteAttachmentsById,
    resurrectedAttachmentIds: tables.resurrectedAttachmentIds,
    autoReparentedAttachmentIds,
  });

  return {
    mergedSnapshot,
    remoteWritePlan,
    confirmedDriveOps,
    nextSyncMeta: {
      splitLineage: {},
      pendingDriveOps: [],
      pendingAttachmentCount: syncMeta.pendingAttachmentCount,
    },
    uxNotices,
    remoteChangedFromLocal: !snapshotsEqual(local, mergedSnapshot),
  };
}
