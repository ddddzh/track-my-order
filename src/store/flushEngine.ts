import { nowIso } from '../lib/id';
import {
  cloneSnapshot,
  cloneSyncMeta,
  listPendingAttachments,
  nextCacheRevision,
  reconcilePendingAttachmentsForSnapshot,
  saveWorkspaceCacheBundle,
} from '../lib/snapshotCache';
import {
  countUnsyncedChanges,
  hasUnsyncedChanges,
  mergeSnapshots3Way,
  snapshotsEqual,
} from '../lib/syncMerge';
import {
  executeConfirmedDriveOps,
  executeRemoteWritePlan,
  revalidateGoogleWorkspaceFast,
} from '../services/workspaceSyncService';
import {
  commitFastNoDiffFlush,
  finalizeFlushStateAndNotices,
  flushQueuedOrderAttachmentsStep3,
  handleFlushError,
  rebaseOptimisticWindowPostStep1,
  type UploadFailureEntry,
} from './flushSteps';
import { materializePendingAttachmentRecords, storeRuntime } from './storeRuntime';
import {
  buildSnapshotStatePatch,
  type AppState,
  type PersistBundleFn,
  type PersistBundleOptions,
  type RunFlushLockedFn,
  type StoreGet,
  type StoreSet,
} from './storeTypes';

function resolvePersistTargetSnapshots(state: AppState, options?: PersistBundleOptions) {
  const ws = options?.workspace !== undefined ? options.workspace : state.activeWorkspace;
  const localSnap =
    options?.localSnapshot !== undefined ? options.localSnapshot : state.snapshot;
  if (!ws || ws.mode !== 'google' || !localSnap) return null;
  const baseSnap =
    options?.baseSnapshot !== undefined
      ? (options.baseSnapshot ?? localSnap)
      : (state.baseSnapshot ?? localSnap);
  return { ws, localSnap, baseSnap };
}

function resolvePersistBundleInputs(state: AppState, options?: PersistBundleOptions) {
  const target = resolvePersistTargetSnapshots(state, options);
  if (!target) return null;

  const email = state.userProfile?.email || state.rememberedAccount?.email || '';
  const forcePersist = Boolean(options?.forcePersistForRedirect);
  if (!email || (!state.staySignedIn && !forcePersist)) return null;

  const syncedAt =
    options?.lastSyncedAt !== undefined
      ? options.lastSyncedAt || ''
      : state.lastSyncedAt || nowIso();

  return {
    ...target,
    meta: options?.syncMeta ?? state.syncMeta,
    email,
    forcePersist,
    syncedAt,
    activeTab: options?.activeTab ?? state.activeTab,
    temporaryRedirectOnly: Boolean(options?.temporaryRedirectOnly),
    setAsActiveBoot: options?.setAsActiveBoot ?? true,
  };
}

export function createPersistCurrentBundleToCache(get: StoreGet): PersistBundleFn {
  return async (options) => {
    const state = get();
    const resolved = resolvePersistBundleInputs(state, options);
    if (!resolved) return;

    const unsynced = countUnsyncedChanges(resolved.baseSnap, resolved.localSnap, resolved.meta);
    const isClean = unsynced === 0;
    const revision = nextCacheRevision();
    storeRuntime.lastAppliedCacheRevision = Math.max(
      storeRuntime.lastAppliedCacheRevision,
      revision,
    );

    await saveWorkspaceCacheBundle(
      {
        version: 1,
        accountEmail: resolved.email,
        workspace: resolved.ws,
        baseSnapshot: resolved.baseSnap,
        localSnapshot: resolved.localSnap,
        syncMeta: resolved.meta,
        lastSyncedAt: resolved.syncedAt,
        activeTab: resolved.activeTab,
        temporaryRedirectOnly: resolved.temporaryRedirectOnly,
        revision,
      },
      {
        isClean,
        hasUnsyncedChanges: !isClean,
        unsyncedCount: unsynced,
        staySignedIn: state.staySignedIn,
        forcePersistForRedirect: resolved.forcePersist,
        temporaryRedirectOnly: resolved.temporaryRedirectOnly,
        setAsActiveBoot: resolved.setAsActiveBoot,
      },
    );
  };
}

