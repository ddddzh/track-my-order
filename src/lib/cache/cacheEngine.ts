import type {
  AttachmentCategory,
  AttachmentTargetType,
  DatabaseSnapshot,
  WorkspaceDescriptor,
} from '../../types/domain';
import { normalizeEntityRecord, SCHEMA_VERSION } from '../google/schema';

export type PendingDriveOp =
  | { kind: 'trash_order_folder'; orderId: string; folderId: string }
  | { kind: 'trash_attachment_file'; attachmentId: string; fileId: string }
  | { kind: 'rename_order_folder'; orderId: string; folderId: string }
  | { kind: 'rename_attachment_file'; attachmentId: string; fileId: string };

function getPendingDriveOpKey(op: PendingDriveOp): string {
  switch (op.kind) {
    case 'trash_order_folder':
    case 'rename_order_folder':
      return `${op.kind}:${op.orderId}:${op.folderId}`;
    case 'trash_attachment_file':
    case 'rename_attachment_file':
      return `${op.kind}:${op.attachmentId}:${op.fileId}`;
  }
}

export function subtractConsumedDriveOps(
  currentOps: readonly PendingDriveOp[],
  consumedOps: readonly PendingDriveOp[],
): PendingDriveOp[] {
  if (currentOps.length === 0 || consumedOps.length === 0) {
    return [...currentOps];
  }
  const counts = new Map<string, number>();
  for (const op of consumedOps) {
    const key = getPendingDriveOpKey(op);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const remaining: PendingDriveOp[] = [];
  for (const op of currentOps) {
    const key = getPendingDriveOpKey(op);
    const count = counts.get(key) ?? 0;
    if (count > 0) {
      counts.set(key, count - 1);
    } else {
      remaining.push(op);
    }
  }
  return remaining;
}

export interface WorkspaceSyncMeta {
  /** Maps locally split child item_id -> parent item_id in baseSnapshot */
  splitLineage: Record<string, string>;
  /** Deferred Drive side-effects executed only after merge confirms Sheets state */
  pendingDriveOps: PendingDriveOp[];
  /** Mirrored count of queued binary attachment uploads in IndexedDB */
  pendingAttachmentCount: number;
}

export interface CachedWorkspaceBundle {
  version: 1;
  accountEmail: string;
  workspace: WorkspaceDescriptor;
  baseSnapshot: DatabaseSnapshot;
  localSnapshot: DatabaseSnapshot;
  syncMeta: WorkspaceSyncMeta;
  lastSyncedAt: string;
  activeTab?: 'inbox' | 'orders' | 'refunds' | 'settings';
  temporaryRedirectOnly?: boolean;
  revision: number;
}

export interface ActiveBootPointer {
  version: 1;
  accountEmail: string;
  workspace: WorkspaceDescriptor;
  lastSyncedAt: string;
  activeTab?: 'inbox' | 'orders' | 'refunds' | 'settings';
  hasIdbSnapshot: boolean;
  hasUnsyncedChanges: boolean;
  unsyncedCount?: number;
  temporaryRedirectOnly?: boolean;
  revision: number;
}

export interface CachedWorkspaceIndexItem extends ActiveBootPointer {
  cacheKey: string;
  updatedAtMs: number;
}

export interface QueuedPendingAttachment {
  queueId: string;
  accountEmail: string;
  workspaceId: string;
  orderId: string;
  targetType: AttachmentTargetType;
  targetId: string;
  category: AttachmentCategory;
  notes?: string;
  dateStr?: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  buffer: ArrayBuffer;
  wasPrecompressed?: boolean;
  createdAt: string;
}

export interface CachedThumbnailRecord {
  cacheKey: string;
  accountEmail: string;
  fileId: string;
  buffer: ArrayBuffer;
  mimeType: string;
  updatedAt: number;
}

export interface L1SerializedPayload {
  version: 1;
  accountEmail: string;
  workspace: WorkspaceDescriptor;
  clean: boolean;
  snapshot: DatabaseSnapshot;
  baseSnapshot?: DatabaseSnapshot;
  syncMeta: WorkspaceSyncMeta;
  lastSyncedAt: string;
  activeTab?: 'inbox' | 'orders' | 'refunds' | 'settings';
  temporaryRedirectOnly?: boolean;
  revision: number;
}

export type Frame0HydrationResult =
  | { kind: 'full'; bundle: CachedWorkspaceBundle }
  | { kind: 'pointer_only'; pointer: ActiveBootPointer };

export interface StoredIdbWorkspaceEntry extends CachedWorkspaceBundle {
  cacheKey: string;
  updatedAtMs: number;
  hasUnsyncedChanges?: boolean;
  unsyncedCount?: number;
}

export const ACTIVE_BOOT_STORAGE_KEY = 'trackmyorder.active_boot.v1';
export const L1_SNAPSHOT_STORAGE_KEY = 'trackmyorder.l1_snapshot.v1';
export const CACHED_WORKSPACES_INDEX_KEY = 'trackmyorder.cached_workspaces_index.v1';
export const CACHE_BROADCAST_CHANNEL = 'trackmyorder.cache.v1';

/** Strict L1 cap (~1 MB UTF-16) leaving >3.5 MB in localStorage for OAuth state/tokens. */
export const MAX_L1_SNAPSHOT_CHARS = 512_000;
export const MAX_IDB_WORKSPACES = 8;
export const MAX_THUMBNAIL_ENTRIES = 200;
export const MAX_PENDING_ATTACHMENT_FILES = 30;
export const MAX_PENDING_ATTACHMENT_BYTES = 25 * 1024 * 1024;

const IDB_NAME = 'trackmyorder_cache_v1';
const IDB_VERSION = 2;
export const STORE_WORKSPACES = 'workspaces';
export const STORE_PENDING_ATTACHMENTS = 'pending_attachments';
export const STORE_THUMBNAILS = 'item_thumbnails';
const INDEX_UPDATED_AT_MS = 'updatedAtMs';
export const INDEX_UPDATED_AT = 'updatedAt';

export const memoryWorkspaces = new Map<string, StoredIdbWorkspaceEntry>();
export const memoryPendingAttachments = new Map<string, QueuedPendingAttachment>();
export const memoryThumbnails = new Map<string, CachedThumbnailRecord>();
export const latestWrittenRevisionByKey = new Map<string, number>();
export const instanceTabId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

let idbOpenPromise: Promise<IDBDatabase | null> | null = null;
let monotonicRevisionCounter = 0;
let cachePurgeEpoch = 0;
let writeQueueChain: Promise<unknown> = Promise.resolve();

export function createEmptySyncMeta(): WorkspaceSyncMeta {
  return {
    splitLineage: {},
    pendingDriveOps: [],
    pendingAttachmentCount: 0,
  };
}

export function normalizeCacheAccountEmail(email?: string | null): string {
  return (email ?? '').trim().toLowerCase();
}

export function makeWorkspaceCacheKey(accountEmail: string, workspaceId: string): string {
  return `${normalizeCacheAccountEmail(accountEmail)}::${workspaceId.trim()}`;
}

export function makeThumbnailCacheKey(accountEmail: string, fileId: string): string {
  return `${normalizeCacheAccountEmail(accountEmail)}::${fileId.trim()}`;
}

export function safeLocalStorage(): Storage | null {
  try {
    if (typeof localStorage !== 'undefined' && localStorage) {
      return localStorage;
    }
  } catch {
    // Node 22 without --localstorage-file or Safari private mode restriction
  }
  return null;
}

export function hasRealIndexedDb(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && Boolean(indexedDB);
  } catch {
    return false;
  }
}

