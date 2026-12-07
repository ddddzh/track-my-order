import { useEffect, useState } from 'react';
import { CheckCircle2, CreditCard } from 'lucide-react';
import type { OrderRecord, ReturnRecord } from '../../types/domain';
import { todayDateString } from '../../lib/id';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { SheetModal } from '../ui/SheetModal';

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
  const { dict } = useI18n();
  const { busyMessage, updateReturnStatus } = useAppStore();
  const [actualAmount, setActualAmount] = useState('');
  const [refundedDate, setRefundedDate] = useState(todayDateString());

  useEffect(() => {
    if (!open || !ret) return;
    setActualAmount(ret.refund_amount !== null ? String(ret.refund_amount) : '');
    setRefundedDate(ret.refunded_date || todayDateString());
  }, [open, ret]);

  if (!order || !ret) return null;
  const f = dict.forms.refundConfirm;

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = actualAmount.replace(/[$,\s]/g, '');
    const parsed = cleaned ? Number(cleaned) : null;
    const validAmount = parsed !== null && Number.isFinite(parsed) ? parsed : null;

    await updateReturnStatus(ret.return_id, 'refunded', {
      date: refundedDate,
      refundAmount: validAmount,
    });
    onClose();
  };

  return (
    <SheetModal
      open={open}
      onClose={onClose}
      title={f.title}
      subtitle={orderTitle || `${order.merchant} · ${order.order_number}`}
      footer={
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2.5 text-[15px] font-medium text-[#6E6E73]"
          >
            {dict.app.cancel}
          </button>
          <button
            type="submit"
            form="refund-confirm-form"
            disabled={Boolean(busyMessage)}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#34C759] px-5 py-2.5 text-[15px] font-semibold text-white shadow-sm hover:bg-[#2DB84E] disabled:opacity-40 sm:flex-none"
          >
            <CheckCircle2 className="h-4.5 w-4.5" />
            {f.submit}
          </button>
        </div>
      }
    >
      <form id="refund-confirm-form" onSubmit={handleConfirm} className="space-y-4">
        <div className="flex items-center gap-2.5 rounded-2xl bg-[#5856D6]/10 px-4 py-3 text-[13px] text-[#5856D6]">
          <CreditCard className="h-4 w-4 shrink-0" />
          <span>
            {f.targetCard} <strong>{order.card || dict.app.unknownCard}</strong>
          </span>
        </div>

        <div className="ios-card divide-y divide-black/[0.07] overflow-hidden">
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
        </div>
      </form>
    </SheetModal>
  );
}