async function runRemoteStructuralMergeWrites(params: {
  wsId: string;
  remoteWs: NonNullable<AppState['activeWorkspace']>;
  mergeRes: ReturnType<typeof mergeSnapshots3Way>;
  isStale: () => boolean;
}): Promise<boolean> {
  const { wsId, remoteWs, mergeRes, isStale } = params;
  if (!remoteWs.canEdit) return true;
  if (!mergeRes.remoteWritePlan.isEmpty) {
    await executeRemoteWritePlan(wsId, mergeRes.remoteWritePlan);
    if (isStale()) return false;
  }
  if (mergeRes.confirmedDriveOps.length > 0) {
    await executeConfirmedDriveOps(remoteWs, mergeRes.mergedSnapshot, mergeRes.confirmedDriveOps);
    if (isStale()) return false;
  }
  return true;
}

async function commitRebasedPostStructState(params: {
  set: StoreSet;
  get: StoreGet;
  persistCurrentBundleToCache: PersistBundleFn;
  remoteWs: NonNullable<AppState['activeWorkspace']>;
  mergedSnapshot: NonNullable<AppState['snapshot']>;
  capturedLocal: NonNullable<AppState['snapshot']>;
  capturedMeta: AppState['syncMeta'];
  initialCapturedSeq: number;
  currentQueuedList: Awaited<ReturnType<typeof listPendingAttachments>>;
}): Promise<void> {
  const {
    set,
    get,
    persistCurrentBundleToCache,
    remoteWs,
    mergedSnapshot,
    capturedLocal,
    capturedMeta,
    initialCapturedSeq,
    currentQueuedList,
  } = params;
  const postStruct = rebaseOptimisticWindowPostStep1({
    get,
    initialCapturedSeq,
    capturedLocal,
    capturedMeta,
    newBaseSnap: mergedSnapshot,
    pendingAttCount: currentQueuedList.length,
  });
  const postStructPendingRecords = materializePendingAttachmentRecords(
    currentQueuedList,
    get().pendingAttachmentRecords,
  );
  set({
    activeWorkspace: remoteWs,
    ...buildSnapshotStatePatch(postStruct.nextLocal),
    baseSnapshot: cloneSnapshot(mergedSnapshot),
    pendingAttachmentRecords: postStructPendingRecords,
    syncMeta: postStruct.nextMeta,
    unsyncedCount: countUnsyncedChanges(mergedSnapshot, postStruct.nextLocal, postStruct.nextMeta),
  });
  await persistCurrentBundleToCache({
    workspace: remoteWs,
    localSnapshot: postStruct.nextLocal,
    baseSnapshot: mergedSnapshot,
    syncMeta: postStruct.nextMeta,
  });
}

