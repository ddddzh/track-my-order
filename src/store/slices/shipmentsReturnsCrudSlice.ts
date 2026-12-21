import type {
  AttachmentRecord,
  DatabaseSnapshot,
  WorkspaceDescriptor,
} from '../../types/domain';
import type { PendingDriveOp } from '../../lib/snapshotCache';
import {
  persistCreateReturnWithBinding,
  persistCreateShipmentWithBinding,
  persistDeleteReturn,
  persistDeleteShipment,
  persistReparentAttachmentsToOrder,
  persistReturnStatusChangeWithEntities,
  persistShipmentStatusChangeWithEntities,
  persistUpdateReturnWithEntities,
  persistUpdateShipment,
} from '../../services/workspaceService';
import { persistDirectSnapshotDiffRemote } from '../../services/workspaceSyncService';
import { fmt, getDict } from '../../i18n';
import {
  mergeCreatedEntities,
  type AppState,
  type ExecuteOptimisticMutationFn,
  type StoreGet,
} from '../storeTypes';

async function reparentTargetAttachmentsForDelete(
  memWs: WorkspaceDescriptor,
  currentSnap: DatabaseSnapshot,
  targetType: 'shipment' | 'return',
  targetId: string,
): Promise<{
  boundAttachments: AttachmentRecord[];
  nextAttachments: AttachmentRecord[];
  addedDriveOps: PendingDriveOp[];
}> {
  const boundAttachments = currentSnap.attachments.filter(
    (a) => a.target_type === targetType && a.target_id === targetId,
  );
  const reparented = await persistReparentAttachmentsToOrder(memWs, boundAttachments);
  const reparentedMap = new Map(reparented.map((a) => [a.attachment_id, a]));
  const nextAttachments = currentSnap.attachments.map((a) => reparentedMap.get(a.attachment_id) ?? a);
  const addedDriveOps: PendingDriveOp[] = reparented
    .filter((a) => a.drive_file_id)
    .map((a) => ({
      kind: 'rename_attachment_file' as const,
      attachmentId: a.attachment_id,
      fileId: a.drive_file_id,
    }));
  return { boundAttachments, nextAttachments, addedDriveOps };
}

function createShipmentCrudActions(
  get: StoreGet,
  executeOptimisticMutation: ExecuteOptimisticMutationFn,
): Pick<
  AppState,
  'createShipmentForOrder' | 'updateShipment' | 'updateShipmentStatus' | 'deleteShipment'
