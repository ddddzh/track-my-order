import type { GoogleUserProfile } from '../../types/domain';
import {
  canAttemptSilentReconnect, consumeOAuthRedirectHash, getRememberedAccount,
  getScopeInsufficientSession, isIosStandalonePwa, isPendingAccountSwitchRedirect,
  preloadGisScript, startSilentOAuthReconnect, syncCachedSessionFromStorage, type StoredToken,
} from '../../lib/google/auth';
import { getSavedApplicationsFolder } from '../../lib/google/config';
import { syncDynamicWebAppManifest } from '../../lib/pwaManifest';
import {
  clearActiveBootCache, cloneSyncMeta, listPendingAttachments, loadWorkspaceCacheBundle,
  normalizeCacheAccountEmail, purgeAllPersistedCaches, readActiveBootPointer, type WorkspaceSyncMeta,
} from '../../lib/snapshotCache';
import { countUnsyncedChanges } from '../../lib/syncMerge';
import {
  buildWorkspaceHash, buildWorkspaceLinkParams, consumePendingWorkspaceLink, getLastWorkspaceLink,
  loadPendingWorkspaceLink, parseWorkspaceLinkFromLocation, savePendingWorkspaceLink, type WorkspaceLinkParams,
} from '../../lib/workspaceUrl';
import { loadRecentWorkspaces } from '../../services/workspaceService';
import { fmt, getDict } from '../../i18n';
import {
  computeFrame0BootState,
  materializePendingAttachmentRecords,
  storeRuntime,
} from '../storeRuntime';
import {
  buildResetWorkspaceStatePatch,
  resetInMemoryCachesForAccountChange,
  syncBrowserWorkspaceLocation,
} from '../storeStateTransitions';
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

type HydrateFromCacheFn = (email: string | undefined | null, targetSheetId: string) => Promise<boolean>;

interface BootRestoreContext {
  set: StoreSet;
  get: StoreGet;
  hydrateFromCacheIfAvailable: HydrateFromCacheFn;
  urlLink: WorkspaceLinkParams | null;
  cachedSession: StoredToken | null;
  missingDriveScope: boolean;
  remembered: GoogleUserProfile | null;
  effectiveProfile: GoogleUserProfile | null;
}

