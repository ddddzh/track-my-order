import type { DatabaseSnapshot, WorkspaceDescriptor } from '../types/domain';
import { getCachedSession, getScopeInsufficientSession } from '../lib/google/auth';
import {
  isMissingDriveScopeError,
  isOfflineOrAuthDeferrableError,
} from '../lib/google/networkError';
import { nowIso } from '../lib/id';
import {
  cloneSnapshot,
  cloneSyncMeta,
  createEmptySyncMeta,
  listPendingAttachments,
  reconcilePendingAttachmentsForSnapshot,
  subtractConsumedDriveOps,
  type PendingDriveOp,
  type WorkspaceSyncMeta,
} from '../lib/snapshotCache';
import {
  countUnsyncedChanges,
  hasUnsyncedChanges,
  mergeSnapshots3Way,
  snapshotsEqual,
} from '../lib/syncMerge';
import { getDict } from '../i18n';
import {
  hasPendingWorkspaceWriteWaiters,
  materializePendingAttachmentRecords,
  runWorkspaceExclusive,
  storeRuntime,
} from './storeRuntime';
import { downgradeWorkspaceToReadOnly } from './storeStateTransitions';
import {
  buildSnapshotStatePatch,
  handleErrorMessage,
  isForbiddenWorkspaceOrApiError,
  isOnlineWithValidToken,
  type ExecuteLockedCatalogMutationFn,
  type ExecuteOptimisticMutationFn,
  type OptimisticMutationParams,
  type PersistBundleFn,
  type RunFlushLockedFn,
  type StoreGet,
  type StoreSet,
  type WorkspaceSyncState,
} from './storeTypes';

function scheduleOrphanedAttachmentReconcile(params: {
  set: StoreSet;
  get: StoreGet;
  persistCurrentBundleToCache: PersistBundleFn;
  email: string | undefined;
  workspaceId: string;
  preSnapshot: DatabaseSnapshot;
  optimisticLocal: DatabaseSnapshot;
}): void {
  const { set, get, persistCurrentBundleToCache, email, workspaceId, preSnapshot, optimisticLocal } =
    params;
  const hasQueuedAttachments =
    get().pendingAttachmentRecords.length > 0 || get().syncMeta.pendingAttachmentCount > 0;
  const targetRecordsDecreased =
    optimisticLocal.orders.length < preSnapshot.orders.length ||
    optimisticLocal.shipments.length < preSnapshot.shipments.length ||
    optimisticLocal.returns.length < preSnapshot.returns.length ||
    optimisticLocal.items.length < preSnapshot.items.length;
  if (!hasQueuedAttachments || !targetRecordsDecreased) return;

  const reconcileEpoch = storeRuntime.syncEpoch;
  void reconcilePendingAttachmentsForSnapshot(email, workspaceId, optimisticLocal).then(
    async (surviving) => {
      if (storeRuntime.syncEpoch !== reconcileEpoch || get().activeWorkspace?.id !== workspaceId) {
        return;
      }
      const entries = await listPendingAttachments(email, workspaceId);
      if (storeRuntime.syncEpoch !== reconcileEpoch || get().activeWorkspace?.id !== workspaceId) {
        return;
      }
      const nextPendingRecords = materializePendingAttachmentRecords(
        entries,
        get().pendingAttachmentRecords,
      );
      const updatedMeta = { ...get().syncMeta, pendingAttachmentCount: surviving };
      const count = countUnsyncedChanges(get().baseSnapshot, get().snapshot, updatedMeta);
      set({
        pendingAttachmentRecords: nextPendingRecords,
        syncMeta: updatedMeta,
        unsyncedCount: count,
      });
      void persistCurrentBundleToCache({ syncMeta: updatedMeta });
    },
  );
}

