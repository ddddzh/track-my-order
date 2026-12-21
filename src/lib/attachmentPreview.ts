import {
  createAccountScopedBlobCache,
  makeAccountScopedMediaKey,
  matchesScopedMediaFileId,
  safeRevokeObjectUrl,
} from './cache/driveMediaBlobCache';
import {
  getActiveAccountEmailHint,
  getCachedSession,
  isIosStandalonePwa,
} from './google/auth';
import { getDrivePreviewUrl } from './google/driveClient';

const MAX_DRIVE_BLOB_CACHE_ENTRIES = 64;
const MAX_LOCAL_MEMORY_PREVIEW_ENTRIES = 96;
const MAX_CONCURRENT_DRIVE_MEDIA_FETCHES = 3;
const MAX_PERSISTED_PREVIEW_BYTES = 512 * 1024;

const previewBlobCache = createAccountScopedBlobCache({
  maxEntries: MAX_DRIVE_BLOB_CACHE_ENTRIES,
  maxConcurrentFetches: MAX_CONCURRENT_DRIVE_MEDIA_FETCHES,
  keepExistingOnSet: true,
});

const inFlightPreviewResolutions = new Map<string, Promise<string | null>>();
const localMemoryPreviewCache = new Map<string, string>();

function makeLocalPreviewScopedKey(driveFileId: string): string {
  if (driveFileId.startsWith('pending_blob:') || driveFileId.startsWith('mem_')) {
    return driveFileId;
  }
  return makeAccountScopedMediaKey(getActiveAccountEmailHint(), driveFileId);
}

function evictExcessLocalMemoryPreviews(): void {
  if (localMemoryPreviewCache.size <= MAX_LOCAL_MEMORY_PREVIEW_ENTRIES) return;
  for (const [key, url] of Array.from(localMemoryPreviewCache.entries())) {
    if (localMemoryPreviewCache.size <= MAX_LOCAL_MEMORY_PREVIEW_ENTRIES) break;
    if (key.startsWith('pending_blob:')) continue;
    localMemoryPreviewCache.delete(key);
    safeRevokeObjectUrl(url);
  }
}

export function makeAttachmentPreviewKey(driveFileId: string): string {
  return makeAccountScopedMediaKey(getActiveAccountEmailHint(), driveFileId);
}

export function retainAttachmentPreviewKey(scopedKey: string): void {
  if (!scopedKey) return;
  previewBlobCache.retainKey(scopedKey);
}

export function releaseAttachmentPreviewKey(scopedKey: string): void {
  if (!scopedKey) return;
  previewBlobCache.releaseKey(scopedKey);
}

export function getMediaAuthEpoch(): number {
  return previewBlobCache.getMediaAuthEpoch();
}

export function subscribeMediaAuthEpoch(listener: (epoch: number) => void): () => void {
  return previewBlobCache.subscribeMediaAuthEpoch(listener);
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
  const localKey = makeLocalPreviewScopedKey(driveFileId);
  const previous = localMemoryPreviewCache.get(localKey);
  if (previous && previous !== objectUrl) {
    safeRevokeObjectUrl(previous);
  }
  previewBlobCache.clearNegativeForFile(driveFileId);
  localMemoryPreviewCache.delete(localKey);
  localMemoryPreviewCache.set(localKey, objectUrl);
  evictExcessLocalMemoryPreviews();
}

export function getLocalAttachmentPreviewUrl(driveFileId: string): string | null {
  if (!driveFileId) return null;
  const localKey = makeLocalPreviewScopedKey(driveFileId);
  const hit = localMemoryPreviewCache.get(localKey);
  if (!hit) return null;
  localMemoryPreviewCache.delete(localKey);
  localMemoryPreviewCache.set(localKey, hit);
  return hit;
}

export function clearAttachmentPreviewCache(driveFileId: string): void {
  if (!driveFileId) return;

  for (const key of Array.from(inFlightPreviewResolutions.keys())) {
    if (matchesScopedMediaFileId(key, driveFileId)) {
      inFlightPreviewResolutions.delete(key);
    }
  }

  for (const [key, localUrl] of Array.from(localMemoryPreviewCache.entries())) {
    if (key === driveFileId || matchesScopedMediaFileId(key, driveFileId)) {
      localMemoryPreviewCache.delete(key);
      safeRevokeObjectUrl(localUrl);
    }
  }

  previewBlobCache.invalidateFile(driveFileId);
}

