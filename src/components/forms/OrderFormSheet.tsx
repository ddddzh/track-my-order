import { useEffect, useMemo, useRef, useState } from 'react';
import { ImagePlus, Plus, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import type { OrderRecord, OrderStatusOverride, ReturnWindowAnchor } from '../../types/domain';
import { addDaysToIsoDate, isValidIsoDate } from '../../lib/returnWindow';
import {
  getEntityCandidates,
  resolveOrderMerchant,
  resolveOrderPaymentCard,
} from '../../lib/google/schema';
import { parseSizeTokens, splitVariantAndSku } from '../../lib/itemParser';
import { generateOrderTitle } from '../../lib/orderTitle';
import { todayDateString } from '../../lib/id';
import type { NewItemInput } from '../../services/workspaceService';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { SheetModal } from '../ui/SheetModal';
import { ItemThumbnail } from '../ui/ItemThumbnail';
import { MetadataCombobox } from '../ui/MetadataCombobox';
import { ContextualAttachmentDropzone } from '../attachments/ContextualAttachmentDropzone';
import {
  stagedDraftsToUploadItems,
  useStagedAttachments,
} from '../attachments/useStagedAttachments';
import {
  buildDirtyOrderPatch,
  parseCurrencyAmount,
  type OrderFormBaseline,
} from './formDirtyPatch';

interface OrderFormSheetProps {
  open: boolean;
  onClose: () => void;
  editingOrder?: OrderRecord | null;
}

interface DraftItemGroup {
  key: string;
  name: string;
  category: string;
  variant: string;
  sku: string;
  sizesInput: string;
  unitPrice: string;
  imageUrl: string;
}

function emptyGroup(): DraftItemGroup {
  return {
    key: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: '',
    category: '',
    variant: '',
    sku: '',
    sizesInput: '',
    unitPrice: '',
    imageUrl: '',
  };
}

export function OrderFormSheet({ open, onClose, editingOrder }: OrderFormSheetProps) {
  const { dict, fmt } = useI18n();
  const {
    activeWorkspace,
    snapshot,
    busyMessage,
    addOrder,
    updateOrder,
    openOrderDetail,
    uploadItemImage,
    uploadAttachments,
  } = useAppStore();
  const canEdit = activeWorkspace ? activeWorkspace.canEdit : true;
  const [uploadingGroupKey, setUploadingGroupKey] = useState<string | null>(null);
  const groupFileInputRef = useRef<HTMLInputElement | null>(null);

  const merchantCandidates = useMemo(
    () => (snapshot ? getEntityCandidates(snapshot, 'merchant') : []),
    [snapshot],
  );
  const cardCandidates = useMemo(
    () => (snapshot ? getEntityCandidates(snapshot, 'payment_card') : []),
    [snapshot],
  );
  const defaultActiveCard = useMemo(
    () => cardCandidates.find((c) => c.status === 'active') ?? null,
    [cardCandidates],
  );

  const initialMerchant = editingOrder
    ? resolveOrderMerchant(editingOrder, snapshot?.entities ?? [])
    : null;
  const initialCard = editingOrder
    ? resolveOrderPaymentCard(editingOrder, snapshot?.entities ?? [])
    : null;

  const [merchant, setMerchant] = useState(
    () => initialMerchant?.displayName || editingOrder?.merchant || '',
  );
  const [merchantId, setMerchantId] = useState(
    () => initialMerchant?.entityId || editingOrder?.merchant_id || '',
  );
  const [title, setTitle] = useState(() => editingOrder?.title || '');
  const [orderNumber, setOrderNumber] = useState(() => editingOrder?.order_number || '');
  const [orderDate, setOrderDate] = useState(() => editingOrder?.order_date || todayDateString());
  const [totalAmount, setTotalAmount] = useState(() =>
    editingOrder && editingOrder.total_amount !== null ? String(editingOrder.total_amount) : '',
  );
  const [card, setCard] = useState(
    () => initialCard?.displayName || editingOrder?.card || (!editingOrder ? defaultActiveCard?.name ?? '' : ''),
  );
  const [paymentCardId, setPaymentCardId] = useState(
    () =>
      initialCard?.entityId ||
      editingOrder?.payment_card_id ||
      (!editingOrder ? defaultActiveCard?.entity_id ?? '' : ''),
  );
  const [returnWindowDays, setReturnWindowDays] = useState(() =>
    editingOrder
      ? editingOrder.return_window_days !== null
        ? String(editingOrder.return_window_days)
        : ''
      : '30',
  );
  const [returnWindowAnchor, setReturnWindowAnchor] = useState<ReturnWindowAnchor>(() =>
    editingOrder ? editingOrder.return_window_anchor || '' : 'delivery',
  );
  const [returnDeadline, setReturnDeadline] = useState(() => editingOrder?.return_deadline || '');
  const [statusOverride, setStatusOverride] = useState<OrderStatusOverride>(
    () => editingOrder?.status_override || '',
  );
  const [notes, setNotes] = useState(() => editingOrder?.notes || '');
  const [groups, setGroups] = useState<DraftItemGroup[]>([emptyGroup()]);
  const [committedOrderId, setCommittedOrderId] = useState<string | null>(null);
  const initialBaselineRef = useRef<OrderFormBaseline | null>(null);
  const staged = useStagedAttachments();

  useEffect(() => {
    staged.reset();
    setCommittedOrderId(null);
    if (!open) {
      return;
    }
    if (editingOrder) {
      const resolvedMerchant = resolveOrderMerchant(editingOrder, snapshot?.entities ?? []);
      const resolvedCard = resolveOrderPaymentCard(editingOrder, snapshot?.entities ?? []);
      const initMerchant = resolvedMerchant.displayName || editingOrder.merchant;
      const initMerchantId = resolvedMerchant.entityId || editingOrder.merchant_id || '';
      const initCard = resolvedCard.displayName || editingOrder.card;
      const initCardId = resolvedCard.entityId || editingOrder.payment_card_id || '';
      const initDays =
        editingOrder.return_window_days && editingOrder.return_window_days > 0
          ? editingOrder.return_window_days
          : null;
      const initAnchor: ReturnWindowAnchor = initDays ? editingOrder.return_window_anchor || '' : '';

      initialBaselineRef.current = {
        merchant: initMerchant,
        merchantId: initMerchantId,
        title: editingOrder.title || '',
        orderNumber: editingOrder.order_number,
        orderDate: editingOrder.order_date,
        totalAmount: editingOrder.total_amount,
        card: initCard,
        paymentCardId: initCardId,
        returnWindowDays: initDays,
        returnWindowAnchor: initAnchor,
        returnDeadline: editingOrder.return_deadline,
        statusOverride: editingOrder.status_override,
        notes: editingOrder.notes,
      };

      setMerchant(initMerchant);
      setMerchantId(initMerchantId);
      setTitle(editingOrder.title || '');
      setOrderNumber(editingOrder.order_number);
      setOrderDate(editingOrder.order_date);
      setTotalAmount(
        editingOrder.total_amount !== null ? String(editingOrder.total_amount) : '',
      );
      setCard(initCard);
      setPaymentCardId(initCardId);
      setReturnWindowDays(
        editingOrder.return_window_days !== null ? String(editingOrder.return_window_days) : '',
      );
      setReturnWindowAnchor(editingOrder.return_window_anchor || '');
      setReturnDeadline(editingOrder.return_deadline);
      setStatusOverride(editingOrder.status_override);
      setNotes(editingOrder.notes);
    } else {
      initialBaselineRef.current = null;
      setMerchant('');
      setMerchantId('');
      setTitle('');
      setOrderNumber('');
      setOrderDate(todayDateString());
      setTotalAmount('');
      setCard(defaultActiveCard?.name ?? '');
      setPaymentCardId(defaultActiveCard?.entity_id ?? '');
      setReturnWindowDays('30');
      setReturnWindowAnchor('delivery');
      setReturnDeadline('');
      setStatusOverride('');
      setNotes('');
      setGroups([emptyGroup()]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingOrder?.order_id]);

  const expandedItems = useMemo<NewItemInput[]>(() => {
    const out: NewItemInput[] = [];
    for (const g of groups) {
      if (!g.name.trim()) continue;
      const split = g.sku.trim()
        ? { variant: g.variant.trim(), sku: g.sku.trim() }
        : splitVariantAndSku(g.variant);
      const cleanedUnit = g.unitPrice.replace(/[$,\s]/g, '');
      const parsedUnit = cleanedUnit ? Number(cleanedUnit) : null;
      const validUnit = parsedUnit !== null && Number.isFinite(parsedUnit) ? parsedUnit : null;
      const tokens = parseSizeTokens(g.sizesInput);
      for (const tok of tokens) {
        out.push({
          name: g.name.trim(),
          category: g.category.trim(),
          variant: split.variant,
          sku: split.sku,
          size: tok.size,
          quantity: tok.quantity,
          unit_price: validUnit,
          image_url: g.imageUrl.trim(),
        });
      }
    }
    return out;
  }, [groups]);

  const autoGeneratedTitle = useMemo(() => {
    const sourceItems = editingOrder
      ? (snapshot?.items ?? []).filter((i) => i.order_id === editingOrder.order_id)
      : expandedItems.map((it) => ({
          name: it.name,
          category: it.category,
          variant: it.variant,
          size: it.size,
          quantity: it.quantity ?? 1,
        }));
    return generateOrderTitle({ merchant: merchant || editingOrder?.merchant || '' }, sourceItems);
  }, [editingOrder, snapshot?.items, expandedItems, merchant]);

  const previewWindowDates = useMemo(() => {
    const days = parseInt(returnWindowDays, 10);
    if (isValidIsoDate(returnDeadline)) {
      return {
        reminder: addDaysToIsoDate(returnDeadline, -10),
        deadline: returnDeadline,
      };
    }
    if (days > 0 && returnWindowAnchor === 'order' && isValidIsoDate(orderDate)) {
      return {
        reminder: addDaysToIsoDate(orderDate, Math.max(0, days - 10)),
        deadline: addDaysToIsoDate(orderDate, days),
      };
    }
    return null;
  }, [returnWindowDays, returnWindowAnchor, returnDeadline, orderDate]);

  const { drafts: attachmentDrafts, hasCompressingDrafts } = staged;

  const handleFinishAndClose = (createdOrderId?: string | null) => {
    const targetId = createdOrderId ?? committedOrderId;
    onClose();
    if (targetId) {
      openOrderDetail(targetId);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || (!committedOrderId && !merchant.trim()) || hasCompressingDrafts) return;

    if (committedOrderId && attachmentDrafts.length === 0) {
      handleFinishAndClose(committedOrderId);
      return;
    }

    const validAmount = parseCurrencyAmount(totalAmount);
    const parsedDays = returnWindowDays ? parseInt(returnWindowDays, 10) : null;
    const validDays = parsedDays && parsedDays > 0 ? parsedDays : null;
    const validAnchor: ReturnWindowAnchor = validDays ? returnWindowAnchor : '';

    if (editingOrder) {
      const dirtyPatch = buildDirtyOrderPatch({
        base: initialBaselineRef.current,
        merchant,
        merchantId,
        title,
        orderNumber,
        orderDate,
        validAmount,
        card,
        paymentCardId,
        statusOverride,
        validDays,
        validAnchor,
        returnDeadline,
        notes,
      });
      if (Object.keys(dirtyPatch).length > 0) {
        await updateOrder(editingOrder.order_id, dirtyPatch);
      }
      onClose();
      return;
    }

    staged.setUploadError(null);
    let targetOrderId = committedOrderId;
    if (!targetOrderId) {
      const createdId = await addOrder(
        {
          merchant,
          merchant_id: merchantId,
          title,
          order_number: orderNumber,
          order_date: orderDate,
          total_amount: validAmount,
          card,
          payment_card_id: paymentCardId,
          return_window_days: validDays,
          return_window_anchor: validAnchor,
          return_deadline: returnDeadline,
          notes,
          items: expandedItems,
        },
        {
          keepSheetOpen: attachmentDrafts.length > 0,
          awaitRemotePersist: attachmentDrafts.length > 0,
        },
      );
      if (!createdId) return;
      targetOrderId = createdId;
      setCommittedOrderId(createdId);
    }

    if (attachmentDrafts.length > 0) {
      const uploadItems = stagedDraftsToUploadItems(attachmentDrafts, 'order', targetOrderId, {
        dateStr: orderDate || todayDateString(),
      });
      const res = await uploadAttachments(targetOrderId, uploadItems, {
        silentSuccessToast: true,
      });
      if (res.uploadedDraftIds.length > 0) {
        staged.pruneUploadedDrafts(res.uploadedDraftIds);
      }
      if (res.failed.length > 0) {
        staged.setUploadError(
          `${fmt(dict.attachments.uploadFailedRetryHint, { count: res.failed.length })} (${res.failed
            .map((item) => `${item.fileName}: ${item.reason}`)
            .join(' · ')})`,
        );
        return;
      }
      staged.reset();
    }
    handleFinishAndClose(targetOrderId);
  };

  const updateGroup = (key: string, patch: Partial<DraftItemGroup>) => {
    setGroups((prev) => prev.map((g) => (g.key === key ? { ...g, ...patch } : g)));
  };

  const f = dict.forms.order;

  return (
    <SheetModal
      open={open}
      onClose={() => handleFinishAndClose()}
      title={editingOrder ? f.editTitle : f.createTitle}
      subtitle={
        editingOrder
          ? `${initialMerchant?.displayName || editingOrder.merchant} · ${editingOrder.order_number}`
          : f.createSub
      }
      footer={
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => handleFinishAndClose()}
            className="rounded-xl px-4 py-2.5 text-[15px] font-medium text-[#6E6E73] hover:bg-black/[0.05]"
          >
            {committedOrderId ? dict.attachments.doneSkipAttachments : dict.app.cancel}
          </button>
          <button
            type="submit"
            form="order-form"
            disabled={
              !canEdit ||
              (!committedOrderId && !merchant.trim()) ||
              Boolean(busyMessage) ||
              hasCompressingDrafts
            }
            className="flex-1 rounded-xl bg-[#007AFF] px-5 py-2.5 text-[15px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] disabled:opacity-40 sm:flex-none"
          >
            {committedOrderId
              ? attachmentDrafts.length > 0
                ? fmt(dict.attachments.retryUploadSubmit, { count: attachmentDrafts.length })
                : dict.app.close
              : editingOrder
                ? dict.app.saveChanges
                : fmt(f.createSubmit, {
                    count:
                      expandedItems.length > 0
                        ? fmt(f.createSubmitCount, { count: expandedItems.length })
                        : '',
                  })}
          </button>
        </div>
      }
    >
      <form id="order-form" onSubmit={handleSubmit} className="space-y-5">
        <fieldset
          disabled={Boolean(committedOrderId)}
          className={committedOrderId ? 'space-y-5 opacity-60' : 'space-y-5'}
        >
        {/* Section 1: Basic Order Info */}
        <section>
          <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
            {f.secBasic}
          </h3>
          <div className="ios-card divide-y divide-black/[0.07] overflow-visible">
            <div className="p-3.5">
              <MetadataCombobox
                entityType="merchant"
                label={f.merchantLabel}
                value={merchant}
                entityId={merchantId}
                candidates={merchantCandidates}
                placeholder={f.merchantPlaceholder}
                required
                disabled={!canEdit}
                testId="order-merchant-combobox"
                onChange={({ name, entityId }) => {
                  setMerchant(name);
                  setMerchantId(entityId);
                }}
              />
            </div>

            <div className="p-3.5" data-order-title-block="true">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-[12px] font-medium text-[#8E8E93]">
                  {f.titleLabel}
                </label>
                <div className="flex items-center gap-2">
                  {!title.trim() && autoGeneratedTitle && merchant.trim() && (
                    <button
                      type="button"
                      onClick={() => setTitle(autoGeneratedTitle)}
                      className="text-[11px] font-semibold text-[#007AFF] hover:underline"
                    >
                      {f.titleUseAutoBtn}
                    </button>
                  )}
                  {title.trim() && (
                    <button
                      type="button"
                      onClick={() => setTitle('')}
                      className="inline-flex items-center gap-1 rounded-full bg-[#F2F2F7] px-2 py-0.5 text-[11px] font-semibold text-[#48484A] hover:bg-[#E5E5EA]"
                    >
                      <RotateCcw className="h-3 w-3" />
                      {f.titleResetBtn}
                    </button>
                  )}
                </div>
              </div>
              <input
                type="text"
                data-order-title-input="true"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={merchant.trim() ? autoGeneratedTitle : f.titlePlaceholder}
                className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:outline-none"
              />
              {!title.trim() && merchant.trim() && (
                <p className="mt-1 truncate text-[11px] text-[#8E8E93]">
                  {fmt(f.titleAutoPreview, { title: autoGeneratedTitle })}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 divide-y divide-black/[0.07] sm:grid-cols-2 sm:divide-x sm:divide-y-0">
              <div className="p-3.5">
                <label className="block text-[12px] font-medium text-[#8E8E93]">
                  {f.orderNumberLabel}
                </label>
                <input
                  type="text"
                  value={orderNumber}
                  onChange={(e) => setOrderNumber(e.target.value)}
                  placeholder="C01630469625"
                  className="mt-1 w-full bg-transparent font-mono text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
                />
              </div>
              <div className="p-3.5">
                <label className="block text-[12px] font-medium text-[#8E8E93]">
                  {f.orderDateLabel}
                </label>
                <input
                  type="date"
                  value={orderDate}
                  onChange={(e) => setOrderDate(e.target.value)}
                  className="mt-1 w-full bg-transparent text-[#1C1C1E] focus:outline-none"
                />
              </div>
            </div>

            <div className="p-3.5">
              <label className="block text-[12px] font-medium text-[#8E8E93]">
                {f.totalUsdLabel}
              </label>
              <div className="mt-1 flex items-center gap-1">
                <span className="text-[#8E8E93]">$</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={totalAmount}
                  onChange={(e) => setTotalAmount(e.target.value)}
                  placeholder="629.11"
                  className="w-full bg-transparent tabular-nums text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
                />
              </div>
            </div>

            <div className="p-3.5">
              <MetadataCombobox
                entityType="payment_card"
                label={f.cardLabel}
                value={card}
                entityId={paymentCardId}
                candidates={cardCandidates}
                placeholder="PPG Amex Platinum 1003"
                disabled={!canEdit}
                testId="order-card-combobox"
                onChange={({ name, entityId }) => {
                  setCard(name);
                  setPaymentCardId(entityId);
                }}
              />
            </div>
          </div>
        </section>

        {/* Section 2: Return Window Policy (N days + N-10 reminder!) */}
        <section>
          <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
            {f.secReturnWindow}
          </h3>
          <div className="ios-card space-y-3 p-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 rounded-xl bg-[#F2F2F7] px-3 py-1.5">
                <input
                  type="number"
                  min={0}
                  max={365}
                  value={returnWindowDays}
                  onChange={(e) => setReturnWindowDays(e.target.value)}
                  placeholder="30"
                  className="w-12 bg-transparent text-center font-semibold tabular-nums text-[#1C1C1E] focus:outline-none"
                />
                <span className="text-[13px] text-[#6E6E73]">{f.daysUnit}</span>
              </div>
              {[30, 45, 60, 90].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setReturnWindowDays(String(preset))}
                  className={`rounded-full px-2.5 py-1 text-[12px] font-medium transition ${
                    returnWindowDays === String(preset)
                      ? 'bg-[#007AFF] text-white'
                      : 'bg-[#F2F2F7] text-[#3A3A3C] hover:bg-[#E5E5EA]'
                  }`}
                >
                  {preset}d
                </button>
              ))}
            </div>

            {/* iOS Segmented Control for anchor */}
            <div className="grid grid-cols-3 rounded-[10px] bg-[#E5E5EA]/70 p-0.5 text-[12px] font-medium">
              {(
                [
                  { id: 'order', label: f.anchorOrderBtn },
                  { id: 'shipment', label: f.anchorShipBtn },
                  { id: 'delivery', label: f.anchorDeliverBtn },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setReturnWindowAnchor(opt.id)}
                  className={`rounded-[8px] py-1.5 transition ${
                    returnWindowAnchor === opt.id
                      ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
                      : 'text-[#6E6E73]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[12px]">
              <span className="text-[#8E8E93]">{f.manualDeadlineLabel}</span>
              <input
                type="date"
                value={returnDeadline}
                onChange={(e) => setReturnDeadline(e.target.value)}
                className="rounded-lg bg-[#F2F2F7] px-2.5 py-1 text-[13px] text-[#1C1C1E] focus:outline-none"
              />
            </div>

            {previewWindowDates && (
              <div className="rounded-xl bg-[#FF9500]/10 px-3 py-2 text-[12px] text-[#9E5200]">
                {fmt(f.previewWindow, {
                  reminder: previewWindowDates.reminder,
                  deadline: previewWindowDates.deadline,
                })}
              </div>
            )}
          </div>
        </section>

        {/* Section 3: Matrix Item Builder (Create mode only) */}
        {!editingOrder && (
          <section>
            <div className="mb-1.5 flex items-center justify-between px-1">
              <h3 className="text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
                {f.secItems}
              </h3>
              <button
                type="button"
                onClick={() => setGroups((prev) => [...prev, emptyGroup()])}
                className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#007AFF]"
              >
                <Plus className="h-3.5 w-3.5" />
                {f.addStyle}
              </button>
            </div>

            <div className="space-y-3">
              {groups.map((g, idx) => (
                <div key={g.key} className="ios-card space-y-2.5 p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] font-semibold text-[#8E8E93]">
                      {fmt(f.styleIndex, { index: idx + 1 })}
                    </span>
                    {groups.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setGroups((prev) => prev.filter((x) => x.key !== g.key))}
                        className="rounded-lg p-1 text-[#FF3B30] hover:bg-[#FF3B30]/10"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  <input
                    type="text"
                    value={g.name}
                    onChange={(e) => updateGroup(g.key, { name: e.target.value })}
                    placeholder={f.itemNamePlaceholder}
                    className="w-full rounded-xl bg-[#F2F2F7] px-3 py-2 text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
                  />

                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={g.variant}
                      onChange={(e) => updateGroup(g.key, { variant: e.target.value })}
                      placeholder={f.variantPlaceholder}
                      className="w-full rounded-xl bg-[#F2F2F7] px-3 py-2 text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
                    />
                    <input
                      type="text"
                      value={g.sku}
                      onChange={(e) => updateGroup(g.key, { sku: e.target.value })}
                      placeholder={f.skuPlaceholder}
                      className="w-full rounded-xl bg-[#F2F2F7] px-3 py-2 font-mono text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
                    />
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={g.sizesInput}
                      onChange={(e) => updateGroup(g.key, { sizesInput: e.target.value })}
                      placeholder={f.sizesPlaceholder}
                      className="col-span-2 w-full rounded-xl bg-[#F2F2F7] px-3 py-2 text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
                    />
                    <input
                      type="text"
                      inputMode="decimal"
                      value={g.unitPrice}
                      onChange={(e) => updateGroup(g.key, { unitPrice: e.target.value })}
                      placeholder={f.unitPricePlaceholder}
                      className="w-full rounded-xl bg-[#F2F2F7] px-3 py-2 tabular-nums text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
                    />
                  </div>

                  {/* Optional Product Image (shared by all generated sizes of this style!) */}
                  <div className="flex items-center gap-2">
                    <ItemThumbnail imageUrl={g.imageUrl} alt={g.name || 'Preview'} size="sm" />
                    <input
                      type="text"
                      value={g.imageUrl}
                      onChange={(e) => updateGroup(g.key, { imageUrl: e.target.value })}
                      placeholder={f.imagePlaceholder}
                      className="min-w-0 flex-1 rounded-xl bg-[#F2F2F7] px-3 py-2 text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
                    />
                    <button
                      type="button"
                      disabled={Boolean(busyMessage)}
                      onClick={() => {
                        setUploadingGroupKey(g.key);
                        groupFileInputRef.current?.click();
                      }}
                      title={f.uploadImageTitle}
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#007AFF]/10 text-[#007AFF] hover:bg-[#007AFF]/15"
                    >
                      <ImagePlus className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
              <input
                ref={groupFileInputRef}
                type="file"
                accept="image/*"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file || !uploadingGroupKey) return;
                  const url = await uploadItemImage(file);
                  if (url) updateGroup(uploadingGroupKey, { imageUrl: url });
                  setUploadingGroupKey(null);
                }}
                className="hidden"
              />
            </div>

            {expandedItems.length > 0 && (
              <div className="mt-2.5 rounded-2xl bg-[#007AFF]/[0.07] p-3">
                <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[#007AFF]">
                  <Sparkles className="h-3.5 w-3.5" />
                  {fmt(f.generatedPreview, { count: expandedItems.length })}
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {expandedItems.map((it, i) => (
                    <span
                      key={i}
                      className="rounded-lg bg-white px-2 py-1 text-[11px] text-[#3A3A3C] shadow-sm"
                    >
                      {it.name}
                      {it.variant ? ` · ${it.variant}` : ''}
                      {it.sku ? ` (${it.sku})` : ''}
                      {it.size ? ` · ${it.size}` : ''}
                      {(it.quantity ?? 1) > 1 ? ` ×${it.quantity}` : ''}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </section>
        )}
        </fieldset>

        {/* Section 3b: Optional Order Screenshot (Create mode, auto-tagged order_screenshot) */}
        {!editingOrder && (
          <section>
            <ContextualAttachmentDropzone
              active={open}
              controller={staged}
              primaryTag="order_screenshot"
              allowPdf
              disabled={!canEdit || Boolean(busyMessage)}
              testId="order-form-attachments"
            />
          </section>
        )}

        {/* Section 4: Status Override (Edit mode) & Notes */}
        <fieldset
          disabled={Boolean(committedOrderId)}
          className={committedOrderId ? 'opacity-60' : undefined}
        >
        <section>
          <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
            {editingOrder ? f.secNotesOverride : f.secNotes}
          </h3>
          <div className="ios-card divide-y divide-black/[0.07] overflow-hidden">
            {editingOrder && (
              <div className="p-3.5">
                <label className="mb-2 block text-[12px] font-medium text-[#8E8E93]">
                  {f.overrideLabel}
                </label>
                <div className="grid grid-cols-3 rounded-[10px] bg-[#E5E5EA]/70 p-0.5 text-[12px] font-medium">
                  {(
                    [
                      { id: '', label: f.overrideAuto },
                      { id: 'archived', label: f.overrideArchive },
                      { id: 'cancelled', label: f.overrideCancel },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setStatusOverride(opt.id)}
                      className={`rounded-[8px] py-1.5 transition ${
                        statusOverride === opt.id
                          ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
                          : 'text-[#6E6E73]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="p-3.5">
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={f.notesPlaceholder}
                className="w-full resize-none bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
              />
            </div>
          </div>
        </section>
        </fieldset>
      </form>
    </SheetModal>
  );
}
