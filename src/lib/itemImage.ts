import type { ItemRecord } from '../types/domain';

function norm(s: string | undefined): string {
  return (s ?? '').trim().toLowerCase();
}

/**
 * Checks whether two items represent the same product & colorway (differing only in size/batch),
 * making them eligible to share/reuse the exact same product image.
 */
export function isSameStyleColor(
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

/**
 * Compresses an uploaded image file to a lightweight JPEG data URL (~8–20 KB) for Demo mode
 * so local previews persist safely in localStorage without hitting quota limits.
 */
export function compressImageToDataUrl(file: File, maxDim = 320, quality = 0.78): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported image format.'));
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    if (typeof canvas.toBlob !== 'function') {
      resolve(null);
      return;
    }
    try {
      canvas.toBlob((blob) => resolve(blob), mimeType, quality);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Compresses an uploaded image file into a lightweight WebP (or JPEG fallback) File
 * suitable for storing in the database's Google Drive `images/` folder.
 * Scales down proportionally to `maxDim` (never upscales) and keeps the original file
 * if compression is unavailable, unsupported, or does not reduce file size.
 */
export function compressImageToFile(
  file: File,
  options?: { maxDim?: number; quality?: number },
): Promise<File> {
  const maxDim = options?.maxDim ?? 400;
  const quality = options?.quality ?? 0.7;

  if (
    typeof window === 'undefined' ||
    typeof FileReader === 'undefined' ||
    typeof Image === 'undefined' ||
    typeof document === 'undefined' ||
    typeof document.createElement !== 'function' ||
    !file.type.startsWith('image/')
  ) {
    return Promise.resolve(file);
  }

  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onerror = () => resolve(file);
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => resolve(file);
      img.onload = async () => {
        try {
          const naturalWidth = img.naturalWidth || img.width || 1;
          const naturalHeight = img.naturalHeight || img.height || 1;
          const scale = Math.min(1, maxDim / Math.max(naturalWidth, naturalHeight));
          const width = Math.max(1, Math.round(naturalWidth * scale));
          const height = Math.max(1, Math.round(naturalHeight * scale));

          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(file);
            return;
          }

          // Fill white background before drawing so transparent PNGs convert cleanly to JPEG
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
            resolve(file);
            return;
          }

          const baseName = file.name.replace(/\.[^.]+$/, '') || 'item-image';
          const cleanName = `${baseName}${ext}`;
          resolve(new File([blob], cleanName, { type: blob.type }));
        } catch {
          resolve(file);
        }
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
