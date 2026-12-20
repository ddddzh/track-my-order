import type { DatabaseSnapshot } from '../../types/domain';
import { syncDynamicWebAppManifest } from '../../lib/pwaManifest';
import { cloneSnapshot, type PendingDriveOp } from '../../lib/snapshotCache';
import {
  buildWorkspaceHash,
  buildWorkspaceLinkParams,
  getWorkspaceDisplayName,
  saveLastWorkspaceLink,
} from '../../lib/workspaceUrl';
import {
  persistAddItemsToOrder,
  persistDeleteItems,
  persistDeleteOrderCascade,
  persistItemDecisions,
  persistNewOrder,
  persistReparentAttachmentsToOrder,
  persistUpdateItem,
  persistUpdateOrder,
  persistUploadItemImage,
} from '../../services/workspaceService';
import {
  persistDirectAddedItemsRemote,
  persistDirectNewOrderRemote,
  persistDirectUpdateOrderRemote,
} from '../../services/workspaceSyncService';
import { fmt, getDict } from '../../i18n';
import { runWorkspaceExclusive, storeRuntime } from '../storeRuntime';
import {
  buildSnapshotStatePatch,
  handleErrorMessage,
  mergeCreatedEntities,
  setBrowserHash,
  type AppState,
  type ExecuteOptimisticMutationFn,
  type PersistBundleFn,
  type StoreGet,
  type StoreSet,
} from '../storeTypes';

export function createOrdersItemsCrudSlice(
  set: StoreSet,
  get: StoreGet,
  persistCurrentBundleToCache: PersistBundleFn,
  executeOptimisticMutation: ExecuteOptimisticMutationFn,
  ensureOnlineReadyForCatalogOp: () => Promise<boolean>,
): Pick<
  AppState,
  | 'addOrder'
  | 'updateOrder'
  | 'deleteOrder'
  | 'addItemsToOrder'
  | 'updateItem'
  | 'uploadItemImage'
  | 'deleteItems'
  | 'setItemsDecision'
