import {
  clearAllAttachmentPreviewCaches,
  clearNegativeAttachmentPreviewCache,
} from '../../lib/attachmentPreview';
import {
  getCachedSession,
  getRememberedAccount,
  getScopeInsufficientSession,
  isDriveScopeMissing,
  isIosStandalonePwa,
  isStaySignedInEnabled,
  setStaySignedInEnabled,
  signOutGoogle,
  subscribeAuthStorageChanges,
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
import {
  clearItemThumbnailMemoryCache,
  clearNegativeItemThumbnailCache,
} from '../../lib/thumbnailCache';
import { resetAllViewSessionStates } from '../../lib/viewSessionState';
import {
  buildWorkspaceLinkParams,
  saveLastWorkspaceLink,
  savePendingWorkspaceLink,
} from '../../lib/workspaceUrl';
import { clearWorkspaceFolderCaches, loadRecentWorkspaces } from '../../services/workspaceService';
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
    missingDriveScope: false,
    driveScopeRetryNotice: false,
    discoveredWorkspaces: [],
    recentWorkspaces: [],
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
    busyMessage: null,
    errorMessage: null,
  };
}

function shouldAutoRevalidateOnResume(state: AppState): boolean {
  const wsId = state.activeWorkspace?.id;
  if (!wsId || state.activeWorkspace?.mode !== 'google') return false;
  if (state.missingDriveScope) return false;
  if (state.syncState === 'syncing' || state.syncState === 'permission_denied') return false;
  if (storeRuntime.activeSilentFlushPromises.has(wsId)) return false;
  return state.unsyncedCount > 0 || Date.now() - storeRuntime.lastAutoSyncCompletedAtMs > 60_000;
}

function computeOfflineOrPendingSyncState(state: AppState): WorkspaceSyncState {
  if (!state.activeWorkspace) return 'idle';
  if (state.syncState === 'permission_denied') return 'permission_denied';
  return state.unsyncedCount > 0 ? 'pending_push' : 'cached_offline';
}

function resumeConnectScreenAfterScopeRecovery(state: AppState, get: StoreGet): void {
  if (state.pendingLink) {
    const pending = state.pendingLink;
    savePendingWorkspaceLink(null);
    void get().openGoogleWorkspaceByLink(pending);
  }
  void get()
    .refreshApplicationsFolder()
    .then((f) => get().refreshDiscoveredWorkspaces(f));
}

function handleCrossTabAccountSwitch(
  state: AppState,
  set: StoreSet,
  token: NonNullable<ReturnType<typeof getCachedSession>>,
  tokenMissingScope: boolean,
): void {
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
    missingDriveScope: tokenMissingScope,
    driveScopeRetryNotice: false,
    userProfile: token.profile,
    rememberedAccount: getRememberedAccount() ?? token.profile,
    recentWorkspaces: token.profile?.email ? loadRecentWorkspaces(token.profile.email) : [],
    applicationsFolder: getSavedApplicationsFolder(token.profile?.email),
  });
}

function reconcileValidSessionOnCheck(
  state: AppState,
  valid: NonNullable<ReturnType<typeof getCachedSession>>,
  set: StoreSet,
  get: StoreGet,
): void {
  const validEmail = normalizeCacheAccountEmail(valid.profile?.email);
  const curEmail = normalizeCacheAccountEmail(
    state.userProfile?.email || state.rememberedAccount?.email,
  );
  if (curEmail && validEmail && curEmail !== validEmail) {
    get().syncAuthFromOtherTab({ kind: 'refreshed', token: valid });
    return;
  }

  const recoveredFromMissingScope = state.missingDriveScope;
  if (state.sessionExpired || recoveredFromMissingScope || state.syncState === 'cached_offline') {
    if (recoveredFromMissingScope) {
      clearNegativeAttachmentPreviewCache();
      clearNegativeItemThumbnailCache();
    }
    const nextSyncState: WorkspaceSyncState =
      state.activeWorkspace && state.syncState === 'permission_denied'
        ? 'permission_denied'
        : state.activeWorkspace && state.unsyncedCount > 0
          ? 'pending_push'
          : 'idle';
    set({
      sessionExpired: false,
      missingDriveScope: false,
      driveScopeRetryNotice: false,
      errorMessage: null,
      userProfile: valid.profile ?? state.userProfile,
      rememberedAccount: getRememberedAccount() ?? valid.profile ?? state.rememberedAccount,
      syncState: nextSyncState,
    });
    if (recoveredFromMissingScope && !state.activeWorkspace) {
      resumeConnectScreenAfterScopeRecovery(state, get);
      return;
    }
  }
  if (shouldAutoRevalidateOnResume(get())) {
    void get().flushAndRevalidateWorkspace({ silent: true });
  }
}

