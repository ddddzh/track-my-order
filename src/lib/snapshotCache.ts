import {
  ACTIVE_BOOT_STORAGE_KEY,
  bumpCachePurgeEpoch,
  cloneSnapshot,
  cloneSyncMeta,
  createEmptySyncMeta,
  enqueueCacheWrite,
  flushPendingCacheWrites,
  hasRealIndexedDb,
  idbClear,
  idbCount,
  idbDelete,
  idbGet,
  idbGetAll,
  idbPut,
  L1_SNAPSHOT_STORAGE_KEY,
  latestWrittenRevisionByKey,
  makeWorkspaceCacheKey,
  MAX_IDB_WORKSPACES,
  MAX_L1_SNAPSHOT_CHARS,
  memoryPendingAttachments,
  memoryThumbnails,
  memoryWorkspaces,
  nextCacheRevision,
  normalizeCacheAccountEmail,
  normalizeCachedSnapshot,
  resetSnapshotCacheForTests,
  safeLocalStorage,
  STORE_PENDING_ATTACHMENTS,
  STORE_THUMBNAILS,
  STORE_WORKSPACES,
  subtractConsumedDriveOps,
  withCacheIdb,
  type ActiveBootPointer,
  type CachedWorkspaceBundle,
  type L1SerializedPayload,
  type PendingDriveOp,
  type QueuedPendingAttachment,
  type StoredIdbWorkspaceEntry,
  type WorkspaceSyncMeta,
} from './cache/cacheEngine';
import {
  broadcastCacheEvent,
  clearActiveBootCache,
  getTotalCachedUnsyncedCountForAccount,
  parseActiveBootPointer,
  parseL1Bundle,
  readActiveBootPointer,
  readCachedWorkspacesIndex,
  readFrame0HydrationCandidate,
  readL1CachedBundle,
  removeCachedWorkspaceIndexKeys,
  subscribeCrossTabCacheChanges,
  upsertCachedWorkspaceIndexItem,
  writeCachedWorkspacesIndex,
} from './cache/bootPointerCache';
import {
  clearPendingAttachmentsInternal,
  enqueuePendingAttachments,
  getCachedProductThumbnail,
  listPendingAttachments,
  putCachedProductThumbnail,
  reconcilePendingAttachmentsForSnapshot,
  removePendingAttachmentById,
} from './cache/pendingAttachmentAndThumbStore';

export {
  ACTIVE_BOOT_STORAGE_KEY,
  clearActiveBootCache,
  cloneSnapshot,
  cloneSyncMeta,
  createEmptySyncMeta,
  enqueuePendingAttachments,
  flushPendingCacheWrites,
  getCachedProductThumbnail,
  getTotalCachedUnsyncedCountForAccount,
  L1_SNAPSHOT_STORAGE_KEY,
  listPendingAttachments,
  nextCacheRevision,
  normalizeCacheAccountEmail,
  putCachedProductThumbnail,
  readActiveBootPointer,
  readCachedWorkspacesIndex,
  readFrame0HydrationCandidate,
  reconcilePendingAttachmentsForSnapshot,
  removePendingAttachmentById,
  resetSnapshotCacheForTests,
  subscribeCrossTabCacheChanges,
  subtractConsumedDriveOps,
};

export type {
  PendingDriveOp,
  QueuedPendingAttachment,
  WorkspaceSyncMeta,
};

function isWorkspaceEntryDirty(
  entry: StoredIdbWorkspaceEntry,
  dirtyKeys?: ReadonlySet<string>,
): boolean {
  return Boolean(
    entry.hasUnsyncedChanges ||
      (entry.unsyncedCount ?? 0) > 0 ||
      entry.syncMeta?.pendingAttachmentCount > 0 ||
      dirtyKeys?.has(entry.cacheKey),
  );
}

