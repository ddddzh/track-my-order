import {
  getActiveAccountEmailHint,
  getAuthEpoch,
  subscribeAuthEpoch,
} from '../google/auth';
import { fetchDriveThumbnailBytesPassively } from '../google/driveClient';
import {
  getCachedProductThumbnail,
  normalizeCacheAccountEmail,
  putCachedProductThumbnail,
} from '../snapshotCache';

interface MediaCacheEpochToken {
  readonly globalEpoch: number;
  readonly fileEpoch: number;
}

type RemoteBlobFetchOutcome =
  | { outcome: 'hit'; url: string }
  | { outcome: 'invalidated' }
  | { outcome: 'miss' };

export function safeRevokeObjectUrl(url: string | undefined): void {
  if (!url) return;
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }
}

export function makeAccountScopedMediaKey(
  accountEmail: string | null | undefined,
  fileId: string,
): string {
  return `${normalizeCacheAccountEmail(accountEmail) || '__anon__'}::${fileId}`;
}

export function matchesScopedMediaFileId(scopedKey: string, fileId: string): boolean {
  return scopedKey === fileId || scopedKey.endsWith(`::${fileId}`);
}

class ConcurrencySemaphore {
  private active = 0;
  private readonly waitQueue: Array<() => void> = [];

  constructor(private readonly maxConcurrent: number) {}

  acquire(): Promise<void> {
    if (this.active < this.maxConcurrent) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.waitQueue.push(() => {
        this.active += 1;
        resolve();
      });
    });
  }

  release(): void {
    this.active = Math.max(0, this.active - 1);
    const next = this.waitQueue.shift();
    if (next) next();
  }
}

interface AccountScopedBlobCacheOptions {
  maxEntries: number;
  maxConcurrentFetches: number;
  /**
   * When true, inserting a key that already holds a live blob URL keeps the existing URL
   * (and revokes the duplicate candidate) so mounted elements retain a stable reference.
   * When false, overwrites the entry and revokes the previous blob URL.
   */
  keepExistingOnSet?: boolean;
}

class AccountScopedBlobCache {
  private readonly maxEntries: number;
  private readonly keepExistingOnSet: boolean;
  private readonly semaphore: ConcurrencySemaphore;
  private readonly blobCache = new Map<string, string>();
  private readonly mountedKeyRefCounts = new Map<string, number>();
  private readonly negativeKeys = new Set<string>();
  private readonly perFileInvalidationEpoch = new Map<string, number>();

  private globalEpoch = 0;
  private lastSeenAuthEpoch: number | null = null;

  constructor(options: AccountScopedBlobCacheOptions) {
    this.maxEntries = options.maxEntries;
    this.keepExistingOnSet = options.keepExistingOnSet ?? false;
    this.semaphore = new ConcurrencySemaphore(options.maxConcurrentFetches);
  }

  private readAuthEpochSafe(): number {
    return typeof getAuthEpoch === 'function' ? getAuthEpoch() : 0;
  }

  syncAuthEpoch(): void {
    const current = this.readAuthEpochSafe();
    if (this.lastSeenAuthEpoch === null) {
      this.lastSeenAuthEpoch = current;
      return;
    }
    if (current !== this.lastSeenAuthEpoch) {
      this.lastSeenAuthEpoch = current;
      this.negativeKeys.clear();
    }
  }

  getMediaAuthEpoch(): number {
    return this.readAuthEpochSafe();
  }

  subscribeMediaAuthEpoch(listener: (epoch: number) => void): () => void {
    if (typeof subscribeAuthEpoch !== 'function') {
      return () => {};
    }
    return subscribeAuthEpoch((nextEpoch) => {
      this.lastSeenAuthEpoch = nextEpoch;
      this.negativeKeys.clear();
      listener(nextEpoch);
    });
  }

  private evictUnmounted(protectedKey: string): void {
    if (this.blobCache.size <= this.maxEntries) return;
    for (const candidateKey of Array.from(this.blobCache.keys())) {
      if (this.blobCache.size <= this.maxEntries) break;
      if (candidateKey === protectedKey) continue;
      if ((this.mountedKeyRefCounts.get(candidateKey) ?? 0) > 0) continue;
      const oldUrl = this.blobCache.get(candidateKey);
      this.blobCache.delete(candidateKey);
      safeRevokeObjectUrl(oldUrl);
    }
  }

  getBlobUrl(scopedKey: string, touchLru = false): string | undefined {
    const existing = this.blobCache.get(scopedKey);
    if (existing && touchLru) {
      this.blobCache.delete(scopedKey);
      this.blobCache.set(scopedKey, existing);
    }
    return existing;
  }

  setBlobUrl(scopedKey: string, blobUrl: string): string {
    const existing = this.blobCache.get(scopedKey);
    if (existing && this.keepExistingOnSet) {
      if (existing !== blobUrl) {
        safeRevokeObjectUrl(blobUrl);
      }
      this.blobCache.delete(scopedKey);
      this.blobCache.set(scopedKey, existing);
      return existing;
    }

    if (existing && existing !== blobUrl) {
      safeRevokeObjectUrl(existing);
    }
    this.blobCache.delete(scopedKey);
    this.blobCache.set(scopedKey, blobUrl);
    this.evictUnmounted(scopedKey);
    return blobUrl;
  }

  retainKey(scopedKey: string): void {
    this.mountedKeyRefCounts.set(scopedKey, (this.mountedKeyRefCounts.get(scopedKey) ?? 0) + 1);
  }

