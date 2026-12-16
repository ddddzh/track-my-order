import {
  getActiveAccountEmailHint,
  getAuthEpoch,
  getCachedSession,
  isIosStandalonePwa,
  subscribeAuthEpoch,
} from './google/auth';
import {
  fetchDriveThumbnailBytesPassively,
  getDrivePreviewUrl,
} from './google/driveClient';
import {
  getCachedProductThumbnail,
  normalizeCacheAccountEmail,
  putCachedProductThumbnail,
} from './snapshotCache';

const MAX_DRIVE_BLOB_CACHE_ENTRIES = 64;
const MAX_CONCURRENT_DRIVE_MEDIA_FETCHES = 3;

const driveAttachmentBlobCache = new Map<string, string>();
const inFlightDriveFetches = new Map<string, Promise<string | null>>();
const localMemoryPreviewCache = new Map<string, string>();
/** Session-scoped negative cache for collaborator 403/404 responses on Drive `alt=media` (`email::fileId`). */
const inaccessibleDriveMediaIds = new Set<string>();

/** Monotonic generation counters guarding in-flight fetches against post-clear cache bleed/leaks. */
let globalCacheEpoch = 0;
const perFileInvalidationEpoch = new Map<string, number>();

let activeDriveMediaFetches = 0;
const pendingDriveFetchQueue: Array<() => void> = [];

function makeAccountFileKey(accountEmail: string | null | undefined, driveFileId: string): string {
  return `${normalizeCacheAccountEmail(accountEmail) || '__anon__'}::${driveFileId}`;
}

function matchesFileKeySuffix(scopedKey: string, driveFileId: string): boolean {
  return scopedKey === driveFileId || scopedKey.endsWith(`::${driveFileId}`);
}

function safeRevokeObjectUrl(url: string | undefined): void {
  if (!url) return;
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }
}

function acquireDriveMediaSlot(): Promise<void> {
  if (activeDriveMediaFetches < MAX_CONCURRENT_DRIVE_MEDIA_FETCHES) {
    activeDriveMediaFetches += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    pendingDriveFetchQueue.push(() => {
      activeDriveMediaFetches += 1;
      resolve();
    });
  });
}

function releaseDriveMediaSlot(): void {
  activeDriveMediaFetches = Math.max(0, activeDriveMediaFetches - 1);
  const next = pendingDriveFetchQueue.shift();
  if (next) next();
}

function cacheDriveBlobUrl(scopedKey: string, blobUrl: string): void {
  const prev = driveAttachmentBlobCache.get(scopedKey);
  if (prev && prev !== blobUrl) {
    safeRevokeObjectUrl(prev);
  }
  driveAttachmentBlobCache.delete(scopedKey);
  driveAttachmentBlobCache.set(scopedKey, blobUrl);

  while (driveAttachmentBlobCache.size > MAX_DRIVE_BLOB_CACHE_ENTRIES) {
    const oldestKey = driveAttachmentBlobCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldestUrl = driveAttachmentBlobCache.get(oldestKey);
    driveAttachmentBlobCache.delete(oldestKey);
    safeRevokeObjectUrl(oldestUrl);
  }
}

export function getMediaAuthEpoch(): number {
  return getAuthEpoch();
}

export function subscribeMediaAuthEpoch(listener: (epoch: number) => void): () => void {
  return subscribeAuthEpoch((nextEpoch) => {
    inaccessibleDriveMediaIds.clear();
    listener(nextEpoch);
  });
}

/**
 * Validates that an external link from a shared Google Sheet uses strictly `https:` or `http:`,
 * neutralizing `javascript:` / `data:` XSS vectors.
 */
export function sanitizeExternalHttpUrl(raw?: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.href;
    }
    return '';
  } catch {
    return '';
  }
}

export function setLocalAttachmentPreviewUrl(driveFileId: string, objectUrl: string): void {
  if (!driveFileId || !objectUrl) return;
  const previous = localMemoryPreviewCache.get(driveFileId);
  if (previous && previous !== objectUrl) {
    safeRevokeObjectUrl(previous);
  }
  for (const key of Array.from(inaccessibleDriveMediaIds)) {
    if (matchesFileKeySuffix(key, driveFileId)) {
      inaccessibleDriveMediaIds.delete(key);
    }
  }
  localMemoryPreviewCache.set(driveFileId, objectUrl);
}

export function getLocalAttachmentPreviewUrl(driveFileId: string): string | null {
  return localMemoryPreviewCache.get(driveFileId) ?? null;
}

