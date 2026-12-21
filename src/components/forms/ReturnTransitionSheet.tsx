import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Mail, Store, Truck } from 'lucide-react';
import type { ReturnRecord } from '../../types/domain';
import type { ReturnTransitionDialogKind } from '../../lib/statusTransitions';
import {
  getDefaultTagForReturnTransition,
  resolveReturnDropoffCodeTag,
} from '../../lib/attachmentTags';
import { detectCarrier } from '../../lib/carrier';
import { resolveReturnCarrier } from '../../lib/google/schema';
import { todayDateString } from '../../lib/id';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { SheetModal } from '../ui/SheetModal';
import { TrackingBarcodeScanButton } from '../ui/TrackingBarcodeScanButton';
import { useAsyncModalGuard } from '../ui/useAsyncModalGuard';
import { ContextualAttachmentDropzone } from '../attachments/ContextualAttachmentDropzone';
import { buildTrackingAutoDetect } from '../attachments/DropzoneBarcodeAutoDetect';
import {
  flushStagedAttachments,
  useStagedAttachments,
} from '../attachments/useStagedAttachments';

interface ReturnTransitionSheetProps {
  open: boolean;
  onClose: () => void;
  ret: ReturnRecord | null;
  dialogKind: Exclude<ReturnTransitionDialogKind, 'none' | 'refunded'> | null;
  orderTitle?: string;
}

