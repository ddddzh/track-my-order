import type { GoogleUserProfile } from '../../types/domain';
import { clearAllAttachmentPreviewCaches } from '../../lib/attachmentPreview';
import {
  canAttemptSilentReconnect,
  consumeOAuthRedirectHash,
  getRememberedAccount,
  getScopeInsufficientSession,
  isIosStandalonePwa,
  isPendingAccountSwitchRedirect,
  preloadGisScript,
  startSilentOAuthReconnect,
  syncCachedSessionFromStorage,
  type StoredToken,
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
  readActiveBootPointer,
  type WorkspaceSyncMeta,
} from '../../lib/snapshotCache';
import { countUnsyncedChanges } from '../../lib/syncMerge';
import { clearItemThumbnailMemoryCache } from '../../lib/thumbnailCache';
import { resetAllViewSessionStates } from '../../lib/viewSessionState';
import { loadRecentWorkspaces } from '../../services/workspaceService';
import {
  buildWorkspaceHash,
  buildWorkspaceLinkParams,
  consumePendingWorkspaceLink,
  getLastWorkspaceLink,
  getWorkspaceDisplayName,
  loadPendingWorkspaceLink,
  parseWorkspaceLinkFromLocation,
  saveLastWorkspaceLink,
  savePendingWorkspaceLink,
  type WorkspaceLinkParams,
} from '../../lib/workspaceUrl';
import { clearWorkspaceFolderCaches } from '../../services/workspaceService';
import { fmt, getDict } from '../../i18n';
import {
  bumpSyncEpoch,
  computeFrame0BootState,
  materializePendingAttachmentRecords,
  revokeAllPendingAttachmentRecordUrls,
  storeRuntime,
} from '../storeRuntime';
import {
  buildSnapshotStatePatch,
  handleErrorMessage,
  setBrowserHash,
  type AppState,
  type PersistBundleFn,
  type StoreGet,
  type StoreSet,
  type WorkspaceSyncState,
} from '../storeTypes';

type HydrateFromCacheFn = (
  email: string | undefined | null,
  targetSheetId: string,
) => Promise<boolean>;

function resetInMemoryCachesForAccountChange(get: StoreGet): void {
  bumpSyncEpoch();
  revokeAllPendingAttachmentRecordUrls(get().pendingAttachmentRecords);
  clearAllAttachmentPreviewCaches();
  clearItemThumbnailMemoryCache();
  clearWorkspaceFolderCaches();
  resetAllViewSessionStates();
}

