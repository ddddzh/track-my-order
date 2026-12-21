import type { AttachmentRecord, DatabaseSnapshot } from '../../types/domain';
import {
  getCachedSession,
  getScopeInsufficientSession,
  isIosStandalonePwa,
} from '../../lib/google/auth';
import {
  isMissingDriveScopeError,
  isOfflineOrAuthDeferrableError,
} from '../../lib/google/networkError';
import { createId } from '../../lib/id';
import { cloneSnapshot, type PendingDriveOp } from '../../lib/snapshotCache';
import {
  persistDeleteAttachment,
  persistUpdateAttachment,
  persistUploadOrderAttachments,
  type UploadAttachmentItemInput,
} from '../../services/workspaceService';
import { fmt, getDict } from '../../i18n';
import {
  isPendingQueuedAttachment,
  isWorkspaceWriteLocked,
  runWorkspaceSharedUpload,
  storeRuntime,
} from '../storeRuntime';
import {
  patchSnapshotWithOrderUpload,
  syncBrowserWorkspaceLocation,
} from '../storeStateTransitions';
import {
  buildSnapshotStatePatch,
  handleErrorMessage,
  isOnlineWithValidToken,
  type AppState,
  type ExecuteOptimisticMutationFn,
  type PersistBundleFn,
  type StoreGet,
  type StoreSet,
} from '../storeTypes';

function areTargetsConfirmedInBase(
  orderId: string,
  baseSnap: DatabaseSnapshot | null,
  subset: readonly UploadAttachmentItemInput[],
): boolean {
  if (!baseSnap) return true;
  if (!baseSnap.orders.some((o) => o.order_id === orderId)) return false;
  for (const it of subset) {
    if (it.targetType === 'shipment' && !baseSnap.shipments.some((s) => s.shipment_id === it.targetId)) {
      return false;
    }
    if (it.targetType === 'return' && !baseSnap.returns.some((r) => r.return_id === it.targetId)) {
      return false;
    }
    if (it.targetType === 'item' && !baseSnap.items.some((i) => i.item_id === it.targetId)) {
      return false;
    }
  }
  return true;
}

async function commitUploadedAttachmentPatch(params: {
  set: StoreSet;
  get: StoreGet;
  persistCurrentBundleToCache: PersistBundleFn;
  wsId: string;
  startEpoch: number;
  orderId: string;
  uploadOut: Awaited<ReturnType<typeof persistUploadOrderAttachments>>;
}): Promise<void> {
  const { set, get, persistCurrentBundleToCache, wsId, startEpoch, orderId, uploadOut } = params;
  const { uploaded, updatedOrder, updatedMeta } = uploadOut;
  if (!(uploaded.length > 0 || updatedOrder || updatedMeta)) return;

  const curSnap = get().snapshot;
  const curWs = get().activeWorkspace;
  if (storeRuntime.syncEpoch !== startEpoch || !curSnap || !curWs || curWs.id !== wsId) return;

  const nextSnapshot = patchSnapshotWithOrderUpload(curSnap, orderId, uploadOut, true);
  const curBase = get().baseSnapshot;
  const nextBase = curBase
    ? patchSnapshotWithOrderUpload(curBase, orderId, uploadOut, false)
    : cloneSnapshot(nextSnapshot);

  const metaChanged =
    Boolean(updatedMeta) && updatedMeta!.attachments_folder_id !== curWs.attachmentsFolderId;
  const nextWorkspace = metaChanged
    ? {
        ...curWs,
        attachmentsFolderId: updatedMeta!.attachments_folder_id || curWs.attachmentsFolderId,
      }
    : curWs;
  if (metaChanged && nextWorkspace.mode === 'google') {
    syncBrowserWorkspaceLocation(nextWorkspace, nextSnapshot.meta, {
      staySignedIn: get().staySignedIn,
      email: get().userProfile?.email,
    });
  }

  set({
    activeWorkspace: nextWorkspace,
    ...buildSnapshotStatePatch(nextSnapshot),
    baseSnapshot: nextBase,
  });
  await persistCurrentBundleToCache({
    workspace: nextWorkspace,
    localSnapshot: nextSnapshot,
    baseSnapshot: nextBase,
  });
}

