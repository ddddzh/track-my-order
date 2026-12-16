import {
  getActiveAccountEmailHint,
  getAuthEpoch,
  getCachedSession,
  isIosStandalonePwa,
  subscribeAuthEpoch,
} from './google/auth';
import { fetchDriveThumbnailBytesPassively } from './google/driveClient';
import {
  getCachedProductThumbnail,
  normalizeCacheAccountEmail,
  putCachedProductThumbnail,
} from './snapshotCache';

const MAX_MEMORY_THUMBNAIL_URLS = 128;
const MAX_CONCURRENT_THUMB_FETCHES = 3;

const driveBlobCache = new Map<string, string>();
const inFlightThumbLoads = new Map<string, Promise<string>>();
const mountedKeyRefCounts = new Map<string, number>();
const negativeThumbKeys = new Set<string>();

let thumbCacheEpoch = 0;
let lastSeenAuthEpoch = getAuthEpoch();
let activeThumbFetches = 0;
const thumbFetchWaitQueue: Array<() => void> = [];

export function getMediaAuthEpoch(): number {
  return getAuthEpoch();
}

export function subscribeMediaAuthEpoch(listener: (epoch: number) => void): () => void {
  return subscribeAuthEpoch((nextEpoch) => {
    negativeThumbKeys.clear();
    listener(nextEpoch);
  });
}

function acquireThumbFetchSlot(): Promise<void> {
  if (activeThumbFetches < MAX_CONCURRENT_THUMB_FETCHES) {
    activeThumbFetches += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    thumbFetchWaitQueue.push(() => {
      activeThumbFetches += 1;
      resolve();
    });
  });
}

function releaseThumbFetchSlot(): void {
  activeThumbFetches = Math.max(0, activeThumbFetches - 1);
  const next = thumbFetchWaitQueue.shift();
  if (next) next();
}

function safeRevokeUrl(url: string | undefined): void {
  if (!url) return;
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }
}

export function makeThumbnailMemoryKey(fileId: string): string {
  const accountEmail = getActiveAccountEmailHint();
  return `${normalizeCacheAccountEmail(accountEmail) || '__anon__'}::${fileId}`;
}

export function retainThumbnailMemoryKey(key: string): void {
  mountedKeyRefCounts.set(key, (mountedKeyRefCounts.get(key) ?? 0) + 1);
}

export function releaseThumbnailMemoryKey(key: string): void {
  const next = (mountedKeyRefCounts.get(key) ?? 0) - 1;
  if (next <= 0) {
    mountedKeyRefCounts.delete(key);
  } else {
    mountedKeyRefCounts.set(key, next);
  }
}

export function getCachedThumbnailBlobUrl(memKey: string): string | undefined {
  return driveBlobCache.get(memKey);
}

function evictUnmountedThumbnails(protectedKey: string): void {
  if (driveBlobCache.size <= MAX_MEMORY_THUMBNAIL_URLS) return;
  for (const candidateKey of Array.from(driveBlobCache.keys())) {
    if (driveBlobCache.size <= MAX_MEMORY_THUMBNAIL_URLS) break;
    if (candidateKey === protectedKey) continue;
    if ((mountedKeyRefCounts.get(candidateKey) ?? 0) > 0) continue;
    const oldUrl = driveBlobCache.get(candidateKey);
    driveBlobCache.delete(candidateKey);
    safeRevokeUrl(oldUrl);
  }
}

function cacheMemoryBlobUrl(key: string, blobUrl: string): string {
  const existing = driveBlobCache.get(key);
  if (existing) {
    if (existing !== blobUrl) {
      safeRevokeUrl(blobUrl);
    }
    driveBlobCache.delete(key);
    driveBlobCache.set(key, existing);
    return existing;
  }

  driveBlobCache.set(key, blobUrl);
  evictUnmountedThumbnails(key);
  return blobUrl;
}

export function clearNegativeItemThumbnailCache(): void {
  negativeThumbKeys.clear();
}

export function clearItemThumbnailMemoryCache(): void {
  thumbCacheEpoch += 1;
  inFlightThumbLoads.clear();
  negativeThumbKeys.clear();
  for (const url of driveBlobCache.values()) {
    safeRevokeUrl(url);
  }
  driveBlobCache.clear();
}

async function fetchAndCacheRemoteThumb(
  accountEmail: string | null,
  fileId: string,
  memKey: string,
  startEpoch: number,
): Promise<string | null> {
  await acquireThumbFetchSlot();
  try {
    if (thumbCacheEpoch !== startEpoch) return '';
    const fetched = await fetchDriveThumbnailBytesPassively(fileId);
    if (thumbCacheEpoch !== startEpoch) return '';
    if (
      fetched.buffer &&
      fetched.buffer.byteLength > 0 &&
      typeof URL !== 'undefined' &&
      typeof URL.createObjectURL === 'function'
    ) {
      if (accountEmail) {
        void putCachedProductThumbnail(accountEmail, fileId, fetched.buffer, fetched.mimeType);
      }
      const objUrl = URL.createObjectURL(
        new Blob([fetched.buffer], { type: fetched.mimeType || 'image/jpeg' }),
      );
      return cacheMemoryBlobUrl(memKey, objUrl);
    }
    if (fetched.status === 403 || fetched.status === 404) {
      negativeThumbKeys.add(memKey);
    }
    return null;
  } finally {
    releaseThumbFetchSlot();
  }
}

export function resolveDriveThumbnailShared(fileId: string, memKey: string): Promise<string> {
  const currentAuthEpoch = getAuthEpoch();
  if (currentAuthEpoch !== lastSeenAuthEpoch) {
    lastSeenAuthEpoch = currentAuthEpoch;
    negativeThumbKeys.clear();
  }

  const existingMem = driveBlobCache.get(memKey);
  if (existingMem) {
    driveBlobCache.delete(memKey);
    driveBlobCache.set(memKey, existingMem);
    return Promise.resolve(existingMem);
  }

  const inFlight = inFlightThumbLoads.get(memKey);
  if (inFlight) return inFlight;

  const accountEmail = getActiveAccountEmailHint();
  const startEpoch = thumbCacheEpoch;

  const basePromise: Promise<string> = (async (): Promise<string> => {
    await Promise.resolve();
    if (accountEmail) {
      const persisted = await getCachedProductThumbnail(accountEmail, fileId);
      if (thumbCacheEpoch !== startEpoch) return '';
      const afterIdbMem = driveBlobCache.get(memKey);
      if (afterIdbMem) return afterIdbMem;
      if (persisted && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const objUrl = URL.createObjectURL(
          new Blob([persisted.buffer], { type: persisted.mimeType || 'image/jpeg' }),
        );
        return cacheMemoryBlobUrl(memKey, objUrl);
      }
    }

    const hasValidSession = Boolean(getCachedSession());
    if (hasValidSession && !negativeThumbKeys.has(memKey)) {
      const remoteUrl = await fetchAndCacheRemoteThumb(accountEmail, fileId, memKey, startEpoch);
      if (remoteUrl !== null) return remoteUrl;
    }

    if (!hasValidSession && isIosStandalonePwa()) {
      return '';
    }

    return `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w320`;
  })();

  const promise = basePromise.finally(() => {
    if (inFlightThumbLoads.get(memKey) === promise) {
      inFlightThumbLoads.delete(memKey);
    }
  });

  inFlightThumbLoads.set(memKey, promise);
  return promise;
}