async function handleDirectOptimisticRemoteError(params: {
  err: unknown;
  set: StoreSet;
  get: StoreGet;
  persistCurrentBundleToCache: PersistBundleFn;
  fallbackWs: WorkspaceDescriptor;
}): Promise<void> {
  const { err, set, get, persistCurrentBundleToCache, fallbackWs } = params;

  if (isMissingDriveScopeError(err)) {
    const currentCount = countUnsyncedChanges(
      get().baseSnapshot,
      get().snapshot,
      get().syncMeta,
    );
    set({
      missingDriveScope: true,
      sessionExpired: false,
      unsyncedCount: currentCount,
      syncState: currentCount > 0 ? 'pending_push' : 'cached_offline',
    });
    return;
  }

  if (isOfflineOrAuthDeferrableError(err)) {
    const isExpired = err instanceof Error && err.message.startsWith('SESSION_EXPIRED:');
    const currentCount = countUnsyncedChanges(
      get().baseSnapshot,
      get().snapshot,
      get().syncMeta,
    );
    set({
      sessionExpired: isExpired ? true : get().sessionExpired,
      unsyncedCount: currentCount,
      syncState: currentCount > 0 ? 'pending_push' : 'cached_offline',
    });
    return;
  }

  if (isForbiddenWorkspaceOrApiError(err)) {
    const roWs = downgradeWorkspaceToReadOnly(get().activeWorkspace ?? fallbackWs);
    set({ activeWorkspace: roWs, syncState: 'permission_denied' });
    void persistCurrentBundleToCache({ workspace: roWs });
    return;
  }

  const { message, isSessionExpired, isMissingDriveScope } = handleErrorMessage(err);
  set({
    errorMessage: message,
    sessionExpired: isSessionExpired,
    ...(isMissingDriveScope ? { missingDriveScope: true } : {}),
    syncState: isSessionExpired || isMissingDriveScope ? 'pending_push' : 'error',
  });
}

function shouldFallbackToFullLockedFlush(p: {
  get: StoreGet;
  hadPriorBacklog: boolean;
  baseChangedDuringCompute: boolean;
  preFlushedSeq: number;
  postOptimisticBaseVersion: number;
  activeBase: DatabaseSnapshot;
}): boolean {
  return (
    p.hadPriorBacklog ||
    p.baseChangedDuringCompute ||
    storeRuntime.lastFlushedMutationSeq > p.preFlushedSeq ||
    storeRuntime.baseSnapshotVersion !== p.postOptimisticBaseVersion ||
    p.get().baseSnapshot !== p.activeBase
  );
}

interface DirectRemoteWriteContext<T> {
  set: StoreSet;
  get: StoreGet;
  persistCurrentBundleToCache: PersistBundleFn;
  runFlushLocked: RunFlushLockedFn;
  mutationParams: OptimisticMutationParams<T>;
  wsId: string;
  startEpoch: number;
  mySeq: number;
  preFlushedSeq: number;
  hadPriorBacklog: boolean;
  baseChangedDuringCompute: boolean;
  postOptimisticBaseVersion: number;
  activeBase: DatabaseSnapshot;
  preSnapshot: DatabaseSnapshot;
  nextWs: WorkspaceDescriptor;
  computedResult: T;
  computedNextSnapshot: DatabaseSnapshot;
  myAddedSplitKeys: readonly string[];
  myAddedDriveOps: readonly PendingDriveOp[];
}

