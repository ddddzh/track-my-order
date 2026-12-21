import type { ItemRecord } from '../types/domain';
import {
  canvasToBlob,
  loadImageElementFromObjectUrl,
  shouldSkipAttachmentCompression,
} from './attachmentCompression';

function norm(s: string | undefined): string {
  return (s ?? '').trim().toLowerCase();
}

/**
 * Checks whether two items represent the same product & colorway (differing only in size/batch),
 * making them eligible to share/reuse the exact same product image.
 */
function isSameStyleColor(
  a: Pick<ItemRecord, 'name' | 'variant' | 'sku'>,
  b: Pick<ItemRecord, 'name' | 'variant' | 'sku'>,
): boolean {
  const skuA = norm(a.sku);
  const skuB = norm(b.sku);
  if (skuA && skuB) {
    return skuA === skuB;
  }
  const nameA = norm(a.name);
  const nameB = norm(b.name);
  if (!nameA || nameA !== nameB) return false;
  return norm(a.variant) === norm(b.variant);
}

/**
 * Finds other items in the same order (or full database) sharing the same SKU or name+variant.
 */
export function findSiblingStyleItems(
  target: Pick<ItemRecord, 'name' | 'variant' | 'sku'> & { item_id?: string; order_id?: string },
  pool: readonly ItemRecord[],
  sameOrderOnly = true,
): ItemRecord[] {
  return pool.filter((candidate) => {
    if (target.item_id && candidate.item_id === target.item_id) return false;
    if (sameOrderOnly && target.order_id && candidate.order_id !== target.order_id) return false;
    return isSameStyleColor(target, candidate);
  });
}

/**
 * Resolves the effective image URL for an item:
 * 1. Direct `item.image_url` if set.
 * 2. Automatic reuse from any sibling item with matching SKU or matching Name + Variant across the DB!
 */
export function resolveItemImageUrl(item: ItemRecord, allItems: readonly ItemRecord[]): string {
  if (item.image_url && item.image_url.trim()) {
    return item.image_url.trim();
  }

  // Prefer match inside same order first, then across entire DB
  let crossOrderFallback = '';
  for (const candidate of allItems) {
    if (candidate.item_id === item.item_id) continue;
    const url = candidate.image_url?.trim();
    if (!url) continue;
    if (isSameStyleColor(item, candidate)) {
      if (candidate.order_id === item.order_id) {
        return url;
      }
      if (!crossOrderFallback) {
        crossOrderFallback = url;
      }
    }
  }
  return crossOrderFallback;
}

function computeScaledDimensions(
  img: HTMLImageElement,
  maxDim: number,
): { width: number; height: number } {
  const naturalWidth = img.naturalWidth || img.width || 1;
  const naturalHeight = img.naturalHeight || img.height || 1;
  const scale = Math.min(1, maxDim / Math.max(naturalWidth, naturalHeight));
  return {
    width: Math.max(1, Math.round(naturalWidth * scale)),
    height: Math.max(1, Math.round(naturalHeight * scale)),
  };
}

function releaseCanvasAndImage(
  canvas: HTMLCanvasElement | null,
  img: HTMLImageElement | null,
  objectUrl: string,
): void {
  if (img) {
    img.src = '';
  }
  if (canvas) {
    canvas.width = 0;
    canvas.height = 0;
  }
  if (objectUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(objectUrl);
    } catch {
      // ignore
    }
  }
}

/**
 * Compresses an uploaded image file to a lightweight JPEG data URL (~8–20 KB) for Demo mode
 * using `URL.createObjectURL` (avoiding multi-MB base64 strings in JS heap on iOS PWA)
 * and releasing Canvas backing memory immediately after encoding.
 */
export async function compressImageToDataUrl(
  file: File,
  maxDim = 320,
  quality = 0.78,
): Promise<string> {
  if (
    typeof document === 'undefined' ||
    typeof document.createElement !== 'function' ||
    typeof Image === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    throw new Error('Image compression requires a browser environment.');
  }

  let objectUrl = '';
  let img: HTMLImageElement | null = null;
  let canvas: HTMLCanvasElement | null = null;
  try {
    objectUrl = URL.createObjectURL(file);
    img = await loadImageElementFromObjectUrl(objectUrl);
    const { width, height } = computeScaledDimensions(img, maxDim);
    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Failed to acquire 2D canvas context for image preview.');
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', quality);
  } finally {
    releaseCanvasAndImage(canvas, img, objectUrl);
  }
}

/**
 * Compresses an uploaded image file into a lightweight WebP (or JPEG fallback) File
 * suitable for storing in the database's Google Drive `images/` folder.
 * Scales down proportionally to `maxDim` (never upscales) and keeps the original file
 * if compression is unavailable, unsupported, or does not reduce file size.
 */
export async function compressImageToFile(
  file: File,
  options?: { maxDim?: number; quality?: number },
): Promise<File> {
  const maxDim = options?.maxDim ?? 400;
  const quality = options?.quality ?? 0.7;

  if (
    typeof window === 'undefined' ||
    typeof Image === 'undefined' ||
    typeof document === 'undefined' ||
    typeof document.createElement !== 'function' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function' ||
    shouldSkipAttachmentCompression(file)
  ) {
    return file;
  }

  let objectUrl = '';
  let img: HTMLImageElement | null = null;
  let canvas: HTMLCanvasElement | null = null;
  try {
    objectUrl = URL.createObjectURL(file);
    img = await loadImageElementFromObjectUrl(objectUrl);
    const { width, height } = computeScaledDimensions(img, maxDim);

    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return file;
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    let blob = await canvasToBlob(canvas, 'image/webp', quality);
    let ext = '.webp';

    if (!blob || blob.size === 0 || blob.type !== 'image/webp') {
      blob = await canvasToBlob(canvas, 'image/jpeg', quality);
      ext = '.jpg';
    }

    if (!blob || blob.size === 0 || blob.size >= file.size) {
      return file;
    }

    const baseName = file.name.replace(/\.[^.]+$/, '') || 'item-image';
    return new File([blob], `${baseName}${ext}`, { type: blob.type });
  } catch {
    return file;
  } finally {
    releaseCanvasAndImage(canvas, img, objectUrl);
  }
}
