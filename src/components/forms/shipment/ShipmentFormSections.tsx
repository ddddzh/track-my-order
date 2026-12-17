import { Check, Minus, Plus, RotateCcw, Truck } from 'lucide-react';
import type {
  EntityCandidate,
  ItemRecord,
  ShipmentStatus,
} from '../../../types/domain';
import { useI18n } from '../../../i18n';
import {
  applyManualCarrierChange,
  MetadataCombobox,
  type CarrierFieldState,
} from '../../ui/MetadataCombobox';
import { TrackingBarcodeScanButton } from '../../ui/TrackingBarcodeScanButton';

interface ShipmentLogisticsSectionProps {
  canEdit: boolean;
  trackingNumber: string;
  onTrackingNumberChange: (val: string) => void;
  trackingUrl: string;
  onTrackingUrlChange: (val: string) => void;
  detectedFromTracking: string;
  carrierState: CarrierFieldState;
  carrierCandidates: readonly EntityCandidate[];
  onCarrierStateChange: (next: CarrierFieldState) => void;
  label: string;
  onLabelChange: (val: string) => void;
  status: ShipmentStatus;
  onSelectStatus: (step: ShipmentStatus) => void;
  shipDate: string;
  onShipDateChange: (val: string) => void;
  deliverDate: string;
  onDeliverDateChange: (val: string) => void;
  notes: string;
  onNotesChange: (val: string) => void;
}