function commitConfirmedDirectRemoteState<T>(
  params: DirectRemoteWriteContext<T>,
  remoteOut: { confirmedSnapshot?: DatabaseSnapshot; confirmedWorkspace?: WorkspaceDescriptor } | void,
): void {
  const { set, get, persistCurrentBundleToCache, wsId, mySeq } = params;
  storeRuntime.lastFlushedMutationSeq = Math.max(storeRuntime.lastFlushedMutationSeq, mySeq);
  const confirmedSnap = remoteOut?.confirmedSnapshot ?? params.computedNextSnapshot;
  const confirmedWs = remoteOut?.confirmedWorkspace ?? get().activeWorkspace ?? params.nextWs;

  const liveLocal = get().snapshot ?? confirmedSnap;
  const liveChangedDuringFlight =
    storeRuntime.localMutationSeq > mySeq || !snapshotsEqual(liveLocal, params.computedNextSnapshot);
  const finalLocal = liveChangedDuringFlight ? liveLocal : confirmedSnap;

  const curMeta = get().syncMeta;
  const nextSplitLineage = { ...curMeta.splitLineage };
  for (const k of params.myAddedSplitKeys) {
    delete nextSplitLineage[k];
  }
  const nextDriveOps = subtractConsumedDriveOps(curMeta.pendingDriveOps, params.myAddedDriveOps);

  const clearedMeta: WorkspaceSyncMeta = {
    splitLineage: liveChangedDuringFlight ? nextSplitLineage : {},
    pendingDriveOps: liveChangedDuringFlight ? nextDriveOps : [],
    pendingAttachmentCount: curMeta.pendingAttachmentCount,
  };
  const remainingUnsynced = countUnsyncedChanges(confirmedSnap, finalLocal, clearedMeta);
  const syncedAt = nowIso();

  set({
    activeWorkspace: confirmedWs,
    ...(liveChangedDuringFlight ? {} : buildSnapshotStatePatch(confirmedSnap)),
    baseSnapshot: cloneSnapshot(confirmedSnap),
    syncMeta: clearedMeta,
    unsyncedCount: remainingUnsynced,
    syncState: remainingUnsynced > 0 ? 'pending_push' : 'idle',
    lastSyncedAt: syncedAt,
    sessionExpired: false,
  });

  void persistCurrentBundleToCache({
    workspace: confirmedWs,
    localSnapshot: finalLocal,
    baseSnapshot: confirmedSnap,
    syncMeta: clearedMeta,
    lastSyncedAt: syncedAt,
  });
  if (
    remainingUnsynced > 0 &&
    !hasPendingWorkspaceWriteWaiters(wsId) &&
    confirmedWs.canEdit &&
    isOnlineWithValidToken()
  ) {
    void get().flushAndRevalidateWorkspace({ silent: true });
  }
}

async function runDirectOptimisticRemoteWrite<T>(params: DirectRemoteWriteContext<T>): Promise<void> {
  const { set, get, persistCurrentBundleToCache, runFlushLocked, wsId, startEpoch, mySeq } = params;
  const isInvalidLive = () =>
    storeRuntime.syncEpoch !== startEpoch || get().activeWorkspace?.id !== wsId;
  if (isInvalidLive() || !get().activeWorkspace?.canEdit || storeRuntime.lastFlushedMutationSeq >= mySeq) {
    return;
  }
  if (shouldFallbackToFullLockedFlush(params)) {
    await runFlushLocked(wsId, startEpoch, { silent: true });
    return;
  }
  try {
    const remoteOut = await params.mutationParams.executeDirectRemote(
      params.nextWs,
      params.preSnapshot,
      params.computedResult,
      params.computedNextSnapshot,
    );
    if (isInvalidLive()) return;
    commitConfirmedDirectRemoteState(params, remoteOut);
  } catch (err) {
    if (isInvalidLive()) return;
    await handleDirectOptimisticRemoteError({
      err,
      set,
      get,
      persistCurrentBundleToCache,
      fallbackWs: params.nextWs,
    });
  }
}

function commitMemoryWorkspaceMutation<T>(
  set: StoreSet,
  computed: Awaited<ReturnType<OptimisticMutationParams<T>['computeLocal']>>,
): T {
  set({
    ...(computed.nextWorkspace ? { activeWorkspace: computed.nextWorkspace } : {}),
    ...buildSnapshotStatePatch(computed.nextSnapshot),
    baseSnapshot: cloneSnapshot(computed.nextSnapshot),
    syncMeta: createEmptySyncMeta(),
    unsyncedCount: 0,
    syncState: 'idle',
    ...(computed.toastMessage !== undefined
      ? { toastMessage: computed.toastMessage, toastAction: null }
      : {}),
    ...(computed.stateExtras ?? {}),
  });
  return computed.result;
}

