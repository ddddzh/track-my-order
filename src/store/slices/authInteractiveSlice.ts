import {
  clearAllAttachmentPreviewCaches,
  clearNegativeAttachmentPreviewCache,
} from '../../lib/attachmentPreview';
import {
  getRememberedAccount,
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
} from '../../lib/workspaceUrl';
import { clearWorkspaceFolderCaches } from '../../services/workspaceService';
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

export function createAuthInteractiveSlice(
  set: StoreSet,
  get: StoreGet,
  persistCurrentBundleToCache: PersistBundleFn,
): Pick<AppState, 'signInWithGoogle' | 'reconnectGoogle'> {
  return {
    signInWithGoogle: async (options = false) => {
      const opts = typeof options === 'boolean' ? { preferRedirect: options } : options;
      const preferRedirect = Boolean(opts.preferRedirect);
      const switchAccount = Boolean(opts.switchAccount);
      const rememberedEmail = switchAccount
        ? undefined
        : get().rememberedAccount?.email || getRememberedAccount()?.email;

      const currentPending = get().pendingLink;
      if (currentPending) {
        savePendingWorkspaceLink(currentPending, {
          persistAcrossRedirect: preferRedirect || isIosStandalonePwa(),
        });
      }
      set({ busyMessage: getDict().messages.connectingGoogle, errorMessage: null });
      try {
        const { profile } = await requestGoogleAccessToken({
          interactive: true,
          prompt: !switchAccount && rememberedEmail ? '' : 'select_account',
          hint: rememberedEmail,
          preferRedirect,
          switchAccount,
        });
        const prevEmail = get().userProfile?.email || get().rememberedAccount?.email;
        const email = profile?.email;
        const accountChanged =
          switchAccount ||
          (Boolean(prevEmail && email) &&
            normalizeCacheAccountEmail(prevEmail) !== normalizeCacheAccountEmail(email));

        if (accountChanged) {
          clearCachesOnAccountSwitch(get);
          if (switchAccount) {
            await purgeAllPersistedCaches();
          } else {
            clearActiveBootCache();
          }
        } else {
          clearNegativeAttachmentPreviewCache();
          clearNegativeItemThumbnailCache();
        }

        set({
          isAuthenticated: true,
          userProfile: profile,
          rememberedAccount: getRememberedAccount() ?? profile,
          sessionExpired: false,
          accessBlocked: null,
          ...(accountChanged
            ? {
                activeWorkspace: null,
                ...buildSnapshotStatePatch(null),
                baseSnapshot: null,
                pendingAttachmentRecords: [],
                permissionDeniedRemoteSnapshot: null,
                syncMeta: createEmptySyncMeta(),
                unsyncedCount: 0,
                syncState: 'idle' as const,
              }
            : {}),
          applicationsFolder: getSavedApplicationsFolder(email),
          toastMessage: profile
            ? fmt(getDict().messages.signedInAs, { email: profile.email })
            : getDict().messages.signedInOk,
          toastAction: null,
        });

        const nextLink =
          get().pendingLink ||
          consumePendingWorkspaceLink() ||
          (!switchAccount && get().staySignedIn ? getLastWorkspaceLink(email) : null);

        if (nextLink) {
          savePendingWorkspaceLink(null);
          await get().openGoogleWorkspaceByLink(nextLink, {
            isAutoRestore: !currentPending,
          });
          void get()
            .refreshApplicationsFolder()
            .then((f) => get().refreshDiscoveredWorkspaces(f));
          return;
        }

        const appsFolder = await get().refreshApplicationsFolder();
        await get().refreshDiscoveredWorkspaces(appsFolder);
      } catch (err) {
        const { message, isSessionExpired } = handleErrorMessage(err);
        set({ errorMessage: message, sessionExpired: isSessionExpired });
      } finally {
        set({ busyMessage: null });
      }
    },

    reconnectGoogle: async () => {
      const ws = get().activeWorkspace;
      const prevEmail = normalizeCacheAccountEmail(
        get().userProfile?.email || get().rememberedAccount?.email,
      );
      if (ws) {
        if (isIosStandalonePwa()) {
          await persistCurrentBundleToCache({
            forcePersistForRedirect: true,
            temporaryRedirectOnly: !get().staySignedIn,
          });
          await flushPendingCacheWrites();
          savePendingWorkspaceLink(buildWorkspaceLinkParams(ws, get().snapshot?.meta), {
            persistAcrossRedirect: true,
          });
        } else {
          void persistCurrentBundleToCache({
            forcePersistForRedirect: true,
            temporaryRedirectOnly: !get().staySignedIn,
          });
        }
      }
      set({ errorMessage: null });
      try {
        const hint = get().userProfile?.email || get().rememberedAccount?.email;
        const { profile } = await requestGoogleAccessToken({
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
            activeWorkspace: null,
            ...buildSnapshotStatePatch(null),
            baseSnapshot: null,
            pendingAttachmentRecords: [],
            syncMeta: createEmptySyncMeta(),
            unsyncedCount: 0,
            syncState: 'idle',
            applicationsFolder: getSavedApplicationsFolder(profile?.email),
            toastMessage: profile
              ? fmt(getDict().messages.signedInAs, { email: profile.email })
              : getDict().messages.signedInOk,
            toastAction: null,
          });
          void get()
            .refreshApplicationsFolder()
            .then((f) => get().refreshDiscoveredWorkspaces(f));
          return;
        }

        const nextProfile = profile ?? get().userProfile;
        clearNegativeAttachmentPreviewCache();
        clearNegativeItemThumbnailCache();
        set({
          isAuthenticated: true,
          userProfile: nextProfile,
          rememberedAccount: getRememberedAccount() ?? nextProfile,
          sessionExpired: false,
          toastMessage: getDict().messages.sessionRefreshed,
          toastAction: null,
        });
        if (get().activeWorkspace) {
          await get().flushAndRevalidateWorkspace({ silent: false });
        }
      } catch (err) {
        const { message } = handleErrorMessage(err);
        set({ errorMessage: message });
      }
    },
  };
}
