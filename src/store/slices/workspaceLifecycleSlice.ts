import type { ItemDecision, WorkspaceDescriptor } from '../../types/domain';
import { clearAllAttachmentPreviewCaches } from '../../lib/attachmentPreview';
import { pickDriveFolder } from '../../lib/google/picker';
import { nowIso } from '../../lib/id';
import {
  clearActiveBootCache,
  cloneSyncMeta,
  createEmptySyncMeta,
  purgeWorkspaceCache,
} from '../../lib/snapshotCache';
import { mintRestoredRecordsWithFreshIds, type RestoreDeletedPayload } from '../../lib/syncMerge';
import {
  resetAllViewSessionStates,
  resetSettingsViewSessionState,
} from '../../lib/viewSessionState';
import {
  getLastWorkspaceLink,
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
  clearBrowserWorkspaceLocation,
  syncBrowserWorkspaceLocation,
} from '../storeStateTransitions';
import {
  buildSnapshotStatePatch,
  handleErrorMessage,
  isOnlineWithValidToken,
  type AppState,
  type ExecuteOptimisticMutationFn,
  type PersistBundleFn,
  type StoreGet,
  type StoreSet,
} from '../storeTypes';

function applyLifecycleCatchError(err: unknown, set: StoreSet, get: StoreGet): void {
  const { message, isSessionExpired, isMissingDriveScope } = handleErrorMessage(err);
  set({
    errorMessage: get().activeWorkspace || !isMissingDriveScope ? message : null,
    sessionExpired: isSessionExpired,
    ...(isMissingDriveScope ? { missingDriveScope: true } : {}),
  });
}

function applyMovedWorkspaceState(params: {
  set: StoreSet;
  get: StoreGet;
  persistCurrentBundleToCache: PersistBundleFn;
  wsId: string;
  updated: WorkspaceDescriptor;
  target: { id: string; name: string };
  applicationsFolderPatch?: { applicationsFolder: { id: string; name: string } };
}): void {
  const { set, get, persistCurrentBundleToCache, wsId, updated, target } = params;
  const isCurrent = get().activeWorkspace?.id === wsId;
  set({
    ...(params.applicationsFolderPatch ?? {}),
    activeWorkspace: isCurrent ? updated : get().activeWorkspace,
    shareTargetWorkspace:
      get().shareTargetWorkspace?.id === wsId ? updated : get().shareTargetWorkspace,
    discoveredWorkspaces: get().discoveredWorkspaces.map((item) =>
      item.id === wsId ? { ...item, ...updated } : item,
    ),
    recentWorkspaces: loadRecentWorkspaces(),
    toastMessage: fmt(getDict().messages.movedDb, { name: updated.name, target: target.name }),
    toastAction: null,
  });
  if (isCurrent) {
    void persistCurrentBundleToCache({ workspace: updated });
  }
}

async function executeRenameWorkspace(
  set: StoreSet,
  get: StoreGet,
  persistCurrentBundleToCache: PersistBundleFn,
  ws: WorkspaceDescriptor,
  newName: string,
): Promise<boolean> {
  const clean = newName.trim();
  if (!clean) return false;
  const startEpoch = storeRuntime.syncEpoch;
  set({ busyMessage: getDict().messages.renamingDb, errorMessage: null });
  try {
    const updated = await renameGoogleWorkspace(ws, clean);
    if (storeRuntime.syncEpoch !== startEpoch) return false;
    const isCurrent = get().activeWorkspace?.id === ws.id;
    if (isCurrent) {
      syncBrowserWorkspaceLocation(updated, get().snapshot?.meta, {
        staySignedIn: get().staySignedIn,
        email: get().userProfile?.email,
      });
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
    if (storeRuntime.syncEpoch === startEpoch) applyLifecycleCatchError(err, set, get);
    return false;
  } finally {
    if (storeRuntime.syncEpoch === startEpoch) set({ busyMessage: null });
  }
}

function applyTrashedWorkspaceState(
  set: StoreSet,
  get: StoreGet,
  ws: WorkspaceDescriptor,
  isCurrent: boolean,
): void {
  const currentResetPatch: Partial<AppState> = isCurrent
    ? {
        activeWorkspace: null,
        ...buildSnapshotStatePatch(null),
        baseSnapshot: null,
        pendingAttachmentRecords: [],
        syncMeta: createEmptySyncMeta(),
        unsyncedCount: 0,
        syncState: 'idle',
        lastSyncedAt: null,
        permissionDeniedRemoteSnapshot: null,
        selectedOrderId: null,
        orderFocusTarget: null,
        activeShipmentId: null,
        activeReturnId: null,
      }
    : {};
  const closingShare = get().shareTargetWorkspace?.id === ws.id;
  set({
    ...currentResetPatch,
    ...(closingShare ? { shareModalOpen: false, shareTargetWorkspace: null } : {}),
    discoveredWorkspaces: get().discoveredWorkspaces.filter((item) => item.id !== ws.id),
    recentWorkspaces: loadRecentWorkspaces(),
    toastMessage: fmt(getDict().messages.trashedDb, { name: ws.name }),
    toastAction: null,
  });
}

async function executeTrashWorkspace(
  set: StoreSet,
  get: StoreGet,
  ws: WorkspaceDescriptor,
): Promise<boolean> {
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
      clearBrowserWorkspaceLocation();
    }
    if (isCurrent || getLastWorkspaceLink(email)?.sheetId === ws.id) {
      saveLastWorkspaceLink(null, email);
    }
    applyTrashedWorkspaceState(set, get, ws, isCurrent);
    return true;
  } catch (err) {
    if (storeRuntime.syncEpoch === activeEpoch) applyLifecycleCatchError(err, set, get);
    return false;
  } finally {
    if (storeRuntime.syncEpoch === activeEpoch) set({ busyMessage: null });
  }
}