> {
  return {
    createShipmentForOrder: async (orderId, input, bindings, options) =>
      executeOptimisticMutation<string>({
        awaitRemote: options?.awaitRemotePersist ?? true,
        computeLocal: async (memWs, currentSnap) => {
          const liveIds = new Set(currentSnap.items.map((i) => i.item_id));
          const liveBindings = bindings.filter((b) => liveIds.has(b.item.item_id));
          const { shipment, updatedItems, splitNewItems, splitLineage, createdEntities } =
            await persistCreateShipmentWithBinding(memWs, orderId, input, liveBindings, currentSnap);
          const updatedMap = new Map(updatedItems.map((u) => [u.item_id, u]));
          return {
            nextSnapshot: {
              ...currentSnap,
              shipments: [...currentSnap.shipments, shipment],
              items: [
                ...currentSnap.items.map((i) => updatedMap.get(i.item_id) ?? i),
                ...splitNewItems,
              ],
              entities: mergeCreatedEntities(currentSnap.entities, createdEntities),
            },
            addedSplitLineage: splitLineage,
            result: shipment.shipment_id,
            toastMessage:
              splitNewItems.length > 0
                ? fmt(getDict().messages.createdShipmentSplit, { count: splitNewItems.length })
                : getDict().messages.createdShipment,
          };
        },
        executeDirectRemote: async (googleWs, preSnap, _shipmentId, nextSnap) => {
          await persistDirectSnapshotDiffRemote(googleWs.id, preSnap, nextSnap);
        },
      }),

    updateShipment: async (shipmentId, patch, itemAdjustments) => {
      if (Object.keys(patch).length === 0 && (!itemAdjustments || itemAdjustments.length === 0)) {
        return;
      }
      const existing = get().snapshot?.shipments.find((s) => s.shipment_id === shipmentId);
      if (!existing) return;

      await executeOptimisticMutation({
        awaitRemote: true,
        computeLocal: async (memWs, currentSnap) => {
          const curExisting =
            currentSnap.shipments.find((s) => s.shipment_id === shipmentId) ?? existing;
          const liveIds = new Set(currentSnap.items.map((i) => i.item_id));
          const liveAdjustments = itemAdjustments?.filter((b) => liveIds.has(b.item.item_id));
          const { shipment: updated, updatedItems, splitNewItems, splitLineage, createdEntities } =
            await persistUpdateShipment(memWs, curExisting, patch, liveAdjustments, currentSnap);
          const updatedItemMap = new Map(updatedItems.map((u) => [u.item_id, u]));
          return {
            nextSnapshot: {
              ...currentSnap,
              shipments: currentSnap.shipments.map((s) =>
                s.shipment_id === shipmentId ? updated : s,
              ),
              items: [
                ...currentSnap.items.map((i) => updatedItemMap.get(i.item_id) ?? i),
                ...splitNewItems,
              ],
              entities: mergeCreatedEntities(currentSnap.entities, createdEntities),
            },
            addedSplitLineage: splitLineage,
            result: { splitNewItems },
            toastMessage: getDict().messages.updatedShipment,
          };
        },
        executeDirectRemote: async (googleWs, preSnap, _res, nextSnap) => {
          await persistDirectSnapshotDiffRemote(googleWs.id, preSnap, nextSnap);
        },
      });
    },

    updateShipmentStatus: async (shipmentId, status, dateOrOptions, options) => {
      const target = get().snapshot?.shipments.find((s) => s.shipment_id === shipmentId);
      if (!target) return false;

      const ok = await executeOptimisticMutation<boolean>({
        awaitRemote: options?.awaitRemotePersist ?? true,
        computeLocal: async (memWs, currentSnap) => {
          const curTarget =
            currentSnap.shipments.find((s) => s.shipment_id === shipmentId) ?? target;
          const { shipment: updated, createdEntities, nextMeta } =
            await persistShipmentStatusChangeWithEntities(
              memWs,
              currentSnap,
              curTarget,
              status,
              dateOrOptions,
            );
          return {
            nextSnapshot: {
              ...currentSnap,
              meta: nextMeta,
              shipments: currentSnap.shipments.map((s) =>
                s.shipment_id === shipmentId ? updated : s,
              ),
              entities: mergeCreatedEntities(currentSnap.entities, createdEntities),
            },
            result: true,
            toastMessage:
              status === 'delivered'
                ? getDict().messages.markedDelivered
                : getDict().messages.updatedShipmentStatus,
          };
        },
        executeDirectRemote: async (googleWs, preSnap, _res, nextSnap) => {
          await persistDirectSnapshotDiffRemote(googleWs.id, preSnap, nextSnap);
        },
      });
      return Boolean(ok);
    },

    deleteShipment: async (shipmentId) => {
      const existing = get().snapshot?.shipments.find((s) => s.shipment_id === shipmentId);
      if (!existing) return;

      await executeOptimisticMutation({
        awaitRemote: true,
        computeLocal: async (memWs, currentSnap) => {
          const boundItems = currentSnap.items.filter((i) => i.shipment_id === shipmentId);
          const unbound = await persistDeleteShipment(memWs, shipmentId, boundItems);
          const unboundMap = new Map(unbound.map((u) => [u.item_id, u]));
          const { boundAttachments, nextAttachments, addedDriveOps } =
            await reparentTargetAttachmentsForDelete(memWs, currentSnap, 'shipment', shipmentId);
          return {
            nextSnapshot: {
              ...currentSnap,
              shipments: currentSnap.shipments.filter((s) => s.shipment_id !== shipmentId),
              items: currentSnap.items.map((i) => unboundMap.get(i.item_id) ?? i),
              attachments: nextAttachments,
            },
            addedDriveOps,
            result: { boundItems, boundAttachments },
            toastMessage: getDict().messages.deletedShipment,
            stateExtras: {
              activeShipmentId:
                get().activeShipmentId === shipmentId ? null : get().activeShipmentId,
            },
          };
        },
        executeDirectRemote: async (googleWs, _preSnap, res) => {
          await persistReparentAttachmentsToOrder(googleWs, res.boundAttachments);
          await persistDeleteShipment(googleWs, shipmentId, res.boundItems);
        },
      });
    },
  };
}

function createReturnCrudActions(
  get: StoreGet,
  executeOptimisticMutation: ExecuteOptimisticMutationFn,
): Pick<
  AppState,
  'createReturnForOrder' | 'updateReturn' | 'updateReturnStatus' | 'deleteReturn'
