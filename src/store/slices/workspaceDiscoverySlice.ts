import {
  clearAllAttachmentPreviewCaches,
  clearNegativeAttachmentPreviewCache,
} from '../../lib/attachmentPreview';
import { isIosStandalonePwa, isMissingDriveScopeError } from '../../lib/google/auth';
import {
  DEFAULT_DB_FOLDER_NAME,
  getSavedApplicationsFolder,
  saveApplicationsFolder,
  type SavedApplicationsFolder,
} from '../../lib/google/config';
import {
  pickDriveFolder,
  pickDriveSpreadsheet,
  pickSpecificDriveFiles,
} from '../../lib/google/picker';
import { nowIso } from '../../lib/id';
import { syncDynamicWebAppManifest } from '../../lib/pwaManifest';
import {
  clearActiveBootCache,
  cloneSnapshot,
  createEmptySyncMeta,
  listPendingAttachments,
  loadWorkspaceCacheBundle,
  type WorkspaceSyncMeta,
} from '../../lib/snapshotCache';
import { countUnsyncedChanges } from '../../lib/syncMerge';
import { clearNegativeItemThumbnailCache } from '../../lib/thumbnailCache';
import {
  buildWorkspaceHash,
  buildWorkspaceLinkParams,
  getWorkspaceDisplayName,
  saveLastWorkspaceLink,
  savePendingWorkspaceLink,
  type WorkspaceLinkParams,
} from '../../lib/workspaceUrl';
import {
  clearWorkspaceFolderCaches,
  createGoogleWorkspace,
  listGoogleAppWorkspaces,
  loadRecentWorkspaces,
  openGoogleWorkspace,
  WorkspaceAccessError,
} from '../../services/workspaceService';
import {
  findGoogleApplicationsFolder,
  retagGoogleApplicationsFolder,
} from '../../services/workspaceSyncService';
import { fmt, getDict } from '../../i18n';
import {
  bumpSyncEpoch,
  materializePendingAttachmentRecords,
  revokeAllPendingAttachmentRecordUrls,
  storeRuntime,
} from '../storeRuntime';
import {
  buildSnapshotStatePatch,
  handleErrorMessage,
  isOnlineWithValidToken,
  setBrowserHash,
  type AppState,
  type PersistBundleFn,
  type StoreGet,
  type StoreSet,
} from '../storeTypes';

async function trySwitchWorkspaceFromWarmCache(params: {
  set: StoreSet;
  get: StoreGet;
  persistCurrentBundleToCache: PersistBundleFn;
  email: string | undefined;
  link: WorkspaceLinkParams;
}): Promise<boolean> {
  const { set, get, persistCurrentBundleToCache, email, link } = params;
  if (!email || !get().staySignedIn || get().activeWorkspace?.id === link.sheetId) {
    return false;
  }
  const cachedBundle = await loadWorkspaceCacheBundle(email, link.sheetId);
  if (!cachedBundle) return false;

  const prevWorkspaceId = get().activeWorkspace?.id;
  if (prevWorkspaceId && prevWorkspaceId !== link.sheetId) {
    bumpSyncEpoch();
    revokeAllPendingAttachmentRecordUrls(get().pendingAttachmentRecords);
    clearAllAttachmentPreviewCaches();
    clearWorkspaceFolderCaches(prevWorkspaceId);
  }
  storeRuntime.lastAppliedCacheRevision = Math.max(
    storeRuntime.lastAppliedCacheRevision,
    cachedBundle.revision,
  );
  const pendingAtts = await listPendingAttachments(email, link.sheetId);
  const nextPendingRecords = materializePendingAttachmentRecords(
    pendingAtts,
    get().pendingAttachmentRecords,
  );
  const mergedMeta: WorkspaceSyncMeta = {
    ...cachedBundle.syncMeta,
    pendingAttachmentCount: pendingAtts.length,
  };
  const unsynced = countUnsyncedChanges(
    cachedBundle.baseSnapshot,
    cachedBundle.localSnapshot,
    mergedMeta,
  );
  const linkParams = buildWorkspaceLinkParams(
    cachedBundle.workspace,
    cachedBundle.localSnapshot.meta,
  );
  savePendingWorkspaceLink(null);
  saveLastWorkspaceLink(linkParams, email);
  setBrowserHash(buildWorkspaceHash(linkParams));
  syncDynamicWebAppManifest(linkParams, getWorkspaceDisplayName(cachedBundle.workspace));

  set({
    activeWorkspace: cachedBundle.workspace,
    ...buildSnapshotStatePatch(cachedBundle.localSnapshot),
    baseSnapshot: cachedBundle.baseSnapshot,
    pendingAttachmentRecords: nextPendingRecords,
    syncMeta: mergedMeta,
    unsyncedCount: unsynced,
    syncState:
      unsynced > 0 ? 'pending_push' : isOnlineWithValidToken() ? 'syncing' : 'cached_offline',
    lastSyncedAt: cachedBundle.lastSyncedAt || null,
    isHydratingCache: false,
    permissionDeniedRemoteSnapshot: null,
    pendingLink: null,
    accessBlocked: null,
    selectedOrderId: null,
    orderFocusTarget: null,
    activeShipmentId: null,
    activeReturnId: null,
  });
  void persistCurrentBundleToCache({
    workspace: cachedBundle.workspace,
    localSnapshot: cachedBundle.localSnapshot,
    baseSnapshot: cachedBundle.baseSnapshot,
    syncMeta: mergedMeta,
    lastSyncedAt: cachedBundle.lastSyncedAt,
  });
  if (!get().missingDriveScope && (isOnlineWithValidToken() || !isIosStandalonePwa())) {
    void get().flushAndRevalidateWorkspace({ silent: true });
  }
  return true;
}

