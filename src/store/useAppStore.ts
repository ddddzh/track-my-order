import { create } from 'zustand';
import {
  getEntityCandidates,
  getEntityReferenceCounts,
} from '../lib/google/schema';
import { resetSettingsViewSessionState } from '../lib/viewSessionState';
import { savePendingWorkspaceLink } from '../lib/workspaceUrl';
import { loadRecentWorkspaces, rememberWorkspace } from '../services/workspaceService';
import { createPersistCurrentBundleToCache, createRunFlushLocked } from './flushEngine';
import {
  createCatalogMutationHelpers,
  createOptimisticMutationExecutor,
} from './mutationEngine';
import { createAttachmentsCrudSlice } from './slices/attachmentsCrudSlice';
import { createAuthBootSlice } from './slices/authBootSlice';
import { createAuthCrossTabSlice } from './slices/authCrossTabSlice';
import { createAuthInteractiveSlice } from './slices/authInteractiveSlice';
import { createEntityCatalogSlice } from './slices/entityCatalogSlice';
import { createOrdersItemsCrudSlice } from './slices/ordersItemsCrudSlice';
import { createShipmentsReturnsCrudSlice } from './slices/shipmentsReturnsCrudSlice';
import { createWorkspaceDiscoverySlice } from './slices/workspaceDiscoverySlice';
import { createWorkspaceLifecycleSlice } from './slices/workspaceLifecycleSlice';
import { createWorkspaceShareSlice } from './slices/workspaceShareSlice';
import { createWorkspaceSyncSlice } from './slices/workspaceSyncSlice';
import {
  computeFrame0BootState,
  isPendingQueuedAttachment,
  storeRuntime,
} from './storeRuntime';
import {
  setBrowserHash,
  type ActiveTab,
  type AppState,
  type PersistBundleFn,
  type StoreGet,
  type StoreSet,
} from './storeTypes';

export { isPendingQueuedAttachment };

const initialBoot = computeFrame0BootState();

function hasNewToast(patch: Partial<AppState>): boolean {
  return (
    'toastMessage' in patch &&
    typeof patch.toastMessage === 'string' &&
    patch.toastMessage.trim().length > 0 &&
    !('toastSeq' in patch)
  );
}

function createTrackedStoreSetter(
  rawSet: (
    partial: Partial<AppState> | ((state: AppState) => Partial<AppState>),
  ) => void,
): StoreSet {
  return (partial) => {
    if (typeof partial === 'function') {
      rawSet((state) => {
        const next = partial(state);
        if ('baseSnapshot' in next) {
          storeRuntime.baseSnapshotVersion += 1;
        }
        return hasNewToast(next) ? { ...next, toastSeq: state.toastSeq + 1 } : next;
      });
      return;
    }
    if ('baseSnapshot' in partial) {
      storeRuntime.baseSnapshotVersion += 1;
    }
    if (hasNewToast(partial)) {
      rawSet((state) => ({ ...partial, toastSeq: state.toastSeq + 1 }));
      return;
    }
    rawSet(partial);
  };
}

type CoreUiActionKeys =
  | 'setActiveTab' | 'setSelectedOrderId' | 'openOrderDetail' | 'openShipmentDetail' | 'openReturnDetail'
  | 'closeShipmentDetail' | 'closeReturnDetail' | 'clearOrderFocusTarget' | 'setNewOrderSheetOpen'
  | 'openShareModal' | 'closeShareModal' | 'markWorkspaceShared' | 'clearPendingLink'
  | 'dismissAccessBlocked' | 'clearError' | 'clearToast' | 'getEntities' | 'getEntityCandidates'
  | 'getEntityReferenceCounts';

function createCoreUiActions(
  set: StoreSet,
  get: StoreGet,
  persistCurrentBundleToCache: PersistBundleFn,
): Pick<AppState, CoreUiActionKeys> {
  return {
    setActiveTab: (tab) => {
      const normalized: ActiveTab = tab === 'refunds' ? 'inbox' : tab;
      if (normalized === 'settings' && get().activeTab === 'settings') {
        const wsId = get().activeWorkspace?.id;
        if (wsId) resetSettingsViewSessionState(wsId);
        set({ settingsResetNonce: get().settingsResetNonce + 1 });
        return;
      }
      set({ activeTab: normalized });
      void persistCurrentBundleToCache({ activeTab: normalized });
    },
    setSelectedOrderId: (id) =>
      set({
        selectedOrderId: id,
        orderFocusTarget: id ? get().orderFocusTarget : null,
        activeShipmentId: id ? null : get().activeShipmentId,
        activeReturnId: id ? null : get().activeReturnId,
      }),
    openOrderDetail: (orderId, focus) =>
      set({
        selectedOrderId: orderId,
        activeShipmentId: null,
        activeReturnId: null,
        orderFocusTarget: focus ? { ...focus, nonce: Date.now() } : null,
      }),
    openShipmentDetail: (shipmentId) =>
      set({
        activeShipmentId: shipmentId,
        activeReturnId: null,
        selectedOrderId: null,
        orderFocusTarget: null,
      }),
    openReturnDetail: (returnId) =>
      set({
        activeReturnId: returnId,
        activeShipmentId: null,
        selectedOrderId: null,
        orderFocusTarget: null,
      }),
    closeShipmentDetail: () => set({ activeShipmentId: null }),
    closeReturnDetail: () => set({ activeReturnId: null }),
    clearOrderFocusTarget: () => set({ orderFocusTarget: null }),
    setNewOrderSheetOpen: (open) => set({ newOrderSheetOpen: open }),
    openShareModal: (ws) =>
      set({
        shareModalOpen: true,
        shareTargetWorkspace: ws ?? get().activeWorkspace,
      }),
    closeShareModal: () =>
      set({
        shareModalOpen: false,
        shareTargetWorkspace: null,
      }),
    markWorkspaceShared: (workspaceId) => {
      if (!workspaceId) return;
      const curActive = get().activeWorkspace;
      const nextActive =
        curActive?.id === workspaceId ? { ...curActive, isShared: true } : curActive;
      const curShare = get().shareTargetWorkspace;
      const nextShare =
        curShare?.id === workspaceId ? { ...curShare, isShared: true } : curShare;
      if (nextActive && nextActive.id === workspaceId && nextActive.mode === 'google') {
        rememberWorkspace(nextActive);
      }
      set({
        activeWorkspace: nextActive,
        shareTargetWorkspace: nextShare,
        discoveredWorkspaces: get().discoveredWorkspaces.map((item) =>
          item.id === workspaceId ? { ...item, isShared: true } : item,
        ),
        recentWorkspaces: loadRecentWorkspaces(),
      });
      if (curActive?.id === workspaceId && nextActive) {
        void persistCurrentBundleToCache({ workspace: nextActive });
      }
    },
    clearPendingLink: () => {
      savePendingWorkspaceLink(null);
      setBrowserHash('');
      set({ pendingLink: null });
    },
    dismissAccessBlocked: () => {
      savePendingWorkspaceLink(null);
      setBrowserHash('');
      set({ accessBlocked: null, pendingLink: null });
    },
    clearError: () => set({ errorMessage: null }),
    clearToast: () => set({ toastMessage: null, toastAction: null }),

    getEntities: (entityType) => {
      const all = get().snapshot?.entities ?? [];
      return entityType ? all.filter((e) => e.entity_type === entityType) : all;
    },
    getEntityCandidates: (entityType) => {
      const snap = get().snapshot;
      return snap ? getEntityCandidates(snap, entityType) : [];
    },
    getEntityReferenceCounts: () => {
      const snap = get().snapshot;
      return snap ? getEntityReferenceCounts(snap) : {};
    },
  };
}

