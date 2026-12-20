import { clearAllAttachmentPreviewCaches } from '../../lib/attachmentPreview';
import {
  getCachedSession,
  getRememberedAccount,
  isIosStandalonePwa,
  setStaySignedInEnabled,
  signOutGoogle,
  syncCachedSessionFromStorage,
} from '../../lib/google/auth';
import { getSavedApplicationsFolder } from '../../lib/google/config';
import { syncDynamicWebAppManifest } from '../../lib/pwaManifest';
import {
  clearActiveBootCache,
  cloneSyncMeta,
  createEmptySyncMeta,
  listPendingAttachments,
  loadWorkspaceCacheBundle,
  normalizeCacheAccountEmail,
  purgeAllPersistedCaches,
  type WorkspaceSyncMeta,
} from '../../lib/snapshotCache';
import {
  countUnsyncedChanges,
  hasUnsyncedChanges,
  mergeSnapshots3Way,
  snapshotsEqual,
} from '../../lib/syncMerge';
import { clearItemThumbnailMemoryCache } from '../../lib/thumbnailCache';
import { resetAllViewSessionStates } from '../../lib/viewSessionState';
import {
  buildWorkspaceLinkParams,
  saveLastWorkspaceLink,
  savePendingWorkspaceLink,
} from '../../lib/workspaceUrl';
import { clearWorkspaceFolderCaches } from '../../services/workspaceService';
import { getDict } from '../../i18n';
import {
  bumpSyncEpoch,
  materializePendingAttachmentRecords,
  revokeAllPendingAttachmentRecordUrls,
  storeRuntime,
} from '../storeRuntime';
import {
  buildSnapshotStatePatch,
  setBrowserHash,
  type AppState,
  type PersistBundleFn,
  type StoreGet,
  type StoreSet,
  type WorkspaceSyncState,
} from '../storeTypes';

function buildSignedOutStatePatch(): Partial<AppState> {
  return {
    isAuthenticated: false,
    userProfile: null,
    rememberedAccount: null,
    sessionExpired: false,
    discoveredWorkspaces: [],
    activeWorkspace: null,
    ...buildSnapshotStatePatch(null),
    baseSnapshot: null,
    pendingAttachmentRecords: [],
    syncMeta: createEmptySyncMeta(),
    syncState: 'idle',
    unsyncedCount: 0,
    lastSyncedAt: null,
    isHydratingCache: false,
    permissionDeniedRemoteSnapshot: null,
    pendingLink: null,
    accessBlocked: null,
    applicationsFolder: null,
    shareModalOpen: false,
    shareTargetWorkspace: null,
    selectedOrderId: null,
    orderFocusTarget: null,
    activeShipmentId: null,
    activeReturnId: null,
  };
}

function shouldAutoRevalidateOnResume(state: AppState): boolean {
  const wsId = state.activeWorkspace?.id;
  if (!wsId || state.activeWorkspace?.mode !== 'google') return false;
  if (state.syncState === 'syncing' || state.syncState === 'permission_denied') return false;
  if (storeRuntime.activeSilentFlushPromises.has(wsId)) return false;
  return state.unsyncedCount > 0 || Date.now() - storeRuntime.lastAutoSyncCompletedAtMs > 60_000;
}

export function createAuthCrossTabSlice(
  set: StoreSet,
  get: StoreGet,
  persistCurrentBundleToCache: PersistBundleFn,
): Pick<
  AppState,
  | 'setStaySignedIn'
  | 'checkSessionStatus'
  | 'syncAuthFromOtherTab'
  | 'applyCrossTabCacheUpdate'
  | 'signOut'