function buildUploadFeedbackMessages(params: {
  uploaded: readonly AttachmentRecord[];
  queuedCount: number;
  finalFailures: ReadonlyArray<{ fileName: string; reason: string }>;
  silentSuccessToast: boolean;
}): { toastMessage?: string | null; errorMessage?: string | null } {
  const { uploaded, queuedCount, finalFailures, silentSuccessToast } = params;
  const failureDetail = finalFailures.map((f) => `${f.fileName}: ${f.reason}`).join(' · ');

  if (finalFailures.length > 0) {
    if (silentSuccessToast) {
      const prefix = fmt(getDict().messages.statusUpdatedAttachmentFailed, {
        failed: finalFailures.length,
      });
      return {
        toastMessage: null,
        errorMessage: failureDetail ? `${prefix} (${failureDetail})` : prefix,
      };
    }
    if (uploaded.length > 0 || queuedCount > 0) {
      return {
        toastMessage: fmt(getDict().messages.partialUploadAttachments, {
          uploaded: uploaded.length + queuedCount,
          failed: finalFailures.length,
        }),
        errorMessage: failureDetail,
      };
    }
    return { toastMessage: null, errorMessage: failureDetail };
  }

  if (uploaded.length > 0 && queuedCount === 0 && !silentSuccessToast) {
    return {
      toastMessage:
        uploaded.length === 1
          ? fmt(getDict().messages.uploadedAttachment, { name: uploaded[0].file_name })
          : fmt(getDict().messages.uploadedAttachments, { count: uploaded.length }),
      errorMessage: null,
    };
  }

  return {};
}

type UploadAttachmentsReturn = Awaited<ReturnType<AppState['uploadAttachments']>>;
const EMPTY_UPLOAD_OUT: UploadAttachmentsReturn = {
  uploaded: [],
  uploadedDraftIds: [],
  queuedCount: 0,
  failed: [],
};

function canAttemptOnlineUpload(get: StoreGet): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  if (get().sessionExpired || get().missingDriveScope || getScopeInsufficientSession()) {
    return false;
  }
  if (isIosStandalonePwa() && !getCachedSession()) return false;
  return true;
}

function createOfflineQueueHelpers(
  get: StoreGet,
  orderId: string,
  callerDraftIds: ReadonlySet<string>,
) {
  const queueItemsHelper = async (subset: readonly UploadAttachmentItemInput[]) => {
    const cleanSubset = subset.map((it) =>
      it.clientDraftId && callerDraftIds.has(it.clientDraftId)
        ? it
        : { ...it, clientDraftId: undefined },
    );
    const ok = await get().queueOfflineAttachments(orderId, cleanSubset);
    if (ok) {
      const draftIds = cleanSubset
        .map((it) => it.clientDraftId)
        .filter((id): id is string => Boolean(id));
      return { queuedDraftIds: draftIds, queuedCount: cleanSubset.length, failed: [] };
    }
    const reason = get().errorMessage || 'Unable to save attachment locally.';
    return {
      queuedDraftIds: [],
      queuedCount: 0,
      failed: cleanSubset.map((it) => ({
        fileName: it.file.name,
        reason,
        clientDraftId: it.clientDraftId,
      })),
    };
  };

  const toQueuedReturn = async (
    subset: readonly UploadAttachmentItemInput[],
  ): Promise<UploadAttachmentsReturn> => {
    const q = await queueItemsHelper(subset);
    return {
      uploaded: [],
      uploadedDraftIds: q.queuedDraftIds,
      queuedCount: q.queuedCount,
      failed: q.failed,
    };
  };

  return { queueItemsHelper, toQueuedReturn };
}