export function clearAttachmentPreviewCache(driveFileId: string): void {
  if (!driveFileId) return;
  perFileInvalidationEpoch.set(driveFileId, (perFileInvalidationEpoch.get(driveFileId) ?? 0) + 1);

  for (const key of Array.from(inFlightDriveFetches.keys())) {
    if (matchesFileKeySuffix(key, driveFileId)) {
      inFlightDriveFetches.delete(key);
    }
  }
  for (const key of Array.from(inaccessibleDriveMediaIds)) {
    if (matchesFileKeySuffix(key, driveFileId)) {
      inaccessibleDriveMediaIds.delete(key);
    }
  }

  const localUrl = localMemoryPreviewCache.get(driveFileId);
  if (localUrl) {
    localMemoryPreviewCache.delete(driveFileId);
    safeRevokeObjectUrl(localUrl);
  }

  for (const [key, driveUrl] of Array.from(driveAttachmentBlobCache.entries())) {
    if (matchesFileKeySuffix(key, driveFileId)) {
      driveAttachmentBlobCache.delete(key);
      safeRevokeObjectUrl(driveUrl);
    }
  }
}

/**
 * Clears session-scoped negative cache entries (e.g. after reconnecting Google auth or unlocking
 * shared files via Google Picker so newly accessible Drive media can be retried).
 */
export function clearNegativeAttachmentPreviewCache(): void {
  inaccessibleDriveMediaIds.clear();
}

/**
 * Revokes all cached `blob:` ObjectURLs and resets session negative caches (called on sign-out,
 * cross-tab sign-out, account switch, workspace switch/create/trash, and workspace close to
 * prevent memory leaks and cross-account bleed).
 */
export function clearAllAttachmentPreviewCaches(): void {
  globalCacheEpoch += 1;
  perFileInvalidationEpoch.clear();

  for (const url of localMemoryPreviewCache.values()) {
    safeRevokeObjectUrl(url);
  }
  localMemoryPreviewCache.clear();

  for (const url of driveAttachmentBlobCache.values()) {
    safeRevokeObjectUrl(url);
  }
  driveAttachmentBlobCache.clear();

  inFlightDriveFetches.clear();
  inaccessibleDriveMediaIds.clear();
}

export function getDriveThumbnailFallbackUrl(
  driveFileId: string,
  size: 'thumb' | 'full' = 'full',
): string {
  const width = size === 'thumb' ? 'w360' : 'w1600';
  return `https://drive.google.com/thumbnail?id=${encodeURIComponent(driveFileId)}&sz=${width}`;
}

export function getExternalAttachmentOpenUrl(
  driveFileId: string,
  webViewLink?: string,
  workspaceMode: 'google' | 'memory' = 'google',
): string {
  const safeLink = sanitizeExternalHttpUrl(webViewLink);
  if (safeLink) return safeLink;
  if (
    workspaceMode === 'google' &&
    driveFileId &&
    !driveFileId.startsWith('mem_') &&
    !driveFileId.startsWith('pending_blob:')
  ) {
    return getDrivePreviewUrl(driveFileId);
  }
  return localMemoryPreviewCache.get(driveFileId) ?? '';
}

function isFilePreviewEpochValid(
  driveFileId: string,
  expectedGlobalEpoch: number,
  expectedFileEpoch: number,
): boolean {
  return (
    globalCacheEpoch === expectedGlobalEpoch &&
    (perFileInvalidationEpoch.get(driveFileId) ?? 0) === expectedFileEpoch
  );
}

function getOrStartDriveMediaFetch(
  accountEmail: string | null,
  driveFileId: string,
  scopedKey: string,
): Promise<string | null> {
  const existing = inFlightDriveFetches.get(scopedKey);
  if (existing) return existing;

  const startGlobalEpoch = globalCacheEpoch;
  const startFileEpoch = perFileInvalidationEpoch.get(driveFileId) ?? 0;

  const basePromise: Promise<string | null> = (async () => {
    await acquireDriveMediaSlot();
    try {
      if (!isFilePreviewEpochValid(driveFileId, startGlobalEpoch, startFileEpoch)) {
        return null;
      }
      const fetched = await fetchDriveThumbnailBytesPassively(driveFileId);
      const validAfterFetch = isFilePreviewEpochValid(
        driveFileId,
        startGlobalEpoch,
        startFileEpoch,
      );
      if (
        fetched.buffer &&
        fetched.buffer.byteLength > 0 &&
        typeof URL !== 'undefined' &&
        typeof URL.createObjectURL === 'function'
      ) {
        const mime = fetched.mimeType || 'image/webp';
        const objectUrl = URL.createObjectURL(new Blob([fetched.buffer], { type: mime }));
        if (!validAfterFetch) {
          safeRevokeObjectUrl(objectUrl);
          return null;
        }
        if (accountEmail && fetched.buffer.byteLength <= 512 * 1024) {
          void putCachedProductThumbnail(accountEmail, driveFileId, fetched.buffer, mime);
        }
        cacheDriveBlobUrl(scopedKey, objectUrl);
        return objectUrl;
      }
      if (!validAfterFetch) return null;
      if (fetched.status === 403 || fetched.status === 404) {
        inaccessibleDriveMediaIds.add(scopedKey);
      }
      return null;
    } finally {
      releaseDriveMediaSlot();
    }
  })();

  const fetchPromise = basePromise.finally(() => {
    if (inFlightDriveFetches.get(scopedKey) === fetchPromise) {
      inFlightDriveFetches.delete(scopedKey);
    }
  });

  inFlightDriveFetches.set(scopedKey, fetchPromise);
  return fetchPromise;
}