async function evictCleanIdbWorkspaces(
  db: IDBDatabase,
  protectedKey: string,
  protectedDirty: boolean,
): Promise<string[]> {
  const evictedKeys: string[] = [];
  const totalCount = await idbCount(db, STORE_WORKSPACES);
  if (totalCount <= MAX_IDB_WORKSPACES) return evictedKeys;

  const dirtyKeys = new Set(
    readCachedWorkspacesIndex()
      .filter((i) => i.hasUnsyncedChanges)
      .map((i) => i.cacheKey),
  );
  if (protectedDirty) dirtyKeys.add(protectedKey);

  const allEntries = await idbGetAll<StoredIdbWorkspaceEntry>(db, STORE_WORKSPACES);
  if (allEntries.length <= MAX_IDB_WORKSPACES) return evictedKeys;

  const candidates = allEntries
    .filter((e) => e.cacheKey !== protectedKey)
    .sort((a, b) => {
      const aDirty = isWorkspaceEntryDirty(a, dirtyKeys);
      const bDirty = isWorkspaceEntryDirty(b, dirtyKeys);
      if (aDirty !== bDirty) return aDirty ? 1 : -1;
      return a.updatedAtMs - b.updatedAtMs;
    });

  const needed = allEntries.length - MAX_IDB_WORKSPACES;
  const allAtts = await idbGetAll<QueuedPendingAttachment>(db, STORE_PENDING_ATTACHMENTS);

  for (const victim of candidates.slice(0, needed)) {
    if (isWorkspaceEntryDirty(victim, dirtyKeys)) continue;
    await idbDelete(db, STORE_WORKSPACES, victim.cacheKey);
    evictedKeys.push(victim.cacheKey);
    for (const att of allAtts) {
      if (att.accountEmail === victim.accountEmail && att.workspaceId === victim.workspace.id) {
        await idbDelete(db, STORE_PENDING_ATTACHMENTS, att.queueId);
      }
    }
  }

  return evictedKeys;
}

function evictCleanMemoryWorkspaces(protectedKey: string): string[] {
  const evictedKeys: string[] = [];
  if (memoryWorkspaces.size <= MAX_IDB_WORKSPACES) return evictedKeys;

  const sortedMem = Array.from(memoryWorkspaces.values())
    .filter((e) => e.cacheKey !== protectedKey)
    .sort((a, b) => {
      const aDirty = isWorkspaceEntryDirty(a);
      const bDirty = isWorkspaceEntryDirty(b);
      if (aDirty !== bDirty) return aDirty ? 1 : -1;
      return a.updatedAtMs - b.updatedAtMs;
    });

  const needed = memoryWorkspaces.size - MAX_IDB_WORKSPACES;
  for (const victim of sortedMem.slice(0, needed)) {
    if (isWorkspaceEntryDirty(victim)) continue;
    memoryWorkspaces.delete(victim.cacheKey);
    evictedKeys.push(victim.cacheKey);
  }
  return evictedKeys;
}

async function writeL2WorkspaceEntry(
  idbEntry: StoredIdbWorkspaceEntry,
): Promise<{ wroteL2: boolean; evictedKeys: string[] }> {
  const { cacheKey } = idbEntry;
  const hasUnsynced = Boolean(idbEntry.hasUnsyncedChanges);

  if (!hasRealIndexedDb()) {
    memoryWorkspaces.delete(cacheKey);
    memoryWorkspaces.set(cacheKey, idbEntry);
    return { wroteL2: true, evictedKeys: evictCleanMemoryWorkspaces(cacheKey) };
  }

  let wroteL2 = false;
  let evictedKeys: string[] = [];
  try {
    const res = await withCacheIdb(async (db) => {
      await idbPut(db, STORE_WORKSPACES, idbEntry);
      evictedKeys = await evictCleanIdbWorkspaces(db, cacheKey, hasUnsynced);
      return true;
    });
    wroteL2 = Boolean(res);
  } catch {
    wroteL2 = false;
  }

  if (!wroteL2) {
    memoryWorkspaces.delete(cacheKey);
    memoryWorkspaces.set(cacheKey, idbEntry);
  }
  return { wroteL2, evictedKeys };
}

