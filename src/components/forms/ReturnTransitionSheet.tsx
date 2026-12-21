import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Mail, Store } from 'lucide-react';
import type { EntityRecord, ReturnRecord, ReturnStatus } from '../../types/domain';
import type { TranslationDict } from '../../i18n/en';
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
import { useAsyncModalGuard } from '../ui/useAsyncModalGuard';
import { ContextualAttachmentDropzone } from '../attachments/ContextualAttachmentDropzone';
import { buildTrackingAutoDetect } from '../attachments/DropzoneBarcodeAutoDetect';
import {
  flushStagedAttachments,
  useStagedAttachments,
} from '../attachments/useStagedAttachments';
import { TrackingFieldsGroup } from './TrackingFieldsGroup';

type ActiveReturnTransitionKind = Exclude<ReturnTransitionDialogKind, 'none' | 'refunded'>;

function resolveInitialReturnTransitionDate(
  ret: ReturnRecord,
  dialogKind: ActiveReturnTransitionKind,
): string {
  switch (dialogKind) {
    case 'requested':
      return ret.requested_date || '';
    case 'shipped':
      return ret.ship_date || todayDateString();
    case 'delivered':
      return ret.deliver_date || todayDateString();
    case 'return_completed':
      return ret.completed_date || '';
    case 'in_store_completed':
      return ret.completed_date || todayDateString();
  }
}

function resolveTransitionDetectedCarrier(
  ret: ReturnRecord | null,
  trackingNumber: string,
  trackingUrl: string,
  entities: readonly EntityRecord[],
): string {
  const fromTracking = detectCarrier(trackingNumber, trackingUrl);
  if (fromTracking) return fromTracking;
  if (!ret) return '';
  const canonical = resolveReturnCarrier(ret, entities);
  return canonical.groupKey !== 'unknown' ? canonical.displayName : ret.carrier || '';
}

function getReturnTransitionCopy(
  dialogKind: ActiveReturnTransitionKind,
  t: TranslationDict['transitions']['ret'],
): { title: string; submitLabel: string; dateLabel: string; isDateOptional: boolean } {
  switch (dialogKind) {
    case 'requested':
      return {
        title: t.requestedTitle,
        submitLabel: t.requestedSubmit,
        dateLabel: t.requestedDateLabel,
        isDateOptional: true,
      };
    case 'shipped':
      return {
        title: t.shippedTitle,
        submitLabel: t.shippedSubmit,
        dateLabel: t.shipDateLabel,
        isDateOptional: false,
      };
    case 'delivered':
      return {
        title: t.deliveredTitle,
        submitLabel: t.deliveredSubmit,
        dateLabel: t.deliverDateLabel,
        isDateOptional: false,
      };
    case 'return_completed':
      return {
        title: t.completedTitle,
        submitLabel: t.completedSubmit,
        dateLabel: t.completedDateLabel,
        isDateOptional: true,
      };
    case 'in_store_completed':
      return {
        title: t.inStoreCompletedTitle,
        submitLabel: t.inStoreCompletedSubmit,
        dateLabel: t.inStoreDateLabel,
        isDateOptional: false,
      };
  }
}

type UpdateReturnStatusFn = (
  returnId: string,
  status: ReturnStatus,
  meta?: {
    date?: string;
    recordDate?: boolean;
    rma_number?: string;
    tracking_number?: string;
    tracking_url?: string;
  },
  options?: { awaitRemotePersist?: boolean },
) => Promise<boolean>;