> {
  return {
    addOrder: async (input, options) => {
      return executeOptimisticMutation<string>({
        awaitRemote: options?.awaitRemotePersist ?? true,
        computeLocal: async (memWs, currentSnap) => {
          const { order, items, nextMeta, createdEntities } = await persistNewOrder(
            memWs,
            currentSnap,
            input,
          );
          const nextSnapshot: DatabaseSnapshot = {
            ...currentSnap,
            meta: nextMeta,
            orders: [order, ...currentSnap.orders],
            items: [...currentSnap.items, ...items],
            entities: mergeCreatedEntities(currentSnap.entities, createdEntities),
          };
          return {
            nextSnapshot,
            result: order.order_id,
            toastMessage: fmt(getDict().messages.createdOrder, { merchant: order.merchant }),
            stateExtras: options?.keepSheetOpen
              ? {}
              : { selectedOrderId: order.order_id, newOrderSheetOpen: false },
          };
        },
        executeDirectRemote: async (googleWs, preSnap, orderId, nextSnap) => {
          await persistDirectNewOrderRemote(googleWs.id, preSnap, nextSnap, orderId);
        },
      });
    },

    updateOrder: async (orderId, patch) => {
      if (Object.keys(patch).length === 0) return;
      const existing = get().snapshot?.orders.find((o) => o.order_id === orderId);
      if (!existing) return;

      await executeOptimisticMutation({
        awaitRemote: true,
        computeLocal: async (memWs, currentSnap) => {
          const currentExisting =
            currentSnap.orders.find((o) => o.order_id === orderId) ?? existing;
          const { order, nextMeta, createdEntities } = await persistUpdateOrder(
            memWs,
            currentSnap,
            currentExisting,
            patch,
          );
          const nextSnapshot: DatabaseSnapshot = {
            ...currentSnap,
            meta: nextMeta,
            orders: currentSnap.orders.map((o) => (o.order_id === orderId ? order : o)),
            entities: mergeCreatedEntities(currentSnap.entities, createdEntities),
          };
          const folderRenameNeeded =
            Boolean(order.attachments_folder_id) &&
            (order.merchant !== currentExisting.merchant ||
              order.order_number !== currentExisting.order_number ||
              order.order_date !== currentExisting.order_date);
          const addedDriveOps: PendingDriveOp[] = folderRenameNeeded
            ? [
                {
                  kind: 'rename_order_folder',
                  orderId: order.order_id,
                  folderId: order.attachments_folder_id,
                },
              ]
            : [];
          return {
            nextSnapshot,
            addedDriveOps,
            result: order,
            toastMessage: getDict().messages.updatedOrder,
          };
        },
        executeDirectRemote: async (googleWs, preSnap, updatedOrder, nextSnap) => {
          await persistDirectUpdateOrderRemote(googleWs, preSnap, nextSnap, updatedOrder.order_id);
        },
      });
    },

    deleteOrder: async (orderId) => {
      const targetOrder = get().snapshot?.orders.find((o) => o.order_id === orderId);
      if (!targetOrder) return;

      await executeOptimisticMutation({
        awaitRemote: true,
        computeLocal: async (memWs, currentSnap) => {
          await persistDeleteOrderCascade(memWs, currentSnap, orderId);
          const nextSnapshot: DatabaseSnapshot = {
            ...currentSnap,
            orders: currentSnap.orders.filter((o) => o.order_id !== orderId),
            items: currentSnap.items.filter((i) => i.order_id !== orderId),
            shipments: currentSnap.shipments.filter((s) => s.order_id !== orderId),
            returns: currentSnap.returns.filter((r) => r.order_id !== orderId),
            attachments: currentSnap.attachments.filter((a) => a.order_id !== orderId),
          };
          const addedDriveOps: PendingDriveOp[] = targetOrder.attachments_folder_id
            ? [
                {
                  kind: 'trash_order_folder',
                  orderId,
                  folderId: targetOrder.attachments_folder_id,
                },
              ]
            : currentSnap.attachments
                .filter((a) => a.order_id === orderId && a.drive_file_id)
                .map((a) => ({
                  kind: 'trash_attachment_file' as const,
                  attachmentId: a.attachment_id,
                  fileId: a.drive_file_id,
                }));

          return {
            nextSnapshot,
            addedDriveOps,
            result: true,
            toastMessage: getDict().messages.deletedOrder,
            stateExtras: {
              selectedOrderId: get().selectedOrderId === orderId ? null : get().selectedOrderId,
              activeShipmentId: null,
              activeReturnId: null,
              orderFocusTarget: null,
            },
          };
        },
        executeDirectRemote: async (googleWs, preSnap) => {
          await persistDeleteOrderCascade(googleWs, preSnap, orderId);
        },
      });
    },

    addItemsToOrder: async (orderId, newItems) => {
      await executeOptimisticMutation({
        awaitRemote: true,
        computeLocal: async (memWs, currentSnap) => {
          const created = await persistAddItemsToOrder(memWs, orderId, newItems);
          const nextSnapshot: DatabaseSnapshot = {
            ...currentSnap,
            items: [...currentSnap.items, ...created],
          };
          return {
            nextSnapshot,
            result: created,
            toastMessage: fmt(getDict().messages.addedItems, { count: created.length }),
          };
        },
        executeDirectRemote: async (googleWs, _preSnap, created) => {
          await persistDirectAddedItemsRemote(googleWs.id, created);
        },
      });
    },

    updateItem: async (itemId, patch, syncImageToSiblingIds = []) => {
      if (Object.keys(patch).length === 0 && syncImageToSiblingIds.length === 0) return;
      const existing = get().snapshot?.items.find((i) => i.item_id === itemId);
      if (!existing) return;

      await executeOptimisticMutation({
        awaitRemote: true,
        computeLocal: async (memWs, currentSnap) => {
          const curExisting = currentSnap.items.find((i) => i.item_id === itemId) ?? existing;
          const siblingIdSet = new Set(syncImageToSiblingIds);
          const siblings = currentSnap.items.filter((i) => siblingIdSet.has(i.item_id));
          const updatedRows = await persistUpdateItem(memWs, curExisting, patch, siblings);
          const updatedMap = new Map(updatedRows.map((u) => [u.item_id, u]));
          const nextSnapshot: DatabaseSnapshot = {
            ...currentSnap,
            items: currentSnap.items.map((i) => updatedMap.get(i.item_id) ?? i),
          };
          return {
            nextSnapshot,
            result: siblings,
            toastMessage:
              updatedRows.length > 1
                ? fmt(getDict().messages.updatedItemSyncedImage, { count: updatedRows.length - 1 })
                : getDict().messages.updatedItem,
          };
        },
        executeDirectRemote: async (googleWs, preSnap, siblings) => {
          const preExisting = preSnap.items.find((i) => i.item_id === itemId) ?? existing;
          await persistUpdateItem(googleWs, preExisting, patch, siblings);
        },
      });
    },

    uploadItemImage: async (file, orderId) => {
      const { activeWorkspace, snapshot } = get();
      if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return null;
      if (!(await ensureOnlineReadyForCatalogOp())) return null;

      const wsId = activeWorkspace.id;
      const startEpoch = storeRuntime.syncEpoch;
      set({
        busyMessage:
          activeWorkspace.mode === 'google'
            ? getDict().messages.compressingImage
            : getDict().messages.uploadingImage,
        errorMessage: null,
      });

      try {
        return await runWorkspaceExclusive(wsId, async () => {
          const latestSnap = get().snapshot;
          const latestWs = get().activeWorkspace;
          if (
            storeRuntime.syncEpoch !== startEpoch ||
            !latestSnap ||
            !latestWs ||
            latestWs.id !== wsId ||
            !latestWs.canEdit
          ) {
            return null;
          }

          const order = orderId
            ? latestSnap.orders.find((o) => o.order_id === orderId)
            : undefined;
          const { imageUrl, updatedOrder, updatedMeta } = await persistUploadItemImage(
            latestWs,
            latestSnap.meta,
            file,
            order,
          );

          const postSnap = get().snapshot;
          const postWs = get().activeWorkspace;
          if (storeRuntime.syncEpoch !== startEpoch || !postSnap || !postWs || postWs.id !== wsId) {
            return null;
          }

          if (updatedOrder || updatedMeta) {
            const applyFolderPatch = (snap: DatabaseSnapshot): DatabaseSnapshot => ({
              ...snap,
              meta: updatedMeta ?? snap.meta,
              orders: updatedOrder
                ? snap.orders.map((o) =>
                    o.order_id === updatedOrder.order_id
                      ? {
                          ...o,
                          attachments_folder_id: updatedOrder.attachments_folder_id,
                          updated_at: updatedOrder.updated_at,
                        }
                      : o,
                  )
                : snap.orders,
            });

            const nextSnapshot = applyFolderPatch(postSnap);
            const prevBase = get().baseSnapshot;
            const nextBase = prevBase ? applyFolderPatch(prevBase) : cloneSnapshot(nextSnapshot);

            let nextWorkspace = postWs;
            const folderIdsChanged =
              Boolean(updatedMeta) &&
              (updatedMeta!.images_folder_id !== postWs.imagesFolderId ||
                updatedMeta!.attachments_folder_id !== postWs.attachmentsFolderId);
            if (folderIdsChanged && updatedMeta) {
              nextWorkspace = {
                ...postWs,
                imagesFolderId: updatedMeta.images_folder_id || postWs.imagesFolderId,
                attachmentsFolderId:
                  updatedMeta.attachments_folder_id || postWs.attachmentsFolderId,
              };
              if (nextWorkspace.mode === 'google') {
                const linkParams = buildWorkspaceLinkParams(nextWorkspace, nextSnapshot.meta);
                setBrowserHash(buildWorkspaceHash(linkParams));
                syncDynamicWebAppManifest(linkParams, getWorkspaceDisplayName(nextWorkspace));
                if (get().staySignedIn) saveLastWorkspaceLink(linkParams, get().userProfile?.email);
              }
            }

            set({
              ...buildSnapshotStatePatch(nextSnapshot),
              baseSnapshot: nextBase,
              activeWorkspace: nextWorkspace,
            });
            await persistCurrentBundleToCache({
              workspace: nextWorkspace,
              localSnapshot: nextSnapshot,
              baseSnapshot: nextBase,
            });
          }
          set({ toastMessage: getDict().messages.imageReady, toastAction: null });
          return imageUrl;
        });
      } catch (err) {
        if (storeRuntime.syncEpoch !== startEpoch || get().activeWorkspace?.id !== wsId) {
          return null;
        }
        const { message, isSessionExpired, isMissingDriveScope } = handleErrorMessage(err);
        set({
          errorMessage: message,
          sessionExpired: isSessionExpired,
          ...(isMissingDriveScope ? { missingDriveScope: true } : {}),
        });
        return null;
      } finally {
        if (storeRuntime.syncEpoch === startEpoch && get().activeWorkspace?.id === wsId) {
          set({ busyMessage: null });
        }
      }
    },

    deleteItems: async (itemIds) => {
      if (itemIds.length === 0) return;
      const idSet = new Set(itemIds);

      await executeOptimisticMutation({
        awaitRemote: true,
        computeLocal: async (memWs, currentSnap) => {
          const boundAttachments = currentSnap.attachments.filter(
            (a) => a.target_type === 'item' && idSet.has(a.target_id),
          );
          const reparented = await persistReparentAttachmentsToOrder(memWs, boundAttachments);
          const reparentedById = new Map(reparented.map((a) => [a.attachment_id, a]));
          await persistDeleteItems(memWs, itemIds);
          const nextSnapshot: DatabaseSnapshot = {
            ...currentSnap,
            items: currentSnap.items.filter((i) => !idSet.has(i.item_id)),
            attachments: currentSnap.attachments.map(
              (a) => reparentedById.get(a.attachment_id) ?? a,
            ),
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
            result: boundAttachments,
            toastMessage: fmt(getDict().messages.deletedItems, { count: itemIds.length }),
          };
        },
        executeDirectRemote: async (googleWs, _preSnap, boundAttachments) => {
          await persistReparentAttachmentsToOrder(googleWs, boundAttachments);
          await persistDeleteItems(googleWs, itemIds);
        },
      });
    },

    setItemsDecision: async (itemIds, decision) => {
      const idSet = new Set(itemIds);
      const targets = get().snapshot?.items.filter((i) => idSet.has(i.item_id)) ?? [];
      if (targets.length === 0) return;

      await executeOptimisticMutation({
        awaitRemote: true,
        computeLocal: async (memWs, currentSnap) => {
          const curTargets = currentSnap.items.filter((i) => idSet.has(i.item_id));
          const updated = await persistItemDecisions(memWs, curTargets, decision);
          const updatedMap = new Map(updated.map((u) => [u.item_id, u]));
          const nextSnapshot: DatabaseSnapshot = {
            ...currentSnap,
            items: currentSnap.items.map((i) => updatedMap.get(i.item_id) ?? i),
          };
          return {
            nextSnapshot,
            result: curTargets,
            toastMessage: getDict().messages.updatedDecisions,
          };
        },
        executeDirectRemote: async (googleWs, _preSnap, curTargets) => {
          await persistItemDecisions(googleWs, curTargets, decision);
        },
      });
    },
  };
}
