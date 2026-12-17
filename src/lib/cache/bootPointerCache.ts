import {
  ACTIVE_BOOT_STORAGE_KEY,
  CACHE_BROADCAST_CHANNEL,
  CACHED_WORKSPACES_INDEX_KEY,
  cloneSnapshot,
  cloneSyncMeta,
  instanceTabId,
  L1_SNAPSHOT_STORAGE_KEY,
  MAX_IDB_WORKSPACES,
  normalizeCacheAccountEmail,
  normalizeCachedSnapshot,
  safeLocalStorage,
  type ActiveBootPointer,
  type CachedWorkspaceBundle,
  type CachedWorkspaceIndexItem,
  type Frame0HydrationResult,
  type L1SerializedPayload,
} from './cacheEngine';

interface CrossTabCacheEvent {
  senderTabId: string;
  kind: 'updated' | 'cleared';
  accountEmail: string;
  workspaceId?: string;
  revision: number;
}

export function broadcastCacheEvent(event: Omit<CrossTabCacheEvent, 'senderTabId'>): void {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const bc = new BroadcastChannel(CACHE_BROADCAST_CHANNEL);
      bc.postMessage({ ...event, senderTabId: instanceTabId } satisfies CrossTabCacheEvent);
      bc.close();
    }
  } catch {
    // Ignore unsupported BroadcastChannel environments
  }
}

export function parseActiveBootPointer(raw: string | null): ActiveBootPointer | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ActiveBootPointer>;
    if (
      parsed?.version === 1 &&
      typeof parsed.accountEmail === 'string' &&
      parsed.accountEmail &&
      parsed.workspace &&
      typeof parsed.workspace.id === 'string' &&
      parsed.workspace.id
    ) {
      return {
        version: 1,
        accountEmail: normalizeCacheAccountEmail(parsed.accountEmail),
        workspace: parsed.workspace,
        lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : '',
        activeTab: parsed.activeTab,
        hasIdbSnapshot: Boolean(parsed.hasIdbSnapshot),
        hasUnsyncedChanges: Boolean(parsed.hasUnsyncedChanges),
        unsyncedCount: typeof parsed.unsyncedCount === 'number' ? parsed.unsyncedCount : undefined,
        temporaryRedirectOnly: Boolean(parsed.temporaryRedirectOnly),
        revision: typeof parsed.revision === 'number' ? parsed.revision : 0,
      };
    }
  } catch {
    // ignore corrupted storage
  }
  return null;
}

export function parseL1Bundle(raw: string | null): CachedWorkspaceBundle | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<L1SerializedPayload>;
    if (
      parsed?.version !== 1 ||
      typeof parsed.accountEmail !== 'string' ||
      !parsed.accountEmail ||
      !parsed.workspace?.id ||
      !parsed.snapshot?.meta
    ) {
      return null;
    }
    const localSnapshot = normalizeCachedSnapshot(parsed.snapshot);
    const baseSnapshot =
      parsed.clean || !parsed.baseSnapshot
        ? cloneSnapshot(localSnapshot)
        : normalizeCachedSnapshot(parsed.baseSnapshot);
    return {
      version: 1,
      accountEmail: normalizeCacheAccountEmail(parsed.accountEmail),
      workspace: parsed.workspace,
      baseSnapshot,
      localSnapshot,
      syncMeta: cloneSyncMeta(parsed.syncMeta),
      lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : '',
      activeTab: parsed.activeTab,
      temporaryRedirectOnly: Boolean(parsed.temporaryRedirectOnly),
      revision: typeof parsed.revision === 'number' ? parsed.revision : 0,
    };
  } catch {
    return null;
  }
}

