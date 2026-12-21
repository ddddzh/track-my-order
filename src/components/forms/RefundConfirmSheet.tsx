import { useEffect, useState } from 'react';
import { CheckCircle2, CreditCard } from 'lucide-react';
import type { OrderRecord, ReturnRecord } from '../../types/domain';
import {
  resolveOrderMerchant,
  resolveOrderPaymentCard,
} from '../../lib/google/schema';
import { todayDateString } from '../../lib/id';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { SheetModal } from '../ui/SheetModal';
import { useAsyncModalGuard } from '../ui/useAsyncModalGuard';
import { ContextualAttachmentDropzone } from '../attachments/ContextualAttachmentDropzone';
import {
  flushStagedAttachments,
  useStagedAttachments,
} from '../attachments/useStagedAttachments';

interface RefundConfirmSheetProps {
  open: boolean;
  onClose: () => void;
  order: OrderRecord | null;
  ret: ReturnRecord | null;
  orderTitle?: string;
}

export function RefundConfirmSheet({
  open,
  onClose,
  order,
  ret,
  orderTitle,
}: RefundConfirmSheetProps) {
  const { dict, fmt } = useI18n();
  const {
    entities,
    busyMessage,
    updateReturnStatus,
    uploadAttachments,
  } = useAppStore();
  const [actualAmount, setActualAmount] = useState('');
  const [refundedDate, setRefundedDate] = useState(todayDateString());
  const [statusCommitted, setStatusCommitted] = useState(false);
  const staged = useStagedAttachments();
  const modalGuard = useAsyncModalGuard(open, ret?.return_id ?? '');
  const guardedClose = modalGuard.createGuardedClose(onClose);
  const isBusy = Boolean(busyMessage) || modalGuard.submitting;

  useEffect(() => {
    staged.reset();
    setStatusCommitted(false);
    if (!open || !ret) {
      return;
    }
    setActualAmount(ret.refund_amount !== null ? String(ret.refund_amount) : '');
    setRefundedDate(ret.refunded_date || todayDateString());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, ret?.return_id]);

  if (!order || !ret) return null;
  const f = dict.forms.refundConfirm;
  const { drafts, hasCompressingDrafts } = staged;
  const resolvedMerchant = resolveOrderMerchant(order, entities, dict.app.unknownMerchant);
  const resolvedCard = resolveOrderPaymentCard(order, entities, dict.app.unknownCard);

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (hasCompressingDrafts) return;

    await modalGuard.runGuardedAsync(async (isCurrent) => {
      staged.setUploadError(null);
      if (!statusCommitted) {
        const cleaned = actualAmount.replace(/[$,\s]/g, '');
        const parsed = cleaned ? Number(cleaned) : null;
        const validAmount = parsed !== null && Number.isFinite(parsed) ? parsed : null;

        const ok = await updateReturnStatus(
          ret.return_id,
          'refunded',
          {
            date: refundedDate,
            refundAmount: validAmount,
          },
          { awaitRemotePersist: drafts.length > 0 },
        );
        if (!ok || !isCurrent()) return;
        setStatusCommitted(true);
      }

      const uploadedOk = await flushStagedAttachments({
        staged,
        orderId: order.order_id,
        targetType: 'return',
        targetId: ret.return_id,
        dateStr: refundedDate || todayDateString(),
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
      title={f.title}
      subtitle={orderTitle || `${resolvedMerchant.displayName} · ${order.order_number}`}
      footer={
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            disabled={modalGuard.submitting}
            onClick={guardedClose}
            className="rounded-xl px-4 py-2.5 text-[15px] font-medium text-[#6E6E73] disabled:opacity-40"
          >
            {statusCommitted ? dict.attachments.doneSkipAttachments : dict.app.cancel}
          </button>
          <button
            type="submit"
            form="refund-confirm-form"
            disabled={isBusy || hasCompressingDrafts}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#34C759] px-5 py-2.5 text-[15px] font-semibold text-white shadow-sm hover:bg-[#2DB84E] disabled:opacity-40 sm:flex-none"
          >
            <CheckCircle2 className="h-4.5 w-4.5" />
            {statusCommitted
              ? drafts.length > 0
                ? fmt(dict.attachments.retryUploadSubmit, { count: drafts.length })
                : dict.app.close
              : f.submit}
          </button>
        </div>
      }
    >
      <form id="refund-confirm-form" onSubmit={handleConfirm} className="space-y-4">
        <div className="flex items-center gap-2.5 rounded-2xl bg-[#5856D6]/10 px-4 py-3 text-[13px] text-[#5856D6]">
          <CreditCard className="h-4 w-4 shrink-0" />
          <span>
            {f.targetCard} <strong>{resolvedCard.displayName}</strong>
          </span>
        </div>

        <fieldset
          disabled={statusCommitted}
          className={statusCommitted ? 'ios-card divide-y divide-black/[0.07] overflow-hidden opacity-60' : 'ios-card divide-y divide-black/[0.07] overflow-hidden'}
        >
          <div className="p-3.5">
            <label className="block text-[12px] font-medium text-[#8E8E93]">{f.amountLabel}</label>
            <div className="mt-1 flex items-center gap-1">
              <span className="text-[#8E8E93]">$</span>
              <input
                type="text"
                inputMode="decimal"
                value={actualAmount}
                onChange={(e) => setActualAmount(e.target.value)}
                placeholder={f.amountPlaceholder}
                className="w-full bg-transparent tabular-nums text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
              />
            </div>
          </div>

          <div className="p-3.5">
            <label className="block text-[12px] font-medium text-[#8E8E93]">{f.dateLabel}</label>
            <input
              type="date"
              value={refundedDate}
              onChange={(e) => setRefundedDate(e.target.value)}
              className="mt-1 w-full bg-transparent text-[#1C1C1E] focus:outline-none"
            />
          </div>
        </fieldset>

        <ContextualAttachmentDropzone
          active={open}
          controller={staged}
          primaryTag="bank_refund"
          allowPdf
          disabled={isBusy}
          testId="refund-confirm-attachments"
        />
      </form>
    </SheetModal>
  );
}