export function ShipmentLogisticsSection({
  canEdit,
  trackingNumber,
  onTrackingNumberChange,
  trackingUrl,
  onTrackingUrlChange,
  detectedFromTracking,
  carrierState,
  carrierCandidates,
  onCarrierStateChange,
  label,
  onLabelChange,
  status,
  onSelectStatus,
  shipDate,
  onShipDateChange,
  deliverDate,
  onDeliverDateChange,
  notes,
  onNotesChange,
}: ShipmentLogisticsSectionProps) {
  const { dict, fmt } = useI18n();
  const f = dict.forms.shipment;

  return (
    <section>
      <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
        {f.secLogistics}
      </h3>
      <div className="ios-card divide-y divide-black/[0.07] overflow-visible">
        <div className="p-3.5">
          <div className="flex items-center justify-between gap-2">
            <label className="text-[12px] font-medium text-[#8E8E93]">
              {f.trackingNumberLabel}
            </label>
            <div className="flex items-center gap-1.5">
              {detectedFromTracking && (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#007AFF]/10 px-2 py-0.5 text-[11px] font-semibold text-[#007AFF]">
                  <Truck className="h-3 w-3" aria-hidden="true" />
                  {fmt(f.autoCarrier, { carrier: detectedFromTracking })}
                </span>
              )}
              <TrackingBarcodeScanButton
                disabled={!canEdit}
                testId="shipment-form-scan-barcode-btn"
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

        <div className="p-3.5" data-shipment-carrier-field="true">
          <MetadataCombobox
            entityType="carrier"
            label={f.carrierField}
            value={carrierState.carrier}
            entityId={carrierState.carrierId}
            candidates={carrierCandidates}
            placeholder={detectedFromTracking || 'UPS / USPS / FedEx'}
            disabled={!canEdit}
            testId="shipment-carrier-combobox"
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

        <div className="p-3.5">
          <div className="flex items-center justify-between gap-2">
            <label className="block text-[12px] font-medium text-[#8E8E93]">{f.labelField}</label>
            {label.trim() && (
              <button
                type="button"
                onClick={() => onLabelChange('')}
                className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#6E6E73] hover:text-[#1C1C1E]"
              >
                <RotateCcw className="h-3 w-3" />
                {f.labelResetBtn}
              </button>
            )}
          </div>
          <input
            type="text"
            value={label}
            onChange={(e) => onLabelChange(e.target.value)}
            placeholder={f.labelPlaceholder}
            className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:outline-none"
          />
        </div>

        <div className="p-3.5">
          <label className="mb-2 block text-[12px] font-medium text-[#8E8E93]">
            {f.statusLabel}
          </label>
          <div className="grid grid-cols-3 rounded-[10px] bg-[#E5E5EA]/70 p-0.5 text-[13px] font-medium">
            {(['pending', 'shipped', 'delivered'] as const).map((step) => (
              <button
                key={step}
                type="button"
                onClick={() => onSelectStatus(step)}
                className={`rounded-[8px] py-1.5 transition ${
                  status === step
                    ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
                    : 'text-[#6E6E73]'
                }`}
              >
                {dict.status.shipment[step]}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 divide-x divide-black/[0.07]">
          <div className="p-3.5">
            <label className="block text-[12px] font-medium text-[#8E8E93]">
              {f.shipDateLabel}
            </label>
            <input
              type="date"
              value={shipDate}
              onChange={(e) => onShipDateChange(e.target.value)}
              className="mt-1 w-full bg-transparent text-[#1C1C1E] focus:outline-none"
            />
          </div>
          <div className="p-3.5">
            <label className="block text-[12px] font-medium text-[#8E8E93]">
              {f.deliverDateLabel}
            </label>
            <input
              type="date"
              value={deliverDate}
              onChange={(e) => onDeliverDateChange(e.target.value)}
              className="mt-1 w-full bg-transparent text-[#1C1C1E] focus:outline-none"
            />
          </div>
        </div>

        <div className="p-3.5">
          <input
            type="text"
            value={notes}
            onChange={(e) => onNotesChange(e.target.value)}
            placeholder={f.notesPlaceholder}
            className="w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
          />
        </div>
      </div>
    </section>
  );
}

interface ShipmentPoolItemGroupCardProps {
  title: string;
  accentHeading?: boolean;
  items: readonly ItemRecord[];
  emptyText: string;
  selectedQty: Readonly<Record<string, number>>;
  onToggleItem: (item: ItemRecord) => void;
  onAdjustQty: (item: ItemRecord, delta: number) => void;
  onToggleGroupAll: (items: readonly ItemRecord[], allSelected: boolean) => void;
}

function ShipmentPoolItemGroupCard({
  title,
  accentHeading = false,
  items,
  emptyText,
  selectedQty,
  onToggleItem,
  onAdjustQty,
  onToggleGroupAll,
}: ShipmentPoolItemGroupCardProps) {
  const { dict, fmt } = useI18n();
  const f = dict.forms.shipment;
  const allSelected = items.length > 0 && items.every((it) => (selectedQty[it.item_id] ?? 0) > 0);

  return (
    <section>
      <div className="mb-1.5 flex items-center justify-between px-1">
        <h3
          className={`text-[12px] font-semibold uppercase tracking-wide ${
            accentHeading ? 'text-[#007AFF]' : 'text-[#8E8E93]'
          }`}
        >
          {title}
        </h3>
        {items.length > 0 && (
          <button
            type="button"
            onClick={() => onToggleGroupAll(items, allSelected)}
            className="text-[13px] font-semibold text-[#007AFF]"
          >
            {allSelected ? f.clearAll : f.selectAll}
          </button>
        )}
      </div>

      {items.length === 0 ? (
        <div className="ios-card px-4 py-5 text-center text-[13px] text-[#8E8E93]">{emptyText}</div>
      ) : (
        <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
          {items.map((item) => {
            const chosen = selectedQty[item.item_id] ?? 0;
            const checked = chosen > 0;
            return (
              <div
                key={item.item_id}
                className="flex items-center justify-between gap-3 px-3.5 py-3"
              >
                <button
                  type="button"
                  onClick={() => onToggleItem(item)}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition ${
                      checked
                        ? 'border-[#007AFF] bg-[#007AFF] text-white'
                        : 'border-[#C7C7CC] bg-white'
                    }`}
                  >
                    {checked && <Check className="h-3.5 w-3.5 stroke-[3]" />}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-[14px] font-medium text-[#1C1C1E]">
                      {item.name}
                    </div>
                    <div className="truncate text-[12px] text-[#8E8E93]">
                      {[item.variant, item.sku, item.size].filter(Boolean).join(' · ')}
                      {item.quantity > 1 ? ` · ${fmt(f.qtyTotal, { qty: item.quantity })}` : ''}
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

interface ShipmentItemPoolSectionProps {
  isEditing: boolean;
  currentlyBoundItems: readonly ItemRecord[];
  unshippedItems: readonly ItemRecord[];
  selectedQty: Readonly<Record<string, number>>;
  onToggleItem: (item: ItemRecord) => void;
  onAdjustQty: (item: ItemRecord, delta: number) => void;
  onToggleGroupAll: (items: readonly ItemRecord[], allSelected: boolean) => void;
}

export function ShipmentItemPoolSection({
  isEditing,
  currentlyBoundItems,
  unshippedItems,
  selectedQty,
  onToggleItem,
  onAdjustQty,
  onToggleGroupAll,
}: ShipmentItemPoolSectionProps) {
  const { dict, fmt } = useI18n();
  const f = dict.forms.shipment;

  if (isEditing) {
    return (
      <>
        <ShipmentPoolItemGroupCard
          title={fmt(f.secBoundItems, { count: currentlyBoundItems.length })}
          accentHeading
          items={currentlyBoundItems}
          emptyText={f.emptyBoundItems}
          selectedQty={selectedQty}
          onToggleItem={onToggleItem}
          onAdjustQty={onAdjustQty}
          onToggleGroupAll={onToggleGroupAll}
        />
        <ShipmentPoolItemGroupCard
          title={fmt(f.secUnshippedAvailable, { count: unshippedItems.length })}
          items={unshippedItems}
          emptyText={f.emptyUnshippedAvailable}
          selectedQty={selectedQty}
          onToggleItem={onToggleItem}
          onAdjustQty={onAdjustQty}
          onToggleGroupAll={onToggleGroupAll}
        />
      </>
    );
  }

  return (
    <ShipmentPoolItemGroupCard
      title={fmt(f.secPool, { count: unshippedItems.length })}
      items={unshippedItems}
      emptyText={f.emptyPool}
      selectedQty={selectedQty}
      onToggleItem={onToggleItem}
      onAdjustQty={onAdjustQty}
      onToggleGroupAll={onToggleGroupAll}
    />
  );
}