export function createRunFlushLocked(
  set: StoreSet,
  get: StoreGet,
  persistCurrentBundleToCache: PersistBundleFn,
): RunFlushLockedFn {
  return async (wsId, startEpoch, opts) => {
    const silent = opts.silent;
    const isStale = () =>
      storeRuntime.syncEpoch !== startEpoch || get().activeWorkspace?.id !== wsId;
    if (isStale()) return;

    const liveWs = get().activeWorkspace!;
    const liveLocal = get().snapshot;
    if (!liveLocal) return;

    const liveBase = get().baseSnapshot ?? cloneSnapshot(liveLocal);
    const email = get().userProfile?.email || get().rememberedAccount?.email;

    set({ syncState: 'syncing', ...(silent ? {} : { errorMessage: null }) });

    try {
      const { workspace: remoteWs, snapshot: remoteSnap } =
        await revalidateGoogleWorkspaceFast(liveWs, email);
      if (isStale()) return;

      const queuedBeforeMerge = await listPendingAttachments(email, wsId);
      if (isStale()) return;

      const initialCapturedSeq = storeRuntime.localMutationSeq;
      const capturedLocal = get().snapshot ?? liveLocal;
      const capturedBase = get().baseSnapshot ?? liveBase;
      const capturedMeta = cloneSyncMeta(get().syncMeta);
      capturedMeta.pendingAttachmentCount = queuedBeforeMerge.length;
      const initialQueuedIds = new Set(queuedBeforeMerge.map((q) => q.queueId));
      const localHasDiffs = hasUnsyncedChanges(capturedBase, capturedLocal, capturedMeta);

      if (localHasDiffs && !remoteWs.canEdit) {
        set({
          activeWorkspace: remoteWs,
          syncState: 'permission_denied',
          permissionDeniedRemoteSnapshot: remoteSnap,
          unsyncedCount: countUnsyncedChanges(capturedBase, capturedLocal, capturedMeta),
        });
        await persistCurrentBundleToCache({ workspace: remoteWs });
        return;
      }

      if (!localHasDiffs && snapshotsEqual(capturedLocal, remoteSnap)) {
        await commitFastNoDiffFlush({
          set,
          get,
          persistCurrentBundleToCache,
          remoteWs,
          remoteSnap,
          capturedLocal,
          initialCapturedSeq,
          email,
          silent,
        });
        return;
      }

      const pendingOrderIds = new Set(queuedBeforeMerge.map((q) => q.orderId));
      const mergeRes = mergeSnapshots3Way(
        capturedBase,
        remoteSnap,
        capturedLocal,
        capturedMeta,
        nowIso(),
        { pendingAttachmentOrderIds: pendingOrderIds },
      );

      if (!(await runRemoteStructuralMergeWrites({ wsId, remoteWs, mergeRes, isStale }))) {
        return;
      }

      storeRuntime.lastFlushedMutationSeq = Math.max(
        storeRuntime.lastFlushedMutationSeq,
        initialCapturedSeq,
      );

      await reconcilePendingAttachmentsForSnapshot(email, wsId, mergeRes.mergedSnapshot);
      let currentQueuedList = await listPendingAttachments(email, wsId);
      if (isStale()) return;

      await commitRebasedPostStructState({
        set,
        get,
        persistCurrentBundleToCache,
        remoteWs,
        mergedSnapshot: mergeRes.mergedSnapshot,
        capturedLocal,
        capturedMeta,
        initialCapturedSeq,
        currentQueuedList,
      });

      let confirmedRemoteSnap = mergeRes.mergedSnapshot;
      let finalWs = remoteWs;
      let allUploadFailures: UploadFailureEntry[] = [];

      if (currentQueuedList.length > 0 && remoteWs.canEdit) {
        const step3 = await flushQueuedOrderAttachmentsStep3({
          set,
          get,
          persistCurrentBundleToCache,
          wsId,
          startEpoch,
          email,
          initialQueuedList: currentQueuedList,
          initialRemoteSnap: confirmedRemoteSnap,
          initialWs: finalWs,
        });
        if (step3.aborted) return;
        confirmedRemoteSnap = step3.confirmedRemoteSnap;
        finalWs = step3.finalWs;
        currentQueuedList = step3.currentQueuedList;
        allUploadFailures = step3.allUploadFailures;
      }

      if (isStale()) return;

      await finalizeFlushStateAndNotices({
        set,
        get,
        persistCurrentBundleToCache,
        finalWs,
        confirmedRemoteSnap,
        currentQueuedList,
        uxNotices: mergeRes.uxNotices,
        allUploadFailures,
        initialCapturedSeq,
        initialQueuedIds,
        email,
        silent,
      });
    } catch (err) {
      if (isStale()) return;
      await handleFlushError({
        err,
        set,
        get,
        persistCurrentBundleToCache,
        liveWs,
        wsId,
        email,
        silent,
      });
    }
  };
}