function executeCheckSessionStatus(set: StoreSet, get: StoreGet): void {
  const state = get();
  if (!state.isAuthenticated) return;
  const valid = syncCachedSessionFromStorage();
  if (valid) {
    reconcileValidSessionOnCheck(state, valid, set, get);
    return;
  }

  if (getScopeInsufficientSession()) {
    if (!state.missingDriveScope || state.sessionExpired) {
      set({
        missingDriveScope: true,
        sessionExpired: false,
        syncState: computeOfflineOrPendingSyncState(state),
      });
    }
    return;
  }

  if (!state.sessionExpired || state.missingDriveScope) {
    set({
      sessionExpired: true,
      missingDriveScope: false,
      syncState: computeOfflineOrPendingSyncState(state),
    });
  }
  const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
  if (!isIosStandalonePwa() && isOnline && shouldAutoRevalidateOnResume(get())) {
    void get().flushAndRevalidateWorkspace({ silent: true });
  }
}

function applyCrossTabSignOut(state: AppState, set: StoreSet): void {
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
}

function executeSyncAuthFromOtherTab(
  set: StoreSet,
  get: StoreGet,
  event: Parameters<AppState['syncAuthFromOtherTab']>[0],
): void {
  const state = get();
  if (event.kind === 'signed_out') {
    applyCrossTabSignOut(state, set);
    return;
  }

  if (!state.isAuthenticated) return;
  const prevEmail = normalizeCacheAccountEmail(
    state.userProfile?.email || state.rememberedAccount?.email,
  );
  const nextEmail = normalizeCacheAccountEmail(event.token.profile?.email);
  const tokenMissingScope = isDriveScopeMissing(event.token.grantedScopes);

  if (prevEmail && nextEmail && prevEmail !== nextEmail) {
    handleCrossTabAccountSwitch(state, set, event.token, tokenMissingScope);
    return;
  }

  if (tokenMissingScope) {
    set({
      sessionExpired: false,
      missingDriveScope: true,
      userProfile: event.token.profile ?? state.userProfile,
      rememberedAccount: getRememberedAccount() ?? event.token.profile ?? state.rememberedAccount,
      syncState: computeOfflineOrPendingSyncState(state),
    });
    return;
  }

  const recoveredFromMissingScope = state.missingDriveScope;
  if (recoveredFromMissingScope) {
    clearNegativeAttachmentPreviewCache();
    clearNegativeItemThumbnailCache();
  }
  set({
    sessionExpired: false,
    missingDriveScope: false,
    driveScopeRetryNotice: false,
    errorMessage: state.sessionExpired || recoveredFromMissingScope ? null : state.errorMessage,
    userProfile: event.token.profile ?? state.userProfile,
    rememberedAccount: getRememberedAccount() ?? event.token.profile ?? state.rememberedAccount,
    syncState:
      state.syncState === 'cached_offline'
        ? state.unsyncedCount > 0
          ? 'pending_push'
          : 'idle'
        : state.syncState,
  });
  if (state.activeWorkspace?.mode === 'google') {
    if (state.unsyncedCount > 0 || recoveredFromMissingScope) {
      void get().flushAndRevalidateWorkspace({ silent: true });
    }
  } else if (recoveredFromMissingScope) {
    resumeConnectScreenAfterScopeRecovery(state, get);
  }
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
  | 'subscribeCrossTabAuthEvents'
  | 'applyCrossTabCacheUpdate'
  | 'applyCrossTabCacheCleared'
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

    checkSessionStatus: () => executeCheckSessionStatus(set, get),

    syncAuthFromOtherTab: (event) => executeSyncAuthFromOtherTab(set, get, event),

    subscribeCrossTabAuthEvents: () =>
      subscribeAuthStorageChanges({
        onSessionRefreshed: (token) => get().syncAuthFromOtherTab({ kind: 'refreshed', token }),
        onSignedOut: () => get().syncAuthFromOtherTab({ kind: 'signed_out' }),
      }),

    applyCrossTabCacheUpdate: async (accountEmail, workspaceId, incomingRevision) => {
      const state = get();
      if (!state.activeWorkspace) return;
      const targetWsId = state.activeWorkspace.id;
      if (workspaceId && targetWsId !== workspaceId) return;
      if (state.syncState === 'syncing') {
        storeRuntime.pendingCrossTabCacheCheckWsIds.add(targetWsId);
        return;
      }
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
        get().activeWorkspace?.id !== targetWsId
      ) {
        return;
      }
      if (get().syncState === 'syncing') {
        storeRuntime.pendingCrossTabCacheCheckWsIds.add(targetWsId);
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
      let didMergeLocalEdits = false;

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
        didMergeLocalEdits = !snapshotsEqual(nextLocal, bundle.localSnapshot);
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
        if (didMergeLocalEdits) {
          void persistCurrentBundleToCache({
            workspace: bundle.workspace,
            localSnapshot: nextLocal,
            baseSnapshot: nextBase,
            syncMeta: nextMeta,
            lastSyncedAt: bundle.lastSyncedAt || get().lastSyncedAt,
          });
        }
        return;
      }

      const unsynced = countUnsyncedChanges(nextBase, nextLocal, nextMeta);
      const isReadOnlyBlocked =
        unsynced > 0 && (!bundle.workspace.canEdit || get().syncState === 'permission_denied');
      const nextSyncedAt = bundle.lastSyncedAt || get().lastSyncedAt;
      set({
        activeWorkspace: bundle.workspace,
        ...buildSnapshotStatePatch(nextLocal),
        baseSnapshot: nextBase,
        pendingAttachmentRecords: nextPendingRecords,
        syncMeta: nextMeta,
        unsyncedCount: unsynced,
        lastSyncedAt: nextSyncedAt,
        syncState: isReadOnlyBlocked
          ? 'permission_denied'
          : unsynced > 0
            ? 'pending_push'
            : getCachedSession()
              ? 'idle'
              : 'cached_offline',
      });
      if (didMergeLocalEdits) {
        void persistCurrentBundleToCache({
          workspace: bundle.workspace,
          localSnapshot: nextLocal,
          baseSnapshot: nextBase,
          syncMeta: nextMeta,
          lastSyncedAt: nextSyncedAt,
        });
      }
    },

    applyCrossTabCacheCleared: () => {
      const nextStay = isStaySignedInEnabled();
      const state = get();
      revokeAllPendingAttachmentRecordUrls(state.pendingAttachmentRecords);
      const clearedMeta: WorkspaceSyncMeta = {
        ...cloneSyncMeta(state.syncMeta),
        pendingAttachmentCount: 0,
      };
      const nextUnsynced = state.activeWorkspace
        ? countUnsyncedChanges(state.baseSnapshot, state.snapshot, clearedMeta)
        : 0;
      const curSyncState = state.syncState;
      const nextSyncState: WorkspaceSyncState = !state.activeWorkspace
        ? 'idle'
        : curSyncState === 'permission_denied' || curSyncState === 'syncing'
          ? curSyncState
          : nextUnsynced > 0
            ? 'pending_push'
            : getCachedSession()
              ? 'idle'
              : 'cached_offline';
      set({
        staySignedIn: nextStay,
        ...(nextStay ? {} : { rememberedAccount: null }),
        pendingAttachmentRecords: [],
        syncMeta: clearedMeta,
        unsyncedCount: nextUnsynced,
        syncState: nextSyncState,
        recentWorkspaces: nextStay
          ? state.recentWorkspaces
          : [],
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
