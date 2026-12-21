import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, CameraOff, ImageUp, Loader2, ScanBarcode, X } from 'lucide-react';
import { isImageFileLike } from '../../lib/attachmentTags';
import {
  scanShippingBarcodeFromImageFile,
  scanShippingBarcodeFromVideoFrame,
  type ParsedShippingBarcode,
} from '../../lib/barcodeScanner';
import { useI18n } from '../../i18n';
import { useModalStackRegistration } from './SheetModal';

export interface BarcodeScannerSheetProps {
  open: boolean;
  onClose: () => void;
  onDetected: (result: ParsedShippingBarcode) => void;
}

type CameraStatus = 'starting' | 'ready' | 'unavailable';

function stopMediaStream(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // ignore
    }
  }
}

function triggerHapticFeedback(): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(25);
    } catch {
      // ignore
    }
  }
}

interface ScannerCameraViewportProps {
  videoRef: React.RefObject<HTMLVideoElement>;
  cameraStatus: CameraStatus;
}

function ScannerCameraViewport({ videoRef, cameraStatus }: ScannerCameraViewportProps) {
  const { dict } = useI18n();
  const s = dict.barcodeScanner;

  return (
    <div className="relative aspect-[16/10] w-full overflow-hidden rounded-2xl bg-[#1C1C1E] ring-1 ring-black/[0.08]">
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        className={`h-full w-full object-cover transition-opacity ${
          cameraStatus === 'ready' ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {cameraStatus === 'starting' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-white/80">
          <Loader2 className="h-6 w-6 animate-spin" />
          <span className="text-[12.5px] font-medium">{s.startingCamera}</span>
        </div>
      )}

      {cameraStatus === 'unavailable' && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 px-6 text-center text-white/85">
          <CameraOff className="h-7 w-7 text-white/60" />
          <p className="text-[12.5px] leading-relaxed">{s.cameraUnavailable}</p>
        </div>
      )}

      {cameraStatus === 'ready' && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center p-4">
          <div className="relative h-[56%] w-[86%] rounded-2xl border-2 border-white/85 shadow-[0_0_0_999px_rgba(0,0,0,0.38)]">
            <div className="absolute inset-x-3 top-1/2 h-0.5 -translate-y-1/2 bg-[#34C759]/90 shadow-[0_0_8px_#34C759]" />
          </div>
          <span className="mt-2.5 rounded-full bg-black/60 px-3 py-1 text-[11px] font-medium text-white/95">
            {s.viewfinderHint}
          </span>
        </div>
      )}
    </div>
  );
}

function useLiveBarcodeCamera(params: {
  open: boolean;
  videoRef: React.RefObject<HTMLVideoElement>;
  streamRef: React.MutableRefObject<MediaStream | null>;
  resolvedRef: React.MutableRefObject<boolean>;
  onCommitDetection: (result: ParsedShippingBarcode) => void;
}): CameraStatus {
  const { open, videoRef, streamRef, resolvedRef, onCommitDetection } = params;
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('starting');

  useEffect(() => {
    if (!open) return;
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setCameraStatus('unavailable');
      return;
    }

    let cancelled = false;
    let scanBusy = false;
    let timerId: ReturnType<typeof setInterval> | null = null;
    const scratchCanvas =
      typeof document !== 'undefined' ? document.createElement('canvas') : null;

    setCameraStatus('starting');

    void navigator.mediaDevices
      .getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      })
      .then(async (stream) => {
        if (cancelled || resolvedRef.current) {
          stopMediaStream(stream);
          return;
        }
        streamRef.current = stream;
        const videoEl = videoRef.current;
        if (!videoEl) {
          stopMediaStream(stream);
          streamRef.current = null;
          setCameraStatus('unavailable');
          return;
        }
        videoEl.srcObject = stream;
        try {
          await videoEl.play();
        } catch {
          // Safari may resolve play on metadata load
        }
        if (cancelled) return;
        setCameraStatus('ready');

        timerId = setInterval(() => {
          if (cancelled || resolvedRef.current || scanBusy || !videoRef.current || !scratchCanvas) {
            return;
          }
          scanBusy = true;
          void scanShippingBarcodeFromVideoFrame(videoRef.current, scratchCanvas)
            .then((hit) => {
              if (!cancelled && hit) {
                onCommitDetection(hit);
              }
            })
            .finally(() => {
              scanBusy = false;
            });
        }, 140);
      })
      .catch(() => {
        if (!cancelled) {
          setCameraStatus('unavailable');
        }
      });

    return () => {
      cancelled = true;
      if (timerId) clearInterval(timerId);
      stopMediaStream(streamRef.current);
      streamRef.current = null;
      if (scratchCanvas) {
        scratchCanvas.width = 0;
        scratchCanvas.height = 0;
      }
    };
  }, [onCommitDetection, open, resolvedRef, streamRef, videoRef]);

  return cameraStatus;
}

function useScannerPasteCapture(
  open: boolean,
  onDecodeFile: (file: File) => Promise<void>,
): void {
  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const handlePaste = (event: ClipboardEvent) => {
      const items = event.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i += 1) {
        if (items[i].kind === 'file') {
          const file = items[i].getAsFile();
          if (file && isImageFileLike(file)) {
            event.preventDefault();
            event.stopImmediatePropagation();
            void onDecodeFile(file);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', handlePaste, true);
    return () => window.removeEventListener('paste', handlePaste, true);
  }, [onDecodeFile, open]);
}

interface BarcodeScannerDialogContentProps {
  titleId: string;
  videoRef: React.RefObject<HTMLVideoElement>;
  imageInputRef: React.RefObject<HTMLInputElement>;
  cameraStatus: CameraStatus;
  scanningImage: boolean;
  imageMissNotice: boolean;
  onClose: () => void;
  onDecodeFile: (file: File) => Promise<void>;
}

function BarcodeScannerDialogContent({
  titleId,
  videoRef,
  imageInputRef,
  cameraStatus,
  scanningImage,
  imageMissNotice,
  onClose,
  onDecodeFile,
}: BarcodeScannerDialogContentProps) {
  const { dict } = useI18n();
  const s = dict.barcodeScanner;

  return (
    <div
      data-testid="barcode-scanner-sheet"
      className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center sm:p-4"
    >
      <div className="fixed inset-0 bg-black/45 backdrop-blur-[2px]" onClick={onClose} />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="animate-sheet-up relative z-10 flex w-full flex-col overflow-hidden rounded-t-[24px] bg-[#F2F2F7] shadow-2xl sm:max-w-md sm:rounded-[22px]"
      >
        <div className="ios-glass flex items-center justify-between gap-3 border-b border-black/[0.08] px-4 py-3">
          <div className="min-w-0">
            <h2
              id={titleId}
              className="flex items-center gap-1.5 truncate text-[16px] font-semibold text-[#1C1C1E]"
            >
              <ScanBarcode className="h-4.5 w-4.5 shrink-0 text-[#007AFF]" />
              <span>{s.sheetTitle}</span>
            </h2>
            <p className="truncate text-[11.5px] text-[#8E8E93]">{s.sheetSubtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={dict.app.close}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-[#6E6E73] hover:bg-black/[0.1]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 p-4">
          <ScannerCameraViewport videoRef={videoRef} cameraStatus={cameraStatus} />

          <input
            ref={imageInputRef}
            type="file"
            accept="image/*"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void onDecodeFile(file);
            }}
            className="hidden"
          />

          {imageMissNotice && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-xl bg-[#FF9500]/12 px-3 py-2 text-[12px] text-[#9A5B00]"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{s.noBarcodeInImage}</span>
            </div>
          )}

          <button
            type="button"
            data-testid="scan-barcode-from-image-btn"
            disabled={scanningImage}
            onClick={() => imageInputRef.current?.click()}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-white px-4 py-2.5 text-[13.5px] font-semibold text-[#007AFF] shadow-xs ring-1 ring-black/[0.08] transition hover:bg-[#007AFF]/[0.04] active:scale-[0.99] disabled:opacity-50"
          >
            {scanningImage ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>{s.scanningImage}</span>
              </>
            ) : (
              <>
                <ImageUp className="h-4 w-4" />
                <span>{s.scanFromImageBtn}</span>
              </>
            )}
          </button>

          <p className="text-center text-[11px] text-[#8E8E93]">{s.pasteHint}</p>
        </div>
      </div>
    </div>
  );
}

export default function BarcodeScannerSheet({
  open,
  onClose,
  onDetected,
}: BarcodeScannerSheetProps) {
  const titleId = useId();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const resolvedRef = useRef(false);
  const sessionEpochRef = useRef(0);

  const [scanningImage, setScanningImage] = useState(false);
  const [imageMissNotice, setImageMissNotice] = useState(false);

  useModalStackRegistration(open, onClose);

  useEffect(() => {
    sessionEpochRef.current += 1;
    if (!open) {
      resolvedRef.current = true;
      setScanningImage(false);
      return;
    }
    resolvedRef.current = false;
    setImageMissNotice(false);
    setScanningImage(false);
    return () => {
      sessionEpochRef.current += 1;
      resolvedRef.current = true;
    };
  }, [open]);

  const commitDetection = useCallback(
    (result: ParsedShippingBarcode) => {
      if (resolvedRef.current) return;
      resolvedRef.current = true;
      stopMediaStream(streamRef.current);
      streamRef.current = null;
      triggerHapticFeedback();
      onDetected(result);
      onClose();
    },
    [onClose, onDetected],
  );

  const cameraStatus = useLiveBarcodeCamera({
    open,
    videoRef,
    streamRef,
    resolvedRef,
    onCommitDetection: commitDetection,
  });

  const decodeSingleImageFile = useCallback(
    async (file: File) => {
      const startEpoch = sessionEpochRef.current;
      setImageMissNotice(false);
      setScanningImage(true);
      try {
        const hit = await scanShippingBarcodeFromImageFile(file);
        if (sessionEpochRef.current !== startEpoch || resolvedRef.current) return;
        if (hit) {
          commitDetection(hit);
        } else {
          setImageMissNotice(true);
        }
      } finally {
        if (sessionEpochRef.current === startEpoch) {
          setScanningImage(false);
        }
      }
    },
    [commitDetection],
  );

  useScannerPasteCapture(open, decodeSingleImageFile);

  if (!open) return null;

  const content = (
    <BarcodeScannerDialogContent
      titleId={titleId}
      videoRef={videoRef}
      imageInputRef={imageInputRef}
      cameraStatus={cameraStatus}
      scanningImage={scanningImage}
      imageMissNotice={imageMissNotice}
      onClose={onClose}
      onDecodeFile={decodeSingleImageFile}
    />
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(content, document.body);
  }
  return content;
}