async function finalizeUploadedAndDeferredItems(params: {
  set: StoreSet;
  isGoogle: boolean;
  uploadOut: Awaited<ReturnType<typeof persistUploadOrderAttachments>>;
  trackedItems: readonly UploadAttachmentItemInput[];
  callerDraftIds: ReadonlySet<string>;
  queueItemsHelper: ReturnType<typeof createOfflineQueueHelpers>['queueItemsHelper'];
  silentSuccessToast: boolean;
}): Promise<UploadAttachmentsReturn> {
  const { set, isGoogle, uploadOut, trackedItems, callerDraftIds, queueItemsHelper } = params;
  const deferrableFailures = isGoogle ? uploadOut.failed.filter((f) => f.deferrable) : [];
  const rawHard = isGoogle ? uploadOut.failed.filter((f) => !f.deferrable) : uploadOut.failed;
  const hardFailures = rawHard.map((f) =>
    f.clientDraftId && !callerDraftIds.has(f.clientDraftId)
      ? { ...f, clientDraftId: undefined }
      : f,
  );

  let queuedCount = 0;
  const allPrunableDraftIds = uploadOut.uploadedDraftIds.filter((id) => callerDraftIds.has(id));
  const finalFailures = [...hardFailures];

  if (deferrableFailures.length > 0) {
    const uploadedInternalSet = new Set(uploadOut.uploadedDraftIds);
    const hardInternalIds = new Set(
      rawHard.map((f) => f.clientDraftId).filter((id): id is string => Boolean(id)),
    );
    const remainingToQueue = trackedItems.filter(
      (it) =>
        !uploadedInternalSet.has(it.clientDraftId!) && !hardInternalIds.has(it.clientDraftId!),
    );
    if (remainingToQueue.length > 0) {
      const q = await queueItemsHelper(remainingToQueue);
      queuedCount = q.queuedCount;
      allPrunableDraftIds.push(...q.queuedDraftIds);
      if (q.failed.length > 0) finalFailures.push(...q.failed);
    }
  }

  const feedback = buildUploadFeedbackMessages({
    uploaded: uploadOut.uploaded,
    queuedCount,
    finalFailures,
    silentSuccessToast: params.silentSuccessToast,
  });
  const feedbackPatch: Partial<AppState> = {
    ...(feedback.toastMessage !== undefined
      ? { toastMessage: feedback.toastMessage, toastAction: null }
      : {}),
    ...(feedback.errorMessage ? { errorMessage: feedback.errorMessage } : {}),
  };
  if (Object.keys(feedbackPatch).length > 0) set(feedbackPatch);

  return {
    uploaded: uploadOut.uploaded,
    uploadedDraftIds: allPrunableDraftIds,
    queuedCount,
    failed: finalFailures,
  };
}

async function handleUploadAttachmentsCatch(params: {
  err: unknown;
  set: StoreSet;
  isGoogle: boolean;
  items: readonly UploadAttachmentItemInput[];
  silentSuccessToast: boolean;
  toQueuedReturn: ReturnType<typeof createOfflineQueueHelpers>['toQueuedReturn'];
}): Promise<UploadAttachmentsReturn> {
  const { err, set, isGoogle, items, silentSuccessToast, toQueuedReturn } = params;
  if (isGoogle && isMissingDriveScopeError(err)) {
    set({ missingDriveScope: true, sessionExpired: false });
    return toQueuedReturn(items);
  }
  if (isGoogle && isOfflineOrAuthDeferrableError(err)) {
    return toQueuedReturn(items);
  }
  const { message, isSessionExpired, isMissingDriveScope } = handleErrorMessage(err);
  const errorMessage = silentSuccessToast
    ? `${fmt(getDict().messages.statusUpdatedAttachmentFailed, { failed: items.length })} (${message})`
    : message;
  set({
    errorMessage,
    sessionExpired: isSessionExpired,
    ...(isMissingDriveScope ? { missingDriveScope: true } : {}),
    ...(silentSuccessToast ? { toastMessage: null, toastAction: null } : {}),
  });
  return {
    uploaded: [],
    uploadedDraftIds: [],
    queuedCount: 0,
    failed: items.map((item) => ({
      fileName: item.file.name,
      reason: message,
      clientDraftId: item.clientDraftId,
    })),
  };
}