export function ReturnTransitionSheet({
  open,
  onClose,
  ret,
  dialogKind,
  orderTitle,
}: ReturnTransitionSheetProps) {
  const { dict, fmt } = useI18n();
  const {
    entities,
    busyMessage,
    updateReturnStatus,
    uploadAttachments,
  } = useAppStore();

  const [date, setDate] = useState(todayDateString());
  const [trackingNumber, setTrackingNumber] = useState('');
  const [trackingUrl, setTrackingUrl] = useState('');
  const [rmaNumber, setRmaNumber] = useState('');
  const [statusCommitted, setStatusCommitted] = useState(false);
  const staged = useStagedAttachments();
  const modalGuard = useAsyncModalGuard(open, `${ret?.return_id ?? ''}:${dialogKind ?? ''}`);
  const guardedClose = modalGuard.createGuardedClose(onClose);
  const isBusy = Boolean(busyMessage) || modalGuard.submitting;

  useEffect(() => {
    staged.reset();
    setStatusCommitted(false);
    if (!open || !ret || !dialogKind) {
      return;
    }
    setTrackingNumber(ret.tracking_number);
    setTrackingUrl(ret.tracking_url);
    setRmaNumber(ret.rma_number);
    // Align with statusTransitions (`recordDate: false` on mail `requested` & `return_completed`):
    // leave optional dates blank unless already recorded or entered by the user.
    if (dialogKind === 'requested') {
      setDate(ret.requested_date || '');
    } else if (dialogKind === 'shipped') {
      setDate(ret.ship_date || todayDateString());
    } else if (dialogKind === 'delivered') {
      setDate(ret.deliver_date || todayDateString());
    } else if (dialogKind === 'return_completed') {
      setDate(ret.completed_date || '');
    } else {
      setDate(ret.completed_date || todayDateString());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, ret?.return_id, dialogKind]);

  const detectedCarrier = useMemo(() => {
    const fromTracking = detectCarrier(trackingNumber, trackingUrl);
    if (fromTracking) return fromTracking;
    if (!ret) return '';
    const canonical = resolveReturnCarrier(ret, entities);
    return canonical.groupKey !== 'unknown' ? canonical.displayName : ret.carrier || '';
  }, [trackingNumber, trackingUrl, ret, entities]);

  if (!ret || !dialogKind) return null;

  const t = dict.transitions.ret;
  const isDateOptional = dialogKind === 'requested' || dialogKind === 'return_completed';
  const { drafts, hasCompressingDrafts } = staged;

  const title =
    dialogKind === 'requested'
      ? t.requestedTitle
      : dialogKind === 'shipped'
        ? t.shippedTitle
        : dialogKind === 'delivered'
          ? t.deliveredTitle
          : dialogKind === 'return_completed'
            ? t.completedTitle
            : t.inStoreCompletedTitle;
  const submitLabel =
    dialogKind === 'requested'
      ? t.requestedSubmit
      : dialogKind === 'shipped'
        ? t.shippedSubmit
        : dialogKind === 'delivered'
          ? t.deliveredSubmit
          : dialogKind === 'return_completed'
            ? t.completedSubmit
            : t.inStoreCompletedSubmit;
  const dateLabel =
    dialogKind === 'requested'
      ? t.requestedDateLabel
      : dialogKind === 'shipped'
        ? t.shipDateLabel
        : dialogKind === 'delivered'
          ? t.deliverDateLabel
          : dialogKind === 'return_completed'
            ? t.completedDateLabel
            : t.inStoreDateLabel;

  const primaryTag = getDefaultTagForReturnTransition(dialogKind);

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!statusCommitted && !isDateOptional && !date) || hasCompressingDrafts) return;

    await modalGuard.runGuardedAsync(async (isCurrent) => {
      const persistOpts = { awaitRemotePersist: drafts.length > 0 };
      staged.setUploadError(null);

      if (!statusCommitted) {
        let ok = false;
        if (dialogKind === 'requested') {
          ok = await updateReturnStatus(
            ret.return_id,
            'requested',
            {
              date,
              recordDate: Boolean(date),
              rma_number: rmaNumber,
              tracking_number: trackingNumber,
              tracking_url: trackingUrl,
            },
            persistOpts,
          );
        } else if (dialogKind === 'shipped') {
          ok = await updateReturnStatus(
            ret.return_id,
            'shipped',
            {
              date,
              tracking_number: trackingNumber,
              tracking_url: trackingUrl,
            },
            persistOpts,
          );
        } else if (dialogKind === 'delivered') {
          ok = await updateReturnStatus(ret.return_id, 'delivered', { date }, persistOpts);
        } else if (dialogKind === 'return_completed') {
          ok = await updateReturnStatus(
            ret.return_id,
            'return_completed',
            {
              date,
              recordDate: Boolean(date),
            },
            persistOpts,
          );
        } else {
          ok = await updateReturnStatus(
            ret.return_id,
            'return_completed',
            {
              date,
              rma_number: rmaNumber,
            },
            persistOpts,
          );
        }

        if (!ok || !isCurrent()) return;
        setStatusCommitted(true);
      }

      const uploadedOk = await flushStagedAttachments({
        staged,
        orderId: ret.order_id,
        targetType: 'return',
        targetId: ret.return_id,
        dateStr: date || todayDateString(),
        uploadAttachments,
        formatRetryHint: (count) => fmt(dict.attachments.uploadFailedRetryHint, { count }),
      });
      if (!uploadedOk || !isCurrent()) return;
      onClose();
    });
  };

  return (
    <SheetModal
      open={open}
      onClose={guardedClose}
      dismissDisabled={modalGuard.submitting}
      title={title}
      subtitle={orderTitle}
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
            form="return-transition-form"
            disabled={
              (!statusCommitted && !isDateOptional && !date) ||
              isBusy ||
              hasCompressingDrafts
            }
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#5856D6] px-5 py-2.5 text-[15px] font-semibold text-white shadow-sm transition hover:bg-[#4947C4] disabled:opacity-40 sm:flex-none"
          >
            <CheckCircle2 className="h-4.5 w-4.5" />
            {statusCommitted
              ? drafts.length > 0
                ? fmt(dict.attachments.retryUploadSubmit, { count: drafts.length })
                : dict.app.close
              : submitLabel}
          </button>
        </div>
      }
    >
      <form id="return-transition-form" onSubmit={handleConfirm} className="space-y-4">
        <div className="flex items-center gap-2.5 rounded-2xl bg-[#5856D6]/10 px-4 py-3 text-[13px] text-[#5856D6]">
          {ret.return_method === 'in_store' ? (
            <Store className="h-4 w-4 shrink-0" />
          ) : (
            <Mail className="h-4 w-4 shrink-0" />
          )}
          <span className="font-semibold">
            {ret.return_method === 'in_store'
              ? dict.status.returnMethod.in_store
              : dict.status.returnMethod.mail}
          </span>
        </div>

        <fieldset
          disabled={statusCommitted}
          className={statusCommitted ? 'ios-card divide-y divide-black/[0.07] overflow-hidden opacity-60' : 'ios-card divide-y divide-black/[0.07] overflow-hidden'}
        >
          <div className="p-3.5">
            <label className="block text-[12px] font-medium text-[#8E8E93]">{dateLabel}</label>
            <input
              type="date"
              required={!isDateOptional}
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="mt-1 w-full bg-transparent text-[#1C1C1E] focus:outline-none"
            />
          </div>

          {dialogKind === 'requested' && (
            <div className="p-3.5">
              <label className="block text-[12px] font-medium text-[#8E8E93]">
                {t.rmaOptional}
              </label>
              <input
                type="text"
                value={rmaNumber}
                onChange={(e) => setRmaNumber(e.target.value)}
                placeholder="RMA-..."
                className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
              />
            </div>
          )}

          {(dialogKind === 'shipped' || dialogKind === 'requested') && (
            <>
              <div className="p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[12px] font-medium text-[#8E8E93]">
                    {t.trackingOptional}
                  </label>
                  <div className="flex items-center gap-1.5">
                    {detectedCarrier && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#007AFF]/10 px-2 py-0.5 text-[11px] font-semibold text-[#007AFF]">
                        <Truck className="h-3 w-3" />
                        {detectedCarrier}
                      </span>
                    )}
                    <TrackingBarcodeScanButton
                      disabled={statusCommitted || isBusy}
                      testId="return-transition-scan-barcode-btn"
                      onDetected={(res) => {
                        setTrackingNumber(res.trackingNumber);
                        if (!trackingUrl.trim() && res.trackingUrl) {
                          setTrackingUrl(res.trackingUrl);
                        }
                      }}
                    />
                  </div>
                </div>
                <input
                  type="text"
                  value={trackingNumber}
                  onChange={(e) => setTrackingNumber(e.target.value)}
                  placeholder={dict.forms.ret.trackingNumberPlaceholder}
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

          {dialogKind === 'in_store_completed' && (
            <div className="p-3.5">
              <label className="block text-[12px] font-medium text-[#8E8E93]">
                {t.storeReceiptOptional}
              </label>
              <input
                type="text"
                value={rmaNumber}
                onChange={(e) => setRmaNumber(e.target.value)}
                placeholder={dict.forms.ret.storeFieldPlaceholder}
                className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
              />
            </div>
          )}
        </fieldset>

        <ContextualAttachmentDropzone
          active={open}
          controller={staged}
          primaryTag={primaryTag}
          resolveTagForFile={dialogKind === 'requested' ? resolveReturnDropoffCodeTag : undefined}
          trackingAutoDetect={buildTrackingAutoDetect({
            enabled: (dialogKind === 'shipped' || dialogKind === 'requested') && !statusCommitted,
            trackingNumber,
            trackingUrl,
            onTrackingNumberChange: setTrackingNumber,
            onTrackingUrlChange: setTrackingUrl,
          })}
          allowPdf
          pdfAutoNote={dialogKind === 'requested'}
          disabled={isBusy}
          testId="return-transition-attachments"
        />
      </form>
    </SheetModal>
  );
}