function applyGoogleOptimisticLocalState<T>(params: {
  set: StoreSet;
  get: StoreGet;
  persistCurrentBundleToCache: PersistBundleFn;
  activeWorkspace: WorkspaceDescriptor;
  preSnapshot: DatabaseSnapshot;
  effectiveBase: DatabaseSnapshot;
  preComputeBaseVersion: number;
  computed: Awaited<ReturnType<OptimisticMutationParams<T>['computeLocal']>>;
}) {
  const { set, get, persistCurrentBundleToCache, activeWorkspace, preSnapshot, effectiveBase, computed } =
    params;
  const baseChangedDuringCompute = storeRuntime.baseSnapshotVersion !== params.preComputeBaseVersion;
  const liveSyncMetaAfterCompute = cloneSyncMeta(get().syncMeta);
  const myAddedSplitKeys = Object.keys(computed.addedSplitLineage ?? {});
  const myAddedDriveOps = computed.addedDriveOps ?? [];
  const nextSyncMeta: WorkspaceSyncMeta = {
    splitLineage: {
      ...liveSyncMetaAfterCompute.splitLineage,
      ...(computed.addedSplitLineage ?? {}),
    },
    pendingDriveOps: [...liveSyncMetaAfterCompute.pendingDriveOps, ...myAddedDriveOps],
    pendingAttachmentCount: liveSyncMetaAfterCompute.pendingAttachmentCount,
  };

  const liveSnapAfterCompute = get().snapshot;
  const optimisticLocal =
    liveSnapAfterCompute && (baseChangedDuringCompute || liveSnapAfterCompute !== preSnapshot)
      ? mergeSnapshots3Way(preSnapshot, liveSnapAfterCompute, computed.nextSnapshot, nextSyncMeta)
          .mergedSnapshot
      : computed.nextSnapshot;

  const activeBase = get().baseSnapshot ?? effectiveBase;
  const nextWs = computed.nextWorkspace ?? get().activeWorkspace ?? activeWorkspace;
  const optimisticUnsynced = countUnsyncedChanges(activeBase, optimisticLocal, nextSyncMeta);

  const hasTokenNow = Boolean(getCachedSession());
  const missingScopeNow =
    !hasTokenNow && (get().missingDriveScope || Boolean(getScopeInsufficientSession()));
  const canWriteNow = isOnlineWithValidToken();
  const preFlushedSeq = storeRuntime.lastFlushedMutationSeq;
  const mySeq = ++storeRuntime.localMutationSeq;

  set({
    activeWorkspace: nextWs,
    ...buildSnapshotStatePatch(optimisticLocal),
    ...(get().baseSnapshot ? {} : { baseSnapshot: activeBase }),
    syncMeta: nextSyncMeta,
    unsyncedCount: optimisticUnsynced,
    syncState: canWriteNow ? 'syncing' : 'pending_push',
    missingDriveScope: missingScopeNow ? true : get().missingDriveScope,
    sessionExpired: !hasTokenNow && !missingScopeNow ? true : get().sessionExpired,
    errorMessage: null,
    ...(computed.toastMessage !== undefined
      ? { toastMessage: computed.toastMessage, toastAction: null }
      : {}),
    ...(computed.stateExtras ?? {}),
  });
  const postOptimisticBaseVersion = storeRuntime.baseSnapshotVersion;

  void persistCurrentBundleToCache({
    workspace: nextWs,
    localSnapshot: optimisticLocal,
    baseSnapshot: activeBase,
    syncMeta: nextSyncMeta,
  });

  scheduleOrphanedAttachmentReconcile({
    set,
    get,
    persistCurrentBundleToCache,
    email: get().userProfile?.email || get().rememberedAccount?.email,
    workspaceId: nextWs.id,
    preSnapshot,
    optimisticLocal,
  });

  return {
    canWriteNow,
    nextWs,
    activeBase,
    baseChangedDuringCompute,
    postOptimisticBaseVersion,
    preFlushedSeq,
    mySeq,
    myAddedSplitKeys,
    myAddedDriveOps,
  };
}

