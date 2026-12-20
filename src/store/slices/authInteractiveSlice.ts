import type { GoogleUserProfile } from '../../types/domain';
import {
  clearAllAttachmentPreviewCaches,
  clearNegativeAttachmentPreviewCache,
} from '../../lib/attachmentPreview';
import {
  getRememberedAccount,
  getScopeInsufficientSession,
  isIosStandalonePwa,
  requestGoogleAccessToken,
} from '../../lib/google/auth';
import { getSavedApplicationsFolder } from '../../lib/google/config';
import { syncDynamicWebAppManifest } from '../../lib/pwaManifest';
import {
  clearActiveBootCache,
  createEmptySyncMeta,
  flushPendingCacheWrites,
  normalizeCacheAccountEmail,
  purgeAllPersistedCaches,
} from '../../lib/snapshotCache';
import {
  clearItemThumbnailMemoryCache,
  clearNegativeItemThumbnailCache,
} from '../../lib/thumbnailCache';
import { resetAllViewSessionStates } from '../../lib/viewSessionState';
import {
  buildWorkspaceLinkParams,
  consumePendingWorkspaceLink,
  getLastWorkspaceLink,
  savePendingWorkspaceLink,
  type WorkspaceLinkParams,
} from '../../lib/workspaceUrl';
import { clearWorkspaceFolderCaches } from '../../services/workspaceService';
import { loadRecentWorkspaces } from '../../services/workspaceService';
import { fmt, getDict } from '../../i18n';
import { bumpSyncEpoch, revokeAllPendingAttachmentRecordUrls } from '../storeRuntime';
import {
  buildSnapshotStatePatch,
  handleErrorMessage,
  setBrowserHash,
  type AppState,
  type PersistBundleFn,
  type StoreGet,
  type StoreSet,
} from '../storeTypes';

function clearCachesOnAccountSwitch(get: StoreGet): void {
  bumpSyncEpoch();
  revokeAllPendingAttachmentRecordUrls(get().pendingAttachmentRecords);
  clearAllAttachmentPreviewCaches();
  clearItemThumbnailMemoryCache();
  clearWorkspaceFolderCaches();
  resetAllViewSessionStates();
}

function buildResetWorkspacePatch() {
  return {
    discoveredWorkspaces: [],
    recentWorkspaces: [],
    activeWorkspace: null,
    ...buildSnapshotStatePatch(null),
    baseSnapshot: null,
    pendingAttachmentRecords: [],
    permissionDeniedRemoteSnapshot: null,
    syncMeta: createEmptySyncMeta(),
    unsyncedCount: 0,
    syncState: 'idle' as const,
    lastSyncedAt: null,
    accessBlocked: null,
    selectedOrderId: null,
    orderFocusTarget: null,
    activeShipmentId: null,
    activeReturnId: null,
    shareModalOpen: false,
    shareTargetWorkspace: null,
  };
}

function resolveCurrentEmailHint(get: StoreGet): string | undefined {
  return (
    get().userProfile?.email ||
    getScopeInsufficientSession()?.profile?.email ||
    get().rememberedAccount?.email ||
    getRememberedAccount()?.email
  );
}

function buildSignedInToast(profile: GoogleUserProfile | null): string {
  return profile
    ? fmt(getDict().messages.signedInAs, { email: profile.email })
    : getDict().messages.signedInOk;
}

function refreshDiscoveryInBackground(get: StoreGet): void {
  void get()
    .refreshApplicationsFolder()
    .then((f) => get().refreshDiscoveredWorkspaces(f));
}

async function stageStateBeforeInteractiveAuth(
  get: StoreGet,
  persistCurrentBundleToCache: PersistBundleFn,
  includePendingLink: boolean,
): Promise<void> {
  const ws = get().activeWorkspace;
  const currentPending = includePendingLink ? get().pendingLink : null;

  if (isIosStandalonePwa()) {
    if (ws) {
      await persistCurrentBundleToCache({
        forcePersistForRedirect: true,
        temporaryRedirectOnly: !get().staySignedIn,
      });
      await flushPendingCacheWrites();
      savePendingWorkspaceLink(buildWorkspaceLinkParams(ws, get().snapshot?.meta), {
        persistAcrossRedirect: true,
      });
    } else if (currentPending) {
      savePendingWorkspaceLink(currentPending, { persistAcrossRedirect: true });
    }
    return;
  }

  if (ws) {
    void persistCurrentBundleToCache({
      forcePersistForRedirect: true,
      temporaryRedirectOnly: !get().staySignedIn,
    });
  } else if (currentPending) {
    savePendingWorkspaceLink(currentPending, { persistAcrossRedirect: false });
  }
}

