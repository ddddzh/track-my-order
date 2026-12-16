import type { DatabaseSnapshot } from '../../types/domain';
import {
  enqueueCacheWrite,
  flushPendingCacheWrites,
  getCachePurgeEpoch,
  hasRealIndexedDb,
  idbCount,
  idbDelete,
  idbDeleteOldestByIndex,
  idbGet,
  idbGetAll,
  idbPut,
  INDEX_UPDATED_AT,
  makeThumbnailCacheKey,
  MAX_PENDING_ATTACHMENT_BYTES,
  MAX_PENDING_ATTACHMENT_FILES,
  MAX_THUMBNAIL_ENTRIES,
  memoryPendingAttachments,
  memoryThumbnails,
  normalizeCacheAccountEmail,
  STORE_PENDING_ATTACHMENTS,
  STORE_THUMBNAILS,
  withCacheIdb,
  type CachedThumbnailRecord,
  type QueuedPendingAttachment,
} from './cacheEngine';

export async function clearPendingAttachmentsInternal(
  normEmail: string,
  cleanWs: string,
): Promise<void> {
  for (const [qId, item] of memoryPendingAttachments.entries()) {
    if (item.workspaceId === cleanWs && (!normEmail || item.accountEmail === normEmail)) {
      memoryPendingAttachments.delete(qId);
    }
  }
  if (!hasRealIndexedDb()) return;
  try {
    await withCacheIdb(async (db) => {
      const all = await idbGetAll<QueuedPendingAttachment>(db, STORE_PENDING_ATTACHMENTS);
      for (const item of all) {
        if (item.workspaceId === cleanWs && (!normEmail || item.accountEmail === normEmail)) {
          await idbDelete(db, STORE_PENDING_ATTACHMENTS, item.queueId);
        }
      }
    });
  } catch {
    // ignore
  }
}