export function createOptimisticMutationExecutor(
  set: StoreSet,
  get: StoreGet,
  persistCurrentBundleToCache: PersistBundleFn,
  runFlushLocked: RunFlushLockedFn,
): ExecuteOptimisticMutationFn {
  return async <T>(params: OptimisticMutationParams<T>): Promise<T | null> => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) return null;

    const preComputeBaseVersion = storeRuntime.baseSnapshotVersion;
    const effectiveBase =
      get().baseSnapshot && get().activeWorkspace?.id === activeWorkspace.id
        ? get().baseSnapshot!
        : cloneSnapshot(snapshot);
    const hadPriorBacklog = hasUnsyncedChanges(effectiveBase, snapshot, cloneSyncMeta(get().syncMeta));

    const startEpoch = storeRuntime.syncEpoch;
    const memoryWs: WorkspaceDescriptor = { ...activeWorkspace, mode: 'memory' };
    let computed: Awaited<ReturnType<typeof params.computeLocal>>;
    try {
      computed = await params.computeLocal(memoryWs, snapshot);
    } catch (err) {
      if (storeRuntime.syncEpoch === startEpoch && get().activeWorkspace?.id === activeWorkspace.id) {
        set({ errorMessage: handleErrorMessage(err).message, busyMessage: null });
      }
      return null;
    }
    if (
      storeRuntime.syncEpoch !== startEpoch ||
      get().activeWorkspace?.id !== activeWorkspace.id ||
      !get().activeWorkspace?.canEdit
    ) {
      return null;
    }

    if (activeWorkspace.mode !== 'google') {
      return commitMemoryWorkspaceMutation(set, computed);
    }

    const staged = applyGoogleOptimisticLocalState({
      set,
      get,
      persistCurrentBundleToCache,
      activeWorkspace,
      preSnapshot: snapshot,
      effectiveBase,
      preComputeBaseVersion,
      computed,
    });
    if (!staged.canWriteNow) {
      return computed.result;
    }

    const wsId = staged.nextWs.id;
    const remotePromise = runWorkspaceExclusive(wsId, () =>
      runDirectOptimisticRemoteWrite({
        set,
        get,
        persistCurrentBundleToCache,
        runFlushLocked,
        mutationParams: params,
        wsId,
        startEpoch,
        mySeq: staged.mySeq,
        preFlushedSeq: staged.preFlushedSeq,
        hadPriorBacklog,
        baseChangedDuringCompute: staged.baseChangedDuringCompute,
        postOptimisticBaseVersion: staged.postOptimisticBaseVersion,
        activeBase: staged.activeBase,
        preSnapshot: snapshot,
        nextWs: staged.nextWs,
        computedResult: computed.result,
        computedNextSnapshot: computed.nextSnapshot,
        myAddedSplitKeys: staged.myAddedSplitKeys,
        myAddedDriveOps: staged.myAddedDriveOps,
      }),
    );

    if (params.awaitRemote !== false) {
      await remotePromise;
    }
    return computed.result;
  };
}

