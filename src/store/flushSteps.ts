import type { DatabaseSnapshot, WorkspaceDescriptor } from '../types/domain';
import { getScopeInsufficientSession } from '../lib/google/auth';
import {
  isMissingDriveScopeError,
  isOfflineOrAuthDeferrableError,
  MISSING_DRIVE_SCOPE_ERROR_PREFIX,
} from '../lib/google/networkError';
import { nowIso } from '../lib/id';
import { syncDynamicWebAppManifest } from '../lib/pwaManifest';
import {
  clearActiveBootCache,
  cloneSnapshot,
  cloneSyncMeta,
  createEmptySyncMeta,
  listPendingAttachments,
  purgeTemporaryRedirectCaches,
  purgeWorkspaceCache,
  removePendingAttachmentById,
  subtractConsumedDriveOps,
  type QueuedPendingAttachment,
  type WorkspaceSyncMeta,
} from '../lib/snapshotCache';
import {
  countUnsyncedChanges,
  mergeSnapshots3Way,
  type MergeUxNotice,
} from '../lib/syncMerge';
import {
  buildWorkspaceHash,
  buildWorkspaceLinkParams,
  getWorkspaceDisplayName,
  saveLastWorkspaceLink,
} from '../lib/workspaceUrl';
import {
  loadRecentWorkspaces,
  persistUploadOrderAttachments,
  WorkspaceAccessError,
  type UploadAttachmentItemInput,
} from '../services/workspaceService';
import { getDict } from '../i18n';
import {
  formatMergeNoticesForToast,
  materializePendingAttachmentRecords,
  revokeAllPendingAttachmentRecordUrls,
  storeRuntime,
} from './storeRuntime';
import {
  buildSnapshotStatePatch,
  handleErrorMessage,
  isForbiddenWorkspaceOrApiError,
  isOnlineWithValidToken,
  setBrowserHash,
  type PersistBundleFn,
  type StoreGet,
  type StoreSet,
} from './storeTypes';

export interface UploadFailureEntry {
  fileName: string;
  reason: string;
  deferrable?: boolean;
}

export async function commitFastNoDiffFlush(params: {
  set: StoreSet;
  get: StoreGet;
  persistCurrentBundleToCache: PersistBundleFn;
  remoteWs: WorkspaceDescriptor;
  remoteSnap: DatabaseSnapshot;
  capturedLocal: DatabaseSnapshot;
  initialCapturedSeq: number;
  email: string | undefined;
  silent: boolean;
}): Promise<void> {
  const { set, get, persistCurrentBundleToCache, remoteWs, remoteSnap, capturedLocal, email } =
    params;
  storeRuntime.lastFlushedMutationSeq = Math.max(
    storeRuntime.lastFlushedMutationSeq,
    params.initialCapturedSeq,
  );
  const syncedAt = nowIso();
  storeRuntime.lastAutoSyncCompletedAtMs = Date.now();
  const linkParams = buildWorkspaceLinkParams(remoteWs, remoteSnap.meta);
  setBrowserHash(buildWorkspaceHash(linkParams));
  syncDynamicWebAppManifest(linkParams, getWorkspaceDisplayName(remoteWs));
  if (get().staySignedIn) {
    saveLastWorkspaceLink(linkParams, email);
  }

  set({
    activeWorkspace: remoteWs,
    syncState: 'idle',
    unsyncedCount: 0,
    lastSyncedAt: syncedAt,
    sessionExpired: false,
    missingDriveScope: false,
    driveScopeRetryNotice: false,
    permissionDeniedRemoteSnapshot: null,
    recentWorkspaces: loadRecentWorkspaces(),
    ...(params.silent ? {} : { toastMessage: getDict().messages.refreshed, toastAction: null }),
  });
  await persistCurrentBundleToCache({
    workspace: remoteWs,
    localSnapshot: capturedLocal,
    baseSnapshot: capturedLocal,
    syncMeta: createEmptySyncMeta(),
    lastSyncedAt: syncedAt,
  });
  if (!get().staySignedIn) {
    void purgeTemporaryRedirectCaches(email);
  }
}