async function refreshAlreadyHydratedActiveWorkspace(
  set: StoreSet,
  get: StoreGet,
  email: string,
  targetSheetId: string,
  startEpoch: number,
): Promise<boolean> {
  const pendingAtts = await listPendingAttachments(email, targetSheetId);
  const live = get();
  if (storeRuntime.syncEpoch !== startEpoch || live.activeWorkspace?.id !== targetSheetId || !live.snapshot) {
    return false;
  }
  const nextPendingRecords = materializePendingAttachmentRecords(pendingAtts, live.pendingAttachmentRecords);
  const mergedMeta: WorkspaceSyncMeta = { ...cloneSyncMeta(live.syncMeta), pendingAttachmentCount: pendingAtts.length };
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
  syncBrowserWorkspaceLocation(live.activeWorkspace, live.snapshot.meta, {
    staySignedIn: live.staySignedIn,
    email,
  });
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

function createHydrateFromCacheHelper(
  set: StoreSet,
  get: StoreGet,
  persistCurrentBundleToCache: PersistBundleFn,
): HydrateFromCacheFn {
  return async (email, targetSheetId) => {
    if (!email || !targetSheetId) return false;
    const startEpoch = storeRuntime.syncEpoch;
    const current = get();
    if (current.activeWorkspace?.id === targetSheetId && current.snapshot && !current.isHydratingCache) {
      return refreshAlreadyHydratedActiveWorkspace(set, get, email, targetSheetId, startEpoch);
    }

    const cachedBundle = await loadWorkspaceCacheBundle(email, targetSheetId);
    if (!cachedBundle || storeRuntime.syncEpoch !== startEpoch) return false;
    if (!get().staySignedIn && !cachedBundle.temporaryRedirectOnly) return false;

    storeRuntime.lastAppliedCacheRevision = Math.max(
      storeRuntime.lastAppliedCacheRevision,
      cachedBundle.revision,
    );
    const pendingAtts = await listPendingAttachments(email, targetSheetId);
    if (storeRuntime.syncEpoch !== startEpoch) return false;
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
    syncBrowserWorkspaceLocation(cachedBundle.workspace, cachedBundle.localSnapshot.meta, {
      staySignedIn: get().staySignedIn,
      email,
    });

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
  const { set, hydrateFromCacheIfAvailable, profile, email, didSwitchAccount, urlLink, bootLink } =
    params;
  const preservedPending = !didSwitchAccount ? loadPendingWorkspaceLink() : null;
  const targetLink =
    preservedPending ||
    urlLink ||
    (!didSwitchAccount && params.allowBootRestore ? bootLink || getLastWorkspaceLink(email) : null);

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

  if (targetLink && !(await hydrateFromCacheIfAvailable(email, targetLink.sheetId))) {
    savePendingWorkspaceLink(targetLink, { persistAcrossRedirect: true });
    setBrowserHash(buildWorkspaceHash(targetLink));
    syncDynamicWebAppManifest(targetLink, targetLink.name);
    set({ pendingLink: targetLink });
  }
  return true;
}

async function resetStateOnRedirectAccountSwitch(params: {
  set: StoreSet;
  get: StoreGet;
  email: string | undefined;
  explicitSwitchAccount: boolean;
}): Promise<void> {
  resetInMemoryCachesForAccountChange(params.get().pendingAttachmentRecords);
  savePendingWorkspaceLink(null);
  if (params.explicitSwitchAccount) {
    await purgeAllPersistedCaches();
  } else {
    clearActiveBootCache();
  }
  params.set({
    ...buildResetWorkspaceStatePatch(),
    recentWorkspaces: params.email ? loadRecentWorkspaces(params.email) : [],
  });
}

async function completeGrantedScopeRedirectBoot(params: {
  set: StoreSet;
  get: StoreGet;
  hydrateFromCacheIfAvailable: HydrateFromCacheFn;
  profile: GoogleUserProfile | null;
  email: string | undefined;
  silent: boolean;
  targetLink: WorkspaceLinkParams | null;
  urlLink: WorkspaceLinkParams | null;
}): Promise<true> {
  const { set, get, hydrateFromCacheIfAvailable, profile, email, silent, targetLink, urlLink } =
    params;
  set({
    isAuthenticated: true,
    userProfile: profile,
    rememberedAccount: getRememberedAccount() ?? profile,
    sessionExpired: false,
    missingDriveScope: false,
    driveScopeRetryNotice: false,
    accessBlocked: null,
    pendingLink: targetLink ?? null,
    busyMessage: targetLink ? getDict().messages.syncingDb : null,
    applicationsFolder: getSavedApplicationsFolder(email),
    toastMessage: silent
      ? null
      : profile
        ? fmt(getDict().messages.signedInAs, { email: profile.email })
        : getDict().messages.signedInOk,
    toastAction: null,
  });

  if (targetLink) {
    const hydrated = await hydrateFromCacheIfAvailable(email, targetLink.sheetId);
    if (hydrated) {
      void get().flushAndRevalidateWorkspace({ silent });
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
}

function completeSilentFailedRedirectBoot(
  set: StoreSet,
  urlLink: WorkspaceLinkParams | null,
): true {
  const preserved = loadPendingWorkspaceLink() || urlLink;
  if (preserved) {
    setBrowserHash(buildWorkspaceHash(preserved));
    syncDynamicWebAppManifest(preserved, preserved.name);
    set({ pendingLink: preserved });
  }
  set({ busyMessage: null, rememberedAccount: getRememberedAccount() });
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
      return completeSilentFailedRedirectBoot(set, urlLink);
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
      await resetStateOnRedirectAccountSwitch({
        set,
        get,
        email,
        explicitSwitchAccount: Boolean(redirected.switchAccount),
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

    return completeGrantedScopeRedirectBoot({
      set,
      get,
      hydrateFromCacheIfAvailable,
      profile: redirected.profile,
      email,
      silent: Boolean(redirected.silent),
      targetLink,
      urlLink,
    });
  } catch (err) {
    set({ errorMessage: handleErrorMessage(err).message, busyMessage: null });
    return false;
  }
}

function commitHydratedBootSession(params: BootRestoreContext): void {
  const { set, get, cachedSession, missingDriveScope, remembered, effectiveProfile } = params;
  set({
    isAuthenticated: true,
    userProfile: effectiveProfile,
    rememberedAccount: remembered ?? effectiveProfile,
    sessionExpired: !cachedSession && !missingDriveScope,
    missingDriveScope,
    ...(missingDriveScope ? {} : { driveScopeRetryNotice: false }),
    applicationsFolder: getSavedApplicationsFolder(effectiveProfile?.email),
  });
  if (!missingDriveScope && (cachedSession || !isIosStandalonePwa())) {
    void get().flushAndRevalidateWorkspace({ silent: true });
  }
}

async function tryRestoreUrlLinkBoot(
  params: BootRestoreContext & { urlLink: WorkspaceLinkParams },
): Promise<boolean> {
  const { set, get, hydrateFromCacheIfAvailable, urlLink, cachedSession, missingDriveScope } =
    params;
  const email = params.effectiveProfile?.email;
  syncDynamicWebAppManifest(urlLink, urlLink.name);
  if (email && get().staySignedIn && (await hydrateFromCacheIfAvailable(email, urlLink.sheetId))) {
    commitHydratedBootSession(params);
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
      userProfile: params.effectiveProfile,
      rememberedAccount: params.remembered ?? params.effectiveProfile,
      sessionExpired: false,
      missingDriveScope: true,
      busyMessage: null,
      applicationsFolder: getSavedApplicationsFolder(email),
    });
    return true;
  }
  if (!cachedSession) return false;

  set({
    isAuthenticated: true,
    userProfile: cachedSession.profile,
    rememberedAccount: params.remembered ?? cachedSession.profile,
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

async function tryRestoreViaUrlOrCachedBoot(params: BootRestoreContext): Promise<boolean> {
  if (params.urlLink) {
    return tryRestoreUrlLinkBoot({ ...params, urlLink: params.urlLink });
  }
  const email = params.effectiveProfile?.email;
  if (!email) return false;

  const bootPtr = readActiveBootPointer();
  const allowBoot = Boolean(params.get().staySignedIn || bootPtr?.temporaryRedirectOnly);
  const ptrId =
    bootPtr && bootPtr.accountEmail === normalizeCacheAccountEmail(email)
      ? bootPtr.workspace.id
      : null;
  const lastId = params.get().staySignedIn ? getLastWorkspaceLink(email)?.sheetId : null;
  const targetId = allowBoot ? params.get().activeWorkspace?.id || ptrId || lastId || '' : '';
  if (targetId && (await params.hydrateFromCacheIfAvailable(email, targetId))) {
    commitHydratedBootSession(params);
    return true;
  }
  return false;
}

async function finalizeCachedOrSilentFallbackBoot(params: {
  set: StoreSet;
  get: StoreGet;
  urlLink: WorkspaceLinkParams | null;
  cachedSession: StoredToken | null;
  remembered: GoogleUserProfile | null;
  email: string | undefined;
}): Promise<void> {
  const { set, get, urlLink, cachedSession, remembered, email } = params;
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
}

async function runRestoreSessionFlow(
  set: StoreSet,
  get: StoreGet,
  hydrateFromCacheIfAvailable: HydrateFromCacheFn,
): Promise<void> {
  preloadGisScript();
  const urlLink = parseWorkspaceLinkFromLocation(window.location.hash, window.location.search);
  if (await tryHandleOAuthRedirectBoot({ set, get, hydrateFromCacheIfAvailable, urlLink })) {
    return;
  }

  const cachedSession = syncCachedSessionFromStorage();
  const scopeInsufficientSession = cachedSession ? null : getScopeInsufficientSession();
  const missingDriveScope = Boolean(scopeInsufficientSession);
  const remembered = getRememberedAccount();
  const effectiveProfile =
    cachedSession?.profile ?? scopeInsufficientSession?.profile ?? remembered ?? get().userProfile;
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

  await finalizeCachedOrSilentFallbackBoot({
    set,
    get,
    urlLink,
    cachedSession,
    remembered,
    email,
  });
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
      storeRuntime.restoreSessionPromise = runRestoreSessionFlow(
        set,
        get,
        hydrateFromCacheIfAvailable,
      ).finally(() => {
        storeRuntime.restoreSessionPromise = null;
      });
      return storeRuntime.restoreSessionPromise;
    },
  };
}
