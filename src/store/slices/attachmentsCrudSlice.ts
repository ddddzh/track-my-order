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
import { syncDynamicWebAppManifest } from '../../lib/pwaManifest';
import { cloneSnapshot, type PendingDriveOp } from '../../lib/snapshotCache';
import {
  buildWorkspaceHash,
  buildWorkspaceLinkParams,
  getWorkspaceDisplayName,
  saveLastWorkspaceLink,
} from '../../lib/workspaceUrl';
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
  buildSnapshotStatePatch,
  handleErrorMessage,
  isOnlineWithValidToken,
  setBrowserHash,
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
    if (it.targetType === 'shipment') {
      if (!baseSnap.shipments.some((s) => s.shipment_id === it.targetId)) return false;
    } else if (it.targetType === 'return') {
      if (!baseSnap.returns.some((r) => r.return_id === it.targetId)) return false;
    } else if (it.targetType === 'item') {
      if (!baseSnap.items.some((i) => i.item_id === it.targetId)) return false;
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

  const applyUploadedPatch = (
    snap: DatabaseSnapshot,
    requireOrderPresent: boolean,
  ): DatabaseSnapshot => {
    const hasOrder = snap.orders.some((o) => o.order_id === orderId);
    return {
      ...snap,
      meta: updatedMeta ?? snap.meta,
      orders:
        updatedOrder && hasOrder
          ? snap.orders.map((o) =>
              o.order_id === orderId
                ? {
                    ...o,
                    attachments_folder_id: updatedOrder.attachments_folder_id,
                    updated_at: updatedOrder.updated_at,
                  }
                : o,
            )
          : snap.orders,
      attachments:
        !requireOrderPresent || hasOrder ? [...snap.attachments, ...uploaded] : snap.attachments,
    };
  };

  const nextSnapshot = applyUploadedPatch(curSnap, true);
  const curBase = get().baseSnapshot;
  const nextBase = curBase ? applyUploadedPatch(curBase, false) : cloneSnapshot(nextSnapshot);

  const metaChanged =
    Boolean(updatedMeta) && updatedMeta!.attachments_folder_id !== curWs.attachmentsFolderId;
  const nextWorkspace = metaChanged
    ? {
        ...curWs,
        attachmentsFolderId: updatedMeta!.attachments_folder_id || curWs.attachmentsFolderId,
      }
    : curWs;
  if (metaChanged && nextWorkspace.mode === 'google') {
    const linkParams = buildWorkspaceLinkParams(nextWorkspace, nextSnapshot.meta);
    setBrowserHash(buildWorkspaceHash(linkParams));
    syncDynamicWebAppManifest(linkParams, getWorkspaceDisplayName(nextWorkspace));
    if (get().staySignedIn) saveLastWorkspaceLink(linkParams, get().userProfile?.email);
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

    uploadAttachments: async (orderId, items, options) => {
      const emptyOut = { uploaded: [], uploadedDraftIds: [], queuedCount: 0, failed: [] };
      const { activeWorkspace, snapshot } = get();
      if (!activeWorkspace || !snapshot || items.length === 0) return emptyOut;
      if (!snapshot.orders.some((o) => o.order_id === orderId)) return emptyOut;

      const callerDraftIds = new Set(
        items.map((it) => it.clientDraftId).filter((id): id is string => Boolean(id)),
      );
      const trackedItems: UploadAttachmentItemInput[] = items.map((it) => ({
        ...it,
        clientDraftId: it.clientDraftId || `__internal_${createId('att')}`,
      }));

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

      const toQueuedReturn = async (subset: readonly UploadAttachmentItemInput[]) => {
        const q = await queueItemsHelper(subset);
        return {
          uploaded: [],
          uploadedDraftIds: q.queuedDraftIds,
          queuedCount: q.queuedCount,
          failed: q.failed,
        };
      };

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

      const canAttemptOnlineUpload = (): boolean => {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
        if (get().sessionExpired || get().missingDriveScope || getScopeInsufficientSession()) {
          return false;
        }
        if (isIosStandalonePwa() && !getCachedSession()) return false;
        return true;
      };

      if (
        activeWorkspace.mode === 'google' &&
        (!canAttemptOnlineUpload() || !areTargetsConfirmedInBase(orderId, get().baseSnapshot, items))
      ) {
        const queuedOut = await toQueuedReturn(items);
        if (
          queuedOut.queuedCount > 0 &&
          canAttemptOnlineUpload() &&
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
            return emptyOut;
          }
          const liveOrder = liveSnap.orders.find((o) => o.order_id === orderId);
          if (!liveOrder) return emptyOut;
          if (!liveWs.canEdit) return toQueuedReturn(items);

          if (
            liveWs.mode === 'google' &&
            (!canAttemptOnlineUpload() ||
              !areTargetsConfirmedInBase(orderId, get().baseSnapshot, items))
          ) {
            return toQueuedReturn(items);
          }

          const uploadOut = await persistUploadOrderAttachments(
            liveWs,
            liveSnap.meta,
            liveOrder,
            trackedItems,
            {
              uploadedBy: get().userProfile?.email || 'demo@local',
              snapshot: liveSnap,
            },
          );
          if (
            storeRuntime.syncEpoch !== startEpoch ||
            !get().snapshot ||
            get().activeWorkspace?.id !== wsId
          ) {
            return emptyOut;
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

          const isGoogle = liveWs.mode === 'google';
          const deferrableFailures = isGoogle ? uploadOut.failed.filter((f) => f.deferrable) : [];
          const rawHard = isGoogle
            ? uploadOut.failed.filter((f) => !f.deferrable)
            : uploadOut.failed;
          const hardFailures = rawHard.map((f) =>
            f.clientDraftId && !callerDraftIds.has(f.clientDraftId)
              ? { ...f, clientDraftId: undefined }
              : f,
          );

          let queuedCount = 0;
          const allPrunableDraftIds = uploadOut.uploadedDraftIds.filter((id) =>
            callerDraftIds.has(id),
          );
          const finalFailures = [...hardFailures];

          if (deferrableFailures.length > 0) {
            const uploadedInternalSet = new Set(uploadOut.uploadedDraftIds);
            const hardInternalIds = new Set(
              rawHard.map((f) => f.clientDraftId).filter((id): id is string => Boolean(id)),
            );
            const remainingToQueue = trackedItems.filter(
              (it) =>
                !uploadedInternalSet.has(it.clientDraftId!) &&
                !hardInternalIds.has(it.clientDraftId!),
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
            silentSuccessToast: Boolean(options?.silentSuccessToast),
          });

          const feedbackPatch: Partial<AppState> = {
            ...(feedback.toastMessage !== undefined
              ? { toastMessage: feedback.toastMessage, toastAction: null }
              : {}),
            ...(feedback.errorMessage ? { errorMessage: feedback.errorMessage } : {}),
          };
          if (Object.keys(feedbackPatch).length > 0) {
            set(feedbackPatch);
          }
          return {
            uploaded: uploadOut.uploaded,
            uploadedDraftIds: allPrunableDraftIds,
            queuedCount,
            failed: finalFailures,
          };
        });
      } catch (err) {
        if (storeRuntime.syncEpoch !== startEpoch || get().activeWorkspace?.id !== wsId) {
          return emptyOut;
        }
        if (activeWorkspace.mode === 'google' && isMissingDriveScopeError(err)) {
          set({ missingDriveScope: true, sessionExpired: false });
          return toQueuedReturn(items);
        }
        if (activeWorkspace.mode === 'google' && isOfflineOrAuthDeferrableError(err)) {
          return toQueuedReturn(items);
        }
        const { message, isSessionExpired, isMissingDriveScope } = handleErrorMessage(err);
        const errorMessage = options?.silentSuccessToast
          ? `${fmt(getDict().messages.statusUpdatedAttachmentFailed, { failed: items.length })} (${message})`
          : message;
        set({
          errorMessage,
          sessionExpired: isSessionExpired,
          ...(isMissingDriveScope ? { missingDriveScope: true } : {}),
          ...(options?.silentSuccessToast ? { toastMessage: null, toastAction: null } : {}),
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
      } finally {
        if (storeRuntime.syncEpoch === startEpoch && get().activeWorkspace?.id === wsId) {
          set({ busyMessage: null });
        }
      }
    },

    updateAttachment: async (attachmentId, patch) => {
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
    },

    deleteAttachment: async (attachmentId) => {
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
    },
  };
}