async function openTargetLinkOrRefreshDiscovery(params: {
  get: StoreGet;
  email: string | undefined;
  allowLastWorkspaceRestore: boolean;
  hadExplicitPending: boolean;
}): Promise<void> {
  const { get, email, allowLastWorkspaceRestore, hadExplicitPending } = params;
  const nextLink: WorkspaceLinkParams | null =
    get().pendingLink ||
    consumePendingWorkspaceLink() ||
    (allowLastWorkspaceRestore && get().staySignedIn ? getLastWorkspaceLink(email) : null);

  if (nextLink) {
    savePendingWorkspaceLink(null);
    await get().openGoogleWorkspaceByLink(nextLink, {
      isAutoRestore: !hadExplicitPending,
    });
    refreshDiscoveryInBackground(get);
    return;
  }

  const appsFolder = await get().refreshApplicationsFolder();
  await get().refreshDiscoveredWorkspaces(appsFolder);
}

function applyInteractiveAuthError(
  err: unknown,
  set: StoreSet,
  get: StoreGet,
  markRetryNotice: boolean,
): void {
  const { message, isSessionExpired, isMissingDriveScope } = handleErrorMessage(err);
  if (isMissingDriveScope) {
    set({
      missingDriveScope: true,
      ...(markRetryNotice ? { driveScopeRetryNotice: true } : {}),
      sessionExpired: false,
      errorMessage: get().activeWorkspace ? message : null,
    });
    return;
  }
  set({
    errorMessage: message,
    ...(isSessionExpired ? { sessionExpired: true } : {}),
  });
}

function parseSignInOptions(
  options: boolean | { preferRedirect?: boolean; switchAccount?: boolean },
  get: StoreGet,
) {
  const opts = typeof options === 'boolean' ? { preferRedirect: options } : options;
  const preferRedirect = Boolean(opts.preferRedirect);
  const switchAccount = Boolean(opts.switchAccount);
  const rememberedEmail = switchAccount
    ? undefined
    : get().rememberedAccount?.email || getRememberedAccount()?.email;
  return { preferRedirect, switchAccount, rememberedEmail };
}

async function executeSignInWithGoogle(
  set: StoreSet,
  get: StoreGet,
  options: boolean | { preferRedirect?: boolean; switchAccount?: boolean } = false,
): Promise<void> {
  const { preferRedirect, switchAccount, rememberedEmail } = parseSignInOptions(options, get);
  const currentPending = get().pendingLink;
  if (currentPending) {
    savePendingWorkspaceLink(currentPending, {
      persistAcrossRedirect: preferRedirect || isIosStandalonePwa(),
    });
  }
  set({ busyMessage: getDict().messages.connectingGoogle, errorMessage: null });

  try {
    const { profile, hasDriveScope } = await requestGoogleAccessToken({
      interactive: true,
      prompt: !switchAccount && rememberedEmail ? '' : 'select_account',
      hint: rememberedEmail,
      preferRedirect,
      switchAccount,
    });
    const prevEmail = normalizeCacheAccountEmail(
      get().userProfile?.email || get().rememberedAccount?.email,
    );
    const email = profile?.email;
    const normEmail = normalizeCacheAccountEmail(email);
    const accountChanged = switchAccount || Boolean(prevEmail && normEmail && prevEmail !== normEmail);

    if (accountChanged) {
      clearCachesOnAccountSwitch(get);
      if (switchAccount) await purgeAllPersistedCaches();
      else clearActiveBootCache();
    } else if (hasDriveScope) {
      clearNegativeAttachmentPreviewCache();
      clearNegativeItemThumbnailCache();
    }

    set({
      isAuthenticated: true,
      userProfile: profile,
      rememberedAccount: getRememberedAccount() ?? profile,
      sessionExpired: false,
      missingDriveScope: !hasDriveScope,
      driveScopeRetryNotice: false,
      accessBlocked: null,
      errorMessage: null,
      ...(accountChanged ? buildResetWorkspacePatch() : {}),
      recentWorkspaces: email ? loadRecentWorkspaces(email) : [],
      applicationsFolder: getSavedApplicationsFolder(email),
      toastMessage: hasDriveScope ? buildSignedInToast(profile) : null,
      toastAction: null,
    });

    if (!hasDriveScope) return;

    await openTargetLinkOrRefreshDiscovery({
      get,
      email,
      allowLastWorkspaceRestore: !switchAccount,
      hadExplicitPending: Boolean(currentPending),
    });
  } catch (err) {
    applyInteractiveAuthError(err, set, get, false);
  } finally {
    set({ busyMessage: null });
  }
}