export function rebaseOptimisticWindowPostStep1(params: {
  get: StoreGet;
  initialCapturedSeq: number;
  capturedLocal: DatabaseSnapshot;
  capturedMeta: WorkspaceSyncMeta;
  newBaseSnap: DatabaseSnapshot;
  pendingAttCount: number;
}): { nextLocal: DatabaseSnapshot; nextMeta: WorkspaceSyncMeta } {
  if (storeRuntime.localMutationSeq <= params.initialCapturedSeq) {
    return {
      nextLocal: params.newBaseSnap,
      nextMeta: {
        splitLineage: {},
        pendingDriveOps: [],
        pendingAttachmentCount: params.pendingAttCount,
      },
    };
  }

  const curMeta = params.get().syncMeta;
  const consumedSplitKeys = new Set(Object.keys(params.capturedMeta.splitLineage));
  const deltaSplitLineage: Record<string, string> = {};
  for (const [k, v] of Object.entries(curMeta.splitLineage)) {
    if (!consumedSplitKeys.has(k)) {
      deltaSplitLineage[k] = v;
    }
  }
  const deltaDriveOps = subtractConsumedDriveOps(
    curMeta.pendingDriveOps,
    params.capturedMeta.pendingDriveOps,
  );
  const deltaMeta: WorkspaceSyncMeta = {
    splitLineage: deltaSplitLineage,
    pendingDriveOps: deltaDriveOps,
    pendingAttachmentCount: params.pendingAttCount,
  };

  const liveNow = params.get().snapshot ?? params.newBaseSnap;
  const rebased = mergeSnapshots3Way(params.capturedLocal, params.newBaseSnap, liveNow, deltaMeta);
  return {
    nextLocal: rebased.mergedSnapshot,
    nextMeta: deltaMeta,
  };
}

