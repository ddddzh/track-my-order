import type { AttachmentCategory } from '../types/domain';
import {
  getAttachmentTagMeta,
  isImageFileLike,
  isPdfFileLike,
  type AttachmentCompressionProfile,
} from './attachmentTags';

interface CompressionProfileConfig {
  profile: AttachmentCompressionProfile;
  maxShortSide: number;
  maxLongSide: number;
  maxPixels: number;
  webpQualitySteps: readonly number[];
  jpegQualitySteps: readonly number[];
  targetMaxBytes: number;
  /** Optional expanded soft budget for very tall scrolling screenshots (aspect > 2.4). */
  tallAspectMaxBytes?: number;
}

/**
 * Full-color scenario-aware compression profiles (Decision 3-B: preserve color on all uploads,
 * including thermal receipts with red stamps or highlighter marks).
 */
export const ATTACHMENT_COMPRESSION_PROFILES: Record<
  AttachmentCompressionProfile,
  CompressionProfileConfig
> = {
  // High-contrast scannability for Drop-off QR codes & photographed full-page 1D/2D return labels
  code_crisp: {
    profile: 'code_crisp',
    maxShortSide: 1200,
    maxLongSide: 2200,
    maxPixels: 2_200_000,
    webpQualitySteps: [0.8, 0.72, 0.65],
    jpegQualitySteps: [0.82, 0.76, 0.72],
    targetMaxBytes: 120_000,
  },
  // Legible small thermal receipt digits / taped box shipping labels / stamps in full color
  receipt: {
    profile: 'receipt',
    maxShortSide: 1200,
    maxLongSide: 2200,
    maxPixels: 2_200_000,
    webpQualitySteps: [0.65, 0.54, 0.48],
    jpegQualitySteps: [0.68, 0.58, 0.5],
    targetMaxBytes: 150_000,
  },
  // Aspect-aware UI screenshots (protects tall scrolling order/tracking/refund screenshots)
  screenshot: {
    profile: 'screenshot',
    maxShortSide: 960,
    maxLongSide: 3600,
    maxPixels: 2_600_000,
    webpQualitySteps: [0.6, 0.48, 0.38],
    jpegQualitySteps: [0.64, 0.54, 0.46],
    targetMaxBytes: 120_000,
    tallAspectMaxBytes: 180_000,
  },
  // Color-preserved unboxing / transit-damage photos
  photo: {
    profile: 'photo',
    maxShortSide: 1080,
    maxLongSide: 1600,
    maxPixels: 1_600_000,
    webpQualitySteps: [0.58, 0.48, 0.4],
    jpegQualitySteps: [0.64, 0.54, 0.46],
    targetMaxBytes: 120_000,
  },
};

interface AttachmentCompressionResult {
  file: File;
  originalSize: number;
  compressedSize: number;
  wasCompressed: boolean;
  width?: number;
  height?: number;
  profile: AttachmentCompressionProfile;
}

export function getCompressionProfileConfig(
  category: AttachmentCategory | string | undefined,
): CompressionProfileConfig {
  const { compressionProfile } = getAttachmentTagMeta(category);
  return ATTACHMENT_COMPRESSION_PROFILES[compressionProfile];
}

/**
 * Pure aspect-aware dimension scaler (never upscales):
 * protects tall scrolling screenshots from collapsing horizontally while enforcing
 * short-edge, long-edge, and total megapixel budgets.
 */
export function computeTargetDimensions(
  naturalWidth: number,
  naturalHeight: number,
  config: CompressionProfileConfig,
): { width: number; height: number; scale: number } {
  const w = Math.max(1, Math.round(naturalWidth || 1));
  const h = Math.max(1, Math.round(naturalHeight || 1));

  const shortSide = Math.min(w, h);
  const longSide = Math.max(w, h);

  const scaleShort = shortSide > config.maxShortSide ? config.maxShortSide / shortSide : 1;
  const scaleLong = longSide > config.maxLongSide ? config.maxLongSide / longSide : 1;
  const totalPixels = w * h;
  const scalePixels =
    totalPixels > config.maxPixels ? Math.sqrt(config.maxPixels / totalPixels) : 1;

  const scale = Math.min(1, scaleShort, scaleLong, scalePixels);
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
    scale,
  };
}

/**
 * Computes the soft target byte budget; scales smoothly for tall scrolling screenshots
 * (aspect ratio > 2.4) so long order confirmation pages keep sharp readable text.
 */
export function computeEffectiveTargetBytes(
  width: number,
  height: number,
  config: CompressionProfileConfig,
): number {
  if (!config.tallAspectMaxBytes || config.tallAspectMaxBytes <= config.targetMaxBytes) {
    return config.targetMaxBytes;
  }
  const shortSide = Math.max(1, Math.min(width, height));
  const longSide = Math.max(1, Math.max(width, height));
  const aspect = longSide / shortSide;
  if (aspect <= 2.4) return config.targetMaxBytes;
  const extraRatio = Math.min(1, (aspect - 2.4) / 2.2);
  return Math.round(
    config.targetMaxBytes + extraRatio * (config.tallAspectMaxBytes - config.targetMaxBytes),
  );
}

/**
 * Skips Canvas raster compression for PDFs (preserve vector return-label barcodes!),
 * SVGs, animated GIFs, and non-image files.
 */