function createHydrateFromCacheHelper(
  set: StoreSet,
  get: StoreGet,
  persistCurrentBundleToCache: PersistBundleFn,
): HydrateFromCacheFn {
  return async (email, targetSheetId) => {
    if (!email || !targetSheetId) return false;
    const current = get();
    if (
      current.activeWorkspace?.id === targetSheetId &&
      current.snapshot &&
      !current.isHydratingCache
    ) {
      const pendingAtts = await listPendingAttachments(email, targetSheetId);
      const live = get();
      if (live.activeWorkspace?.id !== targetSheetId || !live.snapshot) return false;

      const nextPendingRecords = materializePendingAttachmentRecords(
        pendingAtts,
        live.pendingAttachmentRecords,
      );
      const mergedMeta: WorkspaceSyncMeta = {
        ...cloneSyncMeta(live.syncMeta),
        pendingAttachmentCount: pendingAtts.length,
      };
      const unsynced = countUnsyncedChanges(live.baseSnapshot, live.snapshot, mergedMeta);
      const hasToken = Boolean(syncCachedSessionFromStorage());
      const nextSyncState: WorkspaceSyncState =
        live.syncState === 'syncing' || live.syncState === 'permission_denied'
          ? live.syncState
          : unsynced > 0
            ? 'pending_push'
            : hasToken
              ? 'idle'
              : 'cached_offline';
      const linkParams = buildWorkspaceLinkParams(live.activeWorkspace, live.snapshot.meta);
      if (live.staySignedIn) saveLastWorkspaceLink(linkParams, email);
      setBrowserHash(buildWorkspaceHash(linkParams));
      syncDynamicWebAppManifest(linkParams, getWorkspaceDisplayName(live.activeWorkspace));
      set({
        pendingAttachmentRecords: nextPendingRecords,
        syncMeta: mergedMeta,
        unsyncedCount: unsynced,
        syncState: nextSyncState,
        busyMessage: null,
        pendingLink: null,
      });
      return true;
    }

    const cachedBundle = await loadWorkspaceCacheBundle(email, targetSheetId);
    if (!cachedBundle) return false;
    if (!get().staySignedIn && !cachedBundle.temporaryRedirectOnly) return false;

    storeRuntime.lastAppliedCacheRevision = Math.max(
      storeRuntime.lastAppliedCacheRevision,
      cachedBundle.revision,
    );
    const pendingAtts = await listPendingAttachments(email, targetSheetId);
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
    const hasToken = Boolean(syncCachedSessionFromStorage());
    const linkParams = buildWorkspaceLinkParams(
      cachedBundle.workspace,
      cachedBundle.localSnapshot.meta,
    );
    if (get().staySignedIn) saveLastWorkspaceLink(linkParams, email);
    setBrowserHash(buildWorkspaceHash(linkParams));
    syncDynamicWebAppManifest(linkParams, getWorkspaceDisplayName(cachedBundle.workspace));

    set({
      activeWorkspace: cachedBundle.workspace,
      ...buildSnapshotStatePatch(cachedBundle.localSnapshot),
      baseSnapshot: cachedBundle.baseSnapshot,
      pendingAttachmentRecords: nextPendingRecords,
      syncMeta: mergedMeta,
      unsyncedCount: unsynced,
      syncState: unsynced > 0 ? 'pending_push' : hasToken ? 'idle' : 'cached_offline',
      lastSyncedAt: cachedBundle.lastSyncedAt || null,
      isHydratingCache: false,
      busyMessage: null,
      pendingLink: null,
      accessBlocked: null,
    });
    if (get().staySignedIn) {
      void persistCurrentBundleToCache({
        workspace: cachedBundle.workspace,
        localSnapshot: cachedBundle.localSnapshot,
        baseSnapshot: cachedBundle.baseSnapshot,
        syncMeta: mergedMeta,
        lastSyncedAt: cachedBundle.lastSyncedAt,
      });
    }
    return true;
  };
}

async function completeMissingScopeRedirectBoot(params: {
  set: StoreSet;
  hydrateFromCacheIfAvailable: HydrateFromCacheFn;
  profile: GoogleUserProfile | null;
  email: string | undefined;
  didSwitchAccount: boolean;
  urlLink: WorkspaceLinkParams | null;
  bootLink: WorkspaceLinkParams | null;
  allowBootRestore: boolean;
}): Promise<true> {
  const {
    set,
    hydrateFromCacheIfAvailable,
    profile,
    email,
    didSwitchAccount,
    urlLink,
    bootLink,
    allowBootRestore,
  } = params;
  const preservedPending = !didSwitchAccount ? loadPendingWorkspaceLink() : null;
  const targetLink =
    preservedPending ||
    urlLink ||
    (!didSwitchAccount && allowBootRestore ? bootLink || getLastWorkspaceLink(email) : null);

  set({
    isAuthenticated: true,
    userProfile: profile,
    rememberedAccount: getRememberedAccount() ?? profile,
    sessionExpired: false,
    missingDriveScope: true,
    driveScopeRetryNotice: false,
    accessBlocked: null,
    pendingLink: targetLink ?? null,
    busyMessage: null,
    errorMessage: null,
    applicationsFolder: getSavedApplicationsFolder(email),
    toastMessage: null,
    toastAction: null,
  });

  if (targetLink) {
    const hydrated = await hydrateFromCacheIfAvailable(email, targetLink.sheetId);
    if (!hydrated) {
      savePendingWorkspaceLink(targetLink, { persistAcrossRedirect: true });
      setBrowserHash(buildWorkspaceHash(targetLink));
      syncDynamicWebAppManifest(targetLink, targetLink.name);
      set({ pendingLink: targetLink });
    }
  }
  return true;
}