async function executeUploadAttachments(
  set: StoreSet,
  get: StoreGet,
  persistCurrentBundleToCache: PersistBundleFn,
  orderId: string,
  items: readonly UploadAttachmentItemInput[],
  options?: { silentSuccessToast?: boolean },
): Promise<UploadAttachmentsReturn> {
  const { activeWorkspace, snapshot } = get();
  if (!activeWorkspace || !snapshot || items.length === 0) return EMPTY_UPLOAD_OUT;
  if (!snapshot.orders.some((o) => o.order_id === orderId)) return EMPTY_UPLOAD_OUT;

  const callerDraftIds = new Set(
    items.map((it) => it.clientDraftId).filter((id): id is string => Boolean(id)),
  );
  const trackedItems: UploadAttachmentItemInput[] = items.map((it) => ({
    ...it,
    clientDraftId: it.clientDraftId || `__internal_${createId('att')}`,
  }));
  const { queueItemsHelper, toQueuedReturn } = createOfflineQueueHelpers(
    get,
    orderId,
    callerDraftIds,
  );

  if (!activeWorkspace.canEdit) {
    if (get().syncState === 'permission_denied' && get().unsyncedCount > 0) {
      return toQueuedReturn(items);
    }
    const reason = getDict().sync.permissionDeniedBanner;
    set({ errorMessage: reason });
    return {
      uploaded: [],
      uploadedDraftIds: [],
      queuedCount: 0,
      failed: items.map((it) => ({
        fileName: it.file.name,
        reason,
        clientDraftId: it.clientDraftId,
      })),
    };
  }

  if (
    activeWorkspace.mode === 'google' &&
    (!canAttemptOnlineUpload(get) || !areTargetsConfirmedInBase(orderId, get().baseSnapshot, items))
  ) {
    const queuedOut = await toQueuedReturn(items);
    if (
      (queuedOut.queuedCount ?? 0) > 0 &&
      canAttemptOnlineUpload(get) &&
      isOnlineWithValidToken() &&
      !isWorkspaceWriteLocked(activeWorkspace.id)
    ) {
      void get().flushAndRevalidateWorkspace({ silent: true });
    }
    return queuedOut;
  }

  const wsId = activeWorkspace.id;
  const startEpoch = storeRuntime.syncEpoch;
  set({
    busyMessage:
      items.length === 1
        ? fmt(getDict().messages.uploadingAttachment, { name: items[0].file.name })
        : fmt(getDict().messages.uploadingAttachments, { count: items.length }),
    errorMessage: null,
  });

  try {
    return await runWorkspaceSharedUpload(wsId, async () => {
      const liveWs = get().activeWorkspace;
      const liveSnap = get().snapshot;
      if (storeRuntime.syncEpoch !== startEpoch || !liveWs || !liveSnap || liveWs.id !== wsId) {
        return EMPTY_UPLOAD_OUT;
      }
      const liveOrder = liveSnap.orders.find((o) => o.order_id === orderId);
      if (!liveOrder) return EMPTY_UPLOAD_OUT;
      if (!liveWs.canEdit) return toQueuedReturn(items);
      if (
        liveWs.mode === 'google' &&
        (!canAttemptOnlineUpload(get) ||
          !areTargetsConfirmedInBase(orderId, get().baseSnapshot, items))
      ) {
        return toQueuedReturn(items);
      }

      const uploadOut = await persistUploadOrderAttachments(
        liveWs,
        liveSnap.meta,
        liveOrder,
        trackedItems,
        { uploadedBy: get().userProfile?.email || 'demo@local', snapshot: liveSnap },
      );
      if (
        storeRuntime.syncEpoch !== startEpoch ||
        !get().snapshot ||
        get().activeWorkspace?.id !== wsId
      ) {
        return EMPTY_UPLOAD_OUT;
      }

      await commitUploadedAttachmentPatch({
        set,
        get,
        persistCurrentBundleToCache,
        wsId,
        startEpoch,
        orderId,
        uploadOut,
      });

      return finalizeUploadedAndDeferredItems({
        set,
        isGoogle: liveWs.mode === 'google',
        uploadOut,
        trackedItems,
        callerDraftIds,
        queueItemsHelper,
        silentSuccessToast: Boolean(options?.silentSuccessToast),
      });
    });
  } catch (err) {
    if (storeRuntime.syncEpoch !== startEpoch || get().activeWorkspace?.id !== wsId) {
      return EMPTY_UPLOAD_OUT;
    }
    return handleUploadAttachmentsCatch({
      err,
      set,
      isGoogle: activeWorkspace.mode === 'google',
      items,
      silentSuccessToast: Boolean(options?.silentSuccessToast),
      toQueuedReturn,
    });
  } finally {
    if (storeRuntime.syncEpoch === startEpoch && get().activeWorkspace?.id === wsId) {
      set({ busyMessage: null });
    }
  }
}