export function cloneSnapshot(snapshot: DatabaseSnapshot): DatabaseSnapshot {
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(snapshot);
    } catch {
      // fall through to JSON clone
    }
  }
  return JSON.parse(JSON.stringify(snapshot)) as DatabaseSnapshot;
}

export function normalizeCachedSnapshot(snapshot: DatabaseSnapshot): DatabaseSnapshot {
  const cloned = cloneSnapshot(snapshot);
  const meta = {
    schema_version: cloned.meta?.schema_version || SCHEMA_VERSION,
    root_folder_id: cloned.meta?.root_folder_id ?? '',
    attachments_folder_id: cloned.meta?.attachments_folder_id ?? '',
    images_folder_id: cloned.meta?.images_folder_id ?? '',
    created_at: cloned.meta?.created_at ?? '',
    updated_at: cloned.meta?.updated_at ?? '',
  };

  const orders = (cloned.orders ?? []).map((o) => {
    const raw = o as unknown as Record<string, unknown>;
    delete raw.merchant_raw;
    delete raw.card_raw;
    return {
      ...o,
      merchant_id: o.merchant_id ?? '',
      payment_card_id: o.payment_card_id ?? '',
    };
  });

  const shipments = (cloned.shipments ?? []).map((s) => {
    const raw = s as unknown as Record<string, unknown>;
    delete raw.carrier_raw;
    return {
      ...s,
      carrier_id: s.carrier_id ?? '',
    };
  });

  const returns = (cloned.returns ?? []).map((r) => {
    const raw = r as unknown as Record<string, unknown>;
    delete raw.carrier_raw;
    return {
      ...r,
      carrier_id: r.carrier_id ?? '',
    };
  });

  const entities = (cloned.entities ?? []).map((e) => normalizeEntityRecord(e));

  return {
    meta,
    orders,
    items: cloned.items ?? [],
    shipments,
    returns,
    attachments: cloned.attachments ?? [],
    entities,
    ...(cloned.schemaMigrationStatus ? { schemaMigrationStatus: cloned.schemaMigrationStatus } : {}),
  };
}