async function tryHandleOAuthRedirectBoot(params: {
  set: StoreSet;
  get: StoreGet;
  hydrateFromCacheIfAvailable: HydrateFromCacheFn;
  urlLink: WorkspaceLinkParams | null;
}): Promise<boolean> {
  const { set, get, hydrateFromCacheIfAvailable, urlLink } = params;
  try {
    const redirected = await consumeOAuthRedirectHash();
    if (!redirected) return false;

    if (redirected.kind === 'silent_failed') {
      const preserved = loadPendingWorkspaceLink() || urlLink;
      if (preserved) {
        setBrowserHash(buildWorkspaceHash(preserved));
        syncDynamicWebAppManifest(preserved, preserved.name);
        set({ pendingLink: preserved });
      }
      set({ busyMessage: null, rememberedAccount: getRememberedAccount() });
      return true;
    }

    const prevEmail = normalizeCacheAccountEmail(
      get().userProfile?.email || get().rememberedAccount?.email,
    );
    const email = redirected.profile?.email;
    const normEmail = normalizeCacheAccountEmail(email);
    const didSwitchAccount =
      Boolean(redirected.switchAccount) ||
      Boolean(prevEmail && normEmail && prevEmail !== normEmail);

    if (didSwitchAccount) {
      resetInMemoryCachesForAccountChange(get);
      savePendingWorkspaceLink(null);
      if (redirected.switchAccount) {
        await purgeAllPersistedCaches();
      } else {
        clearActiveBootCache();
      }
      set({
        discoveredWorkspaces: [],
        recentWorkspaces: email ? loadRecentWorkspaces(email) : [],
        activeWorkspace: null,
        ...buildSnapshotStatePatch(null),
        baseSnapshot: null,
        pendingAttachmentRecords: [],
        permissionDeniedRemoteSnapshot: null,
        syncMeta: createEmptySyncMeta(),
        unsyncedCount: 0,
        syncState: 'idle',
        lastSyncedAt: null,
        isHydratingCache: false,
        pendingLink: null,
        accessBlocked: null,
        selectedOrderId: null,
        orderFocusTarget: null,
        activeShipmentId: null,
        activeReturnId: null,
        shareModalOpen: false,
        shareTargetWorkspace: null,
      });
    }

    const bootPtr = readActiveBootPointer();
    const allowBootRestore = Boolean(get().staySignedIn || bootPtr?.temporaryRedirectOnly);
    const bootLink =
      !didSwitchAccount && bootPtr && bootPtr.accountEmail === normEmail
        ? buildWorkspaceLinkParams(bootPtr.workspace)
        : null;

    if (redirected.missingDriveScope) {
      return completeMissingScopeRedirectBoot({
        set,
        hydrateFromCacheIfAvailable,
        profile: redirected.profile,
        email,
        didSwitchAccount,
        urlLink,
        bootLink,
        allowBootRestore,
      });
    }

    const targetLink =
      (!didSwitchAccount ? consumePendingWorkspaceLink() : null) ||
      urlLink ||
      (!didSwitchAccount && allowBootRestore ? bootLink || getLastWorkspaceLink(email) : null);

    set({
      isAuthenticated: true,
      userProfile: redirected.profile,
      rememberedAccount: getRememberedAccount() ?? redirected.profile,
      sessionExpired: false,
      missingDriveScope: false,
      driveScopeRetryNotice: false,
      accessBlocked: null,
      pendingLink: targetLink ?? null,
      busyMessage: targetLink ? getDict().messages.syncingDb : null,
      applicationsFolder: getSavedApplicationsFolder(email),
      toastMessage: redirected.silent
        ? null
        : redirected.profile
          ? fmt(getDict().messages.signedInAs, { email: redirected.profile.email })
          : getDict().messages.signedInOk,
      toastAction: null,
    });

    if (targetLink) {
      const hydrated = await hydrateFromCacheIfAvailable(email, targetLink.sheetId);
      if (hydrated) {
        void get().flushAndRevalidateWorkspace({ silent: Boolean(redirected.silent) });
      } else {
        await get().openGoogleWorkspaceByLink(targetLink, { isAutoRestore: !urlLink });
      }
      void get()
        .refreshApplicationsFolder()
        .then((f) => get().refreshDiscoveredWorkspaces(f));
      return true;
    }

    const appsFolder = await get().refreshApplicationsFolder();
    await get().refreshDiscoveredWorkspaces(appsFolder);
    return true;
  } catch (err) {
    const { message } = handleErrorMessage(err);
    set({ errorMessage: message, busyMessage: null });
    return false;
  }
}

