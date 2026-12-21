import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CanonicalAttachmentTag,
  EntityCandidate,
  EntityRecord,
  ItemRecord,
  ShipmentRecord,
  ShipmentStatus,
} from '../../../types/domain';
import { detectCarrier } from '../../../lib/carrier';
import { getDefaultTagForShipmentStatus } from '../../../lib/attachmentTags';
import { getEntityCandidates, resolveShipmentCarrier } from '../../../lib/google/schema';
import { getCustomShipmentLabel } from '../../../lib/stageStyles';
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
  buildDirtyShipmentPatch,
  type ShipmentFormBaseline,
} from '../formDirtyPatch';
import { useItemQuantitySelection } from '../SelectableItemQtyList';

const EMPTY_CARRIER_STATE: CarrierFieldState = {
  carrier: '',
  carrierId: '',
  manuallyOverridden: false,
};

function buildInitialShipmentSelectedQty(
  unshippedItems: readonly ItemRecord[],
  preselectedItemIds?: readonly string[],
): Record<string, number> {
  const initMap: Record<string, number> = {};
  if (preselectedItemIds && preselectedItemIds.length > 0) {
    const preSet = new Set(preselectedItemIds);
    for (const it of unshippedItems) {
      if (preSet.has(it.item_id)) initMap[it.item_id] = it.quantity;
    }
    return initMap;
  }
  for (const it of unshippedItems) {
    initMap[it.item_id] = it.quantity;
  }
  return initMap;
}

function computeShipmentCarrierState(
  editingShipment: ShipmentRecord,
  entities: readonly EntityRecord[],
): CarrierFieldState {
  const resolved = resolveShipmentCarrier(editingShipment, entities);
  return computeInitialCarrierState(
    resolved.displayName || editingShipment.carrier,
    resolved.entityId || editingShipment.carrier_id,
    editingShipment.tracking_number,
    editingShipment.tracking_url,
  );
}

