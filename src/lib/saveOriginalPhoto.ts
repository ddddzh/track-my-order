const GENERIC_CAMERA_STEM_RE = /^(image|photo|capture|camera|blob|照片|图片|拍照)(?:[-_ ]?\d{0,3})?$/i;
const ANDROID_EPOCH_CAMERA_STEM_RE = /^\d{10,16}$/;
const FRESH_CAPTURE_WINDOW_MS = 60_000;

function splitNameAndExt(rawName: string): { stem: string; ext: string } {
  const trimmed = (rawName || '').trim();
  const dotIdx = trimmed.lastIndexOf('.');
  if (dotIdx > 0 && dotIdx < trimmed.length - 1) {
    return {
      stem: trimmed.slice(0, dotIdx),
      ext: trimmed.slice(dotIdx + 1).toLowerCase(),
    };
  }
  return { stem: trimmed, ext: '' };
}

function inferImageExtension(mimeType: string | undefined, existingExt: string): string {
  const cleanExt = existingExt.replace(/[^a-z0-9]/g, '');
  if (cleanExt) return cleanExt === 'jpeg' ? 'jpg' : cleanExt;

  const mime = (mimeType || '').trim().toLowerCase();
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  if (mime === 'image/heic') return 'heic';
  if (mime === 'image/heif') return 'heif';
  if (mime === 'image/gif') return 'gif';
  if (mime === 'image/avif') return 'avif';
  return 'jpg';
}

function formatCompactTimestamp(date: Date): string {
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const yyyy = date.getFullYear();
  const mm = pad2(date.getMonth() + 1);
  const dd = pad2(date.getDate());
  const hh = pad2(date.getHours());
  const mi = pad2(date.getMinutes());
  const ss = pad2(date.getSeconds());
  return `${yyyy}${mm}${dd}_${hh}${mi}${ss}`;
}

/**
 * Heuristic detector for ephemeral photos taken directly inside mobile `<input type="file">`
 * (e.g. iOS Safari `image.jpg` or Android epoch-named camera captures within the last 60s),
 * which mobile browsers do NOT automatically persist to the system Camera Roll / Photos album.
 */
export function isLikelyFreshCameraCapture(
  file: Pick<File, 'name' | 'lastModified'>,
  nowMs: number = Date.now(),
): boolean {
  const { stem } = splitNameAndExt(file.name);
  const hasCameraLikeName =
    !stem || GENERIC_CAMERA_STEM_RE.test(stem) || ANDROID_EPOCH_CAMERA_STEM_RE.test(stem);
  if (!hasCameraLikeName) return false;
  if (!file.lastModified || !Number.isFinite(file.lastModified)) return true;
  return Math.abs(nowMs - file.lastModified) <= FRESH_CAPTURE_WINDOW_MS;
}

/**
 * Preserves descriptive filenames (`IMG_4821.HEIC`) while upgrading generic ephemeral browser
 * camera filenames (`image.jpg`, `blob`) into collision-free `IMG_YYYYMMDD_HHMMSS.<ext>` names.
 */
export function buildOriginalPhotoSaveName(
  file: Pick<File, 'name' | 'type' | 'lastModified'>,
  fallbackNow: Date = new Date(),
): string {
  const { stem, ext } = splitNameAndExt(file.name);
  const resolvedExt = inferImageExtension(file.type, ext);
  if (stem && !GENERIC_CAMERA_STEM_RE.test(stem)) {
    return ext ? file.name.trim() : `${stem}.${resolvedExt}`;
  }
  const tsDate =
    file.lastModified && Number.isFinite(file.lastModified) && file.lastModified > 0
      ? new Date(file.lastModified)
      : fallbackNow;
  return `IMG_${formatCompactTimestamp(tsDate)}.${resolvedExt}`;
}

function isMobileOrTabletTouchDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iP(hone|od|ad)|Android/i.test(ua)) return true;
  return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
}

function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: string }).name;
  return name === 'AbortError';
}

/**
 * Saves the uncompressed original photo to the user's device:
 * - On iOS / iPadOS / Android touch devices: invokes native Web Share (`navigator.share({ files })`),
 *   which exposes Apple's / Android's native "Save Image" action to write full-resolution photos
 *   directly into the system Photos library (whereas `<a download>` on iOS saves only to Files).
 * - On desktop or browsers without file-share support: triggers a direct `<a download>` save.
 */
export async function saveOriginalPhotoFile(
  file: File,
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const saveName = buildOriginalPhotoSaveName(file);
  const targetFile =
    saveName === file.name
      ? file
      : new File([file], saveName, {
          type: file.type || 'image/jpeg',
          lastModified: file.lastModified || Date.now(),
        });

  if (
    isMobileOrTabletTouchDevice() &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function'
  ) {
    let canShareFiles = false;
    try {
      canShareFiles = navigator.canShare({ files: [targetFile] });
    } catch {
      canShareFiles = false;
    }

    if (canShareFiles) {
      try {
        await navigator.share({ files: [targetFile] });
        return 'shared';
      } catch (err) {
        if (isAbortError(err)) {
          return 'cancelled';
        }
        // Non-abort Web Share failure falls back to direct blob download below
      }
    }
  }

  if (
    typeof document === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return 'cancelled';
  }

  const objectUrl = URL.createObjectURL(targetFile);
  try {
    const anchor = document.createElement('a');
    anchor.href = objectUrl;
    anchor.download = targetFile.name;
    anchor.rel = 'noopener';
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    return 'downloaded';
  } finally {
    const timer = setTimeout(() => {
      if (typeof URL.revokeObjectURL === 'function') {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {
          // ignore
        }
      }
    }, 10_000);
    if (typeof (timer as unknown as { unref?: () => void }).unref === 'function') {
      (timer as unknown as { unref: () => void }).unref();
    }
  }
}