export function cloneSyncMeta(meta?: Partial<WorkspaceSyncMeta> | null): WorkspaceSyncMeta {
  return {
    splitLineage: { ...(meta?.splitLineage ?? {}) },
    pendingDriveOps: (meta?.pendingDriveOps ?? []).map((op) => ({ ...op })),
    pendingAttachmentCount: Math.max(0, Number(meta?.pendingAttachmentCount ?? 0) || 0),
  };
}

export function enqueueCacheWrite<T>(task: () => Promise<T>): Promise<T> {
  const next = writeQueueChain.catch(() => undefined).then(task);
  writeQueueChain = next.catch(() => undefined);
  return next;
}

export async function flushPendingCacheWrites(): Promise<void> {
  await writeQueueChain.catch(() => undefined);
}

export function nextCacheRevision(): number {
  const now = Date.now();
  monotonicRevisionCounter = Math.max(now, monotonicRevisionCounter + 1);
  return monotonicRevisionCounter;
}

export function getCachePurgeEpoch(): number {
  return cachePurgeEpoch;
}

export function bumpCachePurgeEpoch(): void {
  cachePurgeEpoch += 1;
}

export function resetSnapshotCacheForTests(): void {
  memoryWorkspaces.clear();
  memoryPendingAttachments.clear();
  memoryThumbnails.clear();
  latestWrittenRevisionByKey.clear();
  idbOpenPromise = null;
  monotonicRevisionCounter = 0;
  cachePurgeEpoch = 0;
  writeQueueChain = Promise.resolve();
  const ls = safeLocalStorage();
  if (ls) {
    try {
      ls.removeItem(ACTIVE_BOOT_STORAGE_KEY);
      ls.removeItem(L1_SNAPSHOT_STORAGE_KEY);
      ls.removeItem(CACHED_WORKSPACES_INDEX_KEY);
    } catch {
      // ignore
    }
  }
}

function upgradeCacheIdbSchema(db: IDBDatabase, tx: IDBTransaction | null): void {
  const wsStore = db.objectStoreNames.contains(STORE_WORKSPACES)
    ? tx!.objectStore(STORE_WORKSPACES)
    : db.createObjectStore(STORE_WORKSPACES, { keyPath: 'cacheKey' });
  if (!wsStore.indexNames.contains(INDEX_UPDATED_AT_MS)) {
    wsStore.createIndex(INDEX_UPDATED_AT_MS, INDEX_UPDATED_AT_MS, { unique: false });
  }

  if (!db.objectStoreNames.contains(STORE_PENDING_ATTACHMENTS)) {
    db.createObjectStore(STORE_PENDING_ATTACHMENTS, { keyPath: 'queueId' });
  }

  const thumbStore = db.objectStoreNames.contains(STORE_THUMBNAILS)
    ? tx!.objectStore(STORE_THUMBNAILS)
    : db.createObjectStore(STORE_THUMBNAILS, { keyPath: 'cacheKey' });
  if (!thumbStore.indexNames.contains(INDEX_UPDATED_AT)) {
    thumbStore.createIndex(INDEX_UPDATED_AT, INDEX_UPDATED_AT, { unique: false });
  }
}