function executeCloseWorkspace(
  set: StoreSet,
  get: StoreGet,
  persistCurrentBundleToCache: PersistBundleFn,
): void {
  const ws = get().activeWorkspace;
  const wsId = ws?.id;
  void persistCurrentBundleToCache({
    workspace: ws,
    localSnapshot: get().snapshot,
    baseSnapshot: get().baseSnapshot,
    syncMeta: cloneSyncMeta(get().syncMeta),
    lastSyncedAt: get().lastSyncedAt,
    activeTab: get().activeTab,
    setAsActiveBoot: false,
  });

  bumpSyncEpoch();
  revokeAllPendingAttachmentRecordUrls(get().pendingAttachmentRecords);
  clearAllAttachmentPreviewCaches();
  clearWorkspaceFolderCaches(wsId);
  if (wsId) resetSettingsViewSessionState(wsId);
  clearActiveBootCache();
  saveLastWorkspaceLink(null, get().userProfile?.email);
  clearBrowserWorkspaceLocation();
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
}

async function executeRestoreDeletedRecords(
  get: StoreGet,
  executeOptimisticMutation: ExecuteOptimisticMutationFn,
  payload: RestoreDeletedPayload,
): Promise<void> {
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
        minted.orders.length + validShipments.length + validReturns.length + validItems.length;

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
}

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
    renameWorkspace: (ws, newName) =>
      executeRenameWorkspace(set, get, persistCurrentBundleToCache, ws, newName),

    moveWorkspaceToApplications: async (ws) => {
      const startEpoch = storeRuntime.syncEpoch;
      set({ busyMessage: getDict().messages.movingDb, errorMessage: null });
      try {
        const apps = await ensureGoogleApplicationsFolder(get().userProfile?.email);
        if (storeRuntime.syncEpoch !== startEpoch) return false;
        const target = { id: apps.id, name: apps.name };
        const updated = await moveGoogleWorkspace(ws, target);
        if (storeRuntime.syncEpoch !== startEpoch) return false;
        applyMovedWorkspaceState({
          set,
          get,
          persistCurrentBundleToCache,
          wsId: ws.id,
          updated,
          target,
          applicationsFolderPatch: { applicationsFolder: target },
        });
        return true;
      } catch (err) {
        if (storeRuntime.syncEpoch === startEpoch) applyLifecycleCatchError(err, set, get);
        return false;
      } finally {
        if (storeRuntime.syncEpoch === startEpoch) set({ busyMessage: null });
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
        applyMovedWorkspaceState({
          set,
          get,
          persistCurrentBundleToCache,
          wsId: ws.id,
          updated,
          target,
        });
        return true;
      } catch (err) {
        if (storeRuntime.syncEpoch === startEpoch) applyLifecycleCatchError(err, set, get);
        return false;
      } finally {
        if (storeRuntime.syncEpoch === startEpoch) set({ busyMessage: null });
      }
    },

    trashWorkspace: (ws) => executeTrashWorkspace(set, get, ws),

    removeRecentWorkspaceById: (workspaceId) => {
      const next = removeRecentWorkspace(workspaceId);
      set({
        recentWorkspaces: next,
        toastMessage: getDict().messages.removedRecent,
        toastAction: null,
      });
    },

    closeWorkspace: () => executeCloseWorkspace(set, get, persistCurrentBundleToCache),
    restoreDeletedRecords: (payload) =>
      executeRestoreDeletedRecords(get, executeOptimisticMutation, payload),
  };
}
