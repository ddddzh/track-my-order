import type { ItemDecision } from '../../types/domain';
import { clearAllAttachmentPreviewCaches } from '../../lib/attachmentPreview';
import { pickDriveFolder } from '../../lib/google/picker';
import { nowIso } from '../../lib/id';
import { syncDynamicWebAppManifest } from '../../lib/pwaManifest';
import {
  clearActiveBootCache,
  cloneSyncMeta,
  createEmptySyncMeta,
  purgeWorkspaceCache,
} from '../../lib/snapshotCache';
import { mintRestoredRecordsWithFreshIds } from '../../lib/syncMerge';
import {
  resetAllViewSessionStates,
  resetSettingsViewSessionState,
} from '../../lib/viewSessionState';
import {
  buildWorkspaceHash,
  buildWorkspaceLinkParams,
  getLastWorkspaceLink,
  getWorkspaceDisplayName,
  saveLastWorkspaceLink,
} from '../../lib/workspaceUrl';
import {
  clearWorkspaceFolderCaches,
  loadRecentWorkspaces,
  moveGoogleWorkspace,
  removeRecentWorkspace,
  renameGoogleWorkspace,
  trashGoogleWorkspace,
} from '../../services/workspaceService';
import {
  ensureGoogleApplicationsFolder,
  persistRestoredRecordsRemote,
  type CellPatchById,
} from '../../services/workspaceSyncService';
import { fmt, getDict } from '../../i18n';
import {
  bumpSyncEpoch,
  revokeAllPendingAttachmentRecordUrls,
  storeRuntime,
} from '../storeRuntime';
import {
  buildSnapshotStatePatch,
  handleErrorMessage,
  isOnlineWithValidToken,
  setBrowserHash,
  type AppState,
  type ExecuteOptimisticMutationFn,
  type PersistBundleFn,
  type StoreGet,
  type StoreSet,
} from '../storeTypes';

export function createWorkspaceLifecycleSlice(
  set: StoreSet,
  get: StoreGet,
  persistCurrentBundleToCache: PersistBundleFn,
  executeOptimisticMutation: ExecuteOptimisticMutationFn,
): Pick<
  AppState,
  | 'renameWorkspace'
  | 'moveWorkspaceToApplications'
  | 'moveWorkspaceToPickedFolder'
  | 'trashWorkspace'
  | 'removeRecentWorkspaceById'
  | 'closeWorkspace'
  | 'restoreDeletedRecords'
