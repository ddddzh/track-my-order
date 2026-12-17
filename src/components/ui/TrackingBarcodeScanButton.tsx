import { useState } from 'react';
import { ScanBarcode } from 'lucide-react';
import type { ParsedShippingBarcode } from '../../lib/barcodeScanner';
import { useI18n } from '../../i18n';
import type { BarcodeScannerSheetProps } from './BarcodeScannerSheet';
import { lazyComponent } from './LazyBoundary';

const LazyBarcodeScannerSheet = lazyComponent<BarcodeScannerSheetProps>(
  () => import('./BarcodeScannerSheet').then((m) => m.default),
);

interface TrackingBarcodeScanButtonProps {
  onDetected: (result: ParsedShippingBarcode) => void;
  disabled?: boolean;
  testId?: string;
}

export function TrackingBarcodeScanButton({
  onDetected,
  disabled = false,
  testId,
}: TrackingBarcodeScanButtonProps) {
  const { dict } = useI18n();
  const s = dict.barcodeScanner;
  const [open, setOpen] = useState(false);
  const [everOpened, setEverOpened] = useState(false);

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        data-testid={testId ?? 'tracking-barcode-scan-btn'}
        title={s.scanBtnTitle}
        aria-label={s.scanBtnTitle}
        onClick={() => {
          setEverOpened(true);
          setOpen(true);
        }}
        className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#007AFF]/10 px-2.5 py-0.5 text-[11.5px] font-semibold text-[#007AFF] ring-1 ring-[#007AFF]/20 transition hover:bg-[#007AFF]/18 active:scale-95 disabled:opacity-40"
      >
        <ScanBarcode className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{s.scanBtn}</span>
      </button>

      {everOpened && (
        <LazyBarcodeScannerSheet
          open={open}
          onClose={() => setOpen(false)}
          onDetected={onDetected}
        />
      )}
    </>
  );
}
