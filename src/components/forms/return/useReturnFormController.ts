import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  EntityCandidate,
  EntityRecord,
  ItemRecord,
  OrderRecord,
  ReturnMethod,
  ReturnRecord,
  ReturnStatus,
} from '../../../types/domain';
import { detectCarrier } from '../../../lib/carrier';
import { getDefaultTagForReturnForm } from '../../../lib/attachmentTags';
import { getEntityCandidates, resolveReturnCarrier } from '../../../lib/google/schema';
import { getReturnSteps } from '../../../lib/statusEngine';
import { computeRefundSuggestions } from '../../../lib/refundEstimator';
import { todayDateString } from '../../../lib/id';
import { useI18n } from '../../../i18n';
import { useAppStore } from '../../../store/useAppStore';
import {
  flushStagedAttachments,
  useStagedAttachments,
  type StagedAttachmentsController,
} from '../../attachments/useStagedAttachments';
import { useAsyncModalGuard } from '../../ui/useAsyncModalGuard';
import {
  applyTrackingCarrierAutoDetect,
  computeInitialCarrierState,
  type CarrierFieldState,
} from '../../ui/MetadataCombobox';
import {
  buildDirtyReturnPatch,
  parseCurrencyAmount,
  type ReturnFormBaseline,
} from '../formDirtyPatch';
import { useItemQuantitySelection } from '../SelectableItemQtyList';

const EMPTY_CARRIER_STATE: CarrierFieldState = {
  carrier: '',
  carrierId: '',
  manuallyOverridden: false,
};

function buildInitialReturnSelectedQty(
  eligibleItems: readonly ItemRecord[],
  preselectedItemIds?: readonly string[],
): Record<string, number> {
  const initMap: Record<string, number> = {};
  if (preselectedItemIds && preselectedItemIds.length > 0) {
    const preSet = new Set(preselectedItemIds);
    for (const it of eligibleItems) {
      if (preSet.has(it.item_id)) initMap[it.item_id] = it.quantity;
    }
    return initMap;
  }
  for (const it of eligibleItems) {
    if (it.decision === 'return') initMap[it.item_id] = it.quantity;
  }
  return initMap;
}

function computeReturnCarrierState(
  editingReturn: ReturnRecord,
  entities: readonly EntityRecord[],
): CarrierFieldState {
  const resolved = resolveReturnCarrier(editingReturn, entities);
  return computeInitialCarrierState(
    resolved.displayName || editingReturn.carrier,
    resolved.entityId || editingReturn.carrier_id,
    editingReturn.tracking_number,
    editingReturn.tracking_url,
  );
}

function captureReturnBaseline(
  editingReturn: ReturnRecord,
  carrierState: CarrierFieldState,
): ReturnFormBaseline {
  return {
    returnMethod: editingReturn.return_method,
    rmaNumber: editingReturn.rma_number,
    carrier: editingReturn.return_method === 'mail' ? carrierState.carrier : '',
    carrierId: editingReturn.return_method === 'mail' ? carrierState.carrierId : '',
    trackingNumber: editingReturn.tracking_number,
    trackingUrl: editingReturn.tracking_url,
    status: editingReturn.status,
    requestedDate: editingReturn.requested_date,
    packedDate: editingReturn.packed_date,
    shipDate: editingReturn.ship_date,
    deliverDate: editingReturn.deliver_date,
    completedDate: editingReturn.completed_date,
    refundedDate: editingReturn.refunded_date,
    refundAmount: editingReturn.refund_amount,
    notes: editingReturn.notes,
  };
}

