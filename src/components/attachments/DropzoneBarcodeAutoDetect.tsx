import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, Loader2, ScanBarcode, X } from 'lucide-react';
import { isImageFileLike, isPdfFileLike } from '../../lib/attachmentTags';
import type { ParsedShippingBarcode } from '../../lib/barcodeScanner';
import { useI18n } from '../../i18n';

export interface TrackingAutoDetectConfig {
  currentTrackingNumber: string;
  onApplyTracking: (result: ParsedShippingBarcode) => void;
}

export function buildTrackingAutoDetect(params: {
  enabled: boolean;
  trackingNumber: string;
  trackingUrl: string;
  onTrackingNumberChange: (val: string) => void;
  onTrackingUrlChange: (val: string) => void;
}): TrackingAutoDetectConfig | undefined {
  if (!params.enabled) return undefined;
  return {
    currentTrackingNumber: params.trackingNumber,
    onApplyTracking: (res) => {
      params.onTrackingNumberChange(res.trackingNumber);
      if (!params.trackingUrl.trim() && res.trackingUrl) {
        params.onTrackingUrlChange(res.trackingUrl);
      }
    },
  };
}

export type DropzoneBarcodeBannerState =
  | { status: 'idle' }
  | { status: 'scanning' }
  | { status: 'applied'; result: ParsedShippingBarcode }
  | { status: 'suggested'; result: ParsedShippingBarcode };

/**
 * Pure decision helper determining whether a barcode decoded from a newly uploaded attachment
 * should auto-fill immediately (when tracking input is blank) or offer a 1-tap replacement pill
 * (when the user already entered a different tracking number).
 */
export function resolveUploadedBarcodeAction(
  currentTrackingNumber: string,
  detected: ParsedShippingBarcode,
): 'auto_apply' | 'already_matches' | 'suggest_replace' {
  const cleanCurrent = currentTrackingNumber.replace(/\s+/g, '').toUpperCase();
  const cleanDetected = detected.trackingNumber.replace(/\s+/g, '').toUpperCase();
  if (!cleanCurrent) return 'auto_apply';
  if (cleanCurrent === cleanDetected) return 'already_matches';
  return 'suggest_replace';
}

export function useDropzoneBarcodeAutoDetect(params: {
  active: boolean;
  draftCount: number;
  config?: TrackingAutoDetectConfig;
}) {
  const { active, draftCount, config } = params;
  const [banner, setBanner] = useState<DropzoneBarcodeBannerState>({ status: 'idle' });

  const configRef = useRef(config);
  configRef.current = config;

  const epochRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      epochRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (!active || !config || draftCount === 0) {
      epochRef.current += 1;
      setBanner({ status: 'idle' });
    }
  }, [active, config, draftCount]);

  const inspectIncomingFiles = useCallback(async (incoming: FileList | File[]) => {
    if (!configRef.current) return;
    const imageFiles = Array.from(incoming).filter(
      (f) => f && f.size > 0 && !isPdfFileLike(f) && isImageFileLike(f),
    );
    if (imageFiles.length === 0) return;

    epochRef.current += 1;
    const myEpoch = epochRef.current;
    setBanner({ status: 'scanning' });

    try {
      const { scanShippingBarcodeFromImageFile } = await import('../../lib/barcodeScanner');
      let bestHit: ParsedShippingBarcode | null = null;

      for (const file of imageFiles) {
        if (!mountedRef.current || epochRef.current !== myEpoch) return;
        const hit = await scanShippingBarcodeFromImageFile(file);
        if (hit && (!bestHit || hit.confidence > bestHit.confidence)) {
          bestHit = hit;
          if (hit.confidence >= 95) break;
        }
      }

      if (!mountedRef.current || epochRef.current !== myEpoch) return;
      const latestConfig = configRef.current;
      if (!bestHit || !latestConfig) {
        setBanner({ status: 'idle' });
        return;
      }

      const action = resolveUploadedBarcodeAction(latestConfig.currentTrackingNumber, bestHit);
      if (action === 'auto_apply') {
        latestConfig.onApplyTracking(bestHit);
        setBanner({ status: 'applied', result: bestHit });
      } else if (action === 'already_matches') {
        setBanner({ status: 'applied', result: bestHit });
      } else {
        setBanner({ status: 'suggested', result: bestHit });
      }
    } catch {
      if (mountedRef.current && epochRef.current === myEpoch) {
        setBanner({ status: 'idle' });
      }
    }
  }, []);

  const acceptSuggestion = useCallback(() => {
    setBanner((prev) => {
      if (prev.status !== 'suggested') return prev;
      configRef.current?.onApplyTracking(prev.result);
      return { status: 'applied', result: prev.result };
    });
  }, []);

  const dismissBanner = useCallback(() => {
    epochRef.current += 1;
    setBanner({ status: 'idle' });
  }, []);

  return {
    banner,
    inspectIncomingFiles,
    acceptSuggestion,
    dismissBanner,
  };
}

interface DropzoneBarcodeBannerProps {
  state: DropzoneBarcodeBannerState;
  onAcceptSuggestion: () => void;
  onDismiss: () => void;
}

export function DropzoneBarcodeBanner({
  state,
  onAcceptSuggestion,
  onDismiss,
}: DropzoneBarcodeBannerProps) {
  const { dict, fmt } = useI18n();
  const s = dict.barcodeScanner;

  if (state.status === 'idle') return null;

  if (state.status === 'scanning') {
    return (
      <div
        data-testid="dropzone-barcode-scanning"
        className="flex items-center gap-1.5 rounded-xl bg-[#007AFF]/[0.08] px-3 py-1.5 text-[11.5px] font-medium text-[#007AFF]"
      >
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
        <span>{s.scanningImage}</span>
      </div>
    );
  }

  if (state.status === 'applied') {
    return (
      <div
        role="status"
        data-testid="dropzone-barcode-applied"
        className="flex items-center justify-between gap-2 rounded-xl bg-[#34C759]/12 px-3 py-1.5 text-[11.5px] font-semibold text-[#15803D]"
      >
        <div className="flex min-w-0 items-center gap-1.5">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate font-mono">
            {fmt(s.autoDetectedFromUpload, {
              carrier: state.result.carrier,
              tracking: state.result.trackingNumber,
            })}
          </span>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label={dict.app.close}
          className="shrink-0 rounded-full p-0.5 text-[#15803D]/70 hover:bg-[#34C759]/15 hover:text-[#15803D]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  return (
    <div
      role="status"
      data-testid="dropzone-barcode-suggested"
      className="flex items-center justify-between gap-2 rounded-xl bg-[#007AFF]/10 px-3 py-1.5 text-[11.5px] text-[#0055B8]"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <ScanBarcode className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate font-mono font-medium">
          {fmt(s.autoDetectSuggested, {
            carrier: state.result.carrier,
            tracking: state.result.trackingNumber,
          })}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={onAcceptSuggestion}
          className="rounded-full bg-[#007AFF] px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-[#0066D6]"
        >
          {s.applyDetectedBtn}
        </button>
        <button
          type="button"
          onClick={onDismiss}
          aria-label={dict.app.close}
          className="rounded-full p-0.5 text-[#0055B8]/70 hover:bg-[#007AFF]/15"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
