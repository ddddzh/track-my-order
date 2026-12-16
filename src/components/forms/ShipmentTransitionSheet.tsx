import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Truck } from 'lucide-react';
import type {
  CanonicalAttachmentTag,
  ShipmentRecord,
  ShipmentStatus,
} from '../../types/domain';
import { detectCarrier } from '../../lib/carrier';
import { todayDateString } from '../../lib/id';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { SheetModal } from '../ui/SheetModal';
import { ContextualAttachmentDropzone } from '../attachments/ContextualAttachmentDropzone';
import {
  stagedDraftsToUploadItems,
  useStagedAttachments,
} from '../attachments/useStagedAttachments';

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
  const {
    busyMessage,
    updateShipmentStatus,
    uploadAttachments,
  } = useAppStore();

  const [date, setDate] = useState(todayDateString());
  const [trackingNumber, setTrackingNumber] = useState('');
  const [trackingUrl, setTrackingUrl] = useState('');
  const [deliveredTagMode, setDeliveredTagMode] = useState<CanonicalAttachmentTag>('delivery_proof');
  const [statusCommitted, setStatusCommitted] = useState(false);
  const staged = useStagedAttachments();

  useEffect(() => {
    staged.reset();
    setStatusCommitted(false);
    if (!open || !shipment || !targetStatus) {
      return;
    }
    setDeliveredTagMode('delivery_proof');
    if (targetStatus === 'shipped') {
      setDate(shipment.ship_date || todayDateString());
      setTrackingNumber(shipment.tracking_number);
      setTrackingUrl(shipment.tracking_url);
    } else {
      setDate(shipment.deliver_date || todayDateString());
      setTrackingNumber(shipment.tracking_number);
      setTrackingUrl(shipment.tracking_url);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, shipment?.shipment_id, targetStatus]);

  const detectedCarrier = useMemo(
    () => detectCarrier(trackingNumber, trackingUrl) || shipment?.carrier || '',
    [trackingNumber, trackingUrl, shipment?.carrier],
  );

  if (!shipment || !targetStatus) return null;

  const t = dict.transitions.shipment;
  const isDelivered = targetStatus === 'delivered';
  const { drafts, hasCompressingDrafts } = staged;

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!statusCommitted && !date) || hasCompressingDrafts) return;

    staged.setUploadError(null);
    if (!statusCommitted) {
      const ok = await updateShipmentStatus(
        shipment.shipment_id,
        targetStatus,
        {
          date,
          ...(targetStatus === 'shipped'
            ? { tracking_number: trackingNumber, tracking_url: trackingUrl }
            : {}),
        },
        { awaitRemotePersist: drafts.length > 0 },
      );
      if (!ok) return;
      setStatusCommitted(true);
    }

    if (drafts.length > 0) {
      const uploadItems = stagedDraftsToUploadItems(drafts, 'shipment', shipment.shipment_id, {
        dateStr: date,
      });
      const res = await uploadAttachments(shipment.order_id, uploadItems, {
        silentSuccessToast: true,
      });
      if (res.uploadedDraftIds.length > 0) {
        staged.pruneUploadedDrafts(res.uploadedDraftIds);
      }
      if (res.failed.length > 0) {
        staged.setUploadError(
          `${fmt(dict.attachments.uploadFailedRetryHint, { count: res.failed.length })} (${res.failed
            .map((f) => `${f.fileName}: ${f.reason}`)
            .join(' · ')})`,
        );
        return;
      }
      staged.reset();
    }
    onClose();
  };

  return (
    <SheetModal
      open={open}
      onClose={onClose}
      title={isDelivered ? t.deliveredTitle : t.shippedTitle}
      subtitle={orderTitle || shipment.label || dict.detail.parcelFallback}
      footer={
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2.5 text-[15px] font-medium text-[#6E6E73] hover:bg-black/[0.05]"
          >
            {statusCommitted ? dict.attachments.doneSkipAttachments : dict.app.cancel}
          </button>
          <button
            type="submit"
            form="shipment-transition-form"
            disabled={(!statusCommitted && !date) || Boolean(busyMessage) || hasCompressingDrafts}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl px-5 py-2.5 text-[15px] font-semibold text-white shadow-sm transition disabled:opacity-40 sm:flex-none ${
              isDelivered
                ? 'bg-[#34C759] hover:bg-[#2DB84E]'
                : 'bg-[#007AFF] hover:bg-[#0066D6]'
            }`}
          >
            {isDelivered ? (
              <CheckCircle2 className="h-4.5 w-4.5" />
            ) : (
              <Truck className="h-4.5 w-4.5" />
            )}
            {statusCommitted
              ? drafts.length > 0
                ? fmt(dict.attachments.retryUploadSubmit, { count: drafts.length })
                : dict.app.close
              : isDelivered
                ? t.deliveredSubmit
                : t.shippedSubmit}
          </button>
        </div>
      }
    >
      <form id="shipment-transition-form" onSubmit={handleConfirm} className="space-y-4">
        <div className="flex items-center gap-2.5 rounded-2xl bg-[#007AFF]/[0.08] px-4 py-3 text-[13px] text-[#0055B8]">
          <Truck className="h-4 w-4 shrink-0" />
          <div className="min-w-0">
            <span className="font-semibold">
              {shipment.label || dict.detail.parcelFallback}
            </span>
            {(shipment.carrier || shipment.tracking_number) && (
              <span className="ml-2 font-mono text-[12px] opacity-85">
                {[shipment.carrier, shipment.tracking_number].filter(Boolean).join(' · ')}
              </span>
            )}
          </div>
        </div>

        <fieldset
          disabled={statusCommitted}
          className={statusCommitted ? 'ios-card divide-y divide-black/[0.07] overflow-hidden opacity-60' : 'ios-card divide-y divide-black/[0.07] overflow-hidden'}
        >
          <div className="p-3.5">
            <label className="block text-[12px] font-medium text-[#8E8E93]">
              {isDelivered ? t.deliverDateLabel : t.shipDateLabel}
            </label>
            <input
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="mt-1 w-full bg-transparent text-[#1C1C1E] focus:outline-none"
            />
          </div>

          {!isDelivered && (
            <>
              <div className="p-3.5">
                <div className="flex items-center justify-between">
                  <label className="text-[12px] font-medium text-[#8E8E93]">
                    {t.trackingOptional}
                  </label>
                  {detectedCarrier && (
                    <span className="rounded-full bg-[#007AFF]/10 px-2 py-0.5 text-[11px] font-semibold text-[#007AFF]">
                      {detectedCarrier}
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  value={trackingNumber}
                  onChange={(e) => setTrackingNumber(e.target.value)}
                  placeholder={dict.forms.shipment.trackingNumberPlaceholder}
                  className="mt-1 w-full bg-transparent font-mono text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
                />
              </div>

              <div className="p-3.5">
                <label className="block text-[12px] font-medium text-[#8E8E93]">
                  {t.trackingUrlOptional}
                </label>
                <input
                  type="text"
                  value={trackingUrl}
                  onChange={(e) => setTrackingUrl(e.target.value)}
                  placeholder="https://..."
                  className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
                />
              </div>
            </>
          )}
        </fieldset>

        <ContextualAttachmentDropzone
          active={open}
          controller={staged}
          primaryTag={isDelivered ? 'delivery_proof' : 'shipment_proof'}
          quickTagOptions={isDelivered ? ['delivery_proof', 'received_photo'] : undefined}
          selectedQuickTag={isDelivered ? deliveredTagMode : undefined}
          onSelectQuickTag={isDelivered ? setDeliveredTagMode : undefined}
          allowPdf
          disabled={Boolean(busyMessage)}
          testId="shipment-transition-attachments"
        />
      </form>
    </SheetModal>
  );
}