async function executeGrantDrivePermission(
  set: StoreSet,
  get: StoreGet,
  persistCurrentBundleToCache: PersistBundleFn,
): Promise<void> {
  const ws = get().activeWorkspace;
  const currentPending = get().pendingLink;
  const prevEmail = normalizeCacheAccountEmail(resolveCurrentEmailHint(get));

  await stageStateBeforeInteractiveAuth(get, persistCurrentBundleToCache, true);
  set({ busyMessage: getDict().messages.connectingGoogle, errorMessage: null });

  try {
    const { profile, hasDriveScope } = await requestGoogleAccessToken({
      interactive: true,
      prompt: 'consent',
      hint: resolveCurrentEmailHint(get),
    });

    const nextEmail = normalizeCacheAccountEmail(profile?.email);
    const accountChanged = Boolean(prevEmail && nextEmail && prevEmail !== nextEmail);
    if (accountChanged) {
      clearCachesOnAccountSwitch(get);
      clearActiveBootCache();
      if (ws) {
        savePendingWorkspaceLink(null);
        setBrowserHash('');
        syncDynamicWebAppManifest(null);
      }
    }

    const nextProfile = profile ?? get().userProfile;
    if (!hasDriveScope) {
      set({
        isAuthenticated: true,
        userProfile: nextProfile,
        rememberedAccount: getRememberedAccount() ?? nextProfile,
        sessionExpired: false,
        missingDriveScope: true,
        driveScopeRetryNotice: true,
        ...(accountChanged ? buildResetWorkspacePatch() : {}),
        applicationsFolder: getSavedApplicationsFolder(nextProfile?.email),
        errorMessage:
          !accountChanged && get().activeWorkspace
            ? getDict().drivePermission.retryStillUnchecked
            : null,
      });
      return;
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
      accessBlocked: null,
      ...(accountChanged ? buildResetWorkspacePatch() : {}),
      applicationsFolder: getSavedApplicationsFolder(nextProfile?.email),
      errorMessage: null,
      toastMessage: getDict().drivePermission.grantedToast,
      toastAction: null,
    });

    if (get().activeWorkspace) {
      await get().flushAndRevalidateWorkspace({ silent: false });
      refreshDiscoveryInBackground(get);
      return;
    }

    await openTargetLinkOrRefreshDiscovery({
      get,
      email: nextProfile?.email,
      allowLastWorkspaceRestore: !accountChanged,
      hadExplicitPending: Boolean(currentPending || get().pendingLink),
    });
  } catch (err) {
    applyInteractiveAuthError(err, set, get, true);
  } finally {
    set({ busyMessage: null });
  }
}

async function executeReconnectGoogle(
  set: StoreSet,
  get: StoreGet,
  persistCurrentBundleToCache: PersistBundleFn,
): Promise<void> {
  if (get().missingDriveScope || Boolean(getScopeInsufficientSession())) {
    await get().grantDrivePermission();
    return;
  }

  const prevEmail = normalizeCacheAccountEmail(
    get().userProfile?.email || get().rememberedAccount?.email,
  );
  await stageStateBeforeInteractiveAuth(get, persistCurrentBundleToCache, false);
  set({ errorMessage: null });

  try {
    const hint = get().userProfile?.email || get().rememberedAccount?.email;
    const { profile, hasDriveScope } = await requestGoogleAccessToken({
      interactive: true,
      prompt: '',
      hint,
    });
    const nextEmail = normalizeCacheAccountEmail(profile?.email);
    if (prevEmail && nextEmail && prevEmail !== nextEmail) {
      clearCachesOnAccountSwitch(get);
      clearActiveBootCache();
      savePendingWorkspaceLink(null);
      setBrowserHash('');
      syncDynamicWebAppManifest(null);
      set({
        isAuthenticated: true,
        userProfile: profile,
        rememberedAccount: getRememberedAccount() ?? profile,
        sessionExpired: false,
        missingDriveScope: !hasDriveScope,
        driveScopeRetryNotice: false,
        ...buildResetWorkspacePatch(),
        applicationsFolder: getSavedApplicationsFolder(profile?.email),
        toastMessage: hasDriveScope ? buildSignedInToast(profile) : null,
        toastAction: null,
      });
      if (hasDriveScope) refreshDiscoveryInBackground(get);
      return;
    }

    const nextProfile = profile ?? get().userProfile;
    if (!hasDriveScope) {
      set({
        isAuthenticated: true,
        userProfile: nextProfile,
        rememberedAccount: getRememberedAccount() ?? nextProfile,
        sessionExpired: false,
        missingDriveScope: true,
        driveScopeRetryNotice: false,
        syncState:
          get().syncState === 'permission_denied'
            ? 'permission_denied'
            : get().unsyncedCount > 0
              ? 'pending_push'
              : 'cached_offline',
      });
      return;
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
      toastMessage: getDict().messages.sessionRefreshed,
      toastAction: null,
    });
    if (get().activeWorkspace) {
      await get().flushAndRevalidateWorkspace({ silent: false });
    }
  } catch (err) {
    applyInteractiveAuthError(err, set, get, false);
  }
}

export function createAuthInteractiveSlice(
  set: StoreSet,
  get: StoreGet,
  persistCurrentBundleToCache: PersistBundleFn,
): Pick<AppState, 'signInWithGoogle' | 'grantDrivePermission' | 'reconnectGoogle'> {
  return {
    signInWithGoogle: (options = false) => executeSignInWithGoogle(set, get, options),
    grantDrivePermission: () =>
      executeGrantDrivePermission(set, get, persistCurrentBundleToCache),
    reconnectGoogle: () => executeReconnectGoogle(set, get, persistCurrentBundleToCache),
  };
}
