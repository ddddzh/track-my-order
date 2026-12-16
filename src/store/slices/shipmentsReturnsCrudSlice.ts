import type { DatabaseSnapshot } from '../../types/domain';
import type { PendingDriveOp } from '../../lib/snapshotCache';
import { mergeSnapshots3Way } from '../../lib/syncMerge';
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
import { executeRemoteWritePlan } from '../../services/workspaceSyncService';
import { fmt, getDict } from '../../i18n';
import {
  mergeCreatedEntities,
  type AppState,
  type ExecuteOptimisticMutationFn,
  type StoreGet,
} from '../storeTypes';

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
    createShipmentForOrder: async (orderId, input, bindings, options) => {
      return executeOptimisticMutation<string>({
        awaitRemote: options?.awaitRemotePersist ?? true,
        computeLocal: async (memWs, currentSnap) => {
          const { shipment, updatedItems, splitNewItems, splitLineage, createdEntities } =
            await persistCreateShipmentWithBinding(memWs, orderId, input, bindings, currentSnap);
          const updatedMap = new Map(updatedItems.map((u) => [u.item_id, u]));
          const nextSnapshot: DatabaseSnapshot = {
            ...currentSnap,
            shipments: [...currentSnap.shipments, shipment],
            items: [
              ...currentSnap.items.map((i) => updatedMap.get(i.item_id) ?? i),
              ...splitNewItems,
            ],
            entities: mergeCreatedEntities(currentSnap.entities, createdEntities),
          };
          return {
            nextSnapshot,
            addedSplitLineage: splitLineage,
            result: shipment.shipment_id,
            toastMessage:
              splitNewItems.length > 0
                ? fmt(getDict().messages.createdShipmentSplit, { count: splitNewItems.length })
                : getDict().messages.createdShipment,
          };
        },
        executeDirectRemote: async (googleWs, preSnap, shipmentId, nextSnap) => {
          const shipment = nextSnap.shipments.find((s) => s.shipment_id === shipmentId)!;
          const prevEntityIds = new Set((preSnap.entities ?? []).map((e) => e.entity_id));
          const createdEntities = (nextSnap.entities ?? []).filter(
            (e) => !prevEntityIds.has(e.entity_id),
          );
          const prevItemIds = new Set(preSnap.items.map((i) => i.item_id));
          const splitNewItems = nextSnap.items.filter((i) => !prevItemIds.has(i.item_id));
          const preItemsById = new Map(preSnap.items.map((i) => [i.item_id, i]));
          const modifiedItems = nextSnap.items.filter((i) => {
            const old = preItemsById.get(i.item_id);
            return old && (old.shipment_id !== i.shipment_id || old.quantity !== i.quantity);
          });

          const plan = mergeSnapshots3Way(preSnap, preSnap, {
            ...preSnap,
            shipments: [...preSnap.shipments, shipment],
            items: [
              ...preSnap.items.map((i) => modifiedItems.find((m) => m.item_id === i.item_id) ?? i),
              ...splitNewItems,
            ],
            entities: mergeCreatedEntities(preSnap.entities, createdEntities),
          }).remoteWritePlan;
          await executeRemoteWritePlan(googleWs.id, plan);
        },
      });
    },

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
          const {
            shipment: updated,
            updatedItems,
            splitNewItems,
            splitLineage,
            createdEntities,
          } = await persistUpdateShipment(
            memWs,
            curExisting,
            patch,
            itemAdjustments,
            currentSnap,
          );
          const updatedItemMap = new Map(updatedItems.map((u) => [u.item_id, u]));
          const nextSnapshot: DatabaseSnapshot = {
            ...currentSnap,
            shipments: currentSnap.shipments.map((s) =>
              s.shipment_id === shipmentId ? updated : s,
            ),
            items: [
              ...currentSnap.items.map((i) => updatedItemMap.get(i.item_id) ?? i),
              ...splitNewItems,
            ],
            entities: mergeCreatedEntities(currentSnap.entities, createdEntities),
          };
          return {
            nextSnapshot,
            addedSplitLineage: splitLineage,
            result: { splitNewItems },
            toastMessage: getDict().messages.updatedShipment,
          };
        },
        executeDirectRemote: async (googleWs, preSnap, _res, nextSnap) => {
          const plan = mergeSnapshots3Way(preSnap, preSnap, nextSnap).remoteWritePlan;
          await executeRemoteWritePlan(googleWs.id, plan);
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
          const nextSnapshot: DatabaseSnapshot = {
            ...currentSnap,
            meta: nextMeta,
            shipments: currentSnap.shipments.map((s) =>
              s.shipment_id === shipmentId ? updated : s,
            ),
            entities: mergeCreatedEntities(currentSnap.entities, createdEntities),
          };
          return {
            nextSnapshot,
            result: true,
            toastMessage:
              status === 'delivered'
                ? getDict().messages.markedDelivered
                : getDict().messages.updatedShipmentStatus,
          };
        },
        executeDirectRemote: async (googleWs, preSnap) => {
          const preTarget =
            preSnap.shipments.find((s) => s.shipment_id === shipmentId) ?? target;
          await persistShipmentStatusChangeWithEntities(
            googleWs,
            preSnap,
            preTarget,
            status,
            dateOrOptions,
          );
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
          const boundAttachments = currentSnap.attachments.filter(
            (a) => a.target_type === 'shipment' && a.target_id === shipmentId,
          );
          const unbound = await persistDeleteShipment(memWs, shipmentId, boundItems);
          const reparented = await persistReparentAttachmentsToOrder(memWs, boundAttachments);
          const unboundMap = new Map(unbound.map((u) => [u.item_id, u]));
          const reparentedMap = new Map(reparented.map((a) => [a.attachment_id, a]));
          const nextSnapshot: DatabaseSnapshot = {
            ...currentSnap,
            shipments: currentSnap.shipments.filter((s) => s.shipment_id !== shipmentId),
            items: currentSnap.items.map((i) => unboundMap.get(i.item_id) ?? i),
            attachments: currentSnap.attachments.map((a) => reparentedMap.get(a.attachment_id) ?? a),
          };
          const addedDriveOps: PendingDriveOp[] = reparented
            .filter((a) => a.drive_file_id)
            .map((a) => ({
              kind: 'rename_attachment_file' as const,
              attachmentId: a.attachment_id,
              fileId: a.drive_file_id,
            }));
          return {
            nextSnapshot,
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
          await persistDeleteShipment(googleWs, shipmentId, res.boundItems);
          await persistReparentAttachmentsToOrder(googleWs, res.boundAttachments);
        },
      });
    },

    createReturnForOrder: async (orderId, input, bindings, options) => {
      return executeOptimisticMutation<string>({
        awaitRemote: options?.awaitRemotePersist ?? true,
        computeLocal: async (memWs, currentSnap) => {
          const { ret, updatedItems, splitNewItems, splitLineage, createdEntities } =
            await persistCreateReturnWithBinding(memWs, orderId, input, bindings, currentSnap);
          const updatedMap = new Map(updatedItems.map((u) => [u.item_id, u]));
          const nextSnapshot: DatabaseSnapshot = {
            ...currentSnap,
            returns: [...currentSnap.returns, ret],
            items: [
              ...currentSnap.items.map((i) => updatedMap.get(i.item_id) ?? i),
              ...splitNewItems,
            ],
            entities: mergeCreatedEntities(currentSnap.entities, createdEntities),
          };
          return {
            nextSnapshot,
            addedSplitLineage: splitLineage,
            result: ret.return_id,
            toastMessage:
              splitNewItems.length > 0
                ? fmt(getDict().messages.createdReturnSplit, { count: splitNewItems.length })
                : getDict().messages.createdReturn,
          };
        },
        executeDirectRemote: async (googleWs, preSnap, _returnId, nextSnap) => {
          const plan = mergeSnapshots3Way(preSnap, preSnap, nextSnap).remoteWritePlan;
          await executeRemoteWritePlan(googleWs.id, plan);
        },
      });
    },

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
          const nextSnapshot: DatabaseSnapshot = {
            ...currentSnap,
            meta: nextMeta,
            returns: currentSnap.returns.map((r) => (r.return_id === returnId ? updated : r)),
            entities: mergeCreatedEntities(currentSnap.entities, createdEntities),
          };
          return {
            nextSnapshot,
            result: updated,
            toastMessage: getDict().messages.updatedReturn,
          };
        },
        executeDirectRemote: async (googleWs, preSnap) => {
          const preExisting = preSnap.returns.find((r) => r.return_id === returnId) ?? existing;
          await persistUpdateReturnWithEntities(googleWs, preSnap, preExisting, patch);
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
          const nextSnapshot: DatabaseSnapshot = {
            ...currentSnap,
            meta: nextMeta,
            returns: currentSnap.returns.map((r) => (r.return_id === returnId ? updated : r)),
            entities: mergeCreatedEntities(currentSnap.entities, createdEntities),
          };
          return {
            nextSnapshot,
            result: true,
            toastMessage:
              status === 'refunded'
                ? getDict().messages.markedRefunded
                : getDict().messages.updatedReturnStatus,
          };
        },
        executeDirectRemote: async (googleWs, preSnap) => {
          const preTarget = preSnap.returns.find((r) => r.return_id === returnId) ?? target;
          await persistReturnStatusChangeWithEntities(
            googleWs,
            preSnap,
            preTarget,
            status,
            options,
          );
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
          const boundAttachments = currentSnap.attachments.filter(
            (a) => a.target_type === 'return' && a.target_id === returnId,
          );
          const unbound = await persistDeleteReturn(memWs, returnId, boundItems);
          const reparented = await persistReparentAttachmentsToOrder(memWs, boundAttachments);
          const unboundMap = new Map(unbound.map((u) => [u.item_id, u]));
          const reparentedMap = new Map(reparented.map((a) => [a.attachment_id, a]));
          const nextSnapshot: DatabaseSnapshot = {
            ...currentSnap,
            returns: currentSnap.returns.filter((r) => r.return_id !== returnId),
            items: currentSnap.items.map((i) => unboundMap.get(i.item_id) ?? i),
            attachments: currentSnap.attachments.map((a) => reparentedMap.get(a.attachment_id) ?? a),
          };
          const addedDriveOps: PendingDriveOp[] = reparented
            .filter((a) => a.drive_file_id)
            .map((a) => ({
              kind: 'rename_attachment_file' as const,
              attachmentId: a.attachment_id,
              fileId: a.drive_file_id,
            }));
          return {
            nextSnapshot,
            addedDriveOps,
            result: { boundItems, boundAttachments },
            toastMessage: getDict().messages.deletedReturn,
            stateExtras: {
              activeReturnId: get().activeReturnId === returnId ? null : get().activeReturnId,
            },
          };
        },
        executeDirectRemote: async (googleWs, _preSnap, res) => {
          await persistDeleteReturn(googleWs, returnId, res.boundItems);
          await persistReparentAttachmentsToOrder(googleWs, res.boundAttachments);
        },
      });
    },
  };
}