export function readCachedWorkspacesIndex(): CachedWorkspaceIndexItem[] {
  const ls = safeLocalStorage();
  if (!ls) return [];
  try {
    const raw = ls.getItem(CACHED_WORKSPACES_INDEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const items: CachedWorkspaceIndexItem[] = [];
    for (const entry of parsed) {
      if (
        entry?.version === 1 &&
        typeof entry.cacheKey === 'string' &&
        typeof entry.accountEmail === 'string' &&
        entry.workspace?.id
      ) {
        items.push({
          version: 1,
          cacheKey: entry.cacheKey,
          accountEmail: normalizeCacheAccountEmail(entry.accountEmail),
          workspace: entry.workspace,
          lastSyncedAt: typeof entry.lastSyncedAt === 'string' ? entry.lastSyncedAt : '',
          activeTab: entry.activeTab,
          hasIdbSnapshot: Boolean(entry.hasIdbSnapshot),
          hasUnsyncedChanges: Boolean(entry.hasUnsyncedChanges),
          unsyncedCount: typeof entry.unsyncedCount === 'number' ? entry.unsyncedCount : 0,
          temporaryRedirectOnly: Boolean(entry.temporaryRedirectOnly),
          revision: typeof entry.revision === 'number' ? entry.revision : 0,
          updatedAtMs: typeof entry.updatedAtMs === 'number' ? entry.updatedAtMs : 0,
        });
      }
    }
    return items;
  } catch {
    return [];
  }
}

export function writeCachedWorkspacesIndex(items: CachedWorkspaceIndexItem[]): void {
  const ls = safeLocalStorage();
  if (!ls) return;
  try {
    if (items.length === 0) {
      ls.removeItem(CACHED_WORKSPACES_INDEX_KEY);
    } else {
      ls.setItem(CACHED_WORKSPACES_INDEX_KEY, JSON.stringify(items));
    }
  } catch {
    // Best-effort lightweight summary index
  }
}

export function upsertCachedWorkspaceIndexItem(
  item: CachedWorkspaceIndexItem,
  evictedKeys: string[],
): void {
  const evictedSet = new Set(evictedKeys);
  const existing = readCachedWorkspacesIndex().filter(
    (e) => e.cacheKey !== item.cacheKey && !evictedSet.has(e.cacheKey),
  );
  existing.push(item);
  existing.sort((a, b) => {
    if (a.hasUnsyncedChanges !== b.hasUnsyncedChanges) {
      return a.hasUnsyncedChanges ? -1 : 1;
    }
    return b.updatedAtMs - a.updatedAtMs;
  });
  writeCachedWorkspacesIndex(existing.slice(0, MAX_IDB_WORKSPACES + 4));
}

export function removeCachedWorkspaceIndexKeys(
  predicate: (item: CachedWorkspaceIndexItem) => boolean,
): void {
  const current = readCachedWorkspacesIndex();
  if (current.length === 0) return;
  const remaining = current.filter((item) => !predicate(item));
  if (remaining.length !== current.length) {
    writeCachedWorkspacesIndex(remaining);
  }
}

function handleStorageCrossTabEvent(
  e: StorageEvent,
  deliverOnce: (event: CrossTabCacheEvent) => void,
): void {
  if (e.key !== ACTIVE_BOOT_STORAGE_KEY) return;
  if (!e.newValue) {
    if (readCachedWorkspacesIndex().length === 0) {
      deliverOnce({
        senderTabId: 'storage',
        kind: 'cleared',
        accountEmail: '',
        revision: Date.now(),
      });
    }
    return;
  }
  const parsed = parseActiveBootPointer(e.newValue);
  if (parsed) {
    deliverOnce({
      senderTabId: 'storage',
      kind: 'updated',
      accountEmail: parsed.accountEmail,
      workspaceId: parsed.workspace.id,
      revision: parsed.revision,
    });
  }
}

export function subscribeCrossTabCacheChanges(
  onEvent: (event: CrossTabCacheEvent) => void,
): () => void {
  const cleanups: Array<() => void> = [];
  const recentDeliveredKeys: string[] = [];

  const deliverOnce = (event: CrossTabCacheEvent) => {
    const dedupKey = `${event.kind}::${event.accountEmail}::${event.workspaceId ?? ''}::${event.revision}`;
    if (recentDeliveredKeys.includes(dedupKey)) return;
    recentDeliveredKeys.push(dedupKey);
    if (recentDeliveredKeys.length > 32) recentDeliveredKeys.shift();
    onEvent(event);
  };

  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const bc = new BroadcastChannel(CACHE_BROADCAST_CHANNEL);
      bc.onmessage = (msg: MessageEvent<CrossTabCacheEvent>) => {
        if (!msg?.data || msg.data.senderTabId === instanceTabId) return;
        deliverOnce(msg.data);
      };
      cleanups.push(() => {
        try {
          bc.close();
        } catch {
          // ignore
        }
      });
    }
  } catch {
    // ignore
  }

  try {
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      const onStorage = (e: StorageEvent) => handleStorageCrossTabEvent(e, deliverOnce);
      window.addEventListener('storage', onStorage);
      cleanups.push(() => window.removeEventListener('storage', onStorage));
    }
  } catch {
    // ignore
  }

  return () => {
    for (const fn of cleanups) fn();
  };
}