function useShipmentFormFields(params: {
  open: boolean;
  editingShipment?: ShipmentRecord | null;
  entities: readonly EntityRecord[];
  currentlyBoundItems: readonly ItemRecord[];
  unshippedItems: readonly ItemRecord[];
  poolItems: readonly ItemRecord[];
  preselectedItemIds?: readonly string[];
  carrierCandidates: readonly EntityCandidate[];
  staged: StagedAttachmentsController;
}) {
  const {
    open,
    editingShipment,
    entities,
    currentlyBoundItems,
    unshippedItems,
    poolItems,
    preselectedItemIds,
    carrierCandidates,
    staged,
  } = params;

  const [label, setLabel] = useState(() =>
    editingShipment ? getCustomShipmentLabel(editingShipment) : '',
  );
  const [trackingNumber, setTrackingNumber] = useState(
    () => editingShipment?.tracking_number ?? '',
  );
  const [trackingUrl, setTrackingUrl] = useState(() => editingShipment?.tracking_url ?? '');
  const [carrierState, setCarrierState] = useState<CarrierFieldState>(() =>
    editingShipment ? computeShipmentCarrierState(editingShipment, entities) : EMPTY_CARRIER_STATE,
  );
  const [status, setStatus] = useState<ShipmentStatus>(
    () => editingShipment?.status ?? 'shipped',
  );
  const [shipDate, setShipDate] = useState(() => editingShipment?.ship_date ?? todayDateString());
  const [deliverDate, setDeliverDate] = useState(() => editingShipment?.deliver_date ?? '');
  const [notes, setNotes] = useState(() => editingShipment?.notes ?? '');
  const [deliveredTagMode, setDeliveredTagMode] =
    useState<CanonicalAttachmentTag>('delivery_proof');
  const [committedShipmentId, setCommittedShipmentId] = useState<string | null>(null);
  const initialBaselineRef = useRef<ShipmentFormBaseline | null>(null);
  const touchedItemIdsRef = useRef<Set<string>>(new Set());
  const markItemTouched = useCallback((itemId: string) => {
    touchedItemIdsRef.current.add(itemId);
  }, []);
  const { selectedQty, setSelectedQty, toggleItem, adjustQty, toggleGroupAll } =
    useItemQuantitySelection(markItemTouched);

  useEffect(() => {
    staged.reset();
    setCommittedShipmentId(null);
    touchedItemIdsRef.current.clear();
    if (!open) return;
    setDeliveredTagMode('delivery_proof');
    if (!editingShipment) {
      initialBaselineRef.current = null;
      setLabel('');
      setTrackingNumber('');
      setTrackingUrl('');
      setCarrierState(EMPTY_CARRIER_STATE);
      setStatus('shipped');
      setShipDate(todayDateString());
      setDeliverDate('');
      setNotes('');
      setSelectedQty(buildInitialShipmentSelectedQty(unshippedItems, preselectedItemIds));
      return;
    }

    const initLabel = getCustomShipmentLabel(editingShipment);
    const initCarrierState = computeShipmentCarrierState(editingShipment, entities);
    setLabel(initLabel);
    setTrackingNumber(editingShipment.tracking_number);
    setTrackingUrl(editingShipment.tracking_url);
    setCarrierState(initCarrierState);
    setStatus(editingShipment.status);
    setShipDate(editingShipment.ship_date);
    setDeliverDate(editingShipment.deliver_date);
    setNotes(editingShipment.notes);

    const initMap: Record<string, number> = {};
    for (const it of currentlyBoundItems) {
      initMap[it.item_id] = it.quantity;
    }
    setSelectedQty(initMap);

    initialBaselineRef.current = {
      label: initLabel.trim(),
      carrier: initCarrierState.carrier.trim(),
      carrierId: initCarrierState.carrierId,
      trackingNumber: editingShipment.tracking_number.trim(),
      trackingUrl: editingShipment.tracking_url.trim(),
      status: editingShipment.status,
      shipDate: editingShipment.ship_date,
      deliverDate: editingShipment.deliver_date,
      notes: editingShipment.notes.trim(),
      selectedQty: { ...initMap },
      initialPoolItemIds: new Set(poolItems.map((it) => it.item_id)),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingShipment?.shipment_id]);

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

  const handleSelectStatus = (step: ShipmentStatus) => {
    setStatus(step);
    if (step === 'delivered' && !deliverDate) setDeliverDate(todayDateString());
    if (!editingShipment) {
      const nextTag =
        step === 'delivered' ? deliveredTagMode : getDefaultTagForShipmentStatus(step);
      staged.retagDrafts(() => nextTag, { respectPinned: step === 'delivered' });
    }
  };

  return {
    label,
    setLabel,
    trackingNumber,
    handleTrackingNumberChange,
    trackingUrl,
    handleTrackingUrlChange,
    carrierState,
    setCarrierState,
    status,
    handleSelectStatus,
    shipDate,
    setShipDate,
    deliverDate,
    setDeliverDate,
    notes,
    setNotes,
    deliveredTagMode,
    setDeliveredTagMode,
    committedShipmentId,
    setCommittedShipmentId,
    initialBaselineRef,
    touchedItemIdsRef,
    selectedQty,
    toggleItem,
    adjustQty,
    toggleGroupAll,
  };
}

type CreateShipmentFn = ReturnType<typeof useAppStore.getState>['createShipmentForOrder'];
type UpdateShipmentFn = ReturnType<typeof useAppStore.getState>['updateShipment'];
type UploadAttachmentsFn = ReturnType<typeof useAppStore.getState>['uploadAttachments'];

async function executeShipmentFormSubmit(params: {
  isCurrent: () => boolean;
  orderId: string;
  editingShipment?: ShipmentRecord | null;
  base: ShipmentFormBaseline | null;
  label: string;
  carrierState: CarrierFieldState;
  trackingNumber: string;
  trackingUrl: string;
  status: ShipmentStatus;
  shipDate: string;
  deliverDate: string;
  notes: string;
  selectedBindings: Array<{ item: ItemRecord; bindQty: number }>;
  editAdjustments: Array<{ item: ItemRecord; bindQty: number }>;
  committedShipmentId: string | null;
  setCommittedShipmentId: (id: string) => void;
  staged: StagedAttachmentsController;
  createShipmentForOrder: CreateShipmentFn;
  updateShipment: UpdateShipmentFn;
  uploadAttachments: UploadAttachmentsFn;
  formatRetryHint: (count: number) => string;
  onClose: () => void;
}): Promise<void> {
  if (params.editingShipment) {
    const base = params.base;
    const dirtyPatch = buildDirtyShipmentPatch({
      base,
      label: params.label,
      carrier: params.carrierState.carrier,
      carrierId: params.carrierState.carrierId,
      trackingNumber: params.trackingNumber,
      trackingUrl: params.trackingUrl,
      status: params.status,
      shipDate: params.shipDate,
      deliverDate: params.deliverDate,
      notes: params.notes,
    });
    const qtyChanged =
      !base ||
      params.editAdjustments.some(
        (adj) => adj.bindQty !== (base.selectedQty[adj.item.item_id] ?? 0),
      );

    if (Object.keys(dirtyPatch).length > 0 || qtyChanged) {
      await params.updateShipment(
        params.editingShipment.shipment_id,
        dirtyPatch,
        qtyChanged ? params.editAdjustments : undefined,
      );
    }
    if (params.isCurrent()) params.onClose();
    return;
  }

  params.staged.setUploadError(null);
  let targetShipmentId = params.committedShipmentId;
  if (!targetShipmentId) {
    const createdId = await params.createShipmentForOrder(
      params.orderId,
      {
        label: params.label,
        carrier: params.carrierState.carrier,
        carrier_id: params.carrierState.carrierId,
        tracking_number: params.trackingNumber,
        tracking_url: params.trackingUrl,
        status: params.status,
        ship_date: params.shipDate,
        deliver_date: params.deliverDate,
        notes: params.notes,
      },
      params.selectedBindings,
      { awaitRemotePersist: params.staged.drafts.length > 0 },
    );
    if (!createdId || !params.isCurrent()) return;
    targetShipmentId = createdId;
    params.setCommittedShipmentId(createdId);
  }

  const uploadedOk = await flushStagedAttachments({
    staged: params.staged,
    orderId: params.orderId,
    targetType: 'shipment',
    targetId: targetShipmentId,
    dateStr: (params.status === 'delivered' ? params.deliverDate : params.shipDate) || todayDateString(),
    uploadAttachments: params.uploadAttachments,
    formatRetryHint: params.formatRetryHint,
  });
  if (!uploadedOk || !params.isCurrent()) return;
  params.onClose();
}

interface UseShipmentFormControllerParams {
  open: boolean;
  onClose: () => void;
  orderId: string;
  orderItems: ItemRecord[];
  editingShipment?: ShipmentRecord | null;
  preselectedItemIds?: string[];
}

export function useShipmentFormController({
  open,
  onClose,
  orderId,
  orderItems,
  editingShipment,
  preselectedItemIds,
}: UseShipmentFormControllerParams) {
  const { dict, fmt } = useI18n();
  const {
    activeWorkspace,
    snapshot,
    busyMessage,
    createShipmentForOrder,
    updateShipment,
    uploadAttachments,
  } = useAppStore();
  const canEdit = activeWorkspace ? activeWorkspace.canEdit : true;

  const carrierCandidates = useMemo(
    () => (snapshot ? getEntityCandidates(snapshot, 'carrier') : []),
    [snapshot],
  );
  const currentlyBoundItems = useMemo(
    () =>
      editingShipment
        ? orderItems.filter((i) => i.shipment_id === editingShipment.shipment_id)
        : [],
    [orderItems, editingShipment],
  );
  const unshippedItems = useMemo(
    () => orderItems.filter((i) => !i.shipment_id && i.decision !== 'cancelled'),
    [orderItems],
  );
  const poolItems = useMemo(
    () => (editingShipment ? [...currentlyBoundItems, ...unshippedItems] : unshippedItems),
    [editingShipment, currentlyBoundItems, unshippedItems],
  );

  const staged = useStagedAttachments();
  const modalGuard = useAsyncModalGuard(
    open,
    `${orderId}:${editingShipment?.shipment_id ?? 'new'}`,
  );
  const handleClose = modalGuard.createGuardedClose(onClose);

  const fields = useShipmentFormFields({
    open,
    editingShipment,
    entities: snapshot?.entities ?? [],
    currentlyBoundItems,
    unshippedItems,
    poolItems,
    preselectedItemIds,
    carrierCandidates,
    staged,
  });

  const detectedFromTracking = useMemo(
    () => detectCarrier(fields.trackingNumber, fields.trackingUrl),
    [fields.trackingNumber, fields.trackingUrl],
  );

  const selectedBindings = useMemo(() => {
    const out: Array<{ item: ItemRecord; bindQty: number }> = [];
    for (const item of poolItems) {
      const qty = fields.selectedQty[item.item_id] ?? 0;
      if (qty > 0) out.push({ item, bindQty: qty });
    }
    return out;
  }, [poolItems, fields.selectedQty]);

  const editAdjustments = useMemo(() => {
    const base = fields.initialBaselineRef.current;
    return poolItems
      .filter(
        (item) =>
          !base ||
          base.initialPoolItemIds.has(item.item_id) ||
          fields.touchedItemIdsRef.current.has(item.item_id),
      )
      .map((item) => ({
        item,
        bindQty: fields.selectedQty[item.item_id] ?? 0,
      }));
  }, [poolItems, fields.selectedQty, fields.initialBaselineRef, fields.touchedItemIdsRef]);

  const selectedUnitsCount = useMemo(
    () => selectedBindings.reduce((sum, b) => sum + b.bindQty, 0),
    [selectedBindings],
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || staged.hasCompressingDrafts) return;

    await modalGuard.runGuardedAsync((isCurrent) =>
      executeShipmentFormSubmit({
        isCurrent,
        orderId,
        editingShipment,
        base: fields.initialBaselineRef.current,
        label: fields.label,
        carrierState: fields.carrierState,
        trackingNumber: fields.trackingNumber,
        trackingUrl: fields.trackingUrl,
        status: fields.status,
        shipDate: fields.shipDate,
        deliverDate: fields.deliverDate,
        notes: fields.notes,
        selectedBindings,
        editAdjustments,
        committedShipmentId: fields.committedShipmentId,
        setCommittedShipmentId: fields.setCommittedShipmentId,
        staged,
        createShipmentForOrder,
        updateShipment,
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
    carrierCandidates,
    label: fields.label,
    setLabel: fields.setLabel,
    trackingNumber: fields.trackingNumber,
    handleTrackingNumberChange: fields.handleTrackingNumberChange,
    trackingUrl: fields.trackingUrl,
    handleTrackingUrlChange: fields.handleTrackingUrlChange,
    carrierState: fields.carrierState,
    setCarrierState: fields.setCarrierState,
    detectedFromTracking,
    status: fields.status,
    handleSelectStatus: fields.handleSelectStatus,
    shipDate: fields.shipDate,
    setShipDate: fields.setShipDate,
    deliverDate: fields.deliverDate,
    setDeliverDate: fields.setDeliverDate,
    notes: fields.notes,
    setNotes: fields.setNotes,
    currentlyBoundItems,
    unshippedItems,
    selectedQty: fields.selectedQty,
    selectedUnitsCount,
    toggleItem: fields.toggleItem,
    adjustQty: fields.adjustQty,
    toggleGroupAll: fields.toggleGroupAll,
    deliveredTagMode: fields.deliveredTagMode,
    setDeliveredTagMode: fields.setDeliveredTagMode,
    committedShipmentId: fields.committedShipmentId,
    staged,
    handleSubmit,
  };
}
