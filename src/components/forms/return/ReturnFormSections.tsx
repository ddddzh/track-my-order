import { Check, Minus, Plus, Sparkles, Truck } from 'lucide-react';
import type {
  EntityCandidate,
  ItemRecord,
  ReturnMethod,
  ReturnStatus,
} from '../../../types/domain';
import { resolveItemImageUrl } from '../../../lib/itemImage';
import type { computeRefundSuggestions } from '../../../lib/refundEstimator';
import { useI18n } from '../../../i18n';
import { ItemThumbnail } from '../../ui/ItemThumbnail';
import {
  applyManualCarrierChange,
  MetadataCombobox,
  type CarrierFieldState,
} from '../../ui/MetadataCombobox';
import { TrackingBarcodeScanButton } from '../../ui/TrackingBarcodeScanButton';

interface ReturnItemPickerSectionProps {
  eligibleItems: readonly ItemRecord[];
  allDbItems: readonly ItemRecord[];
  selectedQty: Readonly<Record<string, number>>;
  onToggleItem: (item: ItemRecord) => void;
  onAdjustQty: (item: ItemRecord, delta: number) => void;
}

export function ReturnItemPickerSection({
  eligibleItems,
  allDbItems,
  selectedQty,
  onToggleItem,
  onAdjustQty,
}: ReturnItemPickerSectionProps) {
  const { dict, fmt } = useI18n();
  const f = dict.forms.ret;

  return (
    <section>
      <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
        {f.secItems}
      </h3>
      {eligibleItems.length === 0 ? (
        <div className="ios-card px-4 py-6 text-center text-[13px] text-[#8E8E93]">
          {f.emptyItems}
        </div>
      ) : (
        <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
          {eligibleItems.map((item) => {
            const chosen = selectedQty[item.item_id] ?? 0;
            const checked = chosen > 0;
            const thumbUrl = resolveItemImageUrl(item, allDbItems);
            return (
              <div
                key={item.item_id}
                className="flex items-center justify-between gap-3 px-3.5 py-3"
              >
                <button
                  type="button"
                  onClick={() => onToggleItem(item)}
                  className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                >
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition ${
                      checked
                        ? 'border-[#5856D6] bg-[#5856D6] text-white'
                        : 'border-[#C7C7CC] bg-white'
                    }`}
                  >
                    {checked && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                  </span>
                  <ItemThumbnail
                    imageUrl={thumbUrl}
                    alt={item.name}
                    size="sm"
                    previewable={false}
                  />
                  <div className="min-w-0">
                    <div className="truncate text-[14px] font-medium text-[#1C1C1E]">
                      {item.name}
                    </div>
                    <div className="truncate text-[12px] text-[#8E8E93]">
                      {[item.variant, item.sku, item.size].filter(Boolean).join(' · ')}
                      {item.quantity > 1
                        ? ` · ${fmt(dict.forms.shipment.qtyTotal, { qty: item.quantity })}`
                        : ''}
                    </div>
                  </div>
                </button>

                {item.quantity > 1 && (
                  <div className="flex shrink-0 items-center gap-1.5 rounded-full bg-[#F2F2F7] px-1.5 py-1">
                    <button
                      type="button"
                      onClick={() => onAdjustQty(item, -1)}
                      className="flex h-6 w-6 items-center justify-center rounded-full bg-white text-[#3A3A3C] shadow-sm"
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <span className="min-w-[32px] text-center text-[12px] font-semibold tabular-nums text-[#1C1C1E]">
                      {chosen}/{item.quantity}
                    </span>
                    <button
                      type="button"
                      onClick={() => onAdjustQty(item, 1)}
                      className="flex h-6 w-6 items-center justify-center rounded-full bg-white text-[#3A3A3C] shadow-sm"
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

interface ReturnDetailsFieldsSectionProps {
  canEdit: boolean;
  returnMethod: ReturnMethod;
  status: ReturnStatus;
  steps: readonly ReturnStatus[];
  onSelectStatus: (step: ReturnStatus) => void;
  refundAmount: string;
  onRefundAmountChange: (val: string) => void;
  refundSuggestions: ReturnType<typeof computeRefundSuggestions>;
  rmaNumber: string;
  onRmaNumberChange: (val: string) => void;
  trackingNumber: string;
  onTrackingNumberChange: (val: string) => void;
  trackingUrl: string;
  onTrackingUrlChange: (val: string) => void;
  detectedFromTracking: string;
  carrierState: CarrierFieldState;
  carrierCandidates: readonly EntityCandidate[];
  onCarrierStateChange: (next: CarrierFieldState) => void;
  notes: string;
  onNotesChange: (val: string) => void;
}

export function ReturnDetailsFieldsSection({
  canEdit,
  returnMethod,
  status,
  steps,
  onSelectStatus,
  refundAmount,
  onRefundAmountChange,
  refundSuggestions,
  rmaNumber,
  onRmaNumberChange,
  trackingNumber,
  onTrackingNumberChange,
  trackingUrl,
  onTrackingUrlChange,
  detectedFromTracking,
  carrierState,
  carrierCandidates,
  onCarrierStateChange,
  notes,
  onNotesChange,
}: ReturnDetailsFieldsSectionProps) {
  const { dict, fmt } = useI18n();
  const f = dict.forms.ret;

  return (
    <section className="ios-card divide-y divide-black/[0.07] overflow-visible">
      <div className="p-3.5">
        <label className="mb-2 block text-[12px] font-medium text-[#8E8E93]">{f.statusLabel}</label>
        <div className="flex flex-wrap gap-1.5">
          {steps.map((step) => (
            <button
              key={step}
              type="button"
              onClick={() => onSelectStatus(step)}
              className={`rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${
                status === step
                  ? step === 'refunded'
                    ? 'bg-[#34C759] text-white'
                    : 'bg-[#5856D6] text-white'
                  : 'bg-[#F2F2F7] text-[#3A3A3C] hover:bg-[#E5E5EA]'
              }`}
            >
              {dict.status.returnStatus[step]}
            </button>
          ))}
        </div>
      </div>

      <div className="p-3.5">
        <div className="flex items-center justify-between">
          <label className="text-[12px] font-medium text-[#8E8E93]">{f.refundLabel}</label>
          {refundAmount && (
            <button
              type="button"
              onClick={() => onRefundAmountChange('')}
              className="text-[11px] font-medium text-[#8E8E93] hover:text-[#1C1C1E]"
            >
              {f.clearRefund}
            </button>
          )}
        </div>
        <div className="mt-1 flex items-center gap-1">
          <span className="text-[#8E8E93]">$</span>
          <input
            type="text"
            inputMode="decimal"
            value={refundAmount}
            onChange={(e) => onRefundAmountChange(e.target.value)}
            placeholder={f.refundPlaceholder}
            className="w-full bg-transparent tabular-nums text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
          />
        </div>

        {refundSuggestions.length > 0 && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <Sparkles className="h-3.5 w-3.5 text-[#5856D6]" />
            {refundSuggestions.map((s) => (
              <button
                key={s.label}
                type="button"
                title={s.hint}
                onClick={() => onRefundAmountChange(String(s.amount))}
                className="rounded-full bg-[#5856D6]/10 px-2.5 py-1 text-[11px] font-semibold text-[#5856D6] transition hover:bg-[#5856D6]/18"
              >
                {s.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="p-3.5">
        <label className="block text-[12px] font-medium text-[#8E8E93]">
          {returnMethod === 'in_store' ? f.storeFieldLabel : f.rmaFieldLabel}
        </label>
        <input
          type="text"
          value={rmaNumber}
          onChange={(e) => onRmaNumberChange(e.target.value)}
          placeholder={returnMethod === 'in_store' ? f.storeFieldPlaceholder : 'RMA-...'}
          className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
        />
      </div>

      {returnMethod === 'mail' && (
        <>
          <div className="p-3.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[12px] font-medium text-[#8E8E93]">
                {f.trackingNumberLabel}
              </label>
              <div className="flex items-center gap-1.5">
                {detectedFromTracking && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#007AFF]/10 px-2 py-0.5 text-[11px] font-semibold text-[#007AFF]">
                    <Truck className="h-3 w-3" aria-hidden="true" />
                    {fmt(dict.forms.shipment.autoCarrier, { carrier: detectedFromTracking })}
                  </span>
                )}
                <TrackingBarcodeScanButton
                  disabled={!canEdit}
                  testId="return-form-scan-barcode-btn"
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
              placeholder={f.trackingNumberPlaceholder}
              className="mt-1 w-full bg-transparent font-mono text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
            />
          </div>

          <div className="p-3.5" data-return-carrier-field="true">
            <MetadataCombobox
              entityType="carrier"
              label={f.carrierLabel}
              value={carrierState.carrier}
              entityId={carrierState.carrierId}
              candidates={carrierCandidates}
              placeholder={detectedFromTracking || f.carrierPlaceholder}
              disabled={!canEdit}
              testId="return-carrier-combobox"
              onChange={(next) => onCarrierStateChange(applyManualCarrierChange(next))}
            />
          </div>

          <div className="p-3.5">
            <label className="block text-[12px] font-medium text-[#8E8E93]">
              {f.trackingUrlLabel}
            </label>
            <input
              type="text"
              value={trackingUrl}
              onChange={(e) => onTrackingUrlChange(e.target.value)}
              placeholder="https://..."
              className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
            />
          </div>
        </>
      )}

      <div className="p-3.5">
        <input
          type="text"
          value={notes}
          onChange={(e) => onNotesChange(e.target.value)}
          placeholder={f.notesPlaceholder}
          className="w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
        />
      </div>
    </section>
  );
}

interface ReturnEditDatesSectionProps {
  returnMethod: ReturnMethod;
  requestedDate: string;
  onRequestedDateChange: (val: string) => void;
  packedDate: string;
  onPackedDateChange: (val: string) => void;
  shipDate: string;
  onShipDateChange: (val: string) => void;
  deliverDate: string;
  onDeliverDateChange: (val: string) => void;
  completedDate: string;
  onCompletedDateChange: (val: string) => void;
  refundedDate: string;
  onRefundedDateChange: (val: string) => void;
}

export function ReturnEditDatesSection({
  returnMethod,
  requestedDate,
  onRequestedDateChange,
  packedDate,
  onPackedDateChange,
  shipDate,
  onShipDateChange,
  deliverDate,
  onDeliverDateChange,
  completedDate,
  onCompletedDateChange,
  refundedDate,
  onRefundedDateChange,
}: ReturnEditDatesSectionProps) {
  const { dict } = useI18n();
  const f = dict.forms.ret;

  return (
    <section>
      <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
        {f.secDates}
      </h3>
      <div className="ios-card grid grid-cols-2 divide-x divide-y divide-black/[0.07] overflow-hidden">
        {returnMethod === 'mail' && (
          <>
            <div className="p-3">
              <label className="block text-[11px] text-[#8E8E93]">{f.dateRequested}</label>
              <input
                type="date"
                value={requestedDate}
                onChange={(e) => onRequestedDateChange(e.target.value)}
                className="mt-1 w-full bg-transparent text-[#1C1C1E] focus:outline-none"
              />
            </div>
            <div className="p-3">
              <label className="block text-[11px] text-[#8E8E93]">{f.datePacked}</label>
              <input
                type="date"
                value={packedDate}
                onChange={(e) => onPackedDateChange(e.target.value)}
                className="mt-1 w-full bg-transparent text-[#1C1C1E] focus:outline-none"
              />
            </div>
            <div className="p-3">
              <label className="block text-[11px] text-[#8E8E93]">{f.dateShipped}</label>
              <input
                type="date"
                value={shipDate}
                onChange={(e) => onShipDateChange(e.target.value)}
                className="mt-1 w-full bg-transparent text-[#1C1C1E] focus:outline-none"
              />
            </div>
            <div className="p-3">
              <label className="block text-[11px] text-[#8E8E93]">{f.dateDelivered}</label>
              <input
                type="date"
                value={deliverDate}
                onChange={(e) => onDeliverDateChange(e.target.value)}
                className="mt-1 w-full bg-transparent text-[#1C1C1E] focus:outline-none"
              />
            </div>
          </>
        )}
        <div className="p-3">
          <label className="block text-[11px] text-[#8E8E93]">{f.dateCompleted}</label>
          <input
            type="date"
            value={completedDate}
            onChange={(e) => onCompletedDateChange(e.target.value)}
            className="mt-1 w-full bg-transparent text-[#1C1C1E] focus:outline-none"
          />
        </div>
        <div className="p-3">
          <label className="block text-[11px] text-[#8E8E93]">{f.dateRefunded}</label>
          <input
            type="date"
            value={refundedDate}
            onChange={(e) => onRefundedDateChange(e.target.value)}
            className="mt-1 w-full bg-transparent text-[#1C1C1E] focus:outline-none"
          />
        </div>
      </div>
    </section>
  );
}