export function getTotalCachedUnsyncedCountForAccount(
  accountEmail: string | null | undefined,
  liveOverlay?: { workspaceId?: string | null; unsyncedCount: number },
): number {
  const normEmail = normalizeCacheAccountEmail(accountEmail);
  const liveWsId = liveOverlay?.workspaceId?.trim() || '';
  let total = Math.max(0, liveOverlay?.unsyncedCount ?? 0);
  if (!normEmail) return total;

  for (const item of readCachedWorkspacesIndex()) {
    if (item.accountEmail !== normEmail) continue;
    if (liveWsId && item.workspace.id === liveWsId) continue;
    const itemCount =
      typeof item.unsyncedCount === 'number' && item.unsyncedCount > 0
        ? item.unsyncedCount
        : item.hasUnsyncedChanges
          ? 1
          : 0;
    total += itemCount;
  }
  return total;
}

export function readActiveBootPointer(): ActiveBootPointer | null {
  const ls = safeLocalStorage();
  if (!ls) return null;
  try {
    return parseActiveBootPointer(ls.getItem(ACTIVE_BOOT_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function readL1CachedBundle(): CachedWorkspaceBundle | null {
  const ls = safeLocalStorage();
  if (!ls) return null;
  try {
    return parseL1Bundle(ls.getItem(L1_SNAPSHOT_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function readFrame0HydrationCandidate(options: {
  expectedAccountEmail?: string | null;
  targetSheetId?: string | null;
  staySignedIn: boolean;
  skipForAccountSwitch?: boolean;
}): Frame0HydrationResult | null {
  if (options.skipForAccountSwitch) return null;
  const expectedEmail = normalizeCacheAccountEmail(options.expectedAccountEmail);
  if (!expectedEmail) return null;

  const targetId = options.targetSheetId?.trim() || '';
  const l1 = readL1CachedBundle();
  if (
    l1 &&
    l1.accountEmail === expectedEmail &&
    (options.staySignedIn || l1.temporaryRedirectOnly) &&
    (!targetId || l1.workspace.id === targetId)
  ) {
    return { kind: 'full', bundle: l1 };
  }

  const pointer = readActiveBootPointer();
  if (
    pointer &&
    pointer.accountEmail === expectedEmail &&
    (options.staySignedIn || pointer.temporaryRedirectOnly) &&
    pointer.hasIdbSnapshot &&
    (!targetId || pointer.workspace.id === targetId)
  ) {
    return { kind: 'pointer_only', pointer };
  }

  if (targetId) {
    const indexMatch = readCachedWorkspacesIndex().find(
      (item) =>
        item.accountEmail === expectedEmail &&
        item.workspace.id === targetId &&
        (options.staySignedIn || item.temporaryRedirectOnly) &&
        item.hasIdbSnapshot,
    );
    if (indexMatch) {
      return { kind: 'pointer_only', pointer: indexMatch };
    }
  }

  return null;
}

export function clearActiveBootCache(): void {
  const ls = safeLocalStorage();
  if (!ls) return;
  try {
    ls.removeItem(ACTIVE_BOOT_STORAGE_KEY);
    ls.removeItem(L1_SNAPSHOT_STORAGE_KEY);
  } catch {
    // ignore
  }
}