/**
 * Resolves a fast inline `<img>` URL for an image attachment:
 * 1. Local memory cache (Demo/Memory mode or freshly uploaded preview)
 * 2. Account-scoped bounded LRU cached Drive `alt=media` Blob URL
 * 3. Persistent IndexedDB cache (0ms offline Return QR access)
 * 4. Epoch-guarded, deduplicated, single-pass Drive `alt=media` byte fetch (persisting <= 512KB
 *    directly without re-fetching `blob:` URLs) -> falls back to Drive thumbnail URL when allowed.
 */
export async function resolveInlineImagePreviewUrl(
  driveFileId: string,
  options?: {
    workspaceMode?: 'google' | 'memory';
    size?: 'thumb' | 'full';
  },
): Promise<string | null> {
  if (!driveFileId) return null;

  const localUrl = localMemoryPreviewCache.get(driveFileId);
  if (localUrl) return localUrl;

  if (
    options?.workspaceMode === 'memory' ||
    driveFileId.startsWith('mem_') ||
    driveFileId.startsWith('pending_blob:')
  ) {
    return null;
  }

  const accountEmail = getActiveAccountEmailHint();
  const scopedKey = makeAccountFileKey(accountEmail, driveFileId);

  const cached = driveAttachmentBlobCache.get(scopedKey);
  if (cached) {
    driveAttachmentBlobCache.delete(scopedKey);
    driveAttachmentBlobCache.set(scopedKey, cached);
    return cached;
  }

  if (inaccessibleDriveMediaIds.has(scopedKey)) {
    return !getCachedSession() && isIosStandalonePwa()
      ? null
      : getDriveThumbnailFallbackUrl(driveFileId, options?.size ?? 'full');
  }

  if (accountEmail && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    const startIdbGlobalEpoch = globalCacheEpoch;
    const startIdbFileEpoch = perFileInvalidationEpoch.get(driveFileId) ?? 0;
    const persisted = await getCachedProductThumbnail(accountEmail, driveFileId);
    if (!isFilePreviewEpochValid(driveFileId, startIdbGlobalEpoch, startIdbFileEpoch)) {
      return null;
    }
    const afterIdbCached = driveAttachmentBlobCache.get(scopedKey);
    if (afterIdbCached) {
      driveAttachmentBlobCache.delete(scopedKey);
      driveAttachmentBlobCache.set(scopedKey, afterIdbCached);
      return afterIdbCached;
    }
    if (persisted) {
      const persistedUrl = URL.createObjectURL(
        new Blob([persisted.buffer], { type: persisted.mimeType || 'image/webp' }),
      );
      cacheDriveBlobUrl(scopedKey, persistedUrl);
      return persistedUrl;
    }
  }

  const blobUrl = await getOrStartDriveMediaFetch(accountEmail, driveFileId, scopedKey);
  if (blobUrl) return blobUrl;

  if (!getCachedSession() && isIosStandalonePwa()) {
    return null;
  }

  return getDriveThumbnailFallbackUrl(driveFileId, options?.size ?? 'full');
}

/** Exposed strictly for automated tests to inspect bounded cache & negative cache state. */
export const __attachmentPreviewTesting = {
  MAX_DRIVE_BLOB_CACHE_ENTRIES,
  getDriveBlobCacheSize: () => driveAttachmentBlobCache.size,
  isNegativelyCached: (fileId: string) => {
    const key = makeAccountFileKey(getActiveAccountEmailHint(), fileId);
    if (inaccessibleDriveMediaIds.has(key)) return true;
    for (const entry of inaccessibleDriveMediaIds) {
      if (matchesFileKeySuffix(entry, fileId)) return true;
    }
    return false;
  },
};