async function executeUpdateAttachment(
  get: StoreGet,
  executeOptimisticMutation: ExecuteOptimisticMutationFn,
  attachmentId: string,
  patch: Parameters<AppState['updateAttachment']>[1],
): Promise<AttachmentRecord | null> {
  const existing = get().snapshot?.attachments.find((a) => a.attachment_id === attachmentId);
  if (!existing) return null;

  return executeOptimisticMutation<AttachmentRecord>({
    awaitRemote: true,
    computeLocal: async (memWs, currentSnap) => {
      const curExisting =
        currentSnap.attachments.find((a) => a.attachment_id === attachmentId) ?? existing;
      const updated = await persistUpdateAttachment(memWs, curExisting, patch, currentSnap);
      const nextSnapshot: DatabaseSnapshot = {
        ...currentSnap,
        attachments: currentSnap.attachments.map((a) =>
          a.attachment_id === attachmentId ? updated : a,
        ),
      };
      const addedDriveOps: PendingDriveOp[] =
        updated.drive_file_id && updated.file_name !== curExisting.file_name
          ? [
              {
                kind: 'rename_attachment_file',
                attachmentId: updated.attachment_id,
                fileId: updated.drive_file_id,
              },
            ]
          : [];
      return {
        nextSnapshot,
        addedDriveOps,
        result: updated,
        toastMessage: getDict().messages.updatedAttachment,
      };
    },
    executeDirectRemote: async (googleWs, preSnap) => {
      const preExisting =
        preSnap.attachments.find((a) => a.attachment_id === attachmentId) ?? existing;
      await persistUpdateAttachment(googleWs, preExisting, patch, preSnap);
    },
  });
}

async function executeDeleteAttachment(
  get: StoreGet,
  executeOptimisticMutation: ExecuteOptimisticMutationFn,
  attachmentId: string,
): Promise<boolean> {
  if (isPendingQueuedAttachment({ attachment_id: attachmentId })) {
    return get().deletePendingAttachment(attachmentId);
  }
  const existing = get().snapshot?.attachments.find((a) => a.attachment_id === attachmentId);
  if (!existing) return false;

  const ok = await executeOptimisticMutation<boolean>({
    awaitRemote: true,
    computeLocal: async (memWs, currentSnap) => {
      const curExisting =
        currentSnap.attachments.find((a) => a.attachment_id === attachmentId) ?? existing;
      await persistDeleteAttachment(memWs, curExisting);
      const nextSnapshot: DatabaseSnapshot = {
        ...currentSnap,
        attachments: currentSnap.attachments.filter((a) => a.attachment_id !== attachmentId),
      };
      const addedDriveOps: PendingDriveOp[] = curExisting.drive_file_id
        ? [
            {
              kind: 'trash_attachment_file',
              attachmentId: curExisting.attachment_id,
              fileId: curExisting.drive_file_id,
            },
          ]
        : [];
      return {
        nextSnapshot,
        addedDriveOps,
        result: true,
        toastMessage: getDict().messages.deletedAttachment,
      };
    },
    executeDirectRemote: async (googleWs, preSnap) => {
      const preExisting =
        preSnap.attachments.find((a) => a.attachment_id === attachmentId) ?? existing;
      await persistDeleteAttachment(googleWs, preExisting);
    },
  });
  return Boolean(ok);
}

export function createAttachmentsCrudSlice(
  set: StoreSet,
  get: StoreGet,
  persistCurrentBundleToCache: PersistBundleFn,
  executeOptimisticMutation: ExecuteOptimisticMutationFn,
): Pick<AppState, 'uploadAttachment' | 'uploadAttachments' | 'updateAttachment' | 'deleteAttachment'> {
  return {
    uploadAttachment: async (orderId, options) => {
      const res = await get().uploadAttachments(orderId, [
        {
          file: options.file,
          precompressedFile: options.precompressedFile,
          targetType: options.targetType,
          targetId: options.targetId,
          category: options.category,
          notes: options.notes,
          dateStr: options.dateStr,
        },
      ]);
      return res.uploaded[0] ?? null;
    },
    uploadAttachments: (orderId, items, options) =>
      executeUploadAttachments(set, get, persistCurrentBundleToCache, orderId, items, options),
    updateAttachment: (attachmentId, patch) =>
      executeUpdateAttachment(get, executeOptimisticMutation, attachmentId, patch),
    deleteAttachment: (attachmentId) =>
      executeDeleteAttachment(get, executeOptimisticMutation, attachmentId),
  };
}
