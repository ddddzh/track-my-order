import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Truck } from 'lucide-react';
import type {
  CanonicalAttachmentTag,
  EntityRecord,
  ShipmentRecord,
  ShipmentStatus,
} from '../../types/domain';
import type { TranslationDict } from '../../i18n/en';
import { detectCarrier } from '../../lib/carrier';
import { resolveShipmentCarrier } from '../../lib/google/schema';
import { todayDateString } from '../../lib/id';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { SheetModal } from '../ui/SheetModal';
import { useAsyncModalGuard } from '../ui/useAsyncModalGuard';
import { ContextualAttachmentDropzone } from '../attachments/ContextualAttachmentDropzone';
import { buildTrackingAutoDetect } from '../attachments/DropzoneBarcodeAutoDetect';
import {
  flushStagedAttachments,
  useStagedAttachments,
} from '../attachments/useStagedAttachments';
import { TrackingFieldsGroup } from './TrackingFieldsGroup';

function resolveCanonicalShipmentCarrierName(
  shipment: ShipmentRecord | null,
  entities: readonly EntityRecord[],
): string {
  if (!shipment) return '';
  const canonical = resolveShipmentCarrier(shipment, entities);
  return canonical.groupKey !== 'unknown' ? canonical.displayName : shipment.carrier || '';
}

function resolveShipmentTransitionSubmitLabel(params: {
  statusCommitted: boolean;
  draftCount: number;
  isDelivered: boolean;
  dict: TranslationDict;
  fmt: (template: string, vars: Record<string, string | number>) => string;
}): string {
  const { statusCommitted, draftCount, isDelivered, dict, fmt } = params;
  if (statusCommitted) {
    return draftCount > 0
      ? fmt(dict.attachments.retryUploadSubmit, { count: draftCount })
      : dict.app.close;
  }
  return isDelivered
    ? dict.transitions.shipment.deliveredSubmit
    : dict.transitions.shipment.shippedSubmit;
}

interface ShipmentTransitionFieldsCardProps {
  shipment: ShipmentRecord;
  canonicalShipmentCarrier: string;
  isDelivered: boolean;
  date: string;
  onDateChange: (val: string) => void;
  trackingNumber: string;
  onTrackingNumberChange: (val: string) => void;
  trackingUrl: string;
  onTrackingUrlChange: (val: string) => void;
  detectedCarrier: string;
  statusCommitted: boolean;
  isBusy: boolean;
}

function ShipmentTransitionFieldsCard({
  shipment,
  canonicalShipmentCarrier,
  isDelivered,
  date,
  onDateChange,
  trackingNumber,
  onTrackingNumberChange,
  trackingUrl,
  onTrackingUrlChange,
  detectedCarrier,
  statusCommitted,
  isBusy,
}: ShipmentTransitionFieldsCardProps) {
  const { dict } = useI18n();
  const t = dict.transitions.shipment;
  const metaSummary = [canonicalShipmentCarrier, shipment.tracking_number]
    .filter(Boolean)
    .join(' · ');

  return (
    <>
      <div className="flex items-center gap-2.5 rounded-2xl bg-[#007AFF]/[0.08] px-4 py-3 text-[13px] text-[#0055B8]">
        <Truck className="h-4 w-4 shrink-0" />
        <div className="min-w-0">
          <span className="font-semibold">{shipment.label || dict.detail.parcelFallback}</span>
          {metaSummary && (
            <span className="ml-2 font-mono text-[12px] opacity-85">{metaSummary}</span>
          )}
        </div>
      </div>

      <fieldset
        disabled={statusCommitted}
        className={
          statusCommitted
            ? 'ios-card divide-y divide-black/[0.07] overflow-hidden opacity-60'
            : 'ios-card divide-y divide-black/[0.07] overflow-hidden'
        }
      >
        <div className="p-3.5">
          <label className="block text-[12px] font-medium text-[#8E8E93]">
            {isDelivered ? t.deliverDateLabel : t.shipDateLabel}
          </label>
          <input
            type="date"
            required
            value={date}
            onChange={(e) => onDateChange(e.target.value)}
            className="mt-1 w-full bg-transparent text-[#1C1C1E] focus:outline-none"
          />
        </div>

        {!isDelivered && (
          <TrackingFieldsGroup
            trackingNumberLabel={t.trackingOptional}
            trackingNumberPlaceholder={dict.forms.shipment.trackingNumberPlaceholder}
            trackingNumber={trackingNumber}
            onTrackingNumberChange={onTrackingNumberChange}
            trackingUrlLabel={t.trackingUrlOptional}
            trackingUrl={trackingUrl}
            onTrackingUrlChange={onTrackingUrlChange}
            detectedCarrierBadge={detectedCarrier || undefined}
            showDetectedTruckIcon={false}
            scanDisabled={statusCommitted || isBusy}
            scanTestId="shipment-transition-scan-barcode-btn"
          />
        )}
      </fieldset>
    </>
  );
}

interface ShipmentTransitionSheetProps {
  open: boolean;
  onClose: () => void;
  shipment: ShipmentRecord | null;
  targetStatus: Extract<ShipmentStatus, 'shipped' | 'delivered'> | null;
  orderTitle?: string;
}