async function tryRestoreViaUrlOrCachedBoot(params: {
  set: StoreSet;
  get: StoreGet;
  hydrateFromCacheIfAvailable: HydrateFromCacheFn;
  urlLink: WorkspaceLinkParams | null;
  cachedSession: StoredToken | null;
  missingDriveScope: boolean;
  remembered: GoogleUserProfile | null;
  effectiveProfile: GoogleUserProfile | null;
}): Promise<boolean> {
  const {
    set,
    get,
    hydrateFromCacheIfAvailable,
    urlLink,
    cachedSession,
    missingDriveScope,
    remembered,
    effectiveProfile,
  } = params;
  const email = effectiveProfile?.email;

  const commitHydratedSession = () => {
    set({
      isAuthenticated: true,
      userProfile: effectiveProfile,
      rememberedAccount: remembered ?? effectiveProfile,
      sessionExpired: !cachedSession && !missingDriveScope,
      missingDriveScope,
      ...(missingDriveScope ? {} : { driveScopeRetryNotice: false }),
      applicationsFolder: getSavedApplicationsFolder(email),
    });
    if (!missingDriveScope && (cachedSession || !isIosStandalonePwa())) {
      void get().flushAndRevalidateWorkspace({ silent: true });
    }
  };

  if (urlLink) {
    syncDynamicWebAppManifest(urlLink, urlLink.name);
    if (email && get().staySignedIn && (await hydrateFromCacheIfAvailable(email, urlLink.sheetId))) {
      commitHydratedSession();
      return true;
    }
    if (get().isHydratingCache && !get().snapshot) {
      clearActiveBootCache();
      set({
        activeWorkspace: null,
        isHydratingCache: false,
        isAuthenticated: Boolean(cachedSession) || missingDriveScope,
      });
    }
    set({ pendingLink: urlLink });
    if (missingDriveScope) {
      set({
        isAuthenticated: true,
        userProfile: effectiveProfile,
        rememberedAccount: remembered ?? effectiveProfile,
        sessionExpired: false,
        missingDriveScope: true,
        busyMessage: null,
        applicationsFolder: getSavedApplicationsFolder(email),
      });
      return true;
    }
    if (cachedSession) {
      set({
        isAuthenticated: true,
        userProfile: cachedSession.profile,
        rememberedAccount: remembered ?? cachedSession.profile,
        sessionExpired: false,
        missingDriveScope: false,
        driveScopeRetryNotice: false,
        applicationsFolder: getSavedApplicationsFolder(email),
      });
      await get().openGoogleWorkspaceByLink(urlLink);
      void get()
        .refreshApplicationsFolder()
        .then((f) => get().refreshDiscoveredWorkspaces(f));
      return true;
    }
    return false;
  }

  if (email) {
    const bootPtr = readActiveBootPointer();
    const allowBoot = Boolean(get().staySignedIn || bootPtr?.temporaryRedirectOnly);
    const ptrId =
      bootPtr && bootPtr.accountEmail === normalizeCacheAccountEmail(email)
        ? bootPtr.workspace.id
        : null;
    const lastId = get().staySignedIn ? getLastWorkspaceLink(email)?.sheetId : null;
    const targetId = allowBoot ? get().activeWorkspace?.id || ptrId || lastId || '' : '';
    if (targetId && (await hydrateFromCacheIfAvailable(email, targetId))) {
      commitHydratedSession();
      return true;
    }
  }

  return false;
}