export function createWorkspaceDiscoverySlice(
  set: StoreSet,
  get: StoreGet,
  persistCurrentBundleToCache: PersistBundleFn,
): Pick<
  AppState,
  | 'refreshDiscoveredWorkspaces'
  | 'refreshApplicationsFolder'
  | 'bindExistingApplicationsFolder'
  | 'createWorkspace'
  | 'openWorkspaceViaPicker'
  | 'openGoogleWorkspaceByLink'
  | 'unlockBlockedWorkspaceViaPicker'
> {
  return {
    refreshDiscoveredWorkspaces: async (knownAppsFolder) => {
      try {
        const email = get().userProfile?.email;
        const discovered = await listGoogleAppWorkspaces(email, knownAppsFolder);
        set({ discoveredWorkspaces: discovered, recentWorkspaces: loadRecentWorkspaces() });
      } catch (err) {
        const { message, isSessionExpired, isMissingDriveScope } = handleErrorMessage(err);
        if (isMissingDriveScope) {
          set({
            missingDriveScope: true,
            sessionExpired: false,
            ...(get().activeWorkspace ? {} : { errorMessage: null }),
          });
        } else if (!get().activeWorkspace) {
          set({ errorMessage: message, sessionExpired: isSessionExpired });
        } else if (isSessionExpired) {
          set({ sessionExpired: true });
        }
      }
    },

    refreshApplicationsFolder: async () => {
      const email = get().userProfile?.email;
      try {
        const found = await findGoogleApplicationsFolder(email);
        const next = found ? { id: found.id, name: found.name } : null;
        set({ applicationsFolder: next });
        return next;
      } catch (err) {
        if (isMissingDriveScopeError(err)) {
          set({
            missingDriveScope: true,
            sessionExpired: false,
            ...(get().activeWorkspace ? {} : { errorMessage: null }),
          });
        }
        const cached = getSavedApplicationsFolder(email);
        set({ applicationsFolder: cached });
        return cached;
      }
    },

    bindExistingApplicationsFolder: async () => {
      set({ busyMessage: getDict().messages.pickingFolder, errorMessage: null });
      try {
        const picked = await pickDriveFolder();
        if (!picked) return;
        const email = get().userProfile?.email;
        const prevBound = get().applicationsFolder;
        const bound: SavedApplicationsFolder = { id: picked.id, name: picked.name };
        await retagGoogleApplicationsFolder(prevBound?.id, picked.id);
        saveApplicationsFolder(bound, email);
        set({
          applicationsFolder: bound,
          toastMessage: fmt(getDict().messages.boundAppsFolder, { name: picked.name }),
          toastAction: null,
        });
      } catch (err) {
        const { message, isSessionExpired, isMissingDriveScope } = handleErrorMessage(err);
        set({
          errorMessage: get().activeWorkspace || !isMissingDriveScope ? message : null,
          sessionExpired: isSessionExpired,
          ...(isMissingDriveScope ? { missingDriveScope: true } : {}),
        });
      } finally {
        set({ busyMessage: null });
      }
    },

    createWorkspace: async (options) => {
      const displayName = options.folderName.trim() || DEFAULT_DB_FOLDER_NAME;
      set({
        busyMessage: fmt(getDict().messages.creatingDb, { name: displayName }),
        errorMessage: null,
      });
      try {
        const email = get().userProfile?.email;
        const { workspace, snapshot, parentFolder } = await createGoogleWorkspace({
          ...options,
          accountEmail: email,
        });
        bumpSyncEpoch();
        revokeAllPendingAttachmentRecordUrls(get().pendingAttachmentRecords);
        clearAllAttachmentPreviewCaches();
        clearWorkspaceFolderCaches();
        const linkParams = buildWorkspaceLinkParams(workspace, snapshot.meta);
        setBrowserHash(buildWorkspaceHash(linkParams));
        syncDynamicWebAppManifest(linkParams, getWorkspaceDisplayName(workspace));
        if (get().staySignedIn) saveLastWorkspaceLink(linkParams, email);
        const nextApps =
          options.locationMode === 'applications' ? parentFolder : get().applicationsFolder;
        const syncedAt = nowIso();
        const emptyMeta = createEmptySyncMeta();
        set({
          activeWorkspace: workspace,
          ...buildSnapshotStatePatch(snapshot),
          baseSnapshot: cloneSnapshot(snapshot),
          pendingAttachmentRecords: [],
          syncMeta: emptyMeta,
          unsyncedCount: 0,
          syncState: 'idle',
          lastSyncedAt: syncedAt,
          isHydratingCache: false,
          permissionDeniedRemoteSnapshot: null,
          activeTab: 'inbox',
          pendingLink: null,
          accessBlocked: null,
          selectedOrderId: null,
          orderFocusTarget: null,
          activeShipmentId: null,
          activeReturnId: null,
          recentWorkspaces: loadRecentWorkspaces(),
          applicationsFolder: nextApps,
          toastMessage: fmt(getDict().messages.createdDb, { name: workspace.name }),
          toastAction: null,
        });
        void persistCurrentBundleToCache({
          workspace,
          localSnapshot: snapshot,
          baseSnapshot: snapshot,
          syncMeta: emptyMeta,
          lastSyncedAt: syncedAt,
          activeTab: 'inbox',
        });
        void get().refreshDiscoveredWorkspaces(nextApps);
      } catch (err) {
        const { message, isSessionExpired, isMissingDriveScope } = handleErrorMessage(err);
        set({
          errorMessage: get().activeWorkspace || !isMissingDriveScope ? message : null,
          sessionExpired: isSessionExpired,
          ...(isMissingDriveScope ? { missingDriveScope: true } : {}),
        });
      } finally {
        set({ busyMessage: null });
      }
    },

    openWorkspaceViaPicker: async () => {
      set({ busyMessage: getDict().messages.pickingSheet, errorMessage: null });
      try {
        const file = await pickDriveSpreadsheet();
        if (!file) {
          set({ busyMessage: null });
          return;
        }
        const { discoveredWorkspaces, recentWorkspaces } = get();
        const known =
          discoveredWorkspaces.find((w) => w.id === file.id) ||
          recentWorkspaces.find((w) => w.id === file.id);
        await get().openGoogleWorkspaceByLink(
          known ? buildWorkspaceLinkParams(known) : { sheetId: file.id, name: file.name },
        );
      } catch (err) {
        const { message, isSessionExpired, isMissingDriveScope } = handleErrorMessage(err);
        set({
          errorMessage: get().activeWorkspace || !isMissingDriveScope ? message : null,
          sessionExpired: isSessionExpired,
          ...(isMissingDriveScope ? { missingDriveScope: true } : {}),
          busyMessage: null,
        });
      }
    },

    openGoogleWorkspaceByLink: async (link, options) => {
      const isAutoRestore = Boolean(options?.isAutoRestore);
      const email = get().userProfile?.email || get().rememberedAccount?.email;

      if (
        await trySwitchWorkspaceFromWarmCache({
          set,
          get,
          persistCurrentBundleToCache,
          email,
          link,
        })
      ) {
        return;
      }

      set({
        busyMessage: getDict().messages.syncingDb,
        errorMessage: null,
        accessBlocked: null,
        pendingLink: isAutoRestore ? get().pendingLink : link,
      });
      try {
        const prevWorkspaceId = get().activeWorkspace?.id;
        const { workspace, snapshot } = await openGoogleWorkspace(link.sheetId, link, email);
        if (prevWorkspaceId && prevWorkspaceId !== workspace.id) {
          bumpSyncEpoch();
          revokeAllPendingAttachmentRecordUrls(get().pendingAttachmentRecords);
          clearAllAttachmentPreviewCaches();
          clearWorkspaceFolderCaches(prevWorkspaceId);
        } else {
          clearNegativeAttachmentPreviewCache();
          clearNegativeItemThumbnailCache();
        }
        const pendingAtts = email ? await listPendingAttachments(email, workspace.id) : [];
        const nextPendingRecords = materializePendingAttachmentRecords(
          pendingAtts,
          get().pendingAttachmentRecords,
        );
        const linkParams = buildWorkspaceLinkParams(workspace, snapshot.meta);
        savePendingWorkspaceLink(null);
        if (get().staySignedIn) saveLastWorkspaceLink(linkParams, email);
        setBrowserHash(buildWorkspaceHash(linkParams));
        syncDynamicWebAppManifest(linkParams, getWorkspaceDisplayName(workspace));

        const syncedAt = nowIso();
        storeRuntime.lastAutoSyncCompletedAtMs = Date.now();
        const initialMeta: WorkspaceSyncMeta = {
          ...createEmptySyncMeta(),
          pendingAttachmentCount: pendingAtts.length,
        };

        set({
          activeWorkspace: workspace,
          ...buildSnapshotStatePatch(snapshot),
          baseSnapshot: cloneSnapshot(snapshot),
          pendingAttachmentRecords: nextPendingRecords,
          syncMeta: initialMeta,
          unsyncedCount: pendingAtts.length,
          syncState: pendingAtts.length > 0 ? 'pending_push' : 'idle',
          lastSyncedAt: syncedAt,
          isHydratingCache: false,
          permissionDeniedRemoteSnapshot: null,
          pendingLink: null,
          accessBlocked: null,
          recentWorkspaces: loadRecentWorkspaces(),
          selectedOrderId: null,
          orderFocusTarget: null,
          activeShipmentId: null,
          activeReturnId: null,
          ...(isAutoRestore
            ? {}
            : {
                toastMessage: workspace.canEdit
                  ? fmt(getDict().messages.openedDb, { name: workspace.name })
                  : fmt(getDict().messages.openedDbRo, { name: workspace.name }),
                toastAction: null,
              }),
        });

        void persistCurrentBundleToCache({
          workspace,
          localSnapshot: snapshot,
          baseSnapshot: snapshot,
          syncMeta: initialMeta,
          lastSyncedAt: syncedAt,
        });
      } catch (err) {
        if (err instanceof WorkspaceAccessError) {
          if (isAutoRestore) {
            saveLastWorkspaceLink(null, email);
            clearActiveBootCache();
            return;
          }
          bumpSyncEpoch();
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
            syncMeta: createEmptySyncMeta(),
            unsyncedCount: 0,
            syncState: 'idle',
            permissionDeniedRemoteSnapshot: null,
            pendingLink: err.link,
            errorMessage: null,
          });
          return;
        }
        const { message, isSessionExpired, isMissingDriveScope } = handleErrorMessage(err);
        set({
          errorMessage: get().activeWorkspace || !isMissingDriveScope ? message : null,
          sessionExpired: isSessionExpired,
          ...(isMissingDriveScope ? { missingDriveScope: true } : {}),
        });
      } finally {
        set({ busyMessage: null });
      }
    },

    unlockBlockedWorkspaceViaPicker: async () => {
      const blocked = get().accessBlocked;
      if (!blocked) return;

      const ids = Array.from(
        new Set(
          [
            blocked.link.sheetId,
            blocked.link.folderId,
            blocked.link.imagesFolderId,
            blocked.link.attachmentsFolderId,
          ].filter((v): v is string => Boolean(v)),
        ),
      );

      set({ busyMessage: getDict().messages.unlockingShared, errorMessage: null });
      try {
        const picked = await pickSpecificDriveFiles(ids);
        if (picked && picked.length > 0) {
          clearNegativeAttachmentPreviewCache();
          clearNegativeItemThumbnailCache();
          await get().openGoogleWorkspaceByLink(blocked.link);
          const stillBlocked = get().accessBlocked;
          if (stillBlocked) {
            set({ accessBlocked: { ...stillBlocked, unlockAttempt: 'picked_still_blocked' } });
          }
        } else {
          set({ accessBlocked: { ...blocked, unlockAttempt: 'empty_or_cancelled' } });
        }
      } catch (err) {
        const { message, isSessionExpired, isMissingDriveScope } = handleErrorMessage(err);
        set({
          errorMessage: get().activeWorkspace || !isMissingDriveScope ? message : null,
          sessionExpired: isSessionExpired,
          ...(isMissingDriveScope ? { missingDriveScope: true } : {}),
        });
      } finally {
        set({ busyMessage: null });
      }
    },
  };
}
