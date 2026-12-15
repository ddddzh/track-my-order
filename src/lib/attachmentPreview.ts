import {
  getDrivePreviewUrl,
  tryFetchDriveMediaObjectUrlWithStatus,
} from './google/driveClient';

const MAX_DRIVE_BLOB_CACHE_ENTRIES = 64;
const MAX_CONCURRENT_DRIVE_MEDIA_FETCHES = 3;

const driveAttachmentBlobCache = new Map<string, string>();
const inFlightDriveFetches = new Map<string, Promise<string | null>>();
const localMemoryPreviewCache = new Map<string, string>();
/** Session-scoped negative cache for collaborator 403/404 responses on Drive `alt=media`. */
const inaccessibleDriveMediaIds = new Set<string>();

/** Monotonic generation counters guarding in-flight fetches against post-clear cache bleed/leaks. */
let globalCacheEpoch = 0;
const perFileInvalidationEpoch = new Map<string, number>();

let activeDriveMediaFetches = 0;
const pendingDriveFetchQueue: Array<() => void> = [];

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

function cacheDriveBlobUrl(driveFileId: string, blobUrl: string): void {
  const prev = driveAttachmentBlobCache.get(driveFileId);
  if (prev && prev !== blobUrl) {
    safeRevokeObjectUrl(prev);
  }
  driveAttachmentBlobCache.delete(driveFileId);
  driveAttachmentBlobCache.set(driveFileId, blobUrl);

  while (driveAttachmentBlobCache.size > MAX_DRIVE_BLOB_CACHE_ENTRIES) {
    const oldestKey = driveAttachmentBlobCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldestUrl = driveAttachmentBlobCache.get(oldestKey);
    driveAttachmentBlobCache.delete(oldestKey);
    safeRevokeObjectUrl(oldestUrl);
  }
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
  inaccessibleDriveMediaIds.delete(driveFileId);
  localMemoryPreviewCache.set(driveFileId, objectUrl);
}

export function getLocalAttachmentPreviewUrl(driveFileId: string): string | null {
  return localMemoryPreviewCache.get(driveFileId) ?? null;
}

export function clearAttachmentPreviewCache(driveFileId: string): void {
  if (!driveFileId) return;
  perFileInvalidationEpoch.set(driveFileId, (perFileInvalidationEpoch.get(driveFileId) ?? 0) + 1);
  inFlightDriveFetches.delete(driveFileId);
  inaccessibleDriveMediaIds.delete(driveFileId);
  const localUrl = localMemoryPreviewCache.get(driveFileId);
  if (localUrl) {
    localMemoryPreviewCache.delete(driveFileId);
    safeRevokeObjectUrl(localUrl);
  }
  const driveUrl = driveAttachmentBlobCache.get(driveFileId);
  if (driveUrl) {
    driveAttachmentBlobCache.delete(driveFileId);
    safeRevokeObjectUrl(driveUrl);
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
  if (workspaceMode === 'google' && driveFileId && !driveFileId.startsWith('mem_')) {
    return getDrivePreviewUrl(driveFileId);
  }
  return localMemoryPreviewCache.get(driveFileId) ?? '';
}

/**
 * Resolves a fast inline `<img>` URL for an image attachment:
 * 1. Local memory cache (Demo/Memory mode or freshly uploaded preview)
 * 2. Bounded LRU cached Drive `alt=media` Blob URL (zero round-trip for repeated opens, e.g. QR codes)
 * 3. Negative cache hit (403/404 for collaborator files) -> instant Drive thumbnail fallback
 * 4. Epoch-guarded, deduplicated, concurrency-limited Drive `alt=media` fetch (with 401 token retry) ->
 *    falls back gracefully to Google Drive thumbnail URL (inheriting shared folder ACL).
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

  if (options?.workspaceMode === 'memory' || driveFileId.startsWith('mem_')) {
    return null;
  }

  const cached = driveAttachmentBlobCache.get(driveFileId);
  if (cached) {
    // Refresh LRU recency
    driveAttachmentBlobCache.delete(driveFileId);
    driveAttachmentBlobCache.set(driveFileId, cached);
    return cached;
  }

  if (inaccessibleDriveMediaIds.has(driveFileId)) {
    return getDriveThumbnailFallbackUrl(driveFileId, options?.size ?? 'full');
  }

  let pending = inFlightDriveFetches.get(driveFileId);
  if (!pending) {
    const startGlobalEpoch = globalCacheEpoch;
    const startFileEpoch = perFileInvalidationEpoch.get(driveFileId) ?? 0;

    let fetchPromise!: Promise<string | null>;
    fetchPromise = (async () => {
      await acquireDriveMediaSlot();
      try {
        // Skip network fetch if cache was cleared/invalidated while waiting in semaphore queue
        if (
          globalCacheEpoch !== startGlobalEpoch ||
          (perFileInvalidationEpoch.get(driveFileId) ?? 0) !== startFileEpoch
        ) {
          return null;
        }
        const result = await tryFetchDriveMediaObjectUrlWithStatus(driveFileId);
        const invalidated =
          globalCacheEpoch !== startGlobalEpoch ||
          (perFileInvalidationEpoch.get(driveFileId) ?? 0) !== startFileEpoch;
        if (invalidated) {
          safeRevokeObjectUrl(result.objectUrl ?? undefined);
          return null;
        }
        if (result.objectUrl) {
          cacheDriveBlobUrl(driveFileId, result.objectUrl);
          return result.objectUrl;
        }
        if (result.status === 403 || result.status === 404) {
          inaccessibleDriveMediaIds.add(driveFileId);
        }
        return null;
      } finally {
        releaseDriveMediaSlot();
        if (inFlightDriveFetches.get(driveFileId) === fetchPromise) {
          inFlightDriveFetches.delete(driveFileId);
        }
      }
    })();

    pending = fetchPromise;
    inFlightDriveFetches.set(driveFileId, fetchPromise);
  }

  const blobUrl = await pending;
  if (blobUrl) {
    return blobUrl;
  }

  return getDriveThumbnailFallbackUrl(driveFileId, options?.size ?? 'full');
}

/** Exposed strictly for automated tests to inspect bounded cache & negative cache state. */
export const __attachmentPreviewTesting = {
  MAX_DRIVE_BLOB_CACHE_ENTRIES,
  getDriveBlobCacheSize: () => driveAttachmentBlobCache.size,
  isNegativelyCached: (fileId: string) => inaccessibleDriveMediaIds.has(fileId),
};
