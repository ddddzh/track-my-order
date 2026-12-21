import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  EntityCandidate,
  EntityRecord,
  OrderRecord,
  OrderStatusOverride,
  ReturnWindowAnchor,
} from '../../../types/domain';
import {
  getEntityCandidates,
  normalizeEntityName,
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
  type StagedAttachmentsController,
} from '../../attachments/useStagedAttachments';
import { useAsyncModalGuard } from '../../ui/useAsyncModalGuard';
import {
  buildDirtyOrderPatch,
  parseCurrencyAmount,
  type OrderFormBaseline,
} from '../formDirtyPatch';
import { useOrderReturnPolicy } from './useOrderReturnPolicy';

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

function resolveEditingOrderBaseline(
  editingOrder: OrderRecord,
  entities: readonly EntityRecord[],
): OrderFormBaseline {
  const resolvedMerchant = resolveOrderMerchant(editingOrder, entities);
  const resolvedCard = resolveOrderPaymentCard(editingOrder, entities);
  const initDays =
    editingOrder.return_window_days && editingOrder.return_window_days > 0
      ? editingOrder.return_window_days
      : null;
  return {
    merchant: resolvedMerchant.displayName || editingOrder.merchant,
    merchantId: resolvedMerchant.entityId || editingOrder.merchant_id || '',
    title: editingOrder.title || '',
    orderNumber: editingOrder.order_number,
    orderDate: editingOrder.order_date,
    totalAmount: editingOrder.total_amount,
    card: resolvedCard.displayName || editingOrder.card,
    paymentCardId: resolvedCard.entityId || editingOrder.payment_card_id || '',
    returnWindowDays: initDays,
    returnWindowAnchor: initDays ? editingOrder.return_window_anchor || '' : '',
    returnDeadline: editingOrder.return_deadline,
    statusOverride: editingOrder.status_override,
    notes: editingOrder.notes,
  };
}

function useOrderFormFields(params: {
  open: boolean;
  editingOrder?: OrderRecord | null;
  entities: readonly EntityRecord[];
  defaultActiveCard: EntityCandidate | null;
  resetStaged: () => void;
}) {
  const { open, editingOrder, entities, defaultActiveCard, resetStaged } = params;
  const initialBaseline = editingOrder ? resolveEditingOrderBaseline(editingOrder, entities) : null;

  const [merchant, setMerchant] = useState(() => initialBaseline?.merchant || '');
  const [merchantId, setMerchantId] = useState(() => initialBaseline?.merchantId || '');
  const [title, setTitle] = useState(() => initialBaseline?.title || '');
  const [orderNumber, setOrderNumber] = useState(() => initialBaseline?.orderNumber || '');
  const [orderDate, setOrderDate] = useState(() => initialBaseline?.orderDate || todayDateString());
  const [totalAmount, setTotalAmount] = useState(() =>
    initialBaseline && initialBaseline.totalAmount !== null
      ? String(initialBaseline.totalAmount)
      : '',
  );
  const [card, setCard] = useState(
    () => initialBaseline?.card || (!editingOrder ? defaultActiveCard?.name ?? '' : ''),
  );
  const [paymentCardId, setPaymentCardId] = useState(
    () =>
      initialBaseline?.paymentCardId || (!editingOrder ? defaultActiveCard?.entity_id ?? '' : ''),
  );
  const [statusOverride, setStatusOverride] = useState<OrderStatusOverride>(
    () => initialBaseline?.statusOverride || '',
  );
  const [notes, setNotes] = useState(() => initialBaseline?.notes || '');
  const [groups, setGroups] = useState<DraftItemGroup[]>([emptyDraftItemGroup()]);
  const [committedOrderId, setCommittedOrderId] = useState<string | null>(null);
  const initialBaselineRef = useRef<OrderFormBaseline | null>(null);

  useEffect(() => {
    resetStaged();
    setCommittedOrderId(null);
    if (!open) return;
    if (!editingOrder) {
      initialBaselineRef.current = null;
      setMerchant('');
      setMerchantId('');
      setTitle('');
      setOrderNumber('');
      setOrderDate(todayDateString());
      setTotalAmount('');
      setCard(defaultActiveCard?.name ?? '');
      setPaymentCardId(defaultActiveCard?.entity_id ?? '');
      setStatusOverride('');
      setNotes('');
      setGroups([emptyDraftItemGroup()]);
      return;
    }

    const base = resolveEditingOrderBaseline(editingOrder, entities);
    initialBaselineRef.current = base;
    setMerchant(base.merchant);
    setMerchantId(base.merchantId);
    setTitle(base.title);
    setOrderNumber(base.orderNumber);
    setOrderDate(base.orderDate);
    setTotalAmount(base.totalAmount !== null ? String(base.totalAmount) : '');
    setCard(base.card);
    setPaymentCardId(base.paymentCardId);
    setStatusOverride(base.statusOverride);
    setNotes(base.notes);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingOrder?.order_id]);

  const updateGroup = (key: string, patch: Partial<DraftItemGroup>) => {
    setGroups((prev) => prev.map((g) => (g.key === key ? { ...g, ...patch } : g)));
  };

  const publicFields = {
    initialMerchantDisplayName: initialBaseline?.merchant || '',
    merchant,
    merchantId,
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
    statusOverride,
    setStatusOverride,
    notes,
    setNotes,
    groups,
    setGroups,
    updateGroup,
    committedOrderId,
  };

  return {
    ...publicFields,
    publicFields,
    setMerchant,
    setMerchantId,
    setCommittedOrderId,
    initialBaselineRef,
  };
}