async function commitReturnTransitionStatus(params: {
  retId: string;
  dialogKind: ActiveReturnTransitionKind;
  date: string;
  rmaNumber: string;
  trackingNumber: string;
  trackingUrl: string;
  awaitRemotePersist: boolean;
  updateReturnStatus: UpdateReturnStatusFn;
}): Promise<boolean> {
  const { retId, dialogKind, date, rmaNumber, trackingNumber, trackingUrl, updateReturnStatus } =
    params;
  const persistOpts = { awaitRemotePersist: params.awaitRemotePersist };

  switch (dialogKind) {
    case 'requested':
      return updateReturnStatus(
        retId,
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
    case 'shipped':
      return updateReturnStatus(
        retId,
        'shipped',
        { date, tracking_number: trackingNumber, tracking_url: trackingUrl },
        persistOpts,
      );
    case 'delivered':
      return updateReturnStatus(retId, 'delivered', { date }, persistOpts);
    case 'return_completed':
      return updateReturnStatus(
        retId,
        'return_completed',
        { date, recordDate: Boolean(date) },
        persistOpts,
      );
    case 'in_store_completed':
      return updateReturnStatus(
        retId,
        'return_completed',
        { date, rma_number: rmaNumber },
        persistOpts,
      );
  }
}

interface ReturnTransitionFieldsCardProps {
  ret: ReturnRecord;
  dialogKind: ActiveReturnTransitionKind;
  dateLabel: string;
  isDateOptional: boolean;
  date: string;
  onDateChange: (val: string) => void;
  rmaNumber: string;
  onRmaNumberChange: (val: string) => void;
  trackingNumber: string;
  onTrackingNumberChange: (val: string) => void;
  trackingUrl: string;
  onTrackingUrlChange: (val: string) => void;
  detectedCarrier: string;
  statusCommitted: boolean;
  isBusy: boolean;
}

function ReturnTransitionFieldsCard({
  ret,
  dialogKind,
  dateLabel,
  isDateOptional,
  date,
  onDateChange,
  rmaNumber,
  onRmaNumberChange,
  trackingNumber,
  onTrackingNumberChange,
  trackingUrl,
  onTrackingUrlChange,
  detectedCarrier,
  statusCommitted,
  isBusy,
}: ReturnTransitionFieldsCardProps) {
  const { dict } = useI18n();
  const t = dict.transitions.ret;
  const isInStore = ret.return_method === 'in_store';

  return (
    <>
      <div className="flex items-center gap-2.5 rounded-2xl bg-[#5856D6]/10 px-4 py-3 text-[13px] text-[#5856D6]">
        {isInStore ? <Store className="h-4 w-4 shrink-0" /> : <Mail className="h-4 w-4 shrink-0" />}
        <span className="font-semibold">
          {isInStore ? dict.status.returnMethod.in_store : dict.status.returnMethod.mail}
        </span>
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
          <label className="block text-[12px] font-medium text-[#8E8E93]">{dateLabel}</label>
          <input
            type="date"
            required={!isDateOptional}
            value={date}
            onChange={(e) => onDateChange(e.target.value)}
            className="mt-1 w-full bg-transparent text-[#1C1C1E] focus:outline-none"
          />
        </div>

        {dialogKind === 'requested' && (
          <div className="p-3.5">
            <label className="block text-[12px] font-medium text-[#8E8E93]">{t.rmaOptional}</label>
            <input
              type="text"
              value={rmaNumber}
              onChange={(e) => onRmaNumberChange(e.target.value)}
              placeholder="RMA-..."
              className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
            />
          </div>
        )}

        {(dialogKind === 'shipped' || dialogKind === 'requested') && (
          <TrackingFieldsGroup
            trackingNumberLabel={t.trackingOptional}
            trackingNumberPlaceholder={dict.forms.ret.trackingNumberPlaceholder}
            trackingNumber={trackingNumber}
            onTrackingNumberChange={onTrackingNumberChange}
            trackingUrlLabel={t.trackingUrlOptional}
            trackingUrl={trackingUrl}
            onTrackingUrlChange={onTrackingUrlChange}
            detectedCarrierBadge={detectedCarrier || undefined}
            scanDisabled={statusCommitted || isBusy}
            scanTestId="return-transition-scan-barcode-btn"
          />
        )}

        {dialogKind === 'in_store_completed' && (
          <div className="p-3.5">
            <label className="block text-[12px] font-medium text-[#8E8E93]">
              {t.storeReceiptOptional}
            </label>
            <input
              type="text"
              value={rmaNumber}
              onChange={(e) => onRmaNumberChange(e.target.value)}
              placeholder={dict.forms.ret.storeFieldPlaceholder}
              className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
            />
          </div>
        )}
      </fieldset>
    </>
  );
}

interface ReturnTransitionSheetProps {
  open: boolean;
  onClose: () => void;
  ret: ReturnRecord | null;
  dialogKind: ActiveReturnTransitionKind | null;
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
  const { entities, busyMessage, updateReturnStatus, uploadAttachments } = useAppStore();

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
    if (!open || !ret || !dialogKind) return;
    setTrackingNumber(ret.tracking_number);
    setTrackingUrl(ret.tracking_url);
    setRmaNumber(ret.rma_number);
    setDate(resolveInitialReturnTransitionDate(ret, dialogKind));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, ret?.return_id, dialogKind]);

  const detectedCarrier = useMemo(
    () => resolveTransitionDetectedCarrier(ret, trackingNumber, trackingUrl, entities),
    [trackingNumber, trackingUrl, ret, entities],
  );

  if (!ret || !dialogKind) return null;

  const { title, submitLabel, dateLabel, isDateOptional } = getReturnTransitionCopy(
    dialogKind,
    dict.transitions.ret,
  );
  const { drafts, hasCompressingDrafts } = staged;
  const isMissingRequiredDate = !statusCommitted && !isDateOptional && !date;

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isMissingRequiredDate || hasCompressingDrafts) return;

    await modalGuard.runGuardedAsync(async (isCurrent) => {
      staged.setUploadError(null);

      if (!statusCommitted) {
        const ok = await commitReturnTransitionStatus({
          retId: ret.return_id,
          dialogKind,
          date,
          rmaNumber,
          trackingNumber,
          trackingUrl,
          awaitRemotePersist: drafts.length > 0,
          updateReturnStatus,
        });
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

  const footerPrimaryLabel = statusCommitted
    ? drafts.length > 0
      ? fmt(dict.attachments.retryUploadSubmit, { count: drafts.length })
      : dict.app.close
    : submitLabel;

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
            disabled={isMissingRequiredDate || isBusy || hasCompressingDrafts}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#5856D6] px-5 py-2.5 text-[15px] font-semibold text-white shadow-sm transition hover:bg-[#4947C4] disabled:opacity-40 sm:flex-none"
          >
            <CheckCircle2 className="h-4.5 w-4.5" />
            {footerPrimaryLabel}
          </button>
        </div>
      }
    >
      <form id="return-transition-form" onSubmit={handleConfirm} className="space-y-4">
        <ReturnTransitionFieldsCard
          ret={ret}
          dialogKind={dialogKind}
          dateLabel={dateLabel}
          isDateOptional={isDateOptional}
          date={date}
          onDateChange={setDate}
          rmaNumber={rmaNumber}
          onRmaNumberChange={setRmaNumber}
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
          primaryTag={getDefaultTagForReturnTransition(dialogKind)}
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
