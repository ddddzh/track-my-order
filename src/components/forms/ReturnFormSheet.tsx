import { useEffect, useMemo, useState } from 'react';
import { Check, Mail, Minus, Plus, Sparkles, Store, Truck } from 'lucide-react';
import type {
  ItemRecord,
  OrderRecord,
  ReturnMethod,
  ReturnRecord,
  ReturnStatus,
} from '../../types/domain';
import { detectCarrier } from '../../lib/carrier';
import { getReturnSteps, RETURN_STATUS_LABELS } from '../../lib/statusEngine';
import { computeRefundSuggestions } from '../../lib/refundEstimator';
import { resolveItemImageUrl } from '../../lib/itemImage';
import { useAppStore } from '../../store/useAppStore';
import { SheetModal } from '../ui/SheetModal';
import { ItemThumbnail } from '../ui/ItemThumbnail';

interface ReturnFormSheetProps {
  open: boolean;
  onClose: () => void;
  order: OrderRecord;
  orderItems: ItemRecord[];
  editingReturn?: ReturnRecord | null;
  preselectedItemIds?: string[];
}

export function ReturnFormSheet({
  open,
  onClose,
  order,
  orderItems,
  editingReturn,
  preselectedItemIds,
}: ReturnFormSheetProps) {
  const { snapshot, busyMessage, createReturnForOrder, updateReturn } = useAppStore();

  const [returnMethod, setReturnMethod] = useState<ReturnMethod>('mail');
  const [status, setStatus] = useState<ReturnStatus>('pending');
  const [rmaNumber, setRmaNumber] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [trackingUrl, setTrackingUrl] = useState('');
  const [carrier, setCarrier] = useState('');
  const [refundAmount, setRefundAmount] = useState('');
  const [notes, setNotes] = useState('');

  const [requestedDate, setRequestedDate] = useState('');
  const [packedDate, setPackedDate] = useState('');
  const [shipDate, setShipDate] = useState('');
  const [deliverDate, setDeliverDate] = useState('');
  const [completedDate, setCompletedDate] = useState('');
  const [refundedDate, setRefundedDate] = useState('');

  const [selectedQty, setSelectedQty] = useState<Record<string, number>>({});

  const eligibleItems = useMemo(
    () => orderItems.filter((i) => !i.return_id && i.decision !== 'cancelled'),
    [orderItems],
  );

  useEffect(() => {
    if (!open) return;
    if (editingReturn) {
      setReturnMethod(editingReturn.return_method);
      setStatus(editingReturn.status);
      setRmaNumber(editingReturn.rma_number);
      setTrackingNumber(editingReturn.tracking_number);
      setTrackingUrl(editingReturn.tracking_url);
      setCarrier(editingReturn.carrier);
      setRefundAmount(
        editingReturn.refund_amount !== null ? String(editingReturn.refund_amount) : '',
      );
      setNotes(editingReturn.notes);
      setRequestedDate(editingReturn.requested_date);
      setPackedDate(editingReturn.packed_date);
      setShipDate(editingReturn.ship_date);
      setDeliverDate(editingReturn.deliver_date);
      setCompletedDate(editingReturn.completed_date);
      setRefundedDate(editingReturn.refunded_date);
      setSelectedQty({});
    } else {
      setReturnMethod('mail');
      setStatus('pending');
      setRmaNumber('');
      setTrackingNumber('');
      setTrackingUrl('');
      setCarrier('');
      setRefundAmount('');
      setNotes('');
      setRequestedDate('');
      setPackedDate('');
      setShipDate('');
      setDeliverDate('');
      setCompletedDate('');
      setRefundedDate('');

      const initMap: Record<string, number> = {};
      if (preselectedItemIds && preselectedItemIds.length > 0) {
        const preSet = new Set(preselectedItemIds);
        for (const it of eligibleItems) {
          if (preSet.has(it.item_id)) initMap[it.item_id] = it.quantity;
        }
      } else {
        for (const it of eligibleItems) {
          if (it.decision === 'return') initMap[it.item_id] = it.quantity;
        }
      }
      setSelectedQty(initMap);
    }
  }, [open, editingReturn, preselectedItemIds, eligibleItems]);

  const detectedCarrier = useMemo(
    () => carrier.trim() || detectCarrier(trackingNumber, trackingUrl),
    [carrier, trackingNumber, trackingUrl],
  );

  const steps = getReturnSteps(returnMethod);

  const selectedBindings = useMemo(() => {
    const out: Array<{ item: ItemRecord; bindQty: number }> = [];
    for (const item of eligibleItems) {
      const qty = selectedQty[item.item_id] ?? 0;
      if (qty > 0) out.push({ item, bindQty: qty });
    }
    return out;
  }, [eligibleItems, selectedQty]);

  const boundItemsForEditing = useMemo(() => {
    if (!editingReturn) return [];
    return orderItems
      .filter((i) => i.return_id === editingReturn.return_id)
      .map((item) => ({ item, bindQty: item.quantity }));
  }, [editingReturn, orderItems]);

  const refundSuggestions = useMemo(
    () =>
      computeRefundSuggestions(
        order,
        orderItems,
        editingReturn ? boundItemsForEditing : selectedBindings,
      ),
    [order, orderItems, editingReturn, boundItemsForEditing, selectedBindings],
  );

  const toggleItem = (item: ItemRecord) => {
    setSelectedQty((prev) => {
      const next = { ...prev };
      if ((next[item.item_id] ?? 0) > 0) delete next[item.item_id];
      else next[item.item_id] = item.quantity;
      return next;
    });
  };

  const adjustQty = (item: ItemRecord, delta: number) => {
    setSelectedQty((prev) => {
      const cur = prev[item.item_id] ?? 0;
      const nextVal = Math.max(0, Math.min(item.quantity, cur + delta));
      const next = { ...prev };
      if (nextVal === 0) delete next[item.item_id];
      else next[item.item_id] = nextVal;
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedRefund = refundAmount.replace(/[$,\s]/g, '');
    const parsedRefund = cleanedRefund ? Number(cleanedRefund) : null;
    const validRefund =
      parsedRefund !== null && Number.isFinite(parsedRefund) ? parsedRefund : null;

    const validStatus = steps.includes(status) ? status : 'pending';

    if (editingReturn) {
      await updateReturn(editingReturn.return_id, {
        return_method: returnMethod,
        rma_number: rmaNumber,
        carrier,
        tracking_number: trackingNumber,
        tracking_url: trackingUrl,
        status: validStatus,
        requested_date: requestedDate,
        packed_date: packedDate,
        ship_date: shipDate,
        deliver_date: deliverDate,
        completed_date: completedDate,
        refunded_date: refundedDate,
        refund_amount: validRefund,
        notes,
      });
      onClose();
      return;
    }

    await createReturnForOrder(
      order.order_id,
      {
        return_method: returnMethod,
        rma_number: rmaNumber,
        carrier,
        tracking_number: trackingNumber,
        tracking_url: trackingUrl,
        status: validStatus,
        refund_amount: validRefund,
        notes,
      },
      selectedBindings,
    );
    onClose();
  };

  const allDbItems = snapshot?.items ?? orderItems;

  return (
    <SheetModal
      open={open}
      onClose={onClose}
      title={editingReturn ? '编辑退货单' : '发起退货'}
      subtitle="部分退货金额可留空待入账核对，或点击下方智能参考"
      footer={
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2.5 text-[15px] font-medium text-[#6E6E73]"
          >
            取消
          </button>
          <button
            type="submit"
            form="return-form"
            disabled={Boolean(busyMessage)}
            className="flex-1 rounded-xl bg-[#5856D6] px-5 py-2.5 text-[15px] font-semibold text-white shadow-sm disabled:opacity-40 sm:flex-none"
          >
            {editingReturn
              ? '保存修改'
              : `创建退货单（${selectedBindings.reduce((s, b) => s + b.bindQty, 0)} 件）`}
          </button>
        </div>
      }
    >
      <form id="return-form" onSubmit={handleSubmit} className="space-y-5">
        <div className="grid grid-cols-2 rounded-[12px] bg-[#E5E5EA]/80 p-1 text-[14px] font-medium">
          <button
            type="button"
            onClick={() => setReturnMethod('mail')}
            className={`flex items-center justify-center gap-1.5 rounded-[9px] py-2 transition ${
              returnMethod === 'mail'
                ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
                : 'text-[#6E6E73]'
            }`}
          >
            <Mail className="h-4 w-4" />
            邮寄退货
          </button>
          <button
            type="button"
            onClick={() => {
              setReturnMethod('in_store');
              if (!['pending', 'return_completed', 'refunded'].includes(status)) {
                setStatus('pending');
              }
            }}
            className={`flex items-center justify-center gap-1.5 rounded-[9px] py-2 transition ${
              returnMethod === 'in_store'
                ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
                : 'text-[#6E6E73]'
            }`}
          >
            <Store className="h-4 w-4" />
            到店退货
          </button>
        </div>

        {/* Item Picker (Create mode — put BEFORE refund amount so suggestions update live!) */}
        {!editingReturn && (
          <section>
            <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
              勾选要退回的商品（多数量支持部分拆行）
            </h3>
            {eligibleItems.length === 0 ? (
              <div className="ios-card px-4 py-6 text-center text-[13px] text-[#8E8E93]">
                该订单没有可绑定退货的商品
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
                        onClick={() => toggleItem(item)}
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
                            {item.quantity > 1 ? ` · 共 ${item.quantity} 件` : ''}
                          </div>
                        </div>
                      </button>

                      {item.quantity > 1 && (
                        <div className="flex shrink-0 items-center gap-1.5 rounded-full bg-[#F2F2F7] px-1.5 py-1">
                          <button
                            type="button"
                            onClick={() => adjustQty(item, -1)}
                            className="flex h-6 w-6 items-center justify-center rounded-full bg-white text-[#3A3A3C] shadow-sm"
                          >
                            <Minus className="h-3 w-3" />
                          </button>
                          <span className="min-w-[32px] text-center text-[12px] font-semibold tabular-nums text-[#1C1C1E]">
                            {chosen}/{item.quantity}
                          </span>
                          <button
                            type="button"
                            onClick={() => adjustQty(item, 1)}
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
        )}

        {/* Status, Refund Amount (+ smart estimation chips), Tracking */}
        <section className="ios-card divide-y divide-black/[0.07] overflow-hidden">
          <div className="p-3.5">
            <label className="mb-2 block text-[12px] font-medium text-[#8E8E93]">
              退货进度（支持任意跳步）
            </label>
            <div className="flex flex-wrap gap-1.5">
              {steps.map((step) => (
                <button
                  key={step}
                  type="button"
                  onClick={() => setStatus(step)}
                  className={`rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${
                    status === step
                      ? step === 'refunded'
                        ? 'bg-[#34C759] text-white'
                        : 'bg-[#5856D6] text-white'
                      : 'bg-[#F2F2F7] text-[#3A3A3C] hover:bg-[#E5E5EA]'
                  }`}
                >
                  {RETURN_STATUS_LABELS[step]}
                </button>
              ))}
            </div>
          </div>

          <div className="p-3.5">
            <div className="flex items-center justify-between">
              <label className="text-[12px] font-medium text-[#8E8E93]">
                预计 / 实际退款金额 (USD · 可留空待账单核对)
              </label>
              {refundAmount && (
                <button
                  type="button"
                  onClick={() => setRefundAmount('')}
                  className="text-[11px] font-medium text-[#8E8E93] hover:text-[#1C1C1E]"
                >
                  清空留待核对
                </button>
              )}
            </div>
            <div className="mt-1 flex items-center gap-1">
              <span className="text-[#8E8E93]">$</span>
              <input
                type="text"
                inputMode="decimal"
                value={refundAmount}
                onChange={(e) => setRefundAmount(e.target.value)}
                placeholder="不确定的部分退货可直接留空"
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
                    onClick={() => setRefundAmount(String(s.amount))}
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
              {returnMethod === 'in_store' ? '退货门店 / 小票凭据（可选）' : 'RMA 退货授权号（可选）'}
            </label>
            <input
              type="text"
              value={rmaNumber}
              onChange={(e) => setRmaNumber(e.target.value)}
              placeholder={returnMethod === 'in_store' ? 'Nike Store / 小票后四位' : 'RMA-...'}
              className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
            />
          </div>

          {returnMethod === 'mail' && (
            <>
              <div className="p-3.5">
                <div className="flex items-center justify-between">
                  <label className="text-[12px] font-medium text-[#8E8E93]">退货快递单号</label>
                  {detectedCarrier && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#007AFF]/10 px-2 py-0.5 text-[11px] font-semibold text-[#007AFF]">
                      <Truck className="h-3 w-3" />
                      {detectedCarrier}
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  value={trackingNumber}
                  onChange={(e) => setTrackingNumber(e.target.value)}
                  placeholder="填入单号自动识别承运商并生成官网链接"
                  className="mt-1 w-full bg-transparent font-mono text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
                />
              </div>

              <div className="p-3.5">
                <label className="block text-[12px] font-medium text-[#8E8E93]">
                  退货追踪链接（留空自动生成）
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

          <div className="p-3.5">
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="退货备注（可选）"
              className="w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
            />
          </div>
        </section>

        {editingReturn && (
          <section>
            <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
              各节点日期（全部可选）
            </h3>
            <div className="ios-card grid grid-cols-2 divide-x divide-y divide-black/[0.07] overflow-hidden">
              {returnMethod === 'mail' && (
                <>
                  <div className="p-3">
                    <label className="block text-[11px] text-[#8E8E93]">申请退货日</label>
                    <input
                      type="date"
                      value={requestedDate}
                      onChange={(e) => setRequestedDate(e.target.value)}
                      className="mt-1 w-full bg-transparent text-[#1C1C1E] focus:outline-none"
                    />
                  </div>
                  <div className="p-3">
                    <label className="block text-[11px] text-[#8E8E93]">打包日</label>
                    <input
                      type="date"
                      value={packedDate}
                      onChange={(e) => setPackedDate(e.target.value)}
                      className="mt-1 w-full bg-transparent text-[#1C1C1E] focus:outline-none"
                    />
                  </div>
                  <div className="p-3">
                    <label className="block text-[11px] text-[#8E8E93]">邮寄日</label>
                    <input
                      type="date"
                      value={shipDate}
                      onChange={(e) => setShipDate(e.target.value)}
                      className="mt-1 w-full bg-transparent text-[#1C1C1E] focus:outline-none"
                    />
                  </div>
                  <div className="p-3">
                    <label className="block text-[11px] text-[#8E8E93]">仓库送达日</label>
                    <input
                      type="date"
                      value={deliverDate}
                      onChange={(e) => setDeliverDate(e.target.value)}
                      className="mt-1 w-full bg-transparent text-[#1C1C1E] focus:outline-none"
                    />
                  </div>
                </>
              )}
              <div className="p-3">
                <label className="block text-[11px] text-[#8E8E93]">完成退货日</label>
                <input
                  type="date"
                  value={completedDate}
                  onChange={(e) => setCompletedDate(e.target.value)}
                  className="mt-1 w-full bg-transparent text-[#1C1C1E] focus:outline-none"
                />
              </div>
              <div className="p-3">
                <label className="block text-[11px] text-[#8E8E93]">信用卡退款日</label>
                <input
                  type="date"
                  value={refundedDate}
                  onChange={(e) => setRefundedDate(e.target.value)}
                  className="mt-1 w-full bg-transparent text-[#1C1C1E] focus:outline-none"
                />
              </div>
            </div>
          </section>
        )}
      </form>
    </SheetModal>
  );
}