function patchSnapshotWithOrderUpload(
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

export async function flushQueuedOrderAttachmentsStep3(params: {
  set: StoreSet;
  get: StoreGet;
  persistCurrentBundleToCache: PersistBundleFn;
  wsId: string;
  startEpoch: number;
  email: string | undefined;
  initialQueuedList: QueuedPendingAttachment[];
  initialRemoteSnap: DatabaseSnapshot;
  initialWs: WorkspaceDescriptor;
}): Promise<{
  aborted: boolean;
  confirmedRemoteSnap: DatabaseSnapshot;
  finalWs: WorkspaceDescriptor;
  currentQueuedList: QueuedPendingAttachment[];
  allUploadFailures: UploadFailureEntry[];
}> {
  const { set, get, persistCurrentBundleToCache, wsId, startEpoch, email } = params;
  let confirmedRemoteSnap = params.initialRemoteSnap;
  let finalWs = params.initialWs;
  let currentQueuedList = params.initialQueuedList;
  const allUploadFailures: UploadFailureEntry[] = [];
  const isStale = () =>
    storeRuntime.syncEpoch !== startEpoch || get().activeWorkspace?.id !== wsId;

  const queuedOrderIds = Array.from(new Set(currentQueuedList.map((q) => q.orderId)));

  for (const orderId of queuedOrderIds) {
    if (isStale()) {
      return { aborted: true, confirmedRemoteSnap, finalWs, currentQueuedList, allUploadFailures };
    }

    const entries = (await listPendingAttachments(email, wsId)).filter(
      (q) => q.orderId === orderId,
    );
    if (isStale()) {
      return { aborted: true, confirmedRemoteSnap, finalWs, currentQueuedList, allUploadFailures };
    }
    if (entries.length === 0) continue;

    const targetOrder = confirmedRemoteSnap.orders.find((o) => o.order_id === orderId);
    if (!targetOrder) {
      for (const e of entries) await removePendingAttachmentById(e.queueId);
      continue;
    }

    const uploadInputs: UploadAttachmentItemInput[] = entries.map((e) => {
      const reconstructed = new File([e.buffer], e.fileName, {
        type: e.mimeType || 'image/webp',
      });
      return {
        clientDraftId: e.queueId,
        file: reconstructed,
        ...(e.wasPrecompressed ? { precompressedFile: reconstructed } : {}),
        targetType: e.targetType,
        targetId: e.targetId,
        category: e.category,
        notes: e.notes,
        dateStr: e.dateStr,
      };
    });

    const uploadRes = await persistUploadOrderAttachments(
      finalWs,
      confirmedRemoteSnap.meta,
      targetOrder,
      uploadInputs,
      { uploadedBy: email || 'user', snapshot: confirmedRemoteSnap },
    );

    for (const doneId of uploadRes.uploadedDraftIds) {
      await removePendingAttachmentById(doneId);
    }
    if (uploadRes.failed.length > 0) {
      allUploadFailures.push(...uploadRes.failed);
    }

    if (uploadRes.uploaded.length > 0 || uploadRes.updatedOrder || uploadRes.updatedMeta) {
      confirmedRemoteSnap = patchSnapshotWithOrderUpload(
        confirmedRemoteSnap,
        orderId,
        uploadRes,
        false,
      );
      if (uploadRes.updatedMeta?.attachments_folder_id) {
        finalWs = { ...finalWs, attachmentsFolderId: uploadRes.updatedMeta.attachments_folder_id };
      }

      currentQueuedList = await listPendingAttachments(email, wsId);
      if (isStale()) {
        return {
          aborted: true,
          confirmedRemoteSnap,
          finalWs,
          currentQueuedList,
          allUploadFailures,
        };
      }
      const incPendingRecords = materializePendingAttachmentRecords(
        currentQueuedList,
        get().pendingAttachmentRecords,
      );
      const liveNow = get().snapshot
        ? patchSnapshotWithOrderUpload(get().snapshot!, orderId, uploadRes, true)
        : confirmedRemoteSnap;
      const incMeta: WorkspaceSyncMeta = {
        ...cloneSyncMeta(get().syncMeta),
        pendingAttachmentCount: currentQueuedList.length,
      };
      const incUnsynced = countUnsyncedChanges(confirmedRemoteSnap, liveNow, incMeta);

      set({
        activeWorkspace: finalWs,
        ...buildSnapshotStatePatch(liveNow),
        baseSnapshot: cloneSnapshot(confirmedRemoteSnap),
        pendingAttachmentRecords: incPendingRecords,
        syncMeta: incMeta,
        unsyncedCount: incUnsynced,
      });
      await persistCurrentBundleToCache({
        workspace: finalWs,
        localSnapshot: liveNow,
        baseSnapshot: confirmedRemoteSnap,
        syncMeta: incMeta,
      });
    }
  }

  currentQueuedList = await listPendingAttachments(email, wsId);
  return { aborted: false, confirmedRemoteSnap, finalWs, currentQueuedList, allUploadFailures };
}

function resolveFlushFeedbackPatches(params: {
  allUploadFailures: readonly UploadFailureEntry[];
  noticeToast: { toastMessage: string | null; toastAction: ReturnType<StoreGet>['toastAction'] };
  hadHardAttachmentFailure: boolean;
  silent: boolean;
}): {
  toastPatch: { toastMessage?: string | null; toastAction?: ReturnType<StoreGet>['toastAction'] };
  errorPatch: { errorMessage?: string | null };
} {
  const { allUploadFailures, noticeToast, hadHardAttachmentFailure, silent } = params;

  if (allUploadFailures.length > 0) {
    const detail = allUploadFailures
      .map((f) => `${f.fileName}: ${f.reason.replace(/^SESSION_EXPIRED:\s*/i, '')}`)
      .join(' · ');
    const toastPatch = noticeToast.toastMessage
      ? { toastMessage: noticeToast.toastMessage, toastAction: noticeToast.toastAction }
      : !silent
        ? { toastMessage: null, toastAction: null }
        : {};
    const errorPatch = !silent || hadHardAttachmentFailure ? { errorMessage: detail } : {};
    return { toastPatch, errorPatch };
  }

  const toastPatch = noticeToast.toastMessage
    ? { toastMessage: noticeToast.toastMessage, toastAction: noticeToast.toastAction }
    : !silent
      ? { toastMessage: getDict().messages.refreshed, toastAction: null }
      : {};
  const errorPatch = !silent ? { errorMessage: null } : {};
  return { toastPatch, errorPatch };
}

export async function finalizeFlushStateAndNotices(params: {
  set: StoreSet;
  get: StoreGet;
  persistCurrentBundleToCache: PersistBundleFn;
  finalWs: WorkspaceDescriptor;
  confirmedRemoteSnap: DatabaseSnapshot;
  currentQueuedList: QueuedPendingAttachment[];
  uxNotices: readonly MergeUxNotice[];
  allUploadFailures: readonly UploadFailureEntry[];
  initialCapturedSeq: number;
  initialQueuedIds: ReadonlySet<string>;
  email: string | undefined;
  silent: boolean;
}): Promise<void> {
  const { set, get, persistCurrentBundleToCache, finalWs, confirmedRemoteSnap, currentQueuedList } =
    params;
  const survivingPendingAtts = currentQueuedList.length;
  const finalPendingRecords = materializePendingAttachmentRecords(
    currentQueuedList,
    get().pendingAttachmentRecords,
  );
  const finalLocalSnapshot = get().snapshot ?? confirmedRemoteSnap;
  const finalMeta: WorkspaceSyncMeta = {
    ...cloneSyncMeta(get().syncMeta),
    pendingAttachmentCount: survivingPendingAtts,
  };
  const remainingUnsynced = countUnsyncedChanges(
    confirmedRemoteSnap,
    finalLocalSnapshot,
    finalMeta,
  );
  const syncedAt = nowIso();
  storeRuntime.lastAutoSyncCompletedAtMs = Date.now();

  const linkParams = buildWorkspaceLinkParams(finalWs, confirmedRemoteSnap.meta);
  setBrowserHash(buildWorkspaceHash(linkParams));
  syncDynamicWebAppManifest(linkParams, getWorkspaceDisplayName(finalWs));
  if (get().staySignedIn) {
    saveLastWorkspaceLink(linkParams, params.email);
  }

  const curSelectedOrder = get().selectedOrderId;
  const curActiveShipment = get().activeShipmentId;
  const curActiveReturn = get().activeReturnId;
  const noticeToast = formatMergeNoticesForToast(params.uxNotices, (payload) => {
    void get().restoreDeletedRecords(payload);
  });

  const hadMissingScopeFailure =
    Boolean(getScopeInsufficientSession()) ||
    params.allUploadFailures.some((f) => f.reason.startsWith(MISSING_DRIVE_SCOPE_ERROR_PREFIX));
  const hadAuthFailure =
    !hadMissingScopeFailure &&
    params.allUploadFailures.some((f) => /SESSION_EXPIRED:|\b401\b/i.test(f.reason));
  const hadHardAttachmentFailure = params.allUploadFailures.some((f) => !f.deferrable);
  const { toastPatch, errorPatch } = resolveFlushFeedbackPatches({
    allUploadFailures: params.allUploadFailures,
    noticeToast,
    hadHardAttachmentFailure,
    silent: params.silent,
  });

  set({
    activeWorkspace: finalWs,
    ...buildSnapshotStatePatch(finalLocalSnapshot),
    baseSnapshot: cloneSnapshot(confirmedRemoteSnap),
    pendingAttachmentRecords: finalPendingRecords,
    syncMeta: finalMeta,
    unsyncedCount: remainingUnsynced,
    syncState: hadHardAttachmentFailure
      ? 'error'
      : remainingUnsynced > 0
        ? 'pending_push'
        : 'idle',
    lastSyncedAt: syncedAt,
    sessionExpired: hadAuthFailure,
    missingDriveScope: hadMissingScopeFailure,
    ...(hadMissingScopeFailure ? {} : { driveScopeRetryNotice: false }),
    permissionDeniedRemoteSnapshot: null,
    recentWorkspaces: loadRecentWorkspaces(),
    selectedOrderId:
      curSelectedOrder && finalLocalSnapshot.orders.some((o) => o.order_id === curSelectedOrder)
        ? curSelectedOrder
        : null,
    activeShipmentId:
      curActiveShipment &&
      finalLocalSnapshot.shipments.some((s) => s.shipment_id === curActiveShipment)
        ? curActiveShipment
        : null,
    activeReturnId:
      curActiveReturn && finalLocalSnapshot.returns.some((r) => r.return_id === curActiveReturn)
        ? curActiveReturn
        : null,
    ...toastPatch,
    ...errorPatch,
  });

  await persistCurrentBundleToCache({
    workspace: finalWs,
    localSnapshot: finalLocalSnapshot,
    baseSnapshot: confirmedRemoteSnap,
    syncMeta: finalMeta,
    lastSyncedAt: syncedAt,
  });

  if (remainingUnsynced === 0 && !get().staySignedIn) {
    void purgeTemporaryRedirectCaches(params.email);
  }

  const hadWindowEdits = storeRuntime.localMutationSeq > params.initialCapturedSeq;
  const hadNewQueuedAttachments = currentQueuedList.some(
    (q) => !params.initialQueuedIds.has(q.queueId),
  );
  if (
    (hadWindowEdits || hadNewQueuedAttachments) &&
    params.allUploadFailures.length === 0 &&
    finalWs.canEdit &&
    isOnlineWithValidToken()
  ) {
    storeRuntime.pendingFollowUpSilentFlushWsIds.add(finalWs.id);
  }
}

export async function handleFlushError(params: {
  err: unknown;
  set: StoreSet;
  get: StoreGet;
  persistCurrentBundleToCache: PersistBundleFn;
  liveWs: WorkspaceDescriptor;
  wsId: string;
  email: string | undefined;
  silent: boolean;
}): Promise<void> {
  const { err, set, get, persistCurrentBundleToCache, liveWs, wsId, email, silent } = params;

  if (isMissingDriveScopeError(err)) {
    set({
      missingDriveScope: true,
      sessionExpired: false,
      syncState: get().unsyncedCount > 0 ? 'pending_push' : 'cached_offline',
      ...(silent ? {} : { errorMessage: getDict().messages.missingDriveScopeError }),
    });
    return;
  }

  if (isOfflineOrAuthDeferrableError(err)) {
    const isExpired = err instanceof Error && err.message.startsWith('SESSION_EXPIRED:');
    set({
      sessionExpired: isExpired ? true : get().sessionExpired,
      syncState: get().unsyncedCount > 0 ? 'pending_push' : 'cached_offline',
    });
    return;
  }

  if (isForbiddenWorkspaceOrApiError(err) && get().unsyncedCount > 0) {
    const curWs = get().activeWorkspace ?? liveWs;
    const roWs: WorkspaceDescriptor = {
      ...curWs,
      canEdit: false,
      canRename: false,
      canTrash: false,
      canShare: false,
    };
    set({ activeWorkspace: roWs, syncState: 'permission_denied' });
    await persistCurrentBundleToCache({ workspace: roWs });
    return;
  }

  if (err instanceof WorkspaceAccessError && get().unsyncedCount === 0) {
    clearActiveBootCache();
    saveLastWorkspaceLink(null, email);
    if (err.code === 'NOT_FOUND') {
      void purgeWorkspaceCache(email, wsId);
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
      syncMeta: createEmptySyncMeta(),
      unsyncedCount: 0,
      syncState: 'idle',
      errorMessage: null,
    });
    return;
  }

  const { message, isSessionExpired } = handleErrorMessage(err);
  set({
    sessionExpired: isSessionExpired,
    syncState: isSessionExpired
      ? get().unsyncedCount > 0
        ? 'pending_push'
        : 'cached_offline'
      : 'error',
    ...(isSessionExpired && silent ? {} : { errorMessage: message }),
  });
}