function writeL1SnapshotAndPointer(params: {
  ls: Storage;
  bundle: CachedWorkspaceBundle;
  isClean: boolean;
  wroteL2: boolean;
  hasUnsynced: boolean;
  unsyncedCount: number;
  isTemporaryRedirect: boolean;
  maxChars: number;
}): boolean {
  const { ls, bundle } = params;
  let wroteL1 = false;

  const l1Payload: L1SerializedPayload = {
    version: 1,
    accountEmail: bundle.accountEmail,
    workspace: bundle.workspace,
    clean: params.isClean,
    snapshot: bundle.localSnapshot,
    ...(params.isClean ? {} : { baseSnapshot: bundle.baseSnapshot }),
    syncMeta: bundle.syncMeta,
    lastSyncedAt: bundle.lastSyncedAt,
    activeTab: bundle.activeTab,
    temporaryRedirectOnly: params.isTemporaryRedirect,
    revision: bundle.revision,
  };

  try {
    const serialized = JSON.stringify(l1Payload);
    if (serialized.length <= params.maxChars) {
      ls.setItem(L1_SNAPSHOT_STORAGE_KEY, serialized);
      wroteL1 = true;
    } else {
      ls.removeItem(L1_SNAPSHOT_STORAGE_KEY);
    }
  } catch {
    try {
      ls.removeItem(L1_SNAPSHOT_STORAGE_KEY);
    } catch {
      // ignore
    }
    wroteL1 = false;
  }

  const pointer: ActiveBootPointer = {
    version: 1,
    accountEmail: bundle.accountEmail,
    workspace: bundle.workspace,
    lastSyncedAt: bundle.lastSyncedAt,
    activeTab: bundle.activeTab,
    hasIdbSnapshot: params.wroteL2,
    hasUnsyncedChanges: params.hasUnsynced,
    unsyncedCount: params.unsyncedCount,
    temporaryRedirectOnly: params.isTemporaryRedirect,
    revision: bundle.revision,
  };

  try {
    ls.setItem(ACTIVE_BOOT_STORAGE_KEY, JSON.stringify(pointer));
  } catch {
    try {
      ls.removeItem(L1_SNAPSHOT_STORAGE_KEY);
      wroteL1 = false;
      ls.setItem(ACTIVE_BOOT_STORAGE_KEY, JSON.stringify(pointer));
    } catch {
      // ignore
    }
  }

  return wroteL1;
}

export async function saveWorkspaceCacheBundle(
  bundle: CachedWorkspaceBundle,
  options?: {
    isClean: boolean;
    hasUnsyncedChanges: boolean;
    unsyncedCount?: number;
    staySignedIn: boolean;
    forcePersistForRedirect?: boolean;
    temporaryRedirectOnly?: boolean;
    setAsActiveBoot?: boolean;
    maxL1Chars?: number;
  },
): Promise<{ wroteL1: boolean; wroteL2: boolean }> {
  const allowPersist = Boolean(options?.staySignedIn || options?.forcePersistForRedirect);
  if (!allowPersist || bundle.workspace.mode !== 'google') {
    return { wroteL1: false, wroteL2: false };
  }

  const accountEmail = normalizeCacheAccountEmail(bundle.accountEmail);
  if (!accountEmail) return { wroteL1: false, wroteL2: false };

  const assignedRevision = bundle.revision || nextCacheRevision();
  const cacheKey = makeWorkspaceCacheKey(accountEmail, bundle.workspace.id);
  const isTemporaryRedirect = Boolean(options?.temporaryRedirectOnly && !options?.staySignedIn);
  const unsyncedCount =
    typeof options?.unsyncedCount === 'number'
      ? Math.max(0, options.unsyncedCount)
      : options?.hasUnsyncedChanges
        ? 1
        : 0;
  const hasUnsynced = Boolean(options?.hasUnsyncedChanges || unsyncedCount > 0);

  return enqueueCacheWrite(async () => {
    const prevRev = latestWrittenRevisionByKey.get(cacheKey) ?? 0;
    if (assignedRevision < prevRev) {
      return { wroteL1: false, wroteL2: false };
    }
    latestWrittenRevisionByKey.set(cacheKey, assignedRevision);

    const normalizedBundle: CachedWorkspaceBundle = {
      ...bundle,
      version: 1,
      accountEmail,
      syncMeta: cloneSyncMeta(bundle.syncMeta),
      temporaryRedirectOnly: isTemporaryRedirect,
      revision: assignedRevision,
    };

    const updatedAtMs = Date.now();
    const idbEntry: StoredIdbWorkspaceEntry = {
      ...normalizedBundle,
      baseSnapshot: cloneSnapshot(normalizedBundle.baseSnapshot),
      localSnapshot: cloneSnapshot(normalizedBundle.localSnapshot),
      cacheKey,
      updatedAtMs,
      hasUnsyncedChanges: hasUnsynced,
      unsyncedCount,
    };

    const { wroteL2, evictedKeys } = await writeL2WorkspaceEntry(idbEntry);
    const setAsActive = options?.setAsActiveBoot !== false;
    const maxChars = options?.maxL1Chars ?? MAX_L1_SNAPSHOT_CHARS;
    const ls = safeLocalStorage();
    const wroteL1 =
      ls && setAsActive
        ? writeL1SnapshotAndPointer({
            ls,
            bundle: normalizedBundle,
            isClean: Boolean(options?.isClean),
            wroteL2,
            hasUnsynced,
            unsyncedCount,
            isTemporaryRedirect,
            maxChars,
          })
        : false;

    if (ls && (wroteL2 || wroteL1)) {
      upsertCachedWorkspaceIndexItem(
        {
          version: 1,
          cacheKey,
          accountEmail,
          workspace: normalizedBundle.workspace,
          lastSyncedAt: normalizedBundle.lastSyncedAt,
          activeTab: normalizedBundle.activeTab,
          hasIdbSnapshot: wroteL2,
          hasUnsyncedChanges: hasUnsynced,
          unsyncedCount,
          temporaryRedirectOnly: isTemporaryRedirect,
          revision: normalizedBundle.revision,
          updatedAtMs,
        },
        evictedKeys,
      );
    }

    broadcastCacheEvent({
      kind: 'updated',
      accountEmail,
      workspaceId: normalizedBundle.workspace.id,
      revision: normalizedBundle.revision,
    });

    return { wroteL1, wroteL2 };
  });
}