/**
 * Clears session-scoped negative cache entries (e.g. after reconnecting Google auth or unlocking
 * shared files via Google Picker so newly accessible Drive media can be retried).
 */
export function clearNegativeAttachmentPreviewCache(): void {
  previewBlobCache.clearAllNegative();
}

/**
 * Revokes all cached `blob:` ObjectURLs and resets session negative caches (called on sign-out,
 * cross-tab sign-out, account switch, workspace switch/create/trash, and workspace close to
 * prevent memory leaks and cross-account bleed).
 */
export function clearAllAttachmentPreviewCaches(): void {
  for (const url of localMemoryPreviewCache.values()) {
    safeRevokeObjectUrl(url);
  }
  localMemoryPreviewCache.clear();
  inFlightPreviewResolutions.clear();
  previewBlobCache.clearAll();
}

function getDriveThumbnailFallbackUrl(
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
  return getLocalAttachmentPreviewUrl(driveFileId) ?? '';
}

function getOrStartPreviewBlobResolution(
  accountEmail: string | null,
  driveFileId: string,
  scopedKey: string,
): Promise<string | null> {
  const existing = inFlightPreviewResolutions.get(scopedKey);
  if (existing) return existing;

  const epochToken = previewBlobCache.captureEpoch(driveFileId);
  const basePromise: Promise<string | null> = (async () => {
    const idbRes = await previewBlobCache.tryHydrateBlobFromIdb({
      accountEmail,
      fileId: driveFileId,
      scopedKey,
      defaultMimeType: 'image/webp',
      epochToken,
    });
    if (idbRes.outcome === 'invalidated') return null;
    if (idbRes.outcome === 'hit') return idbRes.url;

    if (previewBlobCache.isNegativelyCached(scopedKey)) {
      return null;
    }

    const remoteRes = await previewBlobCache.fetchAndCacheRemoteBlob({
      accountEmail,
      fileId: driveFileId,
      scopedKey,
      defaultMimeType: 'image/webp',
      maxPersistBytes: MAX_PERSISTED_PREVIEW_BYTES,
      epochToken,
    });
    return remoteRes.outcome === 'hit' ? remoteRes.url : null;
  })();

  const resolutionPromise = basePromise.finally(() => {
    if (inFlightPreviewResolutions.get(scopedKey) === resolutionPromise) {
      inFlightPreviewResolutions.delete(scopedKey);
    }
  });

  inFlightPreviewResolutions.set(scopedKey, resolutionPromise);
  return resolutionPromise;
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

  const localUrl = getLocalAttachmentPreviewUrl(driveFileId);
  if (localUrl) return localUrl;

  if (
    options?.workspaceMode === 'memory' ||
    driveFileId.startsWith('mem_') ||
    driveFileId.startsWith('pending_blob:')
  ) {
    return null;
  }

  previewBlobCache.syncAuthEpoch();

  const accountEmail = getActiveAccountEmailHint();
  const scopedKey = makeAccountScopedMediaKey(accountEmail, driveFileId);

  const cached = previewBlobCache.getBlobUrl(scopedKey, true);
  if (cached) {
    return cached;
  }

  if (previewBlobCache.isNegativelyCached(scopedKey)) {
    return !getCachedSession() && isIosStandalonePwa()
      ? null
      : getDriveThumbnailFallbackUrl(driveFileId, options?.size ?? 'full');
  }

  const blobUrl = await getOrStartPreviewBlobResolution(accountEmail, driveFileId, scopedKey);
  if (blobUrl) return blobUrl;

  if (!getCachedSession() && isIosStandalonePwa()) {
    return null;
  }

  return getDriveThumbnailFallbackUrl(driveFileId, options?.size ?? 'full');
}

/** Exposed strictly for automated tests to inspect bounded cache & negative cache state. */
export const __attachmentPreviewTesting = {
  MAX_DRIVE_BLOB_CACHE_ENTRIES,
  getDriveBlobCacheSize: () => previewBlobCache.getSize(),
  isNegativelyCached: (fileId: string) => previewBlobCache.hasNegativeEntryForFile(fileId),
};