export function createCatalogMutationHelpers(
  set: StoreSet,
  get: StoreGet,
  persistCurrentBundleToCache: PersistBundleFn,
  runFlushLocked: RunFlushLockedFn,
): {
  ensureOnlineReadyForCatalogOp: () => Promise<boolean>;
  executeLockedCatalogMutation: ExecuteLockedCatalogMutationFn;
} {
  const ensureOnlineReadyForCatalogOp = async (): Promise<boolean> => {
    const { activeWorkspace } = get();
    if (!activeWorkspace) return false;
    if (activeWorkspace.mode !== 'google') return true;

    if (!isOnlineWithValidToken()) {
      const missingScope = get().missingDriveScope || Boolean(getScopeInsufficientSession());
      set({
        ...(missingScope ? { missingDriveScope: true, sessionExpired: false } : {}),
        errorMessage: missingScope
          ? getDict().messages.missingDriveScopeError
          : getDict().sync.onlineRequiredForAction,
      });
      return false;
    }

    if (get().unsyncedCount > 0) {
      await get().flushAndRevalidateWorkspace({ silent: true });
      if (get().unsyncedCount > 0 || !get().activeWorkspace?.canEdit) {
        return false;
      }
    }
    return true;
  };

  const hasStructuralBacklog = (snap: DatabaseSnapshot): boolean =>
    hasUnsyncedChanges(get().baseSnapshot, snap, {
      ...get().syncMeta,
      pendingAttachmentCount: 0,
    });

  const executeLockedCatalogMutation: ExecuteLockedCatalogMutationFn = async (params) => {
    const { activeWorkspace, snapshot } = get();
    if (!activeWorkspace || !snapshot || !activeWorkspace.canEdit) {
      return params.fallbackResult;
    }
    if (!(await ensureOnlineReadyForCatalogOp())) {
      return params.fallbackResult;
    }
    const wsId = activeWorkspace.id;
    const startEpoch = storeRuntime.syncEpoch;
    set({ busyMessage: params.busyMessage, errorMessage: null });

    try {
      return await runWorkspaceExclusive(wsId, async () => {
        let liveWs = get().activeWorkspace;
        let liveSnap = get().snapshot;
        const isInvalidLive = () =>
          storeRuntime.syncEpoch !== startEpoch ||
          !liveWs ||
          !liveSnap ||
          liveWs.id !== wsId ||
          !liveWs.canEdit;

        if (isInvalidLive()) return params.fallbackResult;

        if (liveWs!.mode === 'google' && hasStructuralBacklog(liveSnap!)) {
          await runFlushLocked(wsId, startEpoch, { silent: true });
          liveWs = get().activeWorkspace;
          liveSnap = get().snapshot;
          if (isInvalidLive() || hasStructuralBacklog(liveSnap!)) {
            return params.fallbackResult;
          }
        }

        const startMutSeq = storeRuntime.localMutationSeq;
        const { nextSnapshot, toastMessage, result } = await params.runPersist(liveWs!, liveSnap!);
        if (storeRuntime.syncEpoch !== startEpoch || get().activeWorkspace?.id !== wsId) {
          return params.fallbackResult;
        }

        const curMeta = get().syncMeta;
        const finalLocal =
          storeRuntime.localMutationSeq > startMutSeq && get().snapshot
            ? mergeSnapshots3Way(liveSnap!, nextSnapshot, get().snapshot!, curMeta).mergedSnapshot
            : nextSnapshot;
        const nextUnsynced =
          liveWs!.mode === 'google' ? countUnsyncedChanges(nextSnapshot, finalLocal, curMeta) : 0;
        const nextSyncState: WorkspaceSyncState =
          liveWs!.mode !== 'google'
            ? 'idle'
            : nextUnsynced > 0
              ? 'pending_push'
              : isOnlineWithValidToken()
                ? 'idle'
                : 'cached_offline';

        set({
          ...buildSnapshotStatePatch(finalLocal),
          baseSnapshot: cloneSnapshot(nextSnapshot),
          unsyncedCount: nextUnsynced,
          syncState: nextSyncState,
          toastMessage,
          toastAction: null,
        });
        await persistCurrentBundleToCache({
          localSnapshot: finalLocal,
          baseSnapshot: nextSnapshot,
        });
        return result;
      });
    } catch (err) {
      if (storeRuntime.syncEpoch === startEpoch && get().activeWorkspace?.id === wsId) {
        const { message, isSessionExpired, isMissingDriveScope } = handleErrorMessage(err);
        set({
          errorMessage: message,
          sessionExpired: isSessionExpired,
          ...(isMissingDriveScope ? { missingDriveScope: true } : {}),
        });
      }
      return params.fallbackResult;
    } finally {
      if (storeRuntime.syncEpoch === startEpoch && get().activeWorkspace?.id === wsId) {
        set({ busyMessage: null });
      }
    }
  };

  return { ensureOnlineReadyForCatalogOp, executeLockedCatalogMutation };
}
