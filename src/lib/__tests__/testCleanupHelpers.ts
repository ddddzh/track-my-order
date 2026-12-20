import { useI18nStore } from '../../i18n';
import { createEmptySyncMeta } from '../snapshotCache';
import { resetAllViewSessionStates } from '../viewSessionState';
import {
  bumpSyncEpoch,
  revokeAllPendingAttachmentRecordUrls,
} from '../../store/storeRuntime';
import { buildSnapshotStatePatch } from '../../store/storeTypes';
import { useAppStore } from '../../store/useAppStore';

/**
 * Resets `useAppStore`, `storeRuntime.syncEpoch`, view session maps, and `useI18nStore`
 * synchronously without firing unawaited background cache/network promises.
 */
export function resetAppStoreForTests(): void {
  bumpSyncEpoch();
  const prevPending = useAppStore.getState().pendingAttachmentRecords;
  if (prevPending.length > 0) {
    revokeAllPendingAttachmentRecordUrls(prevPending);
  }
  resetAllViewSessionStates();

  useAppStore.setState({
    activeTab: 'inbox',
    settingsResetNonce: 0,
    selectedOrderId: null,
    orderFocusTarget: null,
    activeShipmentId: null,
    activeReturnId: null,
    newOrderSheetOpen: false,
    shareModalOpen: false,
    shareTargetWorkspace: null,

    isAuthenticated: false,
    userProfile: null,
    rememberedAccount: null,
    staySignedIn: true,
    sessionExpired: false,
    missingDriveScope: false,
    driveScopeRetryNotice: false,

    discoveredWorkspaces: [],
    recentWorkspaces: [],
    activeWorkspace: null,
    ...buildSnapshotStatePatch(null),
    baseSnapshot: null,
    syncMeta: createEmptySyncMeta(),
    syncState: 'idle',
    unsyncedCount: 0,
    lastSyncedAt: null,
    isHydratingCache: false,
    permissionDeniedRemoteSnapshot: null,
    pendingAttachmentRecords: [],
    pendingLink: null,
    accessBlocked: null,
    applicationsFolder: null,

    busyMessage: null,
    errorMessage: null,
    toastMessage: null,
    toastAction: null,
    toastSeq: 0,
  });

  if (useI18nStore.getState().locale !== 'en') {
    useI18nStore.getState().setLocale('en');
  }
}
