import {
  createAccountScopedBlobCache,
  makeAccountScopedMediaKey,
} from './cache/driveMediaBlobCache';
import {
  getActiveAccountEmailHint,
  getCachedSession,
  isIosStandalonePwa,
} from './google/auth';

const MAX_MEMORY_THUMBNAIL_URLS = 128;
const MAX_CONCURRENT_THUMB_FETCHES = 3;

const thumbBlobCache = createAccountScopedBlobCache({
  maxEntries: MAX_MEMORY_THUMBNAIL_URLS,
  maxConcurrentFetches: MAX_CONCURRENT_THUMB_FETCHES,
  keepExistingOnSet: true,
});

const inFlightThumbLoads = new Map<string, Promise<string>>();

export function getMediaAuthEpoch(): number {
  return thumbBlobCache.getMediaAuthEpoch();
}

export function subscribeMediaAuthEpoch(listener: (epoch: number) => void): () => void {
  return thumbBlobCache.subscribeMediaAuthEpoch(listener);
}

export function makeThumbnailMemoryKey(fileId: string): string {
  return makeAccountScopedMediaKey(getActiveAccountEmailHint(), fileId);
}

export function retainThumbnailMemoryKey(key: string): void {
  thumbBlobCache.retainKey(key);
}

export function releaseThumbnailMemoryKey(key: string): void {
  thumbBlobCache.releaseKey(key);
}

export function getCachedThumbnailBlobUrl(memKey: string): string | undefined {
  return thumbBlobCache.getBlobUrl(memKey);
}

export function clearNegativeItemThumbnailCache(): void {
  thumbBlobCache.clearAllNegative();
}

export function clearItemThumbnailMemoryCache(): void {
  inFlightThumbLoads.clear();
  thumbBlobCache.clearAll();
}

export function resolveDriveThumbnailShared(fileId: string, memKey: string): Promise<string> {
  thumbBlobCache.syncAuthEpoch();

  const existingMem = thumbBlobCache.getBlobUrl(memKey, true);
  if (existingMem) {
    return Promise.resolve(existingMem);
  }

  const inFlight = inFlightThumbLoads.get(memKey);
  if (inFlight) return inFlight;

  const accountEmail = getActiveAccountEmailHint();
  const epochToken = thumbBlobCache.captureEpoch(fileId);

  const basePromise: Promise<string> = (async (): Promise<string> => {
    await Promise.resolve();
    const idbRes = await thumbBlobCache.tryHydrateBlobFromIdb({
      accountEmail,
      fileId,
      scopedKey: memKey,
      defaultMimeType: 'image/jpeg',
      epochToken,
    });
    if (idbRes.outcome === 'invalidated') return '';
    if (idbRes.outcome === 'hit') return idbRes.url;

    const hasValidSession = Boolean(getCachedSession());
    if (hasValidSession && !thumbBlobCache.isNegativelyCached(memKey)) {
      const remoteRes = await thumbBlobCache.fetchAndCacheRemoteBlob({
        accountEmail,
        fileId,
        scopedKey: memKey,
        defaultMimeType: 'image/jpeg',
        epochToken,
      });
      if (remoteRes.outcome === 'invalidated') return '';
      if (remoteRes.outcome === 'hit') return remoteRes.url;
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
