import type {
  DatabaseSnapshot,
  WorkspaceDescriptor,
} from '../../types/domain';
import {
  clearAllAttachmentPreviewCaches,
  clearNegativeAttachmentPreviewCache,
} from '../../lib/attachmentPreview';
import {
  getCachedSession,
  getRememberedAccount,
  getScopeInsufficientSession,
  getValidAccessToken,
  isIosStandalonePwa,
  isMissingDriveScopeError,
  requestGoogleAccessToken,
} from '../../lib/google/auth';
import { getSavedApplicationsFolder } from '../../lib/google/config';
import { createId, nowIso } from '../../lib/id';
import { syncDynamicWebAppManifest } from '../../lib/pwaManifest';
import {
  clearActiveBootCache,
  cloneSnapshot,
  cloneSyncMeta,
  createEmptySyncMeta,
  enqueuePendingAttachments,
  flushPendingCacheWrites,
  listPendingAttachments,
  normalizeCacheAccountEmail,
  purgeWorkspaceCache,
  reconcilePendingAttachmentsForSnapshot,
  removePendingAttachmentById,
  type QueuedPendingAttachment,
  type WorkspaceSyncMeta,
} from '../../lib/snapshotCache';
import { countUnsyncedChanges } from '../../lib/syncMerge';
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
import {
  clearWorkspaceFolderCaches,
  loadRecentWorkspaces,
  WorkspaceAccessError,
} from '../../services/workspaceService';
import { revalidateGoogleWorkspaceFast } from '../../services/workspaceSyncService';
import { fmt, getDict } from '../../i18n';
import {
  bumpSyncEpoch,
  extractPendingQueueId,
  materializePendingAttachmentRecords,
  revokeAllPendingAttachmentRecordUrls,
  revokePendingAttachmentBlobUrl,
  runWorkspaceExclusive,
  storeRuntime,
} from '../storeRuntime';
import {
  buildSnapshotStatePatch,
  handleErrorMessage,
  setBrowserHash,
  type AppState,
  type PersistBundleFn,
  type RunFlushLockedFn,
  type StoreGet,
  type StoreSet,
} from '../storeTypes';

function isolateWorkspaceOnAccountMismatch(
  set: StoreSet,
  get: StoreGet,
  profile: AppState['userProfile'],
  includeToast: boolean,
  missingDriveScope = false,
): void {
  bumpSyncEpoch();
  revokeAllPendingAttachmentRecordUrls(get().pendingAttachmentRecords);
  clearAllAttachmentPreviewCaches();
  clearItemThumbnailMemoryCache();
  clearWorkspaceFolderCaches();
  clearActiveBootCache();
  resetAllViewSessionStates();
  savePendingWorkspaceLink(null);
  setBrowserHash('');
  syncDynamicWebAppManifest(null);
  set({
    isAuthenticated: true,
    userProfile: profile,
    rememberedAccount: getRememberedAccount() ?? profile,
    sessionExpired: false,
    missingDriveScope,
    driveScopeRetryNotice: false,
    discoveredWorkspaces: [],
    recentWorkspaces: profile?.email ? loadRecentWorkspaces(profile.email) : [],
    activeWorkspace: null,
    ...buildSnapshotStatePatch(null),
    baseSnapshot: null,
    pendingAttachmentRecords: [],
    permissionDeniedRemoteSnapshot: null,
    syncMeta: createEmptySyncMeta(),
    unsyncedCount: 0,
    syncState: 'idle',
    lastSyncedAt: null,
    accessBlocked: null,
    selectedOrderId: null,
    orderFocusTarget: null,
    activeShipmentId: null,
    activeReturnId: null,
    shareModalOpen: false,
    shareTargetWorkspace: null,
    applicationsFolder: getSavedApplicationsFolder(profile?.email),
    ...(includeToast && !missingDriveScope
      ? {
          toastMessage: profile
            ? fmt(getDict().messages.signedInAs, { email: profile.email })
            : getDict().messages.signedInOk,
          toastAction: null,
        }
      : {}),
  });
}

function computePausedSyncState(get: StoreGet): AppState['syncState'] {
  if (get().syncState === 'permission_denied') return 'permission_denied';
  return get().unsyncedCount > 0 ? 'pending_push' : 'cached_offline';
}

