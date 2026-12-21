import { Truck } from 'lucide-react';
import type { EntityCandidate } from '../../types/domain';
import {
  applyManualCarrierChange,
  MetadataCombobox,
  type CarrierFieldState,
} from '../ui/MetadataCombobox';
import { TrackingBarcodeScanButton } from '../ui/TrackingBarcodeScanButton';

interface CarrierComboboxConfig {
  label: string;
  placeholder: string;
  carrierState: CarrierFieldState;
  candidates: readonly EntityCandidate[];
  onChange: (next: CarrierFieldState) => void;
  testId: string;
  wrapperDataAttr?: 'data-shipment-carrier-field' | 'data-return-carrier-field';
}

interface TrackingFieldsGroupProps {
  trackingNumberLabel: string;
  trackingNumberPlaceholder: string;
  trackingNumber: string;
  onTrackingNumberChange: (val: string) => void;
  trackingUrlLabel: string;
  trackingUrl: string;
  onTrackingUrlChange: (val: string) => void;
  detectedCarrierBadge?: string;
  showDetectedTruckIcon?: boolean;
  scanDisabled?: boolean;
  scanTestId: string;
  carrierCombobox?: CarrierComboboxConfig;
}

export function TrackingFieldsGroup({
  trackingNumberLabel,
  trackingNumberPlaceholder,
  trackingNumber,
  onTrackingNumberChange,
  trackingUrlLabel,
  trackingUrl,
  onTrackingUrlChange,
  detectedCarrierBadge,
  showDetectedTruckIcon = true,
  scanDisabled = false,
  scanTestId,
  carrierCombobox,
}: TrackingFieldsGroupProps) {
  const carrierFieldProps =
    carrierCombobox?.wrapperDataAttr === 'data-shipment-carrier-field'
      ? { 'data-shipment-carrier-field': 'true' }
      : carrierCombobox?.wrapperDataAttr === 'data-return-carrier-field'
        ? { 'data-return-carrier-field': 'true' }
        : {};

  return (
    <>
      <div className="p-3.5">
        <div className="flex items-center justify-between gap-2">
          <label className="text-[12px] font-medium text-[#8E8E93]">{trackingNumberLabel}</label>
          <div className="flex items-center gap-1.5">
            {detectedCarrierBadge && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#007AFF]/10 px-2 py-0.5 text-[11px] font-semibold text-[#007AFF]">
                {showDetectedTruckIcon && <Truck className="h-3 w-3" aria-hidden="true" />}
                {detectedCarrierBadge}
              </span>
            )}
            <TrackingBarcodeScanButton
              disabled={scanDisabled}
              testId={scanTestId}
              onDetected={(res) => {
                onTrackingNumberChange(res.trackingNumber);
                if (!trackingUrl.trim() && res.trackingUrl) {
                  onTrackingUrlChange(res.trackingUrl);
                }
              }}
            />
          </div>
        </div>
        <input
          type="text"
          value={trackingNumber}
          onChange={(e) => onTrackingNumberChange(e.target.value)}
          placeholder={trackingNumberPlaceholder}
          className="mt-1 w-full bg-transparent font-mono text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
        />
      </div>

      {carrierCombobox && (
        <div className="p-3.5" {...carrierFieldProps}>
          <MetadataCombobox
            entityType="carrier"
            label={carrierCombobox.label}
            value={carrierCombobox.carrierState.carrier}
            entityId={carrierCombobox.carrierState.carrierId}
            candidates={carrierCombobox.candidates}
            placeholder={carrierCombobox.placeholder}
            disabled={scanDisabled}
            testId={carrierCombobox.testId}
            onChange={(next) => carrierCombobox.onChange(applyManualCarrierChange(next))}
          />
        </div>
      )}

      <div className="p-3.5">
        <label className="block text-[12px] font-medium text-[#8E8E93]">{trackingUrlLabel}</label>
        <input
          type="text"
          value={trackingUrl}
          onChange={(e) => onTrackingUrlChange(e.target.value)}
          placeholder="https://..."
          className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
        />
      </div>
    </>
  );
}