> {
  return {
    createReturnForOrder: async (orderId, input, bindings, options) =>
      executeOptimisticMutation<string>({
        awaitRemote: options?.awaitRemotePersist ?? true,
        computeLocal: async (memWs, currentSnap) => {
          const liveIds = new Set(currentSnap.items.map((i) => i.item_id));
          const liveBindings = bindings.filter((b) => liveIds.has(b.item.item_id));
          const { ret, updatedItems, splitNewItems, splitLineage, createdEntities } =
            await persistCreateReturnWithBinding(memWs, orderId, input, liveBindings, currentSnap);
          const updatedMap = new Map(updatedItems.map((u) => [u.item_id, u]));
          return {
            nextSnapshot: {
              ...currentSnap,
              returns: [...currentSnap.returns, ret],
              items: [
                ...currentSnap.items.map((i) => updatedMap.get(i.item_id) ?? i),
                ...splitNewItems,
              ],
              entities: mergeCreatedEntities(currentSnap.entities, createdEntities),
            },
            addedSplitLineage: splitLineage,
            result: ret.return_id,
            toastMessage:
              splitNewItems.length > 0
                ? fmt(getDict().messages.createdReturnSplit, { count: splitNewItems.length })
                : getDict().messages.createdReturn,
          };
        },
        executeDirectRemote: async (googleWs, preSnap, _returnId, nextSnap) => {
          await persistDirectSnapshotDiffRemote(googleWs.id, preSnap, nextSnap);
        },
      }),

    updateReturn: async (returnId, patch) => {
      if (Object.keys(patch).length === 0) return;
      const existing = get().snapshot?.returns.find((r) => r.return_id === returnId);
      if (!existing) return;

      await executeOptimisticMutation({
        awaitRemote: true,
        computeLocal: async (memWs, currentSnap) => {
          const curExisting =
            currentSnap.returns.find((r) => r.return_id === returnId) ?? existing;
          const { ret: updated, createdEntities, nextMeta } =
            await persistUpdateReturnWithEntities(memWs, currentSnap, curExisting, patch);
          return {
            nextSnapshot: {
              ...currentSnap,
              meta: nextMeta,
              returns: currentSnap.returns.map((r) => (r.return_id === returnId ? updated : r)),
              entities: mergeCreatedEntities(currentSnap.entities, createdEntities),
            },
            result: updated,
            toastMessage: getDict().messages.updatedReturn,
          };
        },
        executeDirectRemote: async (googleWs, preSnap, _res, nextSnap) => {
          await persistDirectSnapshotDiffRemote(googleWs.id, preSnap, nextSnap);
        },
      });
    },

    updateReturnStatus: async (returnId, status, options, persistOptions) => {
      const target = get().snapshot?.returns.find((r) => r.return_id === returnId);
      if (!target) return false;

      const ok = await executeOptimisticMutation<boolean>({
        awaitRemote: persistOptions?.awaitRemotePersist ?? true,
        computeLocal: async (memWs, currentSnap) => {
          const curTarget = currentSnap.returns.find((r) => r.return_id === returnId) ?? target;
          const { ret: updated, createdEntities, nextMeta } =
            await persistReturnStatusChangeWithEntities(
              memWs,
              currentSnap,
              curTarget,
              status,
              options,
            );
          return {
            nextSnapshot: {
              ...currentSnap,
              meta: nextMeta,
              returns: currentSnap.returns.map((r) => (r.return_id === returnId ? updated : r)),
              entities: mergeCreatedEntities(currentSnap.entities, createdEntities),
            },
            result: true,
            toastMessage:
              status === 'refunded'
                ? getDict().messages.markedRefunded
                : getDict().messages.updatedReturnStatus,
          };
        },
        executeDirectRemote: async (googleWs, preSnap, _res, nextSnap) => {
          await persistDirectSnapshotDiffRemote(googleWs.id, preSnap, nextSnap);
        },
      });
      return Boolean(ok);
    },

    deleteReturn: async (returnId) => {
      const existing = get().snapshot?.returns.find((r) => r.return_id === returnId);
      if (!existing) return;

      await executeOptimisticMutation({
        awaitRemote: true,
        computeLocal: async (memWs, currentSnap) => {
          const boundItems = currentSnap.items.filter((i) => i.return_id === returnId);
          const unbound = await persistDeleteReturn(memWs, returnId, boundItems);
          const unboundMap = new Map(unbound.map((u) => [u.item_id, u]));
          const { boundAttachments, nextAttachments, addedDriveOps } =
            await reparentTargetAttachmentsForDelete(memWs, currentSnap, 'return', returnId);
          return {
            nextSnapshot: {
              ...currentSnap,
              returns: currentSnap.returns.filter((r) => r.return_id !== returnId),
              items: currentSnap.items.map((i) => unboundMap.get(i.item_id) ?? i),
              attachments: nextAttachments,
            },
            addedDriveOps,
            result: { boundItems, boundAttachments },
            toastMessage: getDict().messages.deletedReturn,
            stateExtras: {
              activeReturnId: get().activeReturnId === returnId ? null : get().activeReturnId,
            },
          };
        },
        executeDirectRemote: async (googleWs, _preSnap, res) => {
          await persistReparentAttachmentsToOrder(googleWs, res.boundAttachments);
          await persistDeleteReturn(googleWs, returnId, res.boundItems);
        },
      });
    },
  };
}

export function createShipmentsReturnsCrudSlice(
  get: StoreGet,
  executeOptimisticMutation: ExecuteOptimisticMutationFn,
): Pick<
  AppState,
  | 'createShipmentForOrder'
  | 'updateShipment'
  | 'updateShipmentStatus'
  | 'deleteShipment'
  | 'createReturnForOrder'
  | 'updateReturn'
  | 'updateReturnStatus'
  | 'deleteReturn'
> {
  return {
    ...createShipmentCrudActions(get, executeOptimisticMutation),
    ...createReturnCrudActions(get, executeOptimisticMutation),
  };
}
