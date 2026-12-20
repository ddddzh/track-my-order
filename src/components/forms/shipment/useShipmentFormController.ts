import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  CanonicalAttachmentTag,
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

  const initialCarrier = editingShipment
    ? resolveShipmentCarrier(editingShipment, snapshot?.entities ?? [])
    : null;

  const [label, setLabel] = useState(() =>
    editingShipment ? getCustomShipmentLabel(editingShipment) : '',
  );
  const [trackingNumber, setTrackingNumber] = useState(
    () => editingShipment?.tracking_number ?? '',
  );
  const [trackingUrl, setTrackingUrl] = useState(() => editingShipment?.tracking_url ?? '');
  const [carrierState, setCarrierState] = useState<CarrierFieldState>(() =>
    editingShipment
      ? computeInitialCarrierState(
          initialCarrier?.displayName || editingShipment.carrier,
          initialCarrier?.entityId || editingShipment.carrier_id,
          editingShipment.tracking_number,
          editingShipment.tracking_url,
        )
      : { carrier: '', carrierId: '', manuallyOverridden: false },
  );
  const [status, setStatus] = useState<ShipmentStatus>(() => editingShipment?.status ?? 'shipped');
  const [shipDate, setShipDate] = useState(() => editingShipment?.ship_date ?? todayDateString());
  const [deliverDate, setDeliverDate] = useState(() => editingShipment?.deliver_date ?? '');
  const [notes, setNotes] = useState(() => editingShipment?.notes ?? '');
  const [selectedQty, setSelectedQty] = useState<Record<string, number>>({});
  const [deliveredTagMode, setDeliveredTagMode] =
    useState<CanonicalAttachmentTag>('delivery_proof');
  const [committedShipmentId, setCommittedShipmentId] = useState<string | null>(null);
  const initialBaselineRef = useRef<ShipmentFormBaseline | null>(null);
  const touchedItemIdsRef = useRef<Set<string>>(new Set());
  const staged = useStagedAttachments();
  const modalGuard = useAsyncModalGuard(
    open,
    `${orderId}:${editingShipment?.shipment_id ?? 'new'}`,
  );
  const handleClose = modalGuard.createGuardedClose(onClose);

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

  useEffect(() => {
    staged.reset();
    setCommittedShipmentId(null);
    touchedItemIdsRef.current.clear();
    if (!open) {
      return;
    }
    setDeliveredTagMode('delivery_proof');
    if (editingShipment) {
      const resolvedCarrier = resolveShipmentCarrier(editingShipment, snapshot?.entities ?? []);
      const initLabel = getCustomShipmentLabel(editingShipment);
      const initCarrierState = computeInitialCarrierState(
        resolvedCarrier.displayName || editingShipment.carrier,
        resolvedCarrier.entityId || editingShipment.carrier_id,
        editingShipment.tracking_number,
        editingShipment.tracking_url,
      );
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
    } else {
      initialBaselineRef.current = null;
      setLabel('');
      setTrackingNumber('');
      setTrackingUrl('');
      setCarrierState({ carrier: '', carrierId: '', manuallyOverridden: false });
      setStatus('shipped');
      setShipDate(todayDateString());
      setDeliverDate('');
      setNotes('');

      const initMap: Record<string, number> = {};
      if (preselectedItemIds && preselectedItemIds.length > 0) {
        const preSet = new Set(preselectedItemIds);
        for (const it of unshippedItems) {
          if (preSet.has(it.item_id)) initMap[it.item_id] = it.quantity;
        }
      } else if (unshippedItems.length > 0) {
        for (const it of unshippedItems) initMap[it.item_id] = it.quantity;
      }
      setSelectedQty(initMap);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingShipment?.shipment_id]);

  const detectedFromTracking = useMemo(
    () => detectCarrier(trackingNumber, trackingUrl),
    [trackingNumber, trackingUrl],
  );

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

  const selectedBindings = useMemo(() => {
    const out: Array<{ item: ItemRecord; bindQty: number }> = [];
    for (const item of poolItems) {
      const qty = selectedQty[item.item_id] ?? 0;
      if (qty > 0) out.push({ item, bindQty: qty });
    }
    return out;
  }, [poolItems, selectedQty]);

  const editAdjustments = useMemo(() => {
    const base = initialBaselineRef.current;
    return poolItems
      .filter(
        (item) =>
          !base ||
          base.initialPoolItemIds.has(item.item_id) ||
          touchedItemIdsRef.current.has(item.item_id),
      )
      .map((item) => ({
        item,
        bindQty: selectedQty[item.item_id] ?? 0,
      }));
  }, [poolItems, selectedQty]);

  const selectedUnitsCount = useMemo(
    () => selectedBindings.reduce((sum, b) => sum + b.bindQty, 0),
    [selectedBindings],
  );

  const toggleItem = (item: ItemRecord) => {
    touchedItemIdsRef.current.add(item.item_id);
    setSelectedQty((prev) => {
      const next = { ...prev };
      if ((next[item.item_id] ?? 0) > 0) {
        delete next[item.item_id];
      } else {
        next[item.item_id] = item.quantity;
      }
      return next;
    });
  };

  const adjustQty = (item: ItemRecord, delta: number) => {
    touchedItemIdsRef.current.add(item.item_id);
    setSelectedQty((prev) => {
      const cur = prev[item.item_id] ?? 0;
      const nextVal = Math.max(0, Math.min(item.quantity, cur + delta));
      const next = { ...prev };
      if (nextVal === 0) delete next[item.item_id];
      else next[item.item_id] = nextVal;
      return next;
    });
  };

  const toggleGroupAll = (group: readonly ItemRecord[], currentlyAllSelected: boolean) => {
    for (const it of group) {
      touchedItemIdsRef.current.add(it.item_id);
    }
    setSelectedQty((prev) => {
      const next = { ...prev };
      for (const it of group) {
        if (currentlyAllSelected) {
          delete next[it.item_id];
        } else {
          next[it.item_id] = it.quantity;
        }
      }
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || staged.hasCompressingDrafts) return;

    await modalGuard.runGuardedAsync(async (isCurrent) => {
      if (editingShipment) {
        const base = initialBaselineRef.current;
        const dirtyPatch = buildDirtyShipmentPatch({
          base,
          label,
          carrier: carrierState.carrier,
          carrierId: carrierState.carrierId,
          trackingNumber,
          trackingUrl,
          status,
          shipDate,
          deliverDate,
          notes,
        });
        const qtyChanged =
          !base ||
          editAdjustments.some(
            (adj) => adj.bindQty !== (base.selectedQty[adj.item.item_id] ?? 0),
          );

        if (Object.keys(dirtyPatch).length > 0 || qtyChanged) {
          await updateShipment(
            editingShipment.shipment_id,
            dirtyPatch,
            qtyChanged ? editAdjustments : undefined,
          );
        }
        if (isCurrent()) onClose();
        return;
      }

      staged.setUploadError(null);
      let targetShipmentId = committedShipmentId;
      if (!targetShipmentId) {
        const createdId = await createShipmentForOrder(
          orderId,
          {
            label,
            carrier: carrierState.carrier,
            carrier_id: carrierState.carrierId,
            tracking_number: trackingNumber,
            tracking_url: trackingUrl,
            status,
            ship_date: shipDate,
            deliver_date: deliverDate,
            notes,
          },
          selectedBindings,
          { awaitRemotePersist: staged.drafts.length > 0 },
        );
        if (!createdId || !isCurrent()) return;
        targetShipmentId = createdId;
        setCommittedShipmentId(createdId);
      }

      const uploadedOk = await flushStagedAttachments({
        staged,
        orderId,
        targetType: 'shipment',
        targetId: targetShipmentId,
        dateStr: (status === 'delivered' ? deliverDate : shipDate) || todayDateString(),
        uploadAttachments,
        formatRetryHint: (count) => fmt(dict.attachments.uploadFailedRetryHint, { count }),
      });
      if (!uploadedOk || !isCurrent()) return;
      onClose();
    });
  };

  return {
    dict,
    fmt,
    canEdit,
    busyMessage,
    submitting: modalGuard.submitting,
    handleClose,
    carrierCandidates,
    label,
    setLabel,
    trackingNumber,
    handleTrackingNumberChange,
    trackingUrl,
    handleTrackingUrlChange,
    carrierState,
    setCarrierState,
    detectedFromTracking,
    status,
    handleSelectStatus,
    shipDate,
    setShipDate,
    deliverDate,
    setDeliverDate,
    notes,
    setNotes,
    currentlyBoundItems,
    unshippedItems,
    selectedQty,
    selectedUnitsCount,
    toggleItem,
    adjustQty,
    toggleGroupAll,
    deliveredTagMode,
    setDeliveredTagMode,
    committedShipmentId,
    staged,
    handleSubmit,
  };
}