  releaseKey(scopedKey: string): void {
    const next = (this.mountedKeyRefCounts.get(scopedKey) ?? 0) - 1;
    if (next <= 0) {
      this.mountedKeyRefCounts.delete(scopedKey);
    } else {
      this.mountedKeyRefCounts.set(scopedKey, next);
    }
  }

  captureEpoch(fileId: string): MediaCacheEpochToken {
    return {
      globalEpoch: this.globalEpoch,
      fileEpoch: this.perFileInvalidationEpoch.get(fileId) ?? 0,
    };
  }

  isEpochValid(fileId: string, token: MediaCacheEpochToken): boolean {
    return (
      this.globalEpoch === token.globalEpoch &&
      (this.perFileInvalidationEpoch.get(fileId) ?? 0) === token.fileEpoch
    );
  }

  isNegativelyCached(scopedKey: string): boolean {
    return this.negativeKeys.has(scopedKey);
  }

  hasNegativeEntryForFile(fileId: string): boolean {
    const activeEmail =
      typeof getActiveAccountEmailHint === 'function' ? getActiveAccountEmailHint() : null;
    const key = makeAccountScopedMediaKey(activeEmail, fileId);
    if (this.negativeKeys.has(key)) return true;
    for (const entry of this.negativeKeys) {
      if (matchesScopedMediaFileId(entry, fileId)) return true;
    }
    return false;
  }

  clearNegativeForFile(fileId: string): void {
    for (const key of Array.from(this.negativeKeys)) {
      if (matchesScopedMediaFileId(key, fileId)) {
        this.negativeKeys.delete(key);
      }
    }
  }

  clearAllNegative(): void {
    this.negativeKeys.clear();
  }

  invalidateFile(fileId: string): void {
    if (!fileId) return;
    this.perFileInvalidationEpoch.set(
      fileId,
      (this.perFileInvalidationEpoch.get(fileId) ?? 0) + 1,
    );
    this.clearNegativeForFile(fileId);

    for (const [key, url] of Array.from(this.blobCache.entries())) {
      if (matchesScopedMediaFileId(key, fileId)) {
        this.blobCache.delete(key);
        safeRevokeObjectUrl(url);
      }
    }
  }

  clearAll(): void {
    this.globalEpoch += 1;
    this.perFileInvalidationEpoch.clear();
    this.negativeKeys.clear();

    for (const url of this.blobCache.values()) {
      safeRevokeObjectUrl(url);
    }
    this.blobCache.clear();
  }

  getSize(): number {
    return this.blobCache.size;
  }

  async tryHydrateBlobFromIdb(params: {
    accountEmail: string | null;
    fileId: string;
    scopedKey: string;
    defaultMimeType: string;
    epochToken?: MediaCacheEpochToken;
  }): Promise<RemoteBlobFetchOutcome> {
    const { accountEmail, fileId, scopedKey, defaultMimeType } = params;
    if (
      !accountEmail ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      return { outcome: 'miss' };
    }
    const token = params.epochToken ?? this.captureEpoch(fileId);
    const persisted = await getCachedProductThumbnail(accountEmail, fileId);
    if (!this.isEpochValid(fileId, token)) {
      return { outcome: 'invalidated' };
    }
    const afterIdbCached = this.getBlobUrl(scopedKey, true);
    if (afterIdbCached) {
      return { outcome: 'hit', url: afterIdbCached };
    }
    if (!persisted) {
      return { outcome: 'miss' };
    }
    const objUrl = URL.createObjectURL(
      new Blob([persisted.buffer], { type: persisted.mimeType || defaultMimeType }),
    );
    return { outcome: 'hit', url: this.setBlobUrl(scopedKey, objUrl) };
  }

  async fetchAndCacheRemoteBlob(params: {
    accountEmail: string | null;
    fileId: string;
    scopedKey: string;
    defaultMimeType: string;
    maxPersistBytes?: number;
    epochToken?: MediaCacheEpochToken;
  }): Promise<RemoteBlobFetchOutcome> {
    const { accountEmail, fileId, scopedKey, defaultMimeType, maxPersistBytes } = params;
    const token = params.epochToken ?? this.captureEpoch(fileId);

    await this.semaphore.acquire();
    try {
      if (!this.isEpochValid(fileId, token)) {
        return { outcome: 'invalidated' };
      }
      const fetched = await fetchDriveThumbnailBytesPassively(fileId);
      const validAfterFetch = this.isEpochValid(fileId, token);

      if (
        fetched.buffer &&
        fetched.buffer.byteLength > 0 &&
        typeof URL !== 'undefined' &&
        typeof URL.createObjectURL === 'function'
      ) {
        const mime = fetched.mimeType || defaultMimeType;
        const objectUrl = URL.createObjectURL(new Blob([fetched.buffer], { type: mime }));
        if (!validAfterFetch) {
          safeRevokeObjectUrl(objectUrl);
          return { outcome: 'invalidated' };
        }
        if (
          accountEmail &&
          (maxPersistBytes === undefined || fetched.buffer.byteLength <= maxPersistBytes)
        ) {
          void putCachedProductThumbnail(accountEmail, fileId, fetched.buffer, mime);
        }
        return { outcome: 'hit', url: this.setBlobUrl(scopedKey, objectUrl) };
      }

      if (!validAfterFetch) {
        return { outcome: 'invalidated' };
      }
      if (!fetched.isInsufficientScope && (fetched.status === 403 || fetched.status === 404)) {
        this.negativeKeys.add(scopedKey);
      }
      return { outcome: 'miss' };
    } finally {
      this.semaphore.release();
    }
  }
}

export function createAccountScopedBlobCache(
  options: AccountScopedBlobCacheOptions,
): AccountScopedBlobCache {
  return new AccountScopedBlobCache(options);
}