> {
  return {
    setStaySignedIn: (enabled) => {
      setStaySignedInEnabled(enabled);
      const email = get().userProfile?.email || get().rememberedAccount?.email;
      if (!enabled) {
        saveLastWorkspaceLink(null, email);
        revokeAllPendingAttachmentRecordUrls(get().pendingAttachmentRecords);
        void purgeAllPersistedCaches();
        const clearedMeta: WorkspaceSyncMeta = {
          ...cloneSyncMeta(get().syncMeta),
          pendingAttachmentCount: 0,
        };
        const nextUnsynced = get().activeWorkspace
          ? countUnsyncedChanges(get().baseSnapshot, get().snapshot, clearedMeta)
          : 0;
        const curSyncState = get().syncState;
        const nextSyncState: WorkspaceSyncState = !get().activeWorkspace
          ? 'idle'
          : curSyncState === 'permission_denied' || curSyncState === 'syncing'
            ? curSyncState
            : nextUnsynced > 0
              ? 'pending_push'
              : getCachedSession()
                ? 'idle'
                : 'cached_offline';
        set({
          staySignedIn: false,
          rememberedAccount: null,
          pendingAttachmentRecords: [],
          syncMeta: clearedMeta,
          unsyncedCount: nextUnsynced,
          syncState: nextSyncState,
          toastMessage: getDict().messages.staySignedInOff,
          toastAction: null,
        });
        return;
      }

      if (get().activeWorkspace) {
        saveLastWorkspaceLink(
          buildWorkspaceLinkParams(get().activeWorkspace!, get().snapshot?.meta),
          email,
        );
        void persistCurrentBundleToCache();
      }
      set({
        staySignedIn: true,
        rememberedAccount: getRememberedAccount() ?? get().userProfile,
        toastMessage: getDict().messages.staySignedInOn,
        toastAction: null,
      });
    },

    checkSessionStatus: () => {
      const state = get();
      if (!state.isAuthenticated) return;
      const valid = syncCachedSessionFromStorage();
      if (valid) {
        const validEmail = normalizeCacheAccountEmail(valid.profile?.email);
        const curEmail = normalizeCacheAccountEmail(
          state.userProfile?.email || state.rememberedAccount?.email,
        );
        if (curEmail && validEmail && curEmail !== validEmail) {
          get().syncAuthFromOtherTab({ kind: 'refreshed', token: valid });
          return;
        }

        if (state.sessionExpired || state.syncState === 'cached_offline') {
          set({
            sessionExpired: false,
            errorMessage: null,
            userProfile: valid.profile ?? state.userProfile,
            rememberedAccount: getRememberedAccount() ?? valid.profile ?? state.rememberedAccount,
            syncState: state.unsyncedCount > 0 ? 'pending_push' : 'idle',
          });
        }
        if (shouldAutoRevalidateOnResume(state)) {
          void get().flushAndRevalidateWorkspace({ silent: true });
        }
        return;
      }

      if (!state.sessionExpired) {
        set({
          sessionExpired: true,
          syncState:
            state.syncState === 'permission_denied'
              ? 'permission_denied'
              : state.unsyncedCount > 0
                ? 'pending_push'
                : 'cached_offline',
        });
      }
      const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
      if (!isIosStandalonePwa() && isOnline && shouldAutoRevalidateOnResume(state)) {
        void get().flushAndRevalidateWorkspace({ silent: true });
      }
    },

    syncAuthFromOtherTab: (event) => {
      const state = get();
      if (event.kind === 'refreshed') {
        if (!state.isAuthenticated) return;
        const prevEmail = normalizeCacheAccountEmail(
          state.userProfile?.email || state.rememberedAccount?.email,
        );
        const nextEmail = normalizeCacheAccountEmail(event.token.profile?.email);

        if (prevEmail && nextEmail && prevEmail !== nextEmail) {
          bumpSyncEpoch();
          revokeAllPendingAttachmentRecordUrls(state.pendingAttachmentRecords);
          clearAllAttachmentPreviewCaches();
          clearItemThumbnailMemoryCache();
          clearWorkspaceFolderCaches();
          clearActiveBootCache();
          resetAllViewSessionStates();
          savePendingWorkspaceLink(null);
          setBrowserHash('');
          syncDynamicWebAppManifest(null);
          set({
            ...buildSignedOutStatePatch(),
            isAuthenticated: true,
            userProfile: event.token.profile,
            rememberedAccount: getRememberedAccount() ?? event.token.profile,
            applicationsFolder: getSavedApplicationsFolder(event.token.profile?.email),
          });
          return;
        }

        set({
          sessionExpired: false,
          errorMessage: state.sessionExpired ? null : state.errorMessage,
          userProfile: event.token.profile ?? state.userProfile,
          rememberedAccount:
            getRememberedAccount() ?? event.token.profile ?? state.rememberedAccount,
          syncState:
            state.syncState === 'cached_offline'
              ? state.unsyncedCount > 0
                ? 'pending_push'
                : 'idle'
              : state.syncState,
        });
        if (state.activeWorkspace?.mode === 'google' && state.unsyncedCount > 0) {
          void get().flushAndRevalidateWorkspace({ silent: true });
        }
        return;
      }

      if (!state.isAuthenticated && !state.rememberedAccount) return;
      bumpSyncEpoch();
      revokeAllPendingAttachmentRecordUrls(state.pendingAttachmentRecords);
      clearAllAttachmentPreviewCaches();
      clearItemThumbnailMemoryCache();
      clearWorkspaceFolderCaches();
      resetAllViewSessionStates();
      void purgeAllPersistedCaches();
      savePendingWorkspaceLink(null);
      setBrowserHash('');
      syncDynamicWebAppManifest(null);
      set(buildSignedOutStatePatch());
    },

    applyCrossTabCacheUpdate: async (accountEmail, workspaceId, incomingRevision) => {
      const state = get();
      if (!state.activeWorkspace || state.syncState === 'syncing') return;
      const targetWsId = state.activeWorkspace.id;
      if (workspaceId && targetWsId !== workspaceId) return;
      if (
        typeof incomingRevision === 'number' &&
        incomingRevision > 0 &&
        incomingRevision <= storeRuntime.lastAppliedCacheRevision
      ) {
        return;
      }

      const myEmail = normalizeCacheAccountEmail(
        state.userProfile?.email || state.rememberedAccount?.email,
      );
      if (accountEmail && myEmail && normalizeCacheAccountEmail(accountEmail) !== myEmail) {
        return;
      }

      const startEpoch = storeRuntime.syncEpoch;
      const startMutSeq = storeRuntime.localMutationSeq;
      const [bundle, pendingAtts] = await Promise.all([
        loadWorkspaceCacheBundle(myEmail, targetWsId),
        listPendingAttachments(myEmail, targetWsId),
      ]);
      if (!bundle || bundle.revision <= storeRuntime.lastAppliedCacheRevision) return;
      if (
        storeRuntime.syncEpoch !== startEpoch ||
        storeRuntime.localMutationSeq !== startMutSeq ||
        get().activeWorkspace?.id !== targetWsId ||
        get().syncState === 'syncing'
      ) {
        return;
      }
      storeRuntime.lastAppliedCacheRevision = bundle.revision;

      const curLocal = get().snapshot;
      const curBase = get().baseSnapshot;
      const curMeta = get().syncMeta;

      let nextLocal = bundle.localSnapshot;
      const nextBase = bundle.baseSnapshot;
      let nextSplitLineage = bundle.syncMeta.splitLineage;
      let nextPendingDriveOps = bundle.syncMeta.pendingDriveOps;

      if (
        curLocal &&
        curBase &&
        hasUnsyncedChanges(curBase, curLocal, { ...curMeta, pendingAttachmentCount: 0 }) &&
        !snapshotsEqual(curLocal, bundle.localSnapshot)
      ) {
        nextLocal = mergeSnapshots3Way(curBase, bundle.localSnapshot, curLocal, curMeta)
          .mergedSnapshot;
        nextSplitLineage = { ...bundle.syncMeta.splitLineage, ...curMeta.splitLineage };
        nextPendingDriveOps = [...bundle.syncMeta.pendingDriveOps, ...curMeta.pendingDriveOps];
      }

      const nextPendingRecords = materializePendingAttachmentRecords(
        pendingAtts,
        get().pendingAttachmentRecords,
      );
      const nextMeta: WorkspaceSyncMeta = {
        splitLineage: nextSplitLineage,
        pendingDriveOps: nextPendingDriveOps,
        pendingAttachmentCount: pendingAtts.length,
      };

      if (
        curLocal &&
        curBase &&
        snapshotsEqual(curLocal, nextLocal) &&
        snapshotsEqual(curBase, nextBase) &&
        pendingAtts.length === curMeta.pendingAttachmentCount
      ) {
        return;
      }

      const unsynced = countUnsyncedChanges(nextBase, nextLocal, nextMeta);
      set({
        activeWorkspace: bundle.workspace,
        ...buildSnapshotStatePatch(nextLocal),
        baseSnapshot: nextBase,
        pendingAttachmentRecords: nextPendingRecords,
        syncMeta: nextMeta,
        unsyncedCount: unsynced,
        lastSyncedAt: bundle.lastSyncedAt || get().lastSyncedAt,
        syncState:
          unsynced > 0 ? 'pending_push' : getCachedSession() ? 'idle' : 'cached_offline',
      });
    },

    signOut: () => {
      const email = get().userProfile?.email || get().rememberedAccount?.email;
      bumpSyncEpoch();
      revokeAllPendingAttachmentRecordUrls(get().pendingAttachmentRecords);
      clearAllAttachmentPreviewCaches();
      clearItemThumbnailMemoryCache();
      clearWorkspaceFolderCaches();
      resetAllViewSessionStates();
      void purgeAllPersistedCaches();
      signOutGoogle();
      savePendingWorkspaceLink(null);
      saveLastWorkspaceLink(null, email);
      setBrowserHash('');
      syncDynamicWebAppManifest(null);
      set({
        ...buildSignedOutStatePatch(),
        toastMessage: getDict().messages.signedOut,
        toastAction: null,
      });
    },
  };
}