async function listPendingAttachmentsRaw(
  normEmail: string,
  cleanWs: string,
): Promise<QueuedPendingAttachment[]> {
  if (!cleanWs) return [];

  const combined = new Map<string, QueuedPendingAttachment>();
  for (const item of memoryPendingAttachments.values()) {
    if (item.workspaceId === cleanWs && (!normEmail || item.accountEmail === normEmail)) {
      combined.set(item.queueId, item);
    }
  }

  if (hasRealIndexedDb()) {
    try {
      await withCacheIdb(async (db) => {
        const all = await idbGetAll<QueuedPendingAttachment>(db, STORE_PENDING_ATTACHMENTS);
        for (const item of all) {
          if (item.workspaceId === cleanWs && (!normEmail || item.accountEmail === normEmail)) {
            combined.set(item.queueId, item);
          }
        }
      });
    } catch {
      // ignore
    }
  }

  return Array.from(combined.values()).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

async function rollbackEnqueuedBatch(writtenIds: readonly string[]): Promise<void> {
  if (!hasRealIndexedDb() || writtenIds.length === 0) return;
  try {
    await withCacheIdb(async (db) => {
      for (const qId of writtenIds) {
        await idbDelete(db, STORE_PENDING_ATTACHMENTS, qId);
      }
    });
  } catch {
    // ignore
  }
}

export async function enqueuePendingAttachments(
  items: QueuedPendingAttachment[],
): Promise<{ queued: QueuedPendingAttachment[]; totalForWorkspace: number }> {
  if (items.length === 0) {
    return { queued: [], totalForWorkspace: 0 };
  }

  return enqueueCacheWrite(async () => {
    const normEmail = normalizeCacheAccountEmail(items[0].accountEmail);
    const workspaceId = items[0].workspaceId.trim();
    const existing = await listPendingAttachmentsRaw(normEmail, workspaceId);

    const existingBytes = existing.reduce((sum, e) => sum + e.buffer.byteLength, 0);
    const incomingBytes = items.reduce((sum, e) => sum + e.buffer.byteLength, 0);

    if (existing.length + items.length > MAX_PENDING_ATTACHMENT_FILES) {
      throw new Error(
        `PENDING_ATTACHMENTS_LIMIT: Too many queued offline attachments (max ${MAX_PENDING_ATTACHMENT_FILES}). Please sync first.`,
      );
    }
    if (existingBytes + incomingBytes > MAX_PENDING_ATTACHMENT_BYTES) {
      throw new Error(
        'PENDING_ATTACHMENTS_QUOTA: Queued offline attachments exceed 25 MB limit. Please sync first.',
      );
    }

    const useIdb = hasRealIndexedDb();
    const writtenIds: string[] = [];

    try {
      for (const item of items) {
        const normalized: QueuedPendingAttachment = {
          ...item,
          accountEmail: normalizeCacheAccountEmail(item.accountEmail),
          workspaceId,
        };
        if (useIdb) {
          const ok = await withCacheIdb(async (db) => {
            await idbPut(db, STORE_PENDING_ATTACHMENTS, normalized);
            return true;
          });
          if (!ok) {
            throw new Error(
              'LOCAL_CACHE_WRITE_FAILED: Unable to persist attachment to local IndexedDB storage.',
            );
          }
        } else {
          memoryPendingAttachments.set(normalized.queueId, normalized);
        }
        writtenIds.push(normalized.queueId);
      }
    } catch (err) {
      await rollbackEnqueuedBatch(writtenIds);
      throw err instanceof Error
        ? err
        : new Error('LOCAL_CACHE_WRITE_FAILED: Unable to persist attachment locally.');
    }

    const after = await listPendingAttachmentsRaw(normEmail, workspaceId);
    return { queued: items, totalForWorkspace: after.length };
  });
}

export async function listPendingAttachments(
  accountEmail: string | null | undefined,
  workspaceId: string,
): Promise<QueuedPendingAttachment[]> {
  await flushPendingCacheWrites();
  return listPendingAttachmentsRaw(normalizeCacheAccountEmail(accountEmail), workspaceId.trim());
}

export async function removePendingAttachmentById(queueId: string): Promise<void> {
  return enqueueCacheWrite(async () => {
    memoryPendingAttachments.delete(queueId);
    if (!hasRealIndexedDb()) return;
    try {
      await withCacheIdb((db) => idbDelete(db, STORE_PENDING_ATTACHMENTS, queueId));
    } catch {
      // ignore
    }
  });
}

function shouldReparentQueuedEntry(
  entry: QueuedPendingAttachment,
  validShipmentIds: ReadonlySet<string>,
  validReturnIds: ReadonlySet<string>,
  validItemIds: ReadonlySet<string>,
): boolean {
  if (entry.targetType === 'shipment') return !validShipmentIds.has(entry.targetId);
  if (entry.targetType === 'return') return !validReturnIds.has(entry.targetId);
  if (entry.targetType === 'item') return !validItemIds.has(entry.targetId);
  return false;
}

async function persistReparentedQueuedEntry(updated: QueuedPendingAttachment): Promise<void> {
  let wrote = false;
  if (hasRealIndexedDb()) {
    try {
      const ok = await withCacheIdb(async (db) => {
        await idbPut(db, STORE_PENDING_ATTACHMENTS, updated);
        return true;
      });
      wrote = Boolean(ok);
    } catch {
      wrote = false;
    }
  }
  if (!wrote || memoryPendingAttachments.has(updated.queueId)) {
    memoryPendingAttachments.set(updated.queueId, updated);
  }
}

export async function reconcilePendingAttachmentsForSnapshot(
  accountEmail: string | null | undefined,
  workspaceId: string,
  snapshot: DatabaseSnapshot,
): Promise<number> {
  const normEmail = normalizeCacheAccountEmail(accountEmail);
  const cleanWs = workspaceId.trim();
  if (!cleanWs) return 0;

  return enqueueCacheWrite(async () => {
    const items = await listPendingAttachmentsRaw(normEmail, cleanWs);
    if (items.length === 0) return 0;

    const validOrderIds = new Set(snapshot.orders.map((o) => o.order_id));
    const validShipmentIds = new Set(snapshot.shipments.map((s) => s.shipment_id));
    const validReturnIds = new Set(snapshot.returns.map((r) => r.return_id));
    const validItemIds = new Set(snapshot.items.map((i) => i.item_id));
    let survivingCount = 0;

    for (const entry of items) {
      if (!validOrderIds.has(entry.orderId)) {
        memoryPendingAttachments.delete(entry.queueId);
        if (hasRealIndexedDb()) {
          try {
            await withCacheIdb((db) => idbDelete(db, STORE_PENDING_ATTACHMENTS, entry.queueId));
          } catch {
            // ignore
          }
        }
        continue;
      }

      if (shouldReparentQueuedEntry(entry, validShipmentIds, validReturnIds, validItemIds)) {
        await persistReparentedQueuedEntry({
          ...entry,
          targetType: 'order',
          targetId: entry.orderId,
        });
      }
      survivingCount += 1;
    }

    return survivingCount;
  });
}

export async function getCachedProductThumbnail(
  accountEmail: string | null | undefined,
  fileId: string,
): Promise<{ buffer: ArrayBuffer; mimeType: string } | null> {
  const normEmail = normalizeCacheAccountEmail(accountEmail);
  const cleanId = fileId.trim();
  if (!normEmail || !cleanId) return null;

  const key = makeThumbnailCacheKey(normEmail, cleanId);
  const mem = memoryThumbnails.get(key);
  if (mem) {
    memoryThumbnails.delete(key);
    memoryThumbnails.set(key, { ...mem, updatedAt: Date.now() });
    return { buffer: mem.buffer, mimeType: mem.mimeType };
  }

  if (!hasRealIndexedDb()) return null;

  try {
    const found = await withCacheIdb((db) =>
      idbGet<CachedThumbnailRecord>(db, STORE_THUMBNAILS, key),
    );
    if (!found?.buffer) return null;

    const now = Date.now();
    if (now - (found.updatedAt || 0) > 60_000) {
      const startPurgeEpoch = getCachePurgeEpoch();
      void enqueueCacheWrite(async () => {
        if (getCachePurgeEpoch() !== startPurgeEpoch) return;
        await withCacheIdb((db) => idbPut(db, STORE_THUMBNAILS, { ...found, updatedAt: now }));
      }).catch(() => {});
    }

    return { buffer: found.buffer, mimeType: found.mimeType || 'image/jpeg' };
  } catch {
    return null;
  }
}

export async function putCachedProductThumbnail(
  accountEmail: string | null | undefined,
  fileId: string,
  buffer: ArrayBuffer,
  mimeType: string,
): Promise<void> {
  const normEmail = normalizeCacheAccountEmail(accountEmail);
  const cleanId = fileId.trim();
  if (!normEmail || !cleanId || buffer.byteLength === 0 || buffer.byteLength > 512 * 1024) {
    return;
  }

  const startPurgeEpoch = getCachePurgeEpoch();
  const key = makeThumbnailCacheKey(normEmail, cleanId);
  const record: CachedThumbnailRecord = {
    cacheKey: key,
    accountEmail: normEmail,
    fileId: cleanId,
    buffer,
    mimeType: mimeType || 'image/jpeg',
    updatedAt: Date.now(),
  };

  return enqueueCacheWrite(async () => {
    if (getCachePurgeEpoch() !== startPurgeEpoch) return;

    if (hasRealIndexedDb()) {
      try {
        const wrote = await withCacheIdb(async (db) => {
          await idbPut(db, STORE_THUMBNAILS, record);
          const count = await idbCount(db, STORE_THUMBNAILS);
          if (count > MAX_THUMBNAIL_ENTRIES) {
            await idbDeleteOldestByIndex(
              db,
              STORE_THUMBNAILS,
              INDEX_UPDATED_AT,
              count - MAX_THUMBNAIL_ENTRIES,
              key,
            );
          }
          return true;
        });
        if (wrote) return;
      } catch {
        // fall through to bounded memory cache
      }
    }

    memoryThumbnails.delete(key);
    memoryThumbnails.set(key, record);
    while (memoryThumbnails.size > MAX_THUMBNAIL_ENTRIES) {
      const oldestKey = memoryThumbnails.keys().next().value;
      if (oldestKey === undefined) break;
      memoryThumbnails.delete(oldestKey);
    }
  });
}