function materializeLoadedBundle(chosen: CachedWorkspaceBundle): CachedWorkspaceBundle {
  return {
    version: 1,
    accountEmail: chosen.accountEmail,
    workspace: chosen.workspace,
    baseSnapshot: normalizeCachedSnapshot(chosen.baseSnapshot),
    localSnapshot: normalizeCachedSnapshot(chosen.localSnapshot),
    syncMeta: cloneSyncMeta(chosen.syncMeta),
    lastSyncedAt: chosen.lastSyncedAt,
    activeTab: chosen.activeTab,
    temporaryRedirectOnly: chosen.temporaryRedirectOnly,
    revision: chosen.revision,
  };
}

export async function loadWorkspaceCacheBundle(
  accountEmail: string | null | undefined,
  workspaceId: string,
): Promise<CachedWorkspaceBundle | null> {
  await flushPendingCacheWrites();
  const normEmail = normalizeCacheAccountEmail(accountEmail);
  const cleanId = workspaceId.trim();
  if (!normEmail || !cleanId) return null;

  const l1 = readL1CachedBundle();
  const cacheKey = makeWorkspaceCacheKey(normEmail, cleanId);

  let l2: StoredIdbWorkspaceEntry | undefined;
  if (hasRealIndexedDb()) {
    try {
      const res = await withCacheIdb((db) =>
        idbGet<StoredIdbWorkspaceEntry>(db, STORE_WORKSPACES, cacheKey),
      );
      l2 = res ?? undefined;
    } catch {
      l2 = undefined;
    }
  }
  if (!l2) {
    l2 = memoryWorkspaces.get(cacheKey);
  }

  const validL1 =
    l1 && l1.accountEmail === normEmail && l1.workspace.id === cleanId ? l1 : null;

  if (validL1 && l2) {
    return materializeLoadedBundle(validL1.revision >= l2.revision ? validL1 : l2);
  }

  const single = validL1 ?? l2;
  return single ? materializeLoadedBundle(single) : null;
}

function removeMatchingL1Slots(
  predicate: (accountEmail: string, workspaceId: string, temporaryOnly?: boolean) => boolean,
): void {
  const ls = safeLocalStorage();
  if (!ls) return;
  try {
    const pointer = parseActiveBootPointer(ls.getItem(ACTIVE_BOOT_STORAGE_KEY));
    if (pointer && predicate(pointer.accountEmail, pointer.workspace.id, pointer.temporaryRedirectOnly)) {
      ls.removeItem(ACTIVE_BOOT_STORAGE_KEY);
    }
    const l1 = parseL1Bundle(ls.getItem(L1_SNAPSHOT_STORAGE_KEY));
    if (l1 && predicate(l1.accountEmail, l1.workspace.id, l1.temporaryRedirectOnly)) {
      ls.removeItem(L1_SNAPSHOT_STORAGE_KEY);
    }
  } catch {
    // ignore
  }
}