export function ShipmentTransitionSheet({
  open,
  onClose,
  shipment,
  targetStatus,
  orderTitle,
}: ShipmentTransitionSheetProps) {
  const { dict, fmt } = useI18n();
  const { entities, busyMessage, updateShipmentStatus, uploadAttachments } = useAppStore();

  const [date, setDate] = useState(todayDateString());
  const [trackingNumber, setTrackingNumber] = useState('');
  const [trackingUrl, setTrackingUrl] = useState('');
  const [deliveredTagMode, setDeliveredTagMode] =
    useState<CanonicalAttachmentTag>('delivery_proof');
  const [statusCommitted, setStatusCommitted] = useState(false);
  const staged = useStagedAttachments();
  const modalGuard = useAsyncModalGuard(
    open,
    `${shipment?.shipment_id ?? ''}:${targetStatus ?? ''}`,
  );
  const guardedClose = modalGuard.createGuardedClose(onClose);
  const isBusy = Boolean(busyMessage) || modalGuard.submitting;

  useEffect(() => {
    staged.reset();
    setStatusCommitted(false);
    if (!open || !shipment || !targetStatus) return;
    setDeliveredTagMode('delivery_proof');
    const initialDate =
      targetStatus === 'shipped' ? shipment.ship_date : shipment.deliver_date;
    setDate(initialDate || todayDateString());
    setTrackingNumber(shipment.tracking_number);
    setTrackingUrl(shipment.tracking_url);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, shipment?.shipment_id, targetStatus]);

  const canonicalShipmentCarrier = useMemo(
    () => resolveCanonicalShipmentCarrierName(shipment, entities),
    [shipment, entities],
  );

  const detectedCarrier = useMemo(
    () => detectCarrier(trackingNumber, trackingUrl) || canonicalShipmentCarrier,
    [trackingNumber, trackingUrl, canonicalShipmentCarrier],
  );

  if (!shipment || !targetStatus) return null;

  const t = dict.transitions.shipment;
  const isDelivered = targetStatus === 'delivered';
  const { drafts, hasCompressingDrafts } = staged;

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!statusCommitted && !date) || hasCompressingDrafts) return;

    await modalGuard.runGuardedAsync(async (isCurrent) => {
      staged.setUploadError(null);
      if (!statusCommitted) {
        const meta =
          targetStatus === 'shipped'
            ? { date, tracking_number: trackingNumber, tracking_url: trackingUrl }
            : { date };
        const ok = await updateShipmentStatus(shipment.shipment_id, targetStatus, meta, {
          awaitRemotePersist: drafts.length > 0,
        });
        if (!ok || !isCurrent()) return;
        setStatusCommitted(true);
      }

      const uploadedOk = await flushStagedAttachments({
        staged,
        orderId: shipment.order_id,
        targetType: 'shipment',
        targetId: shipment.shipment_id,
        dateStr: date,
        uploadAttachments,
        formatRetryHint: (count) => fmt(dict.attachments.uploadFailedRetryHint, { count }),
      });
      if (!uploadedOk || !isCurrent()) return;
      onClose();
    });
  };

  const submitLabel = resolveShipmentTransitionSubmitLabel({
    statusCommitted,
    draftCount: drafts.length,
    isDelivered,
    dict,
    fmt,
  });

  return (
    <SheetModal
      open={open}
      onClose={guardedClose}
      dismissDisabled={modalGuard.submitting}
      title={isDelivered ? t.deliveredTitle : t.shippedTitle}
      subtitle={orderTitle || shipment.label || dict.detail.parcelFallback}
      footer={
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            disabled={modalGuard.submitting}
            onClick={guardedClose}
            className="rounded-xl px-4 py-2.5 text-[15px] font-medium text-[#6E6E73] hover:bg-black/[0.05] disabled:opacity-40"
          >
            {statusCommitted ? dict.attachments.doneSkipAttachments : dict.app.cancel}
          </button>
          <button
            type="submit"
            form="shipment-transition-form"
            disabled={(!statusCommitted && !date) || isBusy || hasCompressingDrafts}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl px-5 py-2.5 text-[15px] font-semibold text-white shadow-sm transition disabled:opacity-40 sm:flex-none ${
              isDelivered
                ? 'bg-[#34C759] hover:bg-[#2DB84E]'
                : 'bg-[#007AFF] hover:bg-[#0066D6]'
            }`}
          >
            {isDelivered ? <CheckCircle2 className="h-4.5 w-4.5" /> : <Truck className="h-4.5 w-4.5" />}
            {submitLabel}
          </button>
        </div>
      }
    >
      <form id="shipment-transition-form" onSubmit={handleConfirm} className="space-y-4">
        <ShipmentTransitionFieldsCard
          shipment={shipment}
          canonicalShipmentCarrier={canonicalShipmentCarrier}
          isDelivered={isDelivered}
          date={date}
          onDateChange={setDate}
          trackingNumber={trackingNumber}
          onTrackingNumberChange={setTrackingNumber}
          trackingUrl={trackingUrl}
          onTrackingUrlChange={setTrackingUrl}
          detectedCarrier={detectedCarrier}
          statusCommitted={statusCommitted}
          isBusy={isBusy}
        />

        <ContextualAttachmentDropzone
          active={open}
          controller={staged}
          primaryTag={isDelivered ? 'delivery_proof' : 'shipment_proof'}
          quickTagOptions={isDelivered ? ['delivery_proof', 'received_photo'] : undefined}
          selectedQuickTag={isDelivered ? deliveredTagMode : undefined}
          onSelectQuickTag={isDelivered ? setDeliveredTagMode : undefined}
          trackingAutoDetect={buildTrackingAutoDetect({
            enabled: !isDelivered && !statusCommitted,
            trackingNumber,
            trackingUrl,
            onTrackingNumberChange: setTrackingNumber,
            onTrackingUrlChange: setTrackingUrl,
          })}
          allowPdf
          disabled={isBusy}
          testId="shipment-transition-attachments"
        />
      </form>
    </SheetModal>
  );
}