export function createAuthBootSlice(
  set: StoreSet,
  get: StoreGet,
  persistCurrentBundleToCache: PersistBundleFn,
): Pick<AppState, 'restoreSessionIfPresent'> {
  const hydrateFromCacheIfAvailable = createHydrateFromCacheHelper(
    set,
    get,
    persistCurrentBundleToCache,
  );

  return {
    restoreSessionIfPresent: async () => {
      if (!get().activeWorkspace && !isPendingAccountSwitchRedirect()) {
        const syncBoot = computeFrame0BootState();
        if (syncBoot.activeWorkspace || syncBoot.pendingLink || syncBoot.isAuthenticated) {
          set({ ...syncBoot });
        }
      }

      if (storeRuntime.restoreSessionPromise) return storeRuntime.restoreSessionPromise;
      storeRuntime.restoreSessionPromise = (async () => {
        preloadGisScript();
        const urlLink = parseWorkspaceLinkFromLocation(
          window.location.hash,
          window.location.search,
        );

        if (
          await tryHandleOAuthRedirectBoot({
            set,
            get,
            hydrateFromCacheIfAvailable,
            urlLink,
          })
        ) {
          return;
        }

        const cachedSession = syncCachedSessionFromStorage();
        const scopeInsufficientSession = cachedSession ? null : getScopeInsufficientSession();
        const missingDriveScope = Boolean(scopeInsufficientSession);
        const remembered = getRememberedAccount();
        const effectiveProfile =
          cachedSession?.profile ??
          scopeInsufficientSession?.profile ??
          remembered ??
          get().userProfile;
        const email = effectiveProfile?.email;

        if (
          await tryRestoreViaUrlOrCachedBoot({
            set,
            get,
            hydrateFromCacheIfAvailable,
            urlLink,
            cachedSession,
            missingDriveScope,
            remembered,
            effectiveProfile,
          })
        ) {
          return;
        }

        if (get().isHydratingCache && !get().snapshot) {
          clearActiveBootCache();
          set({
            activeWorkspace: null,
            isHydratingCache: false,
            isAuthenticated: Boolean(cachedSession) || missingDriveScope,
            userProfile: cachedSession?.profile ?? scopeInsufficientSession?.profile ?? null,
          });
        }

        if (missingDriveScope) {
          const preservedLink = urlLink || loadPendingWorkspaceLink() || get().pendingLink;
          set({
            isAuthenticated: true,
            userProfile: effectiveProfile,
            rememberedAccount: remembered ?? effectiveProfile,
            sessionExpired: false,
            missingDriveScope: true,
            pendingLink: preservedLink ?? null,
            busyMessage: null,
            applicationsFolder: getSavedApplicationsFolder(email),
          });
          return;
        }

        if (cachedSession) {
          set({
            isAuthenticated: true,
            userProfile: cachedSession.profile,
            rememberedAccount: remembered ?? cachedSession.profile,
            sessionExpired: false,
            missingDriveScope: false,
            driveScopeRetryNotice: false,
            applicationsFolder: getSavedApplicationsFolder(email),
          });
          const lastWs = !urlLink && get().staySignedIn ? getLastWorkspaceLink(email) : null;
          if (lastWs) {
            await get().openGoogleWorkspaceByLink(lastWs, { isAutoRestore: true });
            void get()
              .refreshApplicationsFolder()
              .then((f) => get().refreshDiscoveredWorkspaces(f));
            return;
          }
          const appsFolder = await get().refreshApplicationsFolder();
          await get().refreshDiscoveredWorkspaces(appsFolder);
          return;
        }

        if (!get().activeWorkspace && canAttemptSilentReconnect()) {
          if (urlLink) savePendingWorkspaceLink(urlLink, { persistAcrossRedirect: true });
          set({ busyMessage: getDict().messages.autoReconnecting, errorMessage: null });
          if (startSilentOAuthReconnect()) return;
          set({ busyMessage: null });
        }
      })().finally(() => {
        storeRuntime.restoreSessionPromise = null;
      });

      return storeRuntime.restoreSessionPromise;
    },
  };
}
