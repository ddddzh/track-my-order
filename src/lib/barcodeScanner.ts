import { decode1dBarcodesFromGrayscale, type GrayscaleBuffer } from './barcode1dDecoder';
import {
  selectBestShippingBarcode,
  type ParsedShippingBarcode,
} from './shippingBarcodeParser';

export type { ParsedShippingBarcode };

interface NativeBarcodeDetection {
  rawValue?: string;
}

interface NativeBarcodeDetectorInstance {
  detect: (source: ImageBitmapSource) => Promise<NativeBarcodeDetection[]>;
}

interface NativeBarcodeDetectorConstructor {
  new (options?: { formats?: string[] }): NativeBarcodeDetectorInstance;
  getSupportedFormats?: () => Promise<string[]>;
}

const PREFERRED_NATIVE_FORMATS = [
  'code_128',
  'code_39',
  'itf',
  'qr_code',
  'data_matrix',
  'pdf417',
];

let cachedNativeDetectorPromise: Promise<NativeBarcodeDetectorInstance | null> | null = null;

async function getNativeBarcodeDetector(): Promise<NativeBarcodeDetectorInstance | null> {
  if (typeof window === 'undefined') return null;
  const Ctor = (window as unknown as { BarcodeDetector?: NativeBarcodeDetectorConstructor })
    .BarcodeDetector;
  if (typeof Ctor !== 'function') return null;

  if (!cachedNativeDetectorPromise) {
    cachedNativeDetectorPromise = (async () => {
      try {
        if (typeof Ctor.getSupportedFormats === 'function') {
          const supported = await Ctor.getSupportedFormats();
          const formats = PREFERRED_NATIVE_FORMATS.filter((f) => supported.includes(f));
          if (formats.length === 0) return null;
          return new Ctor({ formats });
        }
        return new Ctor({ formats: ['code_128', 'code_39', 'qr_code'] });
      } catch {
        return null;
      }
    })();
  }
  return cachedNativeDetectorPromise;
}

async function tryNativeBarcodeDetect(
  source: ImageBitmapSource,
): Promise<ParsedShippingBarcode | null> {
  const detector = await getNativeBarcodeDetector();
  if (!detector) return null;
  try {
    const detections = await detector.detect(source);
    if (!detections || detections.length === 0) return null;
    const rawValues = detections
      .map((d) => (typeof d.rawValue === 'string' ? d.rawValue : ''))
      .filter(Boolean);
    return selectBestShippingBarcode(rawValues);
  } catch {
    return null;
  }
}

function rgbaToGrayscaleBuffer(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): GrayscaleBuffer {
  const total = width * height;
  const gray = new Uint8Array(total);
  for (let i = 0, p = 0; i < total; i += 1, p += 4) {
    // Rec. 601 integer luma: (77*R + 150*G + 29*B) >> 8
    gray[i] = (77 * rgba[p] + 150 * rgba[p + 1] + 29 * rgba[p + 2]) >> 8;
  }
  return { data: gray, width, height };
}

/**
 * Pure pixel-buffer shipping barcode decoder (works identically in browser Canvas and Node/Vitest).
 */
export function scanShippingBarcodeFromImageData(
  imageData: { data: Uint8ClampedArray; width: number; height: number },
  mode: 'frame' | 'photo' = 'photo',
): ParsedShippingBarcode | null {
  const gray = rgbaToGrayscaleBuffer(imageData.data, imageData.width, imageData.height);
  const rawCandidates = decode1dBarcodesFromGrayscale(gray, mode);
  return selectBestShippingBarcode(rawCandidates);
}

function loadImageFromObjectUrl(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode image for barcode scan'));
    img.src = url;
  });
}

/**
 * Scans a static image `File` / `Blob` (e.g. a photographed shipping label taped on a box or
 * a label screenshot) for a valid carrier tracking barcode, freeing Canvas & ObjectURL memory
 * immediately after decoding for iOS Safari / Standalone PWA safety.
 */
export async function scanShippingBarcodeFromImageFile(
  file: Blob,
): Promise<ParsedShippingBarcode | null> {
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function' ||
    typeof Image === 'undefined'
  ) {
    return null;
  }

  let objectUrl = '';
  let img: HTMLImageElement | null = null;
  let canvas: HTMLCanvasElement | null = null;

  try {
    objectUrl = URL.createObjectURL(file);
    img = await loadImageFromObjectUrl(objectUrl);

    const nativeHit = await tryNativeBarcodeDetect(img);
    if (nativeHit) return nativeHit;

    const natW = img.naturalWidth || img.width || 0;
    const natH = img.naturalHeight || img.height || 0;
    if (natW < 32 || natH < 16) return null;

    const maxLongSide = 2200;
    const scale = Math.min(1, maxLongSide / Math.max(natW, natH));
    const width = Math.max(1, Math.round(natW * scale));
    const height = Math.max(1, Math.round(natH * scale));

    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const imageData = ctx.getImageData(0, 0, width, height);
    return scanShippingBarcodeFromImageData(imageData, 'photo');
  } catch {
    return null;
  } finally {
    if (img) {
      img.onload = null;
      img.onerror = null;
      img.src = '';
    }
    if (canvas) {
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

/**
 * Scans a single live `<video>` camera frame for a valid carrier tracking barcode, cropping to
 * the central viewfinder band to maximize frame rate and avoid background clutter.
 */
export async function scanShippingBarcodeFromVideoFrame(
  video: HTMLVideoElement,
  scratchCanvas: HTMLCanvasElement,
): Promise<ParsedShippingBarcode | null> {
  const vw = video.videoWidth || 0;
  const vh = video.videoHeight || 0;
  if (vw < 64 || vh < 64 || video.readyState < 2) return null;

  const nativeHit = await tryNativeBarcodeDetect(video);
  if (nativeHit) return nativeHit;

  const cropW = Math.round(vw * 0.92);
  const cropH = Math.round(vh * 0.62);
  const sx = Math.round((vw - cropW) * 0.5);
  const sy = Math.round((vh - cropH) * 0.5);

  const maxTargetW = 1280;
  const scale = Math.min(1, maxTargetW / cropW);
  const targetW = Math.max(64, Math.round(cropW * scale));
  const targetH = Math.max(32, Math.round(cropH * scale));

  if (scratchCanvas.width !== targetW) scratchCanvas.width = targetW;
  if (scratchCanvas.height !== targetH) scratchCanvas.height = targetH;

  const ctx = scratchCanvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.drawImage(video, sx, sy, cropW, cropH, 0, 0, targetW, targetH);
  const imageData = ctx.getImageData(0, 0, targetW, targetH);
  return scanShippingBarcodeFromImageData(imageData, 'frame');
}