export async function purgeWorkspaceCache(
  accountEmail: string | null | undefined,
  workspaceId: string,
): Promise<void> {
  const normEmail = normalizeCacheAccountEmail(accountEmail);
  const cleanId = workspaceId.trim();
  if (!cleanId) return;

  return enqueueCacheWrite(async () => {
    removeMatchingL1Slots((email, wsId) => wsId === cleanId && (!normEmail || email === normEmail));
    removeCachedWorkspaceIndexKeys(
      (item) => item.workspace.id === cleanId && (!normEmail || item.accountEmail === normEmail),
    );

    if (normEmail) {
      const cacheKey = makeWorkspaceCacheKey(normEmail, cleanId);
      memoryWorkspaces.delete(cacheKey);
      latestWrittenRevisionByKey.delete(cacheKey);
      if (hasRealIndexedDb()) {
        try {
          await withCacheIdb((db) => idbDelete(db, STORE_WORKSPACES, cacheKey));
        } catch {
          // ignore
        }
      }
    } else {
      for (const [key, entry] of memoryWorkspaces.entries()) {
        if (entry.workspace.id === cleanId) {
          memoryWorkspaces.delete(key);
          latestWrittenRevisionByKey.delete(key);
        }
      }
      if (hasRealIndexedDb()) {
        try {
          await withCacheIdb(async (db) => {
            const all = await idbGetAll<StoredIdbWorkspaceEntry>(db, STORE_WORKSPACES);
            for (const entry of all) {
              if (entry.workspace.id === cleanId) {
                await idbDelete(db, STORE_WORKSPACES, entry.cacheKey);
              }
            }
          });
        } catch {
          // ignore
        }
      }
    }

    await clearPendingAttachmentsInternal(normEmail, cleanId);
  });
}

export async function purgeTemporaryRedirectCaches(accountEmail?: string | null): Promise<void> {
  const normEmail = normalizeCacheAccountEmail(accountEmail);
  return enqueueCacheWrite(async () => {
    removeMatchingL1Slots(
      (email, _wsId, tempOnly) => Boolean(tempOnly) && (!normEmail || email === normEmail),
    );
    removeCachedWorkspaceIndexKeys(
      (item) =>
        Boolean(item.temporaryRedirectOnly) && (!normEmail || item.accountEmail === normEmail),
    );

    for (const [key, entry] of memoryWorkspaces.entries()) {
      if (entry.temporaryRedirectOnly && (!normEmail || entry.accountEmail === normEmail)) {
        memoryWorkspaces.delete(key);
        latestWrittenRevisionByKey.delete(key);
      }
    }

    if (!hasRealIndexedDb()) return;
    try {
      await withCacheIdb(async (db) => {
        const all = await idbGetAll<StoredIdbWorkspaceEntry>(db, STORE_WORKSPACES);
        for (const entry of all) {
          if (entry.temporaryRedirectOnly && (!normEmail || entry.accountEmail === normEmail)) {
            await idbDelete(db, STORE_WORKSPACES, entry.cacheKey);
          }
        }
      });
    } catch {
      // ignore
    }
  });
}

export async function purgeAllPersistedCaches(): Promise<void> {
  bumpCachePurgeEpoch();
  return enqueueCacheWrite(async () => {
    bumpCachePurgeEpoch();
    writeCachedWorkspacesIndex([]);
    clearActiveBootCache();
    try {
      safeLocalStorage()?.removeItem('ordervault.recent.workspaces.v1');
    } catch {
      // ignore
    }
    memoryWorkspaces.clear();
    memoryPendingAttachments.clear();
    memoryThumbnails.clear();
    latestWrittenRevisionByKey.clear();

    if (hasRealIndexedDb()) {
      try {
        await withCacheIdb(async (db) => {
          await Promise.all([
            idbClear(db, STORE_WORKSPACES),
            idbClear(db, STORE_PENDING_ATTACHMENTS),
            idbClear(db, STORE_THUMBNAILS),
          ]);
        });
      } catch {
        // ignore
      }
    }

    broadcastCacheEvent({
      kind: 'cleared',
      accountEmail: '',
      revision: nextCacheRevision(),
    });
  });
}