export const useAppStore = create<AppState>((rawSet, get) => {
  const set = createTrackedStoreSetter(rawSet);
  const persistCurrentBundleToCache = createPersistCurrentBundleToCache(get);
  const runFlushLocked = createRunFlushLocked(set, get, persistCurrentBundleToCache);
  const executeOptimisticMutation = createOptimisticMutationExecutor(
    set,
    get,
    persistCurrentBundleToCache,
    runFlushLocked,
  );
  const { ensureOnlineReadyForCatalogOp, executeLockedCatalogMutation } =
    createCatalogMutationHelpers(set, get, persistCurrentBundleToCache, runFlushLocked);

  return {
    activeTab: initialBoot.activeTab,
    settingsResetNonce: 0,
    selectedOrderId: null,
    orderFocusTarget: null,
    activeShipmentId: null,
    activeReturnId: null,
    newOrderSheetOpen: false,
    shareModalOpen: false,
    shareTargetWorkspace: null,

    isAuthenticated: initialBoot.isAuthenticated,
    userProfile: initialBoot.userProfile,
    rememberedAccount: initialBoot.rememberedAccount,
    staySignedIn: initialBoot.staySignedIn,
    sessionExpired: initialBoot.sessionExpired,
    missingDriveScope: initialBoot.missingDriveScope,
    driveScopeRetryNotice: initialBoot.driveScopeRetryNotice,

    discoveredWorkspaces: [],
    recentWorkspaces: initialBoot.isAuthenticated
      ? loadRecentWorkspaces(initialBoot.userProfile?.email ?? initialBoot.rememberedAccount?.email)
      : [],
    activeWorkspace: initialBoot.activeWorkspace,
    snapshot: initialBoot.snapshot,
    baseSnapshot: initialBoot.baseSnapshot,
    syncMeta: initialBoot.syncMeta,
    syncState: initialBoot.syncState,
    unsyncedCount: initialBoot.unsyncedCount,
    lastSyncedAt: initialBoot.lastSyncedAt,
    isHydratingCache: initialBoot.isHydratingCache,
    permissionDeniedRemoteSnapshot: null,
    pendingAttachmentRecords: [],
    entities: initialBoot.entities,
    pendingLink: initialBoot.pendingLink,
    accessBlocked: null,
    applicationsFolder: initialBoot.applicationsFolder,

    busyMessage: initialBoot.busyMessage,
    errorMessage: null,
    toastMessage: null,
    toastAction: null,
    toastSeq: 0,

    ...createCoreUiActions(set, get, persistCurrentBundleToCache),
    ...createAuthBootSlice(set, get, persistCurrentBundleToCache),
    ...createAuthInteractiveSlice(set, get, persistCurrentBundleToCache),
    ...createAuthCrossTabSlice(set, get, persistCurrentBundleToCache),
    ...createWorkspaceDiscoverySlice(set, get, persistCurrentBundleToCache),
    ...createWorkspaceLifecycleSlice(
      set,
      get,
      persistCurrentBundleToCache,
      executeOptimisticMutation,
    ),
    ...createWorkspaceShareSlice(get),
    ...createWorkspaceSyncSlice(
      set,
      get,
      persistCurrentBundleToCache,
      runFlushLocked,
    ),
    ...createOrdersItemsCrudSlice(
      set,
      get,
      persistCurrentBundleToCache,
      executeOptimisticMutation,
      ensureOnlineReadyForCatalogOp,
    ),
    ...createShipmentsReturnsCrudSlice(get, executeOptimisticMutation),
    ...createAttachmentsCrudSlice(
      set,
      get,
      persistCurrentBundleToCache,
      executeOptimisticMutation,
    ),
    ...createEntityCatalogSlice(get, executeLockedCatalogMutation),
  };
});