function openCacheIdb(forceReopen = false): Promise<IDBDatabase | null> {
  if (!hasRealIndexedDb()) return Promise.resolve(null);
  if (forceReopen) idbOpenPromise = null;
  if (idbOpenPromise) return idbOpenPromise;

  idbOpenPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => upgradeCacheIdbSchema(req.result, req.transaction);
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          try {
            db.close();
          } catch {
            // ignore
          }
          idbOpenPromise = null;
        };
        db.onclose = () => {
          idbOpenPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        idbOpenPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        idbOpenPromise = null;
        resolve(null);
      };
    } catch {
      idbOpenPromise = null;
      resolve(null);
    }
  });

  return idbOpenPromise;
}

function isIdbConnectionClosedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: string }).name ?? '';
  const msg = (err as { message?: string }).message ?? '';
  return name === 'InvalidStateError' || /database connection is closing/i.test(msg);
}

export async function withCacheIdb<T>(fn: (db: IDBDatabase) => Promise<T>): Promise<T | null> {
  const db = await openCacheIdb(false);
  if (!db) return null;
  try {
    return await fn(db);
  } catch (err) {
    if (isIdbConnectionClosedError(err)) {
      const reopened = await openCacheIdb(true);
      if (!reopened) return null;
      return await fn(reopened);
    }
    throw err;
  }
}

function runIdbTx<T>(
  db: IDBDatabase,
  storeName: string,
  mode: IDBTransactionMode,
  op: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    try {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      const request = op(store);
      let hasResult = false;
      let capturedResult!: T;

      request.onsuccess = () => {
        capturedResult = request.result;
        hasResult = true;
        if (mode === 'readonly') resolve(capturedResult);
      };
      request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));

      if (mode !== 'readonly') {
        tx.oncomplete = () => resolve(hasResult ? capturedResult : (undefined as unknown as T));
        tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
        tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction error'));
      }
    } catch (err) {
      reject(err);
    }
  });
}

export async function idbCount(db: IDBDatabase, storeName: string): Promise<number> {
  return runIdbTx<number>(db, storeName, 'readonly', (s) => s.count());
}

export async function idbGetAll<T>(db: IDBDatabase, storeName: string): Promise<T[]> {
  return runIdbTx<T[]>(db, storeName, 'readonly', (s) => s.getAll());
}

export async function idbGet<T>(db: IDBDatabase, storeName: string, key: string): Promise<T | undefined> {
  return runIdbTx<T | undefined>(db, storeName, 'readonly', (s) => s.get(key));
}

export async function idbPut<T>(db: IDBDatabase, storeName: string, value: T): Promise<void> {
  await runIdbTx(db, storeName, 'readwrite', (s) => s.put(value));
}

export async function idbDelete(db: IDBDatabase, storeName: string, key: string): Promise<void> {
  await runIdbTx(db, storeName, 'readwrite', (s) => s.delete(key));
}

export async function idbClear(db: IDBDatabase, storeName: string): Promise<void> {
  await runIdbTx(db, storeName, 'readwrite', (s) => s.clear());
}

export function idbDeleteOldestByIndex(
  db: IDBDatabase,
  storeName: string,
  indexName: string,
  deleteCount: number,
  skipKey?: string,
): Promise<string[]> {
  if (deleteCount <= 0) return Promise.resolve([]);
  return new Promise<string[]>((resolve, reject) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const deletedKeys: string[] = [];

      if (!store.indexNames.contains(indexName)) {
        tx.oncomplete = () => resolve(deletedKeys);
        return;
      }

      const index = store.index(indexName);
      const cursorReq =
        typeof index.openKeyCursor === 'function' ? index.openKeyCursor() : index.openCursor();

      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (!cursor || deletedKeys.length >= deleteCount) return;
        const primaryKey = String(cursor.primaryKey);
        if (primaryKey !== skipKey) {
          store.delete(primaryKey);
          deletedKeys.push(primaryKey);
        }
        cursor.continue();
      };
      cursorReq.onerror = () => reject(cursorReq.error ?? new Error('Cursor failed'));
      tx.oncomplete = () => resolve(deletedKeys);
      tx.onabort = () => reject(tx.error ?? new Error('Cursor tx aborted'));
      tx.onerror = () => reject(tx.error ?? new Error('Cursor tx error'));
    } catch (err) {
      reject(err);
    }
  });
}