async function trySilentTokenRefreshBeforeFlush(params: {
  set: StoreSet;
  get: StoreGet;
  currentlyMissingScope: boolean;
}): Promise<boolean> {
  const { set, get, currentlyMissingScope } = params;
  if (currentlyMissingScope) {
    set({
      missingDriveScope: true,
      sessionExpired: false,
      syncState: computePausedSyncState(get),
    });
    return false;
  }
  if (!isIosStandalonePwa() && (get().rememberedAccount?.email || get().userProfile?.email)) {
    try {
      await getValidAccessToken();
      set({ sessionExpired: false, missingDriveScope: false });
      return true;
    } catch (err) {
      if (isMissingDriveScopeError(err)) {
        set({
          missingDriveScope: true,
          sessionExpired: false,
          syncState: computePausedSyncState(get),
        });
        return false;
      }
    }
  }
  set({ sessionExpired: true, syncState: computePausedSyncState(get) });
  return false;
}

async function stageBundleBeforeFlushInteractiveAuth(
  get: StoreGet,
  persistCurrentBundleToCache: PersistBundleFn,
  ws: WorkspaceDescriptor,
): Promise<void> {
  if (isIosStandalonePwa()) {
    await persistCurrentBundleToCache({
      forcePersistForRedirect: true,
      temporaryRedirectOnly: !get().staySignedIn,
    });
    await flushPendingCacheWrites();
    savePendingWorkspaceLink(buildWorkspaceLinkParams(ws, get().snapshot?.meta), {
      persistAcrossRedirect: true,
    });
    return;
  }
  void persistCurrentBundleToCache({
    forcePersistForRedirect: true,
    temporaryRedirectOnly: !get().staySignedIn,
  });
}

async function ensureValidTokenBeforeFlush(params: {
  set: StoreSet;
  get: StoreGet;
  persistCurrentBundleToCache: PersistBundleFn;
  ws: WorkspaceDescriptor;
  interactiveAuth: boolean;
  silent: boolean;
}): Promise<boolean> {
  const { set, get, persistCurrentBundleToCache, ws, interactiveAuth, silent } = params;
  if (getCachedSession()) return true;

  const currentlyMissingScope =
    get().missingDriveScope || Boolean(getScopeInsufficientSession());

  if (!interactiveAuth) {
    return trySilentTokenRefreshBeforeFlush({ set, get, currentlyMissingScope });
  }

  const prevEmail = normalizeCacheAccountEmail(
    get().userProfile?.email || get().rememberedAccount?.email,
  );
  await stageBundleBeforeFlushInteractiveAuth(get, persistCurrentBundleToCache, ws);

  try {
    const hint = get().userProfile?.email || get().rememberedAccount?.email;
    const { profile, hasDriveScope } = await requestGoogleAccessToken({
      interactive: true,
      prompt: currentlyMissingScope ? 'consent' : '',
      hint,
    });
    const nextEmail = normalizeCacheAccountEmail(profile?.email);
    if (prevEmail && nextEmail && prevEmail !== nextEmail) {
      isolateWorkspaceOnAccountMismatch(set, get, profile, true, !hasDriveScope);
      if (hasDriveScope) {
        void get()
          .refreshApplicationsFolder()
          .then((f) => get().refreshDiscoveredWorkspaces(f));
      }
      return false;
    }

    const nextProfile = profile ?? get().userProfile;
    if (!hasDriveScope) {
      set({
        isAuthenticated: true,
        userProfile: nextProfile,
        rememberedAccount: getRememberedAccount() ?? nextProfile,
        sessionExpired: false,
        missingDriveScope: true,
        driveScopeRetryNotice: currentlyMissingScope,
        errorMessage: silent ? null : getDict().drivePermission.retryStillUnchecked,
        syncState: computePausedSyncState(get),
      });
      return false;
    }

    clearNegativeAttachmentPreviewCache();
    clearNegativeItemThumbnailCache();
    set({
      isAuthenticated: true,
      userProfile: nextProfile,
      rememberedAccount: getRememberedAccount() ?? nextProfile,
      sessionExpired: false,
      missingDriveScope: false,
      driveScopeRetryNotice: false,
      errorMessage: null,
    });
    return true;
  } catch (err) {
    if (!silent) {
      const { message, isMissingDriveScope } = handleErrorMessage(err);
      set({
        errorMessage: message,
        ...(isMissingDriveScope ? { missingDriveScope: true, sessionExpired: false } : {}),
      });
    }
    return false;
  }
}