type AddOrderFn = ReturnType<typeof useAppStore.getState>['addOrder'];
type UpdateOrderFn = ReturnType<typeof useAppStore.getState>['updateOrder'];
type UploadAttachmentsFn = ReturnType<typeof useAppStore.getState>['uploadAttachments'];

async function executeOrderFormSubmit(params: {
  isCurrent: () => boolean;
  editingOrder?: OrderRecord | null;
  base: OrderFormBaseline | null;
  merchant: string;
  merchantId: string;
  title: string;
  orderNumber: string;
  orderDate: string;
  totalAmount: string;
  card: string;
  paymentCardId: string;
  statusOverride: OrderStatusOverride;
  returnWindowDays: string;
  returnWindowAnchor: ReturnWindowAnchor;
  returnDeadline: string;
  notes: string;
  expandedItems: NewItemInput[];
  committedOrderId: string | null;
  setCommittedOrderId: (id: string) => void;
  staged: StagedAttachmentsController;
  addOrder: AddOrderFn;
  updateOrder: UpdateOrderFn;
  uploadAttachments: UploadAttachmentsFn;
  formatRetryHint: (count: number) => string;
  onClose: () => void;
  openOrderDetail: (orderId: string) => void;
}): Promise<void> {
  const validAmount = parseCurrencyAmount(params.totalAmount);
  const parsedDays = params.returnWindowDays ? parseInt(params.returnWindowDays, 10) : null;
  const validDays = parsedDays && parsedDays > 0 ? parsedDays : null;
  const validAnchor: ReturnWindowAnchor = validDays ? params.returnWindowAnchor : '';

  if (params.editingOrder) {
    const dirtyPatch = buildDirtyOrderPatch({
      base: params.base,
      merchant: params.merchant,
      merchantId: params.merchantId,
      title: params.title,
      orderNumber: params.orderNumber,
      orderDate: params.orderDate,
      validAmount,
      card: params.card,
      paymentCardId: params.paymentCardId,
      statusOverride: params.statusOverride,
      validDays,
      validAnchor,
      returnDeadline: params.returnDeadline,
      notes: params.notes,
    });
    if (Object.keys(dirtyPatch).length > 0) {
      await params.updateOrder(params.editingOrder.order_id, dirtyPatch);
    }
    if (params.isCurrent()) params.onClose();
    return;
  }

  params.staged.setUploadError(null);
  let targetOrderId = params.committedOrderId;
  if (!targetOrderId) {
    const hasDrafts = params.staged.drafts.length > 0;
    const createdId = await params.addOrder(
      {
        merchant: params.merchant,
        merchant_id: params.merchantId,
        title: params.title,
        order_number: params.orderNumber,
        order_date: params.orderDate,
        total_amount: validAmount,
        card: params.card,
        payment_card_id: params.paymentCardId,
        return_window_days: validDays,
        return_window_anchor: validAnchor,
        return_deadline: params.returnDeadline,
        notes: params.notes,
        items: params.expandedItems,
      },
      { keepSheetOpen: hasDrafts, awaitRemotePersist: hasDrafts },
    );
    if (!createdId || !params.isCurrent()) return;
    targetOrderId = createdId;
    params.setCommittedOrderId(createdId);
  }

  const uploadedOk = await flushStagedAttachments({
    staged: params.staged,
    orderId: targetOrderId,
    targetType: 'order',
    targetId: targetOrderId,
    dateStr: params.orderDate || todayDateString(),
    uploadAttachments: params.uploadAttachments,
    formatRetryHint: params.formatRetryHint,
  });
  if (!uploadedOk || !params.isCurrent()) return;
  params.onClose();
  if (targetOrderId) {
    params.openOrderDetail(targetOrderId);
  }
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
  const entities = snapshot?.entities ?? [];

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

  const staged = useStagedAttachments();
  const modalGuard = useAsyncModalGuard(open, editingOrder?.order_id ?? 'new');
  const fields = useOrderFormFields({
    open,
    editingOrder,
    entities,
    defaultActiveCard,
    resetStaged: staged.reset,
  });

  const returnPolicy = useOrderReturnPolicy({
    open,
    editingOrder,
    entities,
    merchantId: fields.merchantId,
    orderDate: fields.orderDate,
  });

  const handleMerchantChange = ({ name, entityId }: { name: string; entityId: string }) => {
    fields.setMerchant(name);
    let resolvedId = entityId;
    if (!resolvedId && name.trim()) {
      const norm = normalizeEntityName(name);
      const exactActive = merchantCandidates.find(
        (c) => c.status === 'active' && normalizeEntityName(c.normalized_name || c.name) === norm,
      );
      if (exactActive) resolvedId = exactActive.entity_id;
    }
    fields.setMerchantId(resolvedId);
    returnPolicy.applyMerchantPolicyIfUnmodified(resolvedId);
  };

  const expandedItems = useMemo<NewItemInput[]>(
    () => expandDraftGroupsToItems(fields.groups),
    [fields.groups],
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
    return generateOrderTitle(
      { merchant: fields.merchant || editingOrder?.merchant || '' },
      sourceItems,
    );
  }, [editingOrder, snapshot?.items, expandedItems, fields.merchant]);

  const handleFinishAndClose = (createdOrderId?: string | null) => {
    if (modalGuard.submitting) return;
    const targetId = createdOrderId ?? fields.committedOrderId;
    onClose();
    if (targetId) openOrderDetail(targetId);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (
      !canEdit ||
      (!fields.committedOrderId && !fields.merchant.trim()) ||
      staged.hasCompressingDrafts
    ) {
      return;
    }
    if (fields.committedOrderId && staged.drafts.length === 0) {
      handleFinishAndClose(fields.committedOrderId);
      return;
    }

    await modalGuard.runGuardedAsync((isCurrent) =>
      executeOrderFormSubmit({
        isCurrent,
        editingOrder,
        base: fields.initialBaselineRef.current,
        merchant: fields.merchant,
        merchantId: fields.merchantId,
        title: fields.title,
        orderNumber: fields.orderNumber,
        orderDate: fields.orderDate,
        totalAmount: fields.totalAmount,
        card: fields.card,
        paymentCardId: fields.paymentCardId,
        statusOverride: fields.statusOverride,
        returnWindowDays: returnPolicy.returnWindowDays,
        returnWindowAnchor: returnPolicy.returnWindowAnchor,
        returnDeadline: returnPolicy.returnDeadline,
        notes: fields.notes,
        expandedItems,
        committedOrderId: fields.committedOrderId,
        setCommittedOrderId: fields.setCommittedOrderId,
        staged,
        addOrder,
        updateOrder,
        uploadAttachments,
        formatRetryHint: (count) => fmt(dict.attachments.uploadFailedRetryHint, { count }),
        onClose,
        openOrderDetail,
      }),
    );
  };

  return {
    dict,
    fmt,
    canEdit,
    busyMessage,
    submitting: modalGuard.submitting,
    uploadItemImage,
    merchantCandidates,
    cardCandidates,
    ...fields.publicFields,
    handleMerchantChange,
    selectedMerchantName: returnPolicy.selectedMerchantEntity?.name ?? '',
    effectiveReturnPolicySource: returnPolicy.effectiveDefault.source,
    returnWindowDays: returnPolicy.returnWindowDays,
    setReturnWindowDays: returnPolicy.handleReturnWindowDaysChange,
    returnWindowAnchor: returnPolicy.returnWindowAnchor,
    setReturnWindowAnchor: returnPolicy.handleReturnWindowAnchorChange,
    returnDeadline: returnPolicy.returnDeadline,
    setReturnDeadline: returnPolicy.handleReturnDeadlineChange,
    canResetReturnPolicy: returnPolicy.canResetReturnPolicy,
    handleResetReturnPolicy: returnPolicy.handleResetReturnPolicy,
    staged,
    expandedItems,
    autoGeneratedTitle,
    previewWindowDates: returnPolicy.previewWindowDates,
    handleFinishAndClose,
    handleSubmit,
  };
}