function useReturnFormFields(params: {
  open: boolean;
  editingReturn?: ReturnRecord | null;
  entities: readonly EntityRecord[];
  eligibleItems: readonly ItemRecord[];
  preselectedItemIds?: readonly string[];
  carrierCandidates: readonly EntityCandidate[];
  resetStaged: () => void;
}) {
  const {
    open,
    editingReturn,
    entities,
    eligibleItems,
    preselectedItemIds,
    carrierCandidates,
    resetStaged,
  } = params;

  const [returnMethod, setReturnMethod] = useState<ReturnMethod>(
    () => editingReturn?.return_method ?? 'mail',
  );
  const [status, setStatus] = useState<ReturnStatus>(() => editingReturn?.status ?? 'pending');
  const [rmaNumber, setRmaNumber] = useState(() => editingReturn?.rma_number ?? '');
  const [trackingNumber, setTrackingNumber] = useState(() => editingReturn?.tracking_number ?? '');
  const [trackingUrl, setTrackingUrl] = useState(() => editingReturn?.tracking_url ?? '');
  const [carrierState, setCarrierState] = useState<CarrierFieldState>(() =>
    editingReturn ? computeReturnCarrierState(editingReturn, entities) : EMPTY_CARRIER_STATE,
  );
  const [refundAmount, setRefundAmount] = useState(() =>
    editingReturn && editingReturn.refund_amount !== null
      ? String(editingReturn.refund_amount)
      : '',
  );
  const [notes, setNotes] = useState(() => editingReturn?.notes ?? '');
  const [requestedDate, setRequestedDate] = useState(() => editingReturn?.requested_date ?? '');
  const [packedDate, setPackedDate] = useState(() => editingReturn?.packed_date ?? '');
  const [shipDate, setShipDate] = useState(() => editingReturn?.ship_date ?? '');
  const [deliverDate, setDeliverDate] = useState(() => editingReturn?.deliver_date ?? '');
  const [completedDate, setCompletedDate] = useState(() => editingReturn?.completed_date ?? '');
  const [refundedDate, setRefundedDate] = useState(() => editingReturn?.refunded_date ?? '');

  const { selectedQty, setSelectedQty, toggleItem, adjustQty } = useItemQuantitySelection();
  const [committedReturnId, setCommittedReturnId] = useState<string | null>(null);
  const initialBaselineRef = useRef<ReturnFormBaseline | null>(null);

  useEffect(() => {
    resetStaged();
    setCommittedReturnId(null);
    if (!open) return;
    if (!editingReturn) {
      initialBaselineRef.current = null;
      setReturnMethod('mail');
      setStatus('pending');
      setRmaNumber('');
      setTrackingNumber('');
      setTrackingUrl('');
      setCarrierState(EMPTY_CARRIER_STATE);
      setRefundAmount('');
      setNotes('');
      setRequestedDate('');
      setPackedDate('');
      setShipDate('');
      setDeliverDate('');
      setCompletedDate('');
      setRefundedDate('');
      setSelectedQty(buildInitialReturnSelectedQty(eligibleItems, preselectedItemIds));
      return;
    }

    const initCarrierState = computeReturnCarrierState(editingReturn, entities);
    setReturnMethod(editingReturn.return_method);
    setStatus(editingReturn.status);
    setRmaNumber(editingReturn.rma_number);
    setTrackingNumber(editingReturn.tracking_number);
    setTrackingUrl(editingReturn.tracking_url);
    setCarrierState(initCarrierState);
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
    initialBaselineRef.current = captureReturnBaseline(editingReturn, initCarrierState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingReturn?.return_id]);

  const handleTrackingNumberChange = (nextNumber: string) => {
    setTrackingNumber(nextNumber);
    setCarrierState((prev) =>
      applyTrackingCarrierAutoDetect(prev, nextNumber, trackingUrl, carrierCandidates),
    );
  };

  const handleTrackingUrlChange = (nextUrl: string) => {
    setTrackingUrl(nextUrl);
    setCarrierState((prev) =>
      applyTrackingCarrierAutoDetect(prev, trackingNumber, nextUrl, carrierCandidates),
    );
  };

  const publicFields = {
    returnMethod,
    setReturnMethod,
    status,
    setStatus,
    rmaNumber,
    setRmaNumber,
    trackingNumber,
    handleTrackingNumberChange,
    trackingUrl,
    handleTrackingUrlChange,
    carrierState,
    setCarrierState,
    refundAmount,
    setRefundAmount,
    notes,
    setNotes,
    requestedDate,
    setRequestedDate,
    packedDate,
    setPackedDate,
    shipDate,
    setShipDate,
    deliverDate,
    setDeliverDate,
    completedDate,
    setCompletedDate,
    refundedDate,
    setRefundedDate,
    selectedQty,
    toggleItem,
    adjustQty,
    committedReturnId,
  };

  return {
    ...publicFields,
    publicFields,
    setCommittedReturnId,
    initialBaselineRef,
  };
}

type CreateReturnFn = ReturnType<typeof useAppStore.getState>['createReturnForOrder'];
type UpdateReturnFn = ReturnType<typeof useAppStore.getState>['updateReturn'];
type UploadAttachmentsFn = ReturnType<typeof useAppStore.getState>['uploadAttachments'];

async function executeReturnFormSubmit(params: {
  isCurrent: () => boolean;
  orderId: string;
  editingReturn?: ReturnRecord | null;
  base: ReturnFormBaseline | null;
  returnMethod: ReturnMethod;
  rmaNumber: string;
  carrierState: CarrierFieldState;
  trackingNumber: string;
  trackingUrl: string;
  validStatus: ReturnStatus;
  requestedDate: string;
  packedDate: string;
  shipDate: string;
  deliverDate: string;
  completedDate: string;
  refundedDate: string;
  validRefund: number | null;
  notes: string;
  selectedBindings: Array<{ item: ItemRecord; bindQty: number }>;
  committedReturnId: string | null;
  setCommittedReturnId: (id: string) => void;
  staged: StagedAttachmentsController;
  createReturnForOrder: CreateReturnFn;
  updateReturn: UpdateReturnFn;
  uploadAttachments: UploadAttachmentsFn;
  formatRetryHint: (count: number) => string;
  onClose: () => void;
}): Promise<void> {
  const submitCarrier = params.returnMethod === 'mail' ? params.carrierState.carrier : '';
  const submitCarrierId = params.returnMethod === 'mail' ? params.carrierState.carrierId : '';

  if (params.editingReturn) {
    const dirtyPatch = buildDirtyReturnPatch({
      base: params.base,
      returnMethod: params.returnMethod,
      rmaNumber: params.rmaNumber,
      submitCarrier,
      submitCarrierId,
      trackingNumber: params.trackingNumber,
      trackingUrl: params.trackingUrl,
      validStatus: params.validStatus,
      requestedDate: params.requestedDate,
      packedDate: params.packedDate,
      shipDate: params.shipDate,
      deliverDate: params.deliverDate,
      completedDate: params.completedDate,
      refundedDate: params.refundedDate,
      validRefund: params.validRefund,
      notes: params.notes,
    });
    if (Object.keys(dirtyPatch).length > 0) {
      await params.updateReturn(params.editingReturn.return_id, dirtyPatch);
    }
    if (params.isCurrent()) params.onClose();
    return;
  }

  params.staged.setUploadError(null);
  let targetReturnId = params.committedReturnId;
  if (!targetReturnId) {
    const createdId = await params.createReturnForOrder(
      params.orderId,
      {
        return_method: params.returnMethod,
        rma_number: params.rmaNumber,
        carrier: submitCarrier,
        carrier_id: submitCarrierId,
        tracking_number: params.trackingNumber,
        tracking_url: params.trackingUrl,
        status: params.validStatus,
        refund_amount: params.validRefund,
        notes: params.notes,
      },
      params.selectedBindings,
      { awaitRemotePersist: params.staged.drafts.length > 0 },
    );
    if (!createdId || !params.isCurrent()) return;
    targetReturnId = createdId;
    params.setCommittedReturnId(createdId);
  }

  const uploadedOk = await flushStagedAttachments({
    staged: params.staged,
    orderId: params.orderId,
    targetType: 'return',
    targetId: targetReturnId,
    dateStr: todayDateString(),
    uploadAttachments: params.uploadAttachments,
    formatRetryHint: params.formatRetryHint,
  });
  if (!uploadedOk || !params.isCurrent()) return;
  params.onClose();
}

interface UseReturnFormControllerParams {
  open: boolean;
  onClose: () => void;
  order: OrderRecord;
  orderItems: ItemRecord[];
  editingReturn?: ReturnRecord | null;
  preselectedItemIds?: string[];
}

export function useReturnFormController({
  open,
  onClose,
  order,
  orderItems,
  editingReturn,
  preselectedItemIds,
}: UseReturnFormControllerParams) {
  const { locale, dict, fmt } = useI18n();
  const {
    activeWorkspace,
    snapshot,
    busyMessage,
    createReturnForOrder,
    updateReturn,
    uploadAttachments,
  } = useAppStore();
  const canEdit = activeWorkspace ? activeWorkspace.canEdit : true;

  const carrierCandidates = useMemo(
    () => (snapshot ? getEntityCandidates(snapshot, 'carrier') : []),
    [snapshot],
  );
  const eligibleItems = useMemo(
    () => orderItems.filter((i) => !i.return_id && i.decision !== 'cancelled'),
    [orderItems],
  );

  const staged = useStagedAttachments();
  const modalGuard = useAsyncModalGuard(
    open,
    `${order.order_id}:${editingReturn?.return_id ?? 'new'}`,
  );
  const handleClose = modalGuard.createGuardedClose(onClose);

  const fields = useReturnFormFields({
    open,
    editingReturn,
    entities: snapshot?.entities ?? [],
    eligibleItems,
    preselectedItemIds,
    carrierCandidates,
    resetStaged: staged.reset,
  });

  const detectedFromTracking = useMemo(
    () => detectCarrier(fields.trackingNumber, fields.trackingUrl),
    [fields.trackingNumber, fields.trackingUrl],
  );

  const steps = getReturnSteps(fields.returnMethod);

  const selectedBindings = useMemo(() => {
    const out: Array<{ item: ItemRecord; bindQty: number }> = [];
    for (const item of eligibleItems) {
      const qty = fields.selectedQty[item.item_id] ?? 0;
      if (qty > 0) out.push({ item, bindQty: qty });
    }
    return out;
  }, [eligibleItems, fields.selectedQty]);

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
        locale,
      ),
    [order, orderItems, editingReturn, boundItemsForEditing, selectedBindings, locale],
  );

  const syncStagedTagsForReturnContext = (
    nextMethod: ReturnMethod,
    nextStatus: ReturnStatus,
  ) => {
    if (editingReturn) return;
    staged.retagDrafts((draft) =>
      getDefaultTagForReturnForm(nextMethod, nextStatus, draft.originalFile),
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || staged.hasCompressingDrafts) return;
    const validRefund = parseCurrencyAmount(fields.refundAmount);
    const validStatus = steps.includes(fields.status) ? fields.status : 'pending';

    await modalGuard.runGuardedAsync((isCurrent) =>
      executeReturnFormSubmit({
        isCurrent,
        orderId: order.order_id,
        editingReturn,
        base: fields.initialBaselineRef.current,
        returnMethod: fields.returnMethod,
        rmaNumber: fields.rmaNumber,
        carrierState: fields.carrierState,
        trackingNumber: fields.trackingNumber,
        trackingUrl: fields.trackingUrl,
        validStatus,
        requestedDate: fields.requestedDate,
        packedDate: fields.packedDate,
        shipDate: fields.shipDate,
        deliverDate: fields.deliverDate,
        completedDate: fields.completedDate,
        refundedDate: fields.refundedDate,
        validRefund,
        notes: fields.notes,
        selectedBindings,
        committedReturnId: fields.committedReturnId,
        setCommittedReturnId: fields.setCommittedReturnId,
        staged,
        createReturnForOrder,
        updateReturn,
        uploadAttachments,
        formatRetryHint: (count) => fmt(dict.attachments.uploadFailedRetryHint, { count }),
        onClose,
      }),
    );
  };

  return {
    dict,
    fmt,
    canEdit,
    busyMessage,
    submitting: modalGuard.submitting,
    handleClose,
    allDbItems: snapshot?.items ?? orderItems,
    carrierCandidates,
    ...fields.publicFields,
    detectedFromTracking,
    eligibleItems,
    selectedBindings,
    steps,
    refundSuggestions,
    staged,
    isDropoffCodeStage:
      fields.status === 'pending' || fields.status === 'requested' || fields.status === 'packed',
    primaryAttachmentTag: getDefaultTagForReturnForm(fields.returnMethod, fields.status),
    syncStagedTagsForReturnContext,
    handleSubmit,
  };
}
