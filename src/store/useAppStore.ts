import { create } from 'zustand';
import {
  countReconciliationIssuesByType,
  detectReconciliationIssues,
  getEntityCandidates,
  getEntityReferenceCounts,
} from '../lib/google/schema';
import { savePendingWorkspaceLink } from '../lib/workspaceUrl';
import { loadRecentWorkspaces } from '../services/workspaceService';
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
import { createWorkspaceSyncSlice } from './slices/workspaceSyncSlice';
import {
  computeFrame0BootState,
  isPendingQueuedAttachment,
  storeRuntime,
} from './storeRuntime';
import {
  EMPTY_RECONCILIATION_COUNTS,
  setBrowserHash,
  type ActiveTab,
  type AppState,
  type StoreSet,
} from './storeTypes';

export { isPendingQueuedAttachment };

const initialBoot = computeFrame0BootState();

export const useAppStore = create<AppState>((rawSet, get) => {
  const set: StoreSet = (partial) => {
    if (typeof partial === 'function') {
      rawSet((state) => {
        const next = partial(state);
        if ('baseSnapshot' in next) {
          storeRuntime.baseSnapshotVersion += 1;
        }
        return next;
      });
      return;
    }
    if ('baseSnapshot' in partial) {
      storeRuntime.baseSnapshotVersion += 1;
    }
    rawSet(partial);
  };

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
    selectedOrderId: null,
    orderFocusTarget: null,
    activeShipmentId: null,
    activeReturnId: null,
    newOrderSheetOpen: false,
    configModalOpen: false,
    shareModalOpen: false,
    shareTargetWorkspace: null,

    isAuthenticated: initialBoot.isAuthenticated,
    userProfile: initialBoot.userProfile,
    rememberedAccount: initialBoot.rememberedAccount,
    staySignedIn: initialBoot.staySignedIn,
    sessionExpired: initialBoot.sessionExpired,

    discoveredWorkspaces: [],
    recentWorkspaces: loadRecentWorkspaces(),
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
    reconciliationIssues: initialBoot.reconciliationIssues,
    reconciliationCounts: initialBoot.reconciliationCounts,
    pendingLink: initialBoot.pendingLink,
    accessBlocked: null,
    applicationsFolder: initialBoot.applicationsFolder,

    busyMessage: initialBoot.busyMessage,
    errorMessage: null,
    toastMessage: null,
    toastAction: null,

    setActiveTab: (tab) => {
      const normalized: ActiveTab = tab === 'refunds' ? 'inbox' : tab;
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
    setConfigModalOpen: (open) => set({ configModalOpen: open }),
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
    getReconciliationIssues: (entityType, options) => {
      const snap = get().snapshot;
      return snap ? detectReconciliationIssues(snap, entityType, options) : [];
    },
    getReconciliationIssueCounts: () => {
      const snap = get().snapshot;
      return snap ? countReconciliationIssuesByType(snap) : { ...EMPTY_RECONCILIATION_COUNTS };
    },
    getEntityReferenceCounts: () => {
      const snap = get().snapshot;
      return snap ? getEntityReferenceCounts(snap) : {};
    },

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
