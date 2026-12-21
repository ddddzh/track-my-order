import {
  getCachedSession,
  getScopeInsufficientSession,
} from '../../lib/google/auth';
import { createId, nowIso } from '../../lib/id';
import {
  cloneSyncMeta,
  enqueuePendingAttachments,
  listPendingAttachments,
  removePendingAttachmentById,
  type QueuedPendingAttachment,
  type WorkspaceSyncMeta,
} from '../../lib/snapshotCache';
import { countUnsyncedChanges } from '../../lib/syncMerge';
import { fmt, getDict } from '../../i18n';
import {
  extractPendingQueueId,
  materializePendingAttachmentRecords,
  revokePendingAttachmentBlobUrl,
  storeRuntime,
} from '../storeRuntime';
import {
  handleErrorMessage,
  type AppState,
  type PersistBundleFn,
  type StoreGet,
  type StoreSet,
} from '../storeTypes';

export function createOfflineAttachmentQueueActions(
  set: StoreSet,
  get: StoreGet,
  persistCurrentBundleToCache: PersistBundleFn,
): Pick<AppState, 'queueOfflineAttachments' | 'deletePendingAttachment'> {
  return {
    queueOfflineAttachments: async (orderId, items) => {
      const { activeWorkspace, snapshot } = get();
      if (!activeWorkspace || !snapshot || items.length === 0) return true;
      const wsId = activeWorkspace.id;
      const startEpoch = storeRuntime.syncEpoch;
      const email = get().userProfile?.email || get().rememberedAccount?.email || 'offline@local';
      const createdAt = nowIso();
      const isStale = () =>
        storeRuntime.syncEpoch !== startEpoch || get().activeWorkspace?.id !== wsId;

      try {
        const queuedRecords: QueuedPendingAttachment[] = await Promise.all(
          items.map(async (item) => {
            const wasPrecompressed = Boolean(item.precompressedFile);
            const sourceFile = item.precompressedFile ?? item.file;
            const buffer = await sourceFile.arrayBuffer();
            return {
              queueId: item.clientDraftId || createId('att'),
              accountEmail: email,
              workspaceId: wsId,
              orderId,
              targetType: item.targetType,
              targetId: item.targetId,
              category: item.category,
              notes: item.notes,
              dateStr: item.dateStr,
              fileName: sourceFile.name || 'attachment.webp',
              mimeType: sourceFile.type || 'image/webp',
              fileSize: buffer.byteLength,
              buffer,
              wasPrecompressed,
              createdAt,
            };
          }),
        );
        if (isStale()) return false;

        const { totalForWorkspace } = await enqueuePendingAttachments(queuedRecords);
        if (isStale()) return false;
        const allQueued = await listPendingAttachments(email, wsId);
        if (isStale()) return false;

        const nextPendingRecords = materializePendingAttachmentRecords(
          allQueued,
          get().pendingAttachmentRecords,
        );
        const nextMeta: WorkspaceSyncMeta = {
          ...cloneSyncMeta(get().syncMeta),
          pendingAttachmentCount: totalForWorkspace,
        };
        const unsynced = countUnsyncedChanges(get().baseSnapshot, get().snapshot, nextMeta);
        const missingScopeNow =
          get().missingDriveScope || Boolean(getScopeInsufficientSession());
        const hasValidSession = Boolean(getCachedSession());
        set({
          pendingAttachmentRecords: nextPendingRecords,
          syncMeta: nextMeta,
          unsyncedCount: unsynced,
          syncState:
            get().syncState === 'permission_denied' ? 'permission_denied' : 'pending_push',
          missingDriveScope: missingScopeNow,
          sessionExpired:
            !hasValidSession && !missingScopeNow ? true : get().sessionExpired,
          toastMessage: fmt(getDict().sync.queuedOfflineAttachments, { count: items.length }),
          toastAction: null,
        });
        await persistCurrentBundleToCache({ syncMeta: nextMeta });
        return true;
      } catch (err) {
        if (!isStale()) {
          const { message } = handleErrorMessage(err);
          set({ errorMessage: message });
        }
        return false;
      }
    },

    deletePendingAttachment: async (queueIdOrAttachmentId) => {
      const ws = get().activeWorkspace;
      if (!ws) return false;
      const wsId = ws.id;
      const startEpoch = storeRuntime.syncEpoch;
      const rawQueueId = extractPendingQueueId(queueIdOrAttachmentId);
      if (!rawQueueId) return false;
      const isStale = () =>
        storeRuntime.syncEpoch !== startEpoch || get().activeWorkspace?.id !== wsId;

      const email = get().userProfile?.email || get().rememberedAccount?.email || 'offline@local';
      await removePendingAttachmentById(rawQueueId);
      revokePendingAttachmentBlobUrl(rawQueueId);
      if (isStale()) return false;

      const remaining = await listPendingAttachments(email, wsId);
      if (isStale()) return false;
      const nextPendingRecords = materializePendingAttachmentRecords(
        remaining,
        get().pendingAttachmentRecords,
      );
      const nextMeta: WorkspaceSyncMeta = {
        ...cloneSyncMeta(get().syncMeta),
        pendingAttachmentCount: remaining.length,
      };
      const unsynced = countUnsyncedChanges(get().baseSnapshot, get().snapshot, nextMeta);
      const hasToken = Boolean(getCachedSession());

      set({
        pendingAttachmentRecords: nextPendingRecords,
        syncMeta: nextMeta,
        unsyncedCount: unsynced,
        syncState:
          get().syncState === 'permission_denied'
            ? 'permission_denied'
            : unsynced > 0
              ? 'pending_push'
              : hasToken
                ? 'idle'
                : 'cached_offline',
        toastMessage: getDict().messages.deletedAttachment,
        toastAction: null,
      });
      await persistCurrentBundleToCache({ syncMeta: nextMeta });
      return true;
    },
  };
}
