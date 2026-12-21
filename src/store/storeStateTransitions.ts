import type {
  AttachmentRecord,
  DatabaseMeta,
  DatabaseSnapshot,
  WorkspaceDescriptor,
} from '../types/domain';
import { clearAllAttachmentPreviewCaches } from '../lib/attachmentPreview';
import { syncDynamicWebAppManifest } from '../lib/pwaManifest';
import {
  clearActiveBootCache,
  createEmptySyncMeta,
  purgeWorkspaceCache,
} from '../lib/snapshotCache';
import { clearItemThumbnailMemoryCache } from '../lib/thumbnailCache';
import { resetAllViewSessionStates } from '../lib/viewSessionState';
import {
  buildWorkspaceHash,
  buildWorkspaceLinkParams,
  getWorkspaceDisplayName,
  saveLastWorkspaceLink,
} from '../lib/workspaceUrl';
import {
  clearWorkspaceFolderCaches,
  type persistUploadOrderAttachments,
  type WorkspaceAccessError,
} from '../services/workspaceService';
import {
  bumpSyncEpoch,
  revokeAllPendingAttachmentRecordUrls,
} from './storeRuntime';
import {
  buildSnapshotStatePatch,
  setBrowserHash,
  type AppState,
  type StoreGet,
  type StoreSet,
} from './storeTypes';

export function resetInMemoryCachesForAccountChange(
  pendingAttachmentRecords: readonly AttachmentRecord[],
): void {
  bumpSyncEpoch();
  revokeAllPendingAttachmentRecordUrls(pendingAttachmentRecords);
  clearAllAttachmentPreviewCaches();
  clearItemThumbnailMemoryCache();
  clearWorkspaceFolderCaches();
  resetAllViewSessionStates();
}

export function buildResetWorkspaceStatePatch(): Partial<AppState> {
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
  };
}

export function syncBrowserWorkspaceLocation(
  workspace: WorkspaceDescriptor,
  meta: DatabaseMeta | undefined,
  options: {
    staySignedIn: boolean;
    email?: string | null;
  },
): void {
  const linkParams = buildWorkspaceLinkParams(workspace, meta);
  if (options.staySignedIn) {
    saveLastWorkspaceLink(linkParams, options.email);
  }
  setBrowserHash(buildWorkspaceHash(linkParams));
  syncDynamicWebAppManifest(linkParams, getWorkspaceDisplayName(workspace));
}

export function clearBrowserWorkspaceLocation(): void {
  setBrowserHash('');
  syncDynamicWebAppManifest(null);
}

export function downgradeWorkspaceToReadOnly(ws: WorkspaceDescriptor): WorkspaceDescriptor {
  return {
    ...ws,
    canEdit: false,
    canRename: false,
    canTrash: false,
    canShare: false,
  };
}

export function applyWorkspaceAccessBlockedReset(params: {
  err: WorkspaceAccessError;
  set: StoreSet;
  get: StoreGet;
  email?: string | null;
  wsId?: string;
  keepPendingLink?: boolean;
  bumpEpoch?: boolean;
}): void {
  const { err, set, get, email, wsId, keepPendingLink = false, bumpEpoch = false } = params;
  if (!keepPendingLink) {
    clearActiveBootCache();
    saveLastWorkspaceLink(null, email);
    if (err.code === 'NOT_FOUND' && wsId) {
      void purgeWorkspaceCache(email, wsId);
    }
  }
  if (bumpEpoch) {
    bumpSyncEpoch();
  }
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
    ...(keepPendingLink ? { pendingLink: err.link } : {}),
    errorMessage: null,
  });
}

export function patchSnapshotWithOrderUpload(
  snap: DatabaseSnapshot,
  orderId: string,
  uploadRes: Awaited<ReturnType<typeof persistUploadOrderAttachments>>,
  requireOrderPresent: boolean,
): DatabaseSnapshot {
  const hasOrder = snap.orders.some((o) => o.order_id === orderId);
  return {
    ...snap,
    meta: uploadRes.updatedMeta ?? snap.meta,
    orders:
      uploadRes.updatedOrder && hasOrder
        ? snap.orders.map((o) =>
            o.order_id === orderId
              ? {
                  ...o,
                  attachments_folder_id: uploadRes.updatedOrder!.attachments_folder_id,
                  updated_at: uploadRes.updatedOrder!.updated_at,
                }
              : o,
          )
        : snap.orders,
    attachments:
      !requireOrderPresent || hasOrder
        ? [...snap.attachments, ...uploadRes.uploaded]
        : snap.attachments,
  };
}
