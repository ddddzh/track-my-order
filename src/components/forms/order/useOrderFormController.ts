import { useEffect, useMemo, useRef, useState } from 'react';
import type { OrderRecord, OrderStatusOverride, ReturnWindowAnchor } from '../../../types/domain';
import { addDaysToIsoDate, isValidIsoDate } from '../../../lib/returnWindow';
import {
  getEntityCandidates,
  resolveOrderMerchant,
  resolveOrderPaymentCard,
} from '../../../lib/google/schema';
import { parseSizeTokens, splitVariantAndSku } from '../../../lib/itemParser';
import { generateOrderTitle } from '../../../lib/orderTitle';
import { todayDateString } from '../../../lib/id';
import type { NewItemInput } from '../../../services/workspaceService';
import { useI18n } from '../../../i18n';
import { useAppStore } from '../../../store/useAppStore';
import {
  flushStagedAttachments,
  useStagedAttachments,
} from '../../attachments/useStagedAttachments';
import {
  buildDirtyOrderPatch,
  parseCurrencyAmount,
  type OrderFormBaseline,
} from '../formDirtyPatch';

export interface DraftItemGroup {
  key: string;
  name: string;
  category: string;
  variant: string;
  sku: string;
  sizesInput: string;
  unitPrice: string;
  imageUrl: string;
}

export function emptyDraftItemGroup(): DraftItemGroup {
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

function expandDraftGroupsToItems(groups: readonly DraftItemGroup[]): NewItemInput[] {
  const out: NewItemInput[] = [];
  for (const g of groups) {
    if (!g.name.trim()) continue;
    const split = g.sku.trim()
      ? { variant: g.variant.trim(), sku: g.sku.trim() }
      : splitVariantAndSku(g.variant);
    const validUnit = parseCurrencyAmount(g.unitPrice);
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
}

interface UseOrderFormControllerParams {
  open: boolean;
  onClose: () => void;
  editingOrder?: OrderRecord | null;
}

export function useOrderFormController({
  open,
  onClose,
  editingOrder,
}: UseOrderFormControllerParams) {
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
    () =>
      initialCard?.displayName ||
      editingOrder?.card ||
      (!editingOrder ? defaultActiveCard?.name ?? '' : ''),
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
  const [groups, setGroups] = useState<DraftItemGroup[]>([emptyDraftItemGroup()]);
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
      setGroups([emptyDraftItemGroup()]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingOrder?.order_id]);

  const expandedItems = useMemo<NewItemInput[]>(
    () => expandDraftGroupsToItems(groups),
    [groups],
  );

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

  const handleFinishAndClose = (createdOrderId?: string | null) => {
    const targetId = createdOrderId ?? committedOrderId;
    onClose();
    if (targetId) {
      openOrderDetail(targetId);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || (!committedOrderId && !merchant.trim()) || staged.hasCompressingDrafts) return;

    if (committedOrderId && staged.drafts.length === 0) {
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
          keepSheetOpen: staged.drafts.length > 0,
          awaitRemotePersist: staged.drafts.length > 0,
        },
      );
      if (!createdId) return;
      targetOrderId = createdId;
      setCommittedOrderId(createdId);
    }

    const uploadedOk = await flushStagedAttachments({
      staged,
      orderId: targetOrderId,
      targetType: 'order',
      targetId: targetOrderId,
      dateStr: orderDate || todayDateString(),
      uploadAttachments,
      formatRetryHint: (count) => fmt(dict.attachments.uploadFailedRetryHint, { count }),
    });
    if (!uploadedOk) return;
    handleFinishAndClose(targetOrderId);
  };

  const updateGroup = (key: string, patch: Partial<DraftItemGroup>) => {
    setGroups((prev) => prev.map((g) => (g.key === key ? { ...g, ...patch } : g)));
  };

  return {
    dict,
    fmt,
    canEdit,
    busyMessage,
    uploadItemImage,
    merchantCandidates,
    cardCandidates,
    initialMerchantDisplayName: initialMerchant?.displayName || editingOrder?.merchant || '',
    merchant,
    setMerchant,
    merchantId,
    setMerchantId,
    title,
    setTitle,
    orderNumber,
    setOrderNumber,
    orderDate,
    setOrderDate,
    totalAmount,
    setTotalAmount,
    card,
    setCard,
    paymentCardId,
    setPaymentCardId,
    returnWindowDays,
    setReturnWindowDays,
    returnWindowAnchor,
    setReturnWindowAnchor,
    returnDeadline,
    setReturnDeadline,
    statusOverride,
    setStatusOverride,
    notes,
    setNotes,
    groups,
    setGroups,
    updateGroup,
    committedOrderId,
    staged,
    expandedItems,
    autoGeneratedTitle,
    previewWindowDates,
    handleFinishAndClose,
    handleSubmit,
  };
}