export function createWorkspaceSyncSlice(
  set: StoreSet,
  get: StoreGet,
  persistCurrentBundleToCache: PersistBundleFn,
  runFlushLocked: RunFlushLockedFn,
): Pick<
  AppState,
  | 'syncActiveWorkspace'
  | 'flushAndRevalidateWorkspace'
  | 'discardLocalChangesAndLoadRemote'
  | 'queueOfflineAttachments'
  | 'deletePendingAttachment'
> {
  return {
    syncActiveWorkspace: async () => {
      await get().flushAndRevalidateWorkspace({ interactiveAuth: true, silent: false });
    },

    flushAndRevalidateWorkspace: async (options) => {
      const ws = get().activeWorkspace;
      if (!ws || ws.mode !== 'google') return;

      const interactiveAuth = Boolean(options?.interactiveAuth);
      const silent = Boolean(options?.silent);

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        set({
          syncState: get().unsyncedCount > 0 ? 'pending_push' : 'cached_offline',
          ...(interactiveAuth ? { errorMessage: getDict().sync.cachedOfflineHint } : {}),
        });
        return;
      }

      if (silent && !interactiveAuth) {
        const existingSilent = storeRuntime.activeSilentFlushPromises.get(ws.id);
        if (existingSilent) return existingSilent;
      }

      const ready = await ensureValidTokenBeforeFlush({
        set,
        get,
        persistCurrentBundleToCache,
        ws,
        interactiveAuth,
        silent,
      });
      if (!ready) return;

      const startEpoch = storeRuntime.syncEpoch;
      const wsId = ws.id;
      const execPromise = runWorkspaceExclusive(wsId, () =>
        runFlushLocked(wsId, startEpoch, { silent }),
      );

      if (silent && !interactiveAuth) {
        storeRuntime.activeSilentFlushPromises.set(wsId, execPromise);
        try {
          await execPromise;
        } finally {
          if (storeRuntime.activeSilentFlushPromises.get(wsId) === execPromise) {
            storeRuntime.activeSilentFlushPromises.delete(wsId);
          }
        }
      } else {
        await execPromise;
      }
    },

    discardLocalChangesAndLoadRemote: async () => {
      const ws = get().activeWorkspace;
      if (!ws) return;
      const wsId = ws.id;
      const email = get().userProfile?.email || get().rememberedAccount?.email;
      const prevEmail = normalizeCacheAccountEmail(email);

      const commitRemoteDiscard = async (
        remoteWs: WorkspaceDescriptor,
        remoteSnap: DatabaseSnapshot,
        expectedEpoch: number,
      ) => {
        if (storeRuntime.syncEpoch !== expectedEpoch || get().activeWorkspace?.id !== wsId) return;
        await reconcilePendingAttachmentsForSnapshot(email, remoteWs.id, {
          meta: remoteSnap.meta,
          orders: [],
          items: [],
          shipments: [],
          returns: [],
          attachments: [],
          entities: [],
        });
        if (storeRuntime.syncEpoch !== expectedEpoch || get().activeWorkspace?.id !== wsId) return;
        storeRuntime.lastFlushedMutationSeq = storeRuntime.localMutationSeq;
        revokeAllPendingAttachmentRecordUrls(get().pendingAttachmentRecords);
        const emptyMeta = createEmptySyncMeta();
        const syncedAt = nowIso();
        set({
          activeWorkspace: remoteWs,
          ...buildSnapshotStatePatch(remoteSnap),
          baseSnapshot: cloneSnapshot(remoteSnap),
          pendingAttachmentRecords: [],
          syncMeta: emptyMeta,
          unsyncedCount: 0,
          syncState: 'idle',
          permissionDeniedRemoteSnapshot: null,
          lastSyncedAt: syncedAt,
          errorMessage: null,
          toastMessage: getDict().sync.discardedLocalChanges,
          toastAction: null,
        });
        await persistCurrentBundleToCache({
          workspace: remoteWs,
          localSnapshot: remoteSnap,
          baseSnapshot: remoteSnap,
          syncMeta: emptyMeta,
          lastSyncedAt: syncedAt,
        });
      };

      const heldRemote = get().permissionDeniedRemoteSnapshot;
      if (heldRemote) {
        const startEpoch = storeRuntime.syncEpoch;
        await runWorkspaceExclusive(wsId, () => commitRemoteDiscard(ws, heldRemote, startEpoch));
        return;
      }

      if (!getCachedSession()) {
        const currentlyMissingScope =
          get().missingDriveScope || Boolean(getScopeInsufficientSession());
        if (isIosStandalonePwa()) {
          savePendingWorkspaceLink(buildWorkspaceLinkParams(ws, get().snapshot?.meta), {
            persistAcrossRedirect: true,
          });
        }
        try {
          const hint = get().userProfile?.email || get().rememberedAccount?.email;
          const { profile, hasDriveScope } = await requestGoogleAccessToken({
            interactive: true,
            prompt: currentlyMissingScope ? 'consent' : '',
            hint,
          });
          const nextEmail = normalizeCacheAccountEmail(profile?.email);
          if (prevEmail && nextEmail && prevEmail !== nextEmail) {
            isolateWorkspaceOnAccountMismatch(set, get, profile, false, !hasDriveScope);
            return;
          }
          if (!hasDriveScope) {
            set({
              missingDriveScope: true,
              driveScopeRetryNotice: currentlyMissingScope,
              sessionExpired: false,
              errorMessage: getDict().drivePermission.retryStillUnchecked,
            });
            return;
          }
          clearNegativeAttachmentPreviewCache();
          clearNegativeItemThumbnailCache();
          set({
            missingDriveScope: false,
            driveScopeRetryNotice: false,
            sessionExpired: false,
          });
        } catch (err) {
          const { message, isSessionExpired, isMissingDriveScope } = handleErrorMessage(err);
          set({
            syncState: isMissingDriveScope ? get().syncState : 'permission_denied',
            sessionExpired: isSessionExpired,
            ...(isMissingDriveScope ? { missingDriveScope: true } : {}),
            errorMessage: message,
          });
          return;
        }
      }

      const startEpoch = storeRuntime.syncEpoch;
      set({ syncState: 'syncing', errorMessage: null });
      await runWorkspaceExclusive(wsId, async () => {
        if (storeRuntime.syncEpoch !== startEpoch || get().activeWorkspace?.id !== wsId) return;
        try {
          const { workspace: remoteWs, snapshot: remoteSnap } =
            await revalidateGoogleWorkspaceFast(ws, email);
          await commitRemoteDiscard(remoteWs, remoteSnap, startEpoch);
        } catch (err) {
          if (storeRuntime.syncEpoch !== startEpoch || get().activeWorkspace?.id !== wsId) return;
          if (err instanceof WorkspaceAccessError) {
            clearActiveBootCache();
            saveLastWorkspaceLink(null, email);
            if (err.code === 'NOT_FOUND') void purgeWorkspaceCache(email, ws.id);
            revokeAllPendingAttachmentRecordUrls(get().pendingAttachmentRecords);
            set({
              accessBlocked: {
                link: err.link,
                code: err.code,
                status: err.status,
                rawMessage: err.message,
                unlockAttempt: 'none',
              },
              activeWorkspace: null,
              ...buildSnapshotStatePatch(null),
              baseSnapshot: null,
              pendingAttachmentRecords: [],
              permissionDeniedRemoteSnapshot: null,
              syncMeta: createEmptySyncMeta(),
              unsyncedCount: 0,
              syncState: 'idle',
            });
            return;
          }
          const { message, isSessionExpired, isMissingDriveScope } = handleErrorMessage(err);
          set({
            syncState: isMissingDriveScope
              ? get().unsyncedCount > 0
                ? 'pending_push'
                : 'cached_offline'
              : 'permission_denied',
            sessionExpired: isSessionExpired,
            ...(isMissingDriveScope ? { missingDriveScope: true } : {}),
            errorMessage: message,
          });
        }
      });
    },

    queueOfflineAttachments: async (orderId, items) => {
      const { activeWorkspace, snapshot } = get();
      if (!activeWorkspace || !snapshot || items.length === 0) return true;
      const email = get().userProfile?.email || get().rememberedAccount?.email || 'offline@local';
      const createdAt = nowIso();

      try {
        const queuedRecords: QueuedPendingAttachment[] = await Promise.all(
          items.map(async (item) => {
            const wasPrecompressed = Boolean(item.precompressedFile);
            const sourceFile = item.precompressedFile ?? item.file;
            const buffer = await sourceFile.arrayBuffer();
            return {
              queueId: item.clientDraftId || createId('att'),
              accountEmail: email,
              workspaceId: activeWorkspace.id,
              orderId,
              targetType: item.targetType,
              targetId: item.targetId,
              category: item.category,
              notes: item.notes,
              dateStr: item.dateStr,
              fileName: sourceFile.name || 'attachment.webp',
              mimeType: sourceFile.type || 'image/webp',
              fileSize: buffer.byteLength,
              buffer,
              wasPrecompressed,
              createdAt,
            };
          }),
        );

        const { totalForWorkspace } = await enqueuePendingAttachments(queuedRecords);
        const allQueued = await listPendingAttachments(email, activeWorkspace.id);
        const nextPendingRecords = materializePendingAttachmentRecords(
          allQueued,
          get().pendingAttachmentRecords,
        );
        const nextMeta: WorkspaceSyncMeta = {
          ...cloneSyncMeta(get().syncMeta),
          pendingAttachmentCount: totalForWorkspace,
        };
        const unsynced = countUnsyncedChanges(get().baseSnapshot, get().snapshot, nextMeta);
        const missingScopeNow =
          get().missingDriveScope || Boolean(getScopeInsufficientSession());
        set({
          pendingAttachmentRecords: nextPendingRecords,
          syncMeta: nextMeta,
          unsyncedCount: unsynced,
          syncState:
            get().syncState === 'permission_denied' ? 'permission_denied' : 'pending_push',
          missingDriveScope: missingScopeNow,
          sessionExpired:
            !getCachedSession() && !missingScopeNow ? true : get().sessionExpired,
          toastMessage: fmt(getDict().sync.queuedOfflineAttachments, { count: items.length }),
          toastAction: null,
        });
        await persistCurrentBundleToCache({ syncMeta: nextMeta });
        return true;
      } catch (err) {
        const { message } = handleErrorMessage(err);
        set({ errorMessage: message });
        return false;
      }
    },

    deletePendingAttachment: async (queueIdOrAttachmentId) => {
      const ws = get().activeWorkspace;
      if (!ws) return false;
      const rawQueueId = extractPendingQueueId(queueIdOrAttachmentId);
      if (!rawQueueId) return false;

      const email = get().userProfile?.email || get().rememberedAccount?.email || 'offline@local';
      await removePendingAttachmentById(rawQueueId);
      revokePendingAttachmentBlobUrl(rawQueueId);

      const remaining = await listPendingAttachments(email, ws.id);
      const nextPendingRecords = materializePendingAttachmentRecords(
        remaining,
        get().pendingAttachmentRecords,
      );
      const nextMeta: WorkspaceSyncMeta = {
        ...cloneSyncMeta(get().syncMeta),
        pendingAttachmentCount: remaining.length,
      };
      const unsynced = countUnsyncedChanges(get().baseSnapshot, get().snapshot, nextMeta);
      const hasToken = Boolean(getCachedSession());

      set({
        pendingAttachmentRecords: nextPendingRecords,
        syncMeta: nextMeta,
        unsyncedCount: unsynced,
        syncState:
          get().syncState === 'permission_denied'
            ? 'permission_denied'
            : unsynced > 0
              ? 'pending_push'
              : hasToken
                ? 'idle'
                : 'cached_offline',
        toastMessage: getDict().messages.deletedAttachment,
        toastAction: null,
      });
      await persistCurrentBundleToCache({ syncMeta: nextMeta });
      return true;
    },
  };
}