> {
  return {
    renameWorkspace: async (ws, newName) => {
      const clean = newName.trim();
      if (!clean) return false;
      const startEpoch = storeRuntime.syncEpoch;
      set({ busyMessage: getDict().messages.renamingDb, errorMessage: null });
      try {
        const updated = await renameGoogleWorkspace(ws, clean);
        if (storeRuntime.syncEpoch !== startEpoch) return false;
        const isCurrent = get().activeWorkspace?.id === ws.id;
        if (isCurrent) {
          const nextLink = buildWorkspaceLinkParams(updated, get().snapshot?.meta);
          setBrowserHash(buildWorkspaceHash(nextLink));
          syncDynamicWebAppManifest(nextLink, getWorkspaceDisplayName(updated));
          if (get().staySignedIn) saveLastWorkspaceLink(nextLink, get().userProfile?.email);
        }
        set({
          activeWorkspace: isCurrent ? updated : get().activeWorkspace,
          shareTargetWorkspace:
            get().shareTargetWorkspace?.id === ws.id ? updated : get().shareTargetWorkspace,
          discoveredWorkspaces: get().discoveredWorkspaces.map((item) =>
            item.id === ws.id ? { ...item, ...updated } : item,
          ),
          recentWorkspaces: loadRecentWorkspaces(),
          toastMessage: fmt(getDict().messages.renamedDb, { name: updated.name }),
          toastAction: null,
        });
        if (isCurrent) {
          void persistCurrentBundleToCache({ workspace: updated });
        }
        return true;
      } catch (err) {
        if (storeRuntime.syncEpoch === startEpoch) {
          const { message, isSessionExpired, isMissingDriveScope } = handleErrorMessage(err);
          set({
            errorMessage: get().activeWorkspace || !isMissingDriveScope ? message : null,
            sessionExpired: isSessionExpired,
            ...(isMissingDriveScope ? { missingDriveScope: true } : {}),
          });
        }
        return false;
      } finally {
        if (storeRuntime.syncEpoch === startEpoch) {
          set({ busyMessage: null });
        }
      }
    },

    moveWorkspaceToApplications: async (ws) => {
      const startEpoch = storeRuntime.syncEpoch;
      set({ busyMessage: getDict().messages.movingDb, errorMessage: null });
      try {
        const email = get().userProfile?.email;
        const apps = await ensureGoogleApplicationsFolder(email);
        if (storeRuntime.syncEpoch !== startEpoch) return false;
        const target = { id: apps.id, name: apps.name };
        const updated = await moveGoogleWorkspace(ws, target);
        if (storeRuntime.syncEpoch !== startEpoch) return false;
        const isCurrent = get().activeWorkspace?.id === ws.id;
        set({
          applicationsFolder: target,
          activeWorkspace: isCurrent ? updated : get().activeWorkspace,
          shareTargetWorkspace:
            get().shareTargetWorkspace?.id === ws.id ? updated : get().shareTargetWorkspace,
          discoveredWorkspaces: get().discoveredWorkspaces.map((item) =>
            item.id === ws.id ? { ...item, ...updated } : item,
          ),
          recentWorkspaces: loadRecentWorkspaces(),
          toastMessage: fmt(getDict().messages.movedDb, { name: updated.name, target: target.name }),
          toastAction: null,
        });
        if (isCurrent) {
          void persistCurrentBundleToCache({ workspace: updated });
        }
        return true;
      } catch (err) {
        if (storeRuntime.syncEpoch === startEpoch) {
          const { message, isSessionExpired, isMissingDriveScope } = handleErrorMessage(err);
          set({
            errorMessage: get().activeWorkspace || !isMissingDriveScope ? message : null,
            sessionExpired: isSessionExpired,
            ...(isMissingDriveScope ? { missingDriveScope: true } : {}),
          });
        }
        return false;
      } finally {
        if (storeRuntime.syncEpoch === startEpoch) {
          set({ busyMessage: null });
        }
      }
    },

    moveWorkspaceToPickedFolder: async (ws) => {
      const startEpoch = storeRuntime.syncEpoch;
      set({ busyMessage: getDict().messages.pickingFolder, errorMessage: null });
      try {
        const picked = await pickDriveFolder();
        if (!picked || storeRuntime.syncEpoch !== startEpoch) return false;
        if (ws.rootFolderId && picked.id === ws.rootFolderId) {
          set({ errorMessage: getDict().manageModal.moveCircularError });
          return false;
        }
        if (ws.parentFolderId && picked.id === ws.parentFolderId) {
          set({
            toastMessage: fmt(getDict().manageModal.moveSameFolderNotice, { name: picked.name }),
            toastAction: null,
          });
          return true;
        }
        set({ busyMessage: getDict().messages.movingDb });
        const target = { id: picked.id, name: picked.name };
        const updated = await moveGoogleWorkspace(ws, target);
        if (storeRuntime.syncEpoch !== startEpoch) return false;
        const isCurrent = get().activeWorkspace?.id === ws.id;
        set({
          activeWorkspace: isCurrent ? updated : get().activeWorkspace,
          shareTargetWorkspace:
            get().shareTargetWorkspace?.id === ws.id ? updated : get().shareTargetWorkspace,
          discoveredWorkspaces: get().discoveredWorkspaces.map((item) =>
            item.id === ws.id ? { ...item, ...updated } : item,
          ),
          recentWorkspaces: loadRecentWorkspaces(),
          toastMessage: fmt(getDict().messages.movedDb, { name: updated.name, target: target.name }),
          toastAction: null,
        });
        if (isCurrent) {
          void persistCurrentBundleToCache({ workspace: updated });
        }
        return true;
      } catch (err) {
        if (storeRuntime.syncEpoch === startEpoch) {
          const { message, isSessionExpired, isMissingDriveScope } = handleErrorMessage(err);
          set({
            errorMessage: get().activeWorkspace || !isMissingDriveScope ? message : null,
            sessionExpired: isSessionExpired,
            ...(isMissingDriveScope ? { missingDriveScope: true } : {}),
          });
        }
        return false;
      } finally {
        if (storeRuntime.syncEpoch === startEpoch) {
          set({ busyMessage: null });
        }
      }
    },

    trashWorkspace: async (ws) => {
      let activeEpoch = storeRuntime.syncEpoch;
      set({ busyMessage: getDict().messages.trashingDb, errorMessage: null });
      try {
        await trashGoogleWorkspace(ws);
        if (storeRuntime.syncEpoch !== activeEpoch) return false;
        const email = get().userProfile?.email || get().rememberedAccount?.email;
        const isCurrent = get().activeWorkspace?.id === ws.id;
        await purgeWorkspaceCache(email, ws.id);
        if (storeRuntime.syncEpoch !== activeEpoch) return false;
        resetAllViewSessionStates(ws.id);
        if (isCurrent) {
          bumpSyncEpoch();
          activeEpoch = storeRuntime.syncEpoch;
          revokeAllPendingAttachmentRecordUrls(get().pendingAttachmentRecords);
          clearAllAttachmentPreviewCaches();
          clearWorkspaceFolderCaches(ws.id);
          setBrowserHash('');
          syncDynamicWebAppManifest(null);
        }
        if (isCurrent || getLastWorkspaceLink(email)?.sheetId === ws.id) {
          saveLastWorkspaceLink(null, email);
        }
        set({
          activeWorkspace: isCurrent ? null : get().activeWorkspace,
          ...(isCurrent
            ? {
                ...buildSnapshotStatePatch(null),
                baseSnapshot: null,
                pendingAttachmentRecords: [],
                syncMeta: createEmptySyncMeta(),
                unsyncedCount: 0,
                syncState: 'idle' as const,
                lastSyncedAt: null,
                permissionDeniedRemoteSnapshot: null,
              }
            : {}),
          selectedOrderId: isCurrent ? null : get().selectedOrderId,
          orderFocusTarget: isCurrent ? null : get().orderFocusTarget,
          activeShipmentId: isCurrent ? null : get().activeShipmentId,
          activeReturnId: isCurrent ? null : get().activeReturnId,
          shareModalOpen: get().shareTargetWorkspace?.id === ws.id ? false : get().shareModalOpen,
          shareTargetWorkspace:
            get().shareTargetWorkspace?.id === ws.id ? null : get().shareTargetWorkspace,
          discoveredWorkspaces: get().discoveredWorkspaces.filter((item) => item.id !== ws.id),
          recentWorkspaces: loadRecentWorkspaces(),
          toastMessage: fmt(getDict().messages.trashedDb, { name: ws.name }),
          toastAction: null,
        });
        return true;
      } catch (err) {
        if (storeRuntime.syncEpoch === activeEpoch) {
          const { message, isSessionExpired, isMissingDriveScope } = handleErrorMessage(err);
          set({
            errorMessage: get().activeWorkspace || !isMissingDriveScope ? message : null,
            sessionExpired: isSessionExpired,
            ...(isMissingDriveScope ? { missingDriveScope: true } : {}),
          });
        }
        return false;
      } finally {
        if (storeRuntime.syncEpoch === activeEpoch) {
          set({ busyMessage: null });
        }
      }
    },

    removeRecentWorkspaceById: (workspaceId) => {
      const next = removeRecentWorkspace(workspaceId);
      set({
        recentWorkspaces: next,
        toastMessage: getDict().messages.removedRecent,
        toastAction: null,
      });
    },

    closeWorkspace: () => {
      const ws = get().activeWorkspace;
      const snap = get().snapshot;
      const baseSnap = get().baseSnapshot;
      const meta = cloneSyncMeta(get().syncMeta);
      const syncedAt = get().lastSyncedAt;
      const tab = get().activeTab;
      const wsId = ws?.id;

      void persistCurrentBundleToCache({
        workspace: ws,
        localSnapshot: snap,
        baseSnapshot: baseSnap,
        syncMeta: meta,
        lastSyncedAt: syncedAt,
        activeTab: tab,
        setAsActiveBoot: false,
      });

      bumpSyncEpoch();
      revokeAllPendingAttachmentRecordUrls(get().pendingAttachmentRecords);
      clearAllAttachmentPreviewCaches();
      clearWorkspaceFolderCaches(wsId);
      if (wsId) resetSettingsViewSessionState(wsId);
      clearActiveBootCache();
      saveLastWorkspaceLink(null, get().userProfile?.email);
      setBrowserHash('');
      syncDynamicWebAppManifest(null);
      set({
        activeWorkspace: null,
        ...buildSnapshotStatePatch(null),
        baseSnapshot: null,
        pendingAttachmentRecords: [],
        syncMeta: createEmptySyncMeta(),
        unsyncedCount: 0,
        syncState: 'idle',
        lastSyncedAt: null,
        isHydratingCache: false,
        permissionDeniedRemoteSnapshot: null,
        pendingLink: null,
        accessBlocked: null,
        selectedOrderId: null,
        orderFocusTarget: null,
        activeShipmentId: null,
        activeReturnId: null,
      });
      if (isOnlineWithValidToken()) {
        void get()
          .refreshApplicationsFolder()
          .then((f) => get().refreshDiscoveredWorkspaces(f));
      }
    },

    restoreDeletedRecords: async (payload) => {
      const { activeWorkspace, snapshot } = get();
      if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return;
      const now = nowIso();
      const minted = mintRestoredRecordsWithFreshIds(payload, now, snapshot);
      const totalMinted =
        minted.orders.length +
        minted.shipments.length +
        minted.returns.length +
        minted.items.length;
      if (totalMinted === 0) return;

      await executeOptimisticMutation({
        computeLocal: async (_memWs, currentSnap) => {
          const validOrderIds = new Set([
            ...currentSnap.orders.map((o) => o.order_id),
            ...minted.orders.map((o) => o.order_id),
          ]);
          const validShipments = minted.shipments.filter((s) => validOrderIds.has(s.order_id));
          const validReturns = minted.returns.filter((r) => validOrderIds.has(r.order_id));
          const validItems = minted.items.filter((i) => validOrderIds.has(i.order_id));

          const itemToNewShipment = new Map<string, string>();
          for (const [newSid, itemIds] of Object.entries(minted.reboundShipmentItemIds)) {
            if (validShipments.some((s) => s.shipment_id === newSid)) {
              for (const iid of itemIds) itemToNewShipment.set(iid, newSid);
            }
          }
          const itemToNewReturn = new Map<string, string>();
          for (const [newRid, itemIds] of Object.entries(minted.reboundReturnItemIds)) {
            if (validReturns.some((r) => r.return_id === newRid)) {
              for (const iid of itemIds) itemToNewReturn.set(iid, newRid);
            }
          }

          const reboundCellPatches: CellPatchById[] = [];
          const updatedExistingItems = currentSnap.items.map((it) => {
            const newSid = !it.shipment_id ? itemToNewShipment.get(it.item_id) : undefined;
            const newRid = !it.return_id ? itemToNewReturn.get(it.item_id) : undefined;
            if (!newSid && !newRid) return it;
            const nextDecision: ItemDecision = newRid ? 'return' : it.decision;
            const cells: Record<string, string> = { updated_at: now };
            if (newSid) cells.shipment_id = newSid;
            if (newRid) {
              cells.return_id = newRid;
              cells.decision = nextDecision;
            }
            reboundCellPatches.push({ tab: 'Items', id: it.item_id, cells });
            return {
              ...it,
              ...(newSid ? { shipment_id: newSid } : {}),
              ...(newRid ? { return_id: newRid, decision: nextDecision } : {}),
              updated_at: now,
            };
          });

          const countRestored =
            minted.orders.length +
            validShipments.length +
            validReturns.length +
            validItems.length;

          return {
            nextSnapshot: {
              ...currentSnap,
              orders: [...minted.orders, ...currentSnap.orders],
              shipments: [...currentSnap.shipments, ...validShipments],
              returns: [...currentSnap.returns, ...validReturns],
              items: [...updatedExistingItems, ...validItems],
            },
            result: { validShipments, validReturns, validItems, reboundCellPatches },
            toastMessage: countRestored > 0 ? getDict().sync.restoredDeletedRecord : null,
          };
        },
        executeDirectRemote: async (googleWs, _preSnap, res) => {
          await persistRestoredRecordsRemote(googleWs.id, {
            orders: minted.orders,
            shipments: res.validShipments,
            returns: res.validReturns,
            items: res.validItems,
            reboundCellPatches: res.reboundCellPatches,
          });
        },
        awaitRemote: false,
      });
    },
  };
}