export function shouldSkipAttachmentCompression(file: {
  type?: string;
  name?: string;
}): boolean {
  if (isPdfFileLike(file)) return true;
  const mime = (file.type ?? '').trim().toLowerCase();
  if (mime === 'image/svg+xml' || mime === 'image/gif') return true;
  if (/\.(svg|gif)$/i.test((file.name ?? '').trim())) return true;
  return !isImageFileLike(file);
}

export function formatFileSize(bytes: number): string {
  const safe = Math.max(0, Number(bytes) || 0);
  if (safe < 1024) return `${Math.round(safe)} B`;
  const kb = safe / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb >= 10 ? 1 : 2)} MB`;
}

export function canvasToBlob(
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

export function loadImageElementFromObjectUrl(objectUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image decode failed'));
    img.src = objectUrl;
  });
}

/**
 * Extreme client-side full-color image compression tailored to the attachment's functional tag:
 * - Uses `URL.createObjectURL` (not Base64 `FileReader`) for low RAM usage on iOS Safari PWA.
 * - Immediately releases Canvas backing memory (`width = height = 0`) after encoding.
 * - Prefers WebP when genuinely supported by the browser (verifies `blob.type === 'image/webp'`),
 *   falling back seamlessly to JPEG on WebKit builds lacking WebP encoding.
 * - Runs at most 3 adaptive quality steps bounded by a strict legibility floor.
 * - Fail-safe: preserves the original file whenever compression fails, is unsupported (e.g. HEIC
 *   on desktop Chrome), or does not reduce file size.
 */
export async function compressAttachmentFile(
  file: File,
  category: AttachmentCategory,
): Promise<AttachmentCompressionResult> {
  const config = getCompressionProfileConfig(category);
  const originalSize = file.size;

  if (
    shouldSkipAttachmentCompression(file) ||
    typeof window === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function' ||
    typeof Image === 'undefined' ||
    typeof document === 'undefined' ||
    typeof document.createElement !== 'function'
  ) {
    return {
      file,
      originalSize,
      compressedSize: originalSize,
      wasCompressed: false,
      profile: config.profile,
    };
  }

  let objectUrl = '';
  let canvas: HTMLCanvasElement | null = null;
  let img: HTMLImageElement | null = null;

  try {
    objectUrl = URL.createObjectURL(file);
    img = await loadImageElementFromObjectUrl(objectUrl);
    const naturalWidth = img.naturalWidth || img.width || 1;
    const naturalHeight = img.naturalHeight || img.height || 1;

    const { width, height } = computeTargetDimensions(naturalWidth, naturalHeight, config);
    const targetBytes = computeEffectiveTargetBytes(width, height, config);

    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return {
        file,
        originalSize,
        compressedSize: originalSize,
        wasCompressed: false,
        width: naturalWidth,
        height: naturalHeight,
        profile: config.profile,
      };
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    // White background so transparent PNGs convert cleanly without black artifacts
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    // Probe WebP encoding on the first step; if unsupported (e.g. Safari returning image/png), use JPEG
    let chosenMime: 'image/webp' | 'image/jpeg' = 'image/webp';
    let bestBlob = await canvasToBlob(canvas, 'image/webp', config.webpQualitySteps[0]);
    if (!bestBlob || bestBlob.size === 0 || bestBlob.type !== 'image/webp') {
      chosenMime = 'image/jpeg';
      bestBlob = await canvasToBlob(canvas, 'image/jpeg', config.jpegQualitySteps[0]);
    }

    const qualitySteps =
      chosenMime === 'image/webp' ? config.webpQualitySteps : config.jpegQualitySteps;

    if (bestBlob && bestBlob.size > targetBytes) {
      for (let i = 1; i < qualitySteps.length; i += 1) {
        const nextBlob = await canvasToBlob(canvas, chosenMime, qualitySteps[i]);
        if (nextBlob && nextBlob.size > 0 && nextBlob.size < bestBlob.size) {
          bestBlob = nextBlob;
          if (bestBlob.size <= targetBytes) {
            break;
          }
        }
      }
    }

    if (!bestBlob || bestBlob.size === 0 || bestBlob.size >= originalSize) {
      return {
        file,
        originalSize,
        compressedSize: originalSize,
        wasCompressed: false,
        width: naturalWidth,
        height: naturalHeight,
        profile: config.profile,
      };
    }

    const ext = chosenMime === 'image/webp' ? '.webp' : '.jpg';
    const baseName = file.name.replace(/\.[^.]+$/, '') || 'attachment';
    const compressedFile = new File([bestBlob], `${baseName}${ext}`, {
      type: bestBlob.type || chosenMime,
      lastModified: file.lastModified || Date.now(),
    });

    return {
      file: compressedFile,
      originalSize,
      compressedSize: compressedFile.size,
      wasCompressed: true,
      width,
      height,
      profile: config.profile,
    };
  } catch {
    return {
      file,
      originalSize,
      compressedSize: originalSize,
      wasCompressed: false,
      profile: config.profile,
    };
  } finally {
    if (img) {
      // Hint immediate decoded bitmap release on iOS Safari PWA
      img.onload = null;
      img.onerror = null;
      img.src = '';
    }
    if (canvas) {
      // Explicitly free iOS Safari canvas backing memory
      canvas.width = 0;
      canvas.height = 0;
    }
    if (objectUrl && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // ignore
      }
    }
  }
}
