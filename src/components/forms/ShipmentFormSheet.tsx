import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Minus, Plus, RotateCcw, Truck } from 'lucide-react';
import type {
  CanonicalAttachmentTag,
  ItemRecord,
  ShipmentRecord,
  ShipmentStatus,
} from '../../types/domain';
import { detectCarrier } from '../../lib/carrier';
import { getDefaultTagForShipmentStatus } from '../../lib/attachmentTags';
import { getEntityCandidates, resolveShipmentCarrier } from '../../lib/google/schema';
import { getCustomShipmentLabel } from '../../lib/stageStyles';
import { todayDateString } from '../../lib/id';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { SheetModal } from '../ui/SheetModal';
import { ContextualAttachmentDropzone } from '../attachments/ContextualAttachmentDropzone';
import {
  stagedDraftsToUploadItems,
  useStagedAttachments,
} from '../attachments/useStagedAttachments';
import {
  applyManualCarrierChange,
  applyTrackingCarrierAutoDetect,
  computeInitialCarrierState,
  MetadataCombobox,
  type CarrierFieldState,
} from '../ui/MetadataCombobox';
import {
  buildDirtyShipmentPatch,
  type ShipmentFormBaseline,
} from './formDirtyPatch';

interface ShipmentFormSheetProps {
  open: boolean;
  onClose: () => void;
  orderId: string;
  orderItems: ItemRecord[];
  existingShipmentsCount: number;
  editingShipment?: ShipmentRecord | null;
  preselectedItemIds?: string[];
}

export function ShipmentFormSheet({
  open,
  onClose,
  orderId,
  orderItems,
  editingShipment,
  preselectedItemIds,
}: ShipmentFormSheetProps) {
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
  const f = dict.forms.shipment;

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
  /** Map of item_id -> quantity to bind (0 or absent = unselected) */
  const [selectedQty, setSelectedQty] = useState<Record<string, number>>({});
  const [deliveredTagMode, setDeliveredTagMode] = useState<CanonicalAttachmentTag>('delivery_proof');
  const [committedShipmentId, setCommittedShipmentId] = useState<string | null>(null);
  const initialBaselineRef = useRef<ShipmentFormBaseline | null>(null);
  const touchedItemIdsRef = useRef<Set<string>>(new Set());
  const staged = useStagedAttachments();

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
        // Default select all remaining unshipped items for 1-tap convenience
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

  const { drafts: attachmentDrafts, hasCompressingDrafts } = staged;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canEdit || hasCompressingDrafts) return;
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
      onClose();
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
        { awaitRemotePersist: attachmentDrafts.length > 0 },
      );
      if (!createdId) return;
      targetShipmentId = createdId;
      setCommittedShipmentId(createdId);
    }

    if (attachmentDrafts.length > 0) {
      const uploadItems = stagedDraftsToUploadItems(
        attachmentDrafts,
        'shipment',
        targetShipmentId,
        {
          dateStr: (status === 'delivered' ? deliverDate : shipDate) || todayDateString(),
        },
      );
      const res = await uploadAttachments(orderId, uploadItems, { silentSuccessToast: true });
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
    onClose();
  };

  const allUnshippedSelected =
    unshippedItems.length > 0 && unshippedItems.every((it) => (selectedQty[it.item_id] ?? 0) > 0);
  const allBoundSelected =
    currentlyBoundItems.length > 0 &&
    currentlyBoundItems.every((it) => (selectedQty[it.item_id] ?? 0) > 0);

  const toggleGroupAll = (group: ItemRecord[], currentlyAllSelected: boolean) => {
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

  const renderPoolItemRow = (item: ItemRecord) => {
    const chosen = selectedQty[item.item_id] ?? 0;
    const checked = chosen > 0;
    return (
      <div key={item.item_id} className="flex items-center justify-between gap-3 px-3.5 py-3">
        <button
          type="button"
          onClick={() => toggleItem(item)}
          className="flex min-w-0 flex-1 items-center gap-3 text-left"
        >
          <span
            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition ${
              checked ? 'border-[#007AFF] bg-[#007AFF] text-white' : 'border-[#C7C7CC] bg-white'
            }`}
          >
            {checked && <Check className="h-3.5 w-3.5 stroke-[3]" />}
          </span>
          <div className="min-w-0">
            <div className="truncate text-[14px] font-medium text-[#1C1C1E]">{item.name}</div>
            <div className="truncate text-[12px] text-[#8E8E93]">
              {[item.variant, item.sku, item.size].filter(Boolean).join(' · ')}
              {item.quantity > 1 ? ` · ${fmt(f.qtyTotal, { qty: item.quantity })}` : ''}
            </div>
          </div>
        </button>

        {/* Split-on-Demand stepper when quantity > 1 */}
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
  };

  return (
    <SheetModal
      open={open}
      onClose={onClose}
      title={editingShipment ? f.editTitle : f.createTitle}
      subtitle={
        editingShipment ? editingShipment.tracking_number || editingShipment.label : f.createSub
      }
      footer={
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2.5 text-[15px] font-medium text-[#6E6E73]"
          >
            {committedShipmentId ? dict.attachments.doneSkipAttachments : dict.app.cancel}
          </button>
          <button
            type="submit"
            form="shipment-form"
            disabled={!canEdit || Boolean(busyMessage) || hasCompressingDrafts}
            className="flex-1 rounded-xl bg-[#007AFF] px-5 py-2.5 text-[15px] font-semibold text-white shadow-sm disabled:opacity-40 sm:flex-none"
          >
            {committedShipmentId
              ? attachmentDrafts.length > 0
                ? fmt(dict.attachments.retryUploadSubmit, { count: attachmentDrafts.length })
                : dict.app.close
              : editingShipment
                ? fmt(f.saveEditSubmit, { units: selectedUnitsCount })
                : fmt(f.createSubmit, { units: selectedUnitsCount })}
          </button>
        </div>
      }
    >
      <form id="shipment-form" onSubmit={handleSubmit} className="space-y-5">
        <fieldset
          disabled={Boolean(committedShipmentId)}
          className={committedShipmentId ? 'space-y-5 opacity-60' : 'space-y-5'}
        >
        {/* Tracking info */}
        <section>
          <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
            {f.secLogistics}
          </h3>
          <div className="ios-card divide-y divide-black/[0.07] overflow-visible">
            <div className="p-3.5">
              <div className="flex items-center justify-between">
                <label className="text-[12px] font-medium text-[#8E8E93]">
                  {f.trackingNumberLabel}
                </label>
                {detectedFromTracking && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#007AFF]/10 px-2 py-0.5 text-[11px] font-semibold text-[#007AFF]">
                    <Truck className="h-3 w-3" aria-hidden="true" />
                    {fmt(f.autoCarrier, { carrier: detectedFromTracking })}
                  </span>
                )}
              </div>
              <input
                type="text"
                value={trackingNumber}
                onChange={(e) => handleTrackingNumberChange(e.target.value)}
                placeholder={f.trackingNumberPlaceholder}
                className="mt-1 w-full bg-transparent font-mono text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
              />
            </div>

            <div className="p-3.5" data-shipment-carrier-field="true">
              <MetadataCombobox
                entityType="carrier"
                label={f.carrierField}
                value={carrierState.carrier}
                entityId={carrierState.carrierId}
                candidates={carrierCandidates}
                placeholder={detectedFromTracking || 'UPS / USPS / FedEx'}
                disabled={!canEdit}
                testId="shipment-carrier-combobox"
                onChange={(next) => setCarrierState(applyManualCarrierChange(next))}
              />
            </div>

            <div className="p-3.5">
              <label className="block text-[12px] font-medium text-[#8E8E93]">
                {f.trackingUrlLabel}
              </label>
              <input
                type="text"
                value={trackingUrl}
                onChange={(e) => handleTrackingUrlChange(e.target.value)}
                placeholder="https://..."
                className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
              />
            </div>

            <div className="p-3.5">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-[12px] font-medium text-[#8E8E93]">
                  {f.labelField}
                </label>
                {label.trim() && (
                  <button
                    type="button"
                    onClick={() => setLabel('')}
                    className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[#6E6E73] hover:text-[#1C1C1E]"
                  >
                    <RotateCcw className="h-3 w-3" />
                    {f.labelResetBtn}
                  </button>
                )}
              </div>
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder={f.labelPlaceholder}
                className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:outline-none"
              />
            </div>

            <div className="p-3.5">
              <label className="mb-2 block text-[12px] font-medium text-[#8E8E93]">
                {f.statusLabel}
              </label>
              <div className="grid grid-cols-3 rounded-[10px] bg-[#E5E5EA]/70 p-0.5 text-[13px] font-medium">
                {(['pending', 'shipped', 'delivered'] as const).map((step) => (
                  <button
                    key={step}
                    type="button"
                    onClick={() => {
                      setStatus(step);
                      if (step === 'delivered' && !deliverDate) setDeliverDate(todayDateString());
                      if (!editingShipment) {
                        const nextTag =
                          step === 'delivered'
                            ? deliveredTagMode
                            : getDefaultTagForShipmentStatus(step);
                        staged.retagDrafts(() => nextTag, { respectPinned: step === 'delivered' });
                      }
                    }}
                    className={`rounded-[8px] py-1.5 transition ${
                      status === step
                        ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
                        : 'text-[#6E6E73]'
                    }`}
                  >
                    {dict.status.shipment[step]}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 divide-x divide-black/[0.07]">
              <div className="p-3.5">
                <label className="block text-[12px] font-medium text-[#8E8E93]">
                  {f.shipDateLabel}
                </label>
                <input
                  type="date"
                  value={shipDate}
                  onChange={(e) => setShipDate(e.target.value)}
                  className="mt-1 w-full bg-transparent text-[#1C1C1E] focus:outline-none"
                />
              </div>
              <div className="p-3.5">
                <label className="block text-[12px] font-medium text-[#8E8E93]">
                  {f.deliverDateLabel}
                </label>
                <input
                  type="date"
                  value={deliverDate}
                  onChange={(e) => setDeliverDate(e.target.value)}
                  className="mt-1 w-full bg-transparent text-[#1C1C1E] focus:outline-none"
                />
              </div>
            </div>

            <div className="p-3.5">
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={f.notesPlaceholder}
                className="w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
              />
            </div>
          </div>
        </section>
        </fieldset>

        {/* Optional Auto-Tagged Attachment (Create mode) */}
        {!editingShipment && (
          <ContextualAttachmentDropzone
            active={open}
            controller={staged}
            primaryTag={getDefaultTagForShipmentStatus(status)}
            quickTagOptions={status === 'delivered' ? ['delivery_proof', 'received_photo'] : undefined}
            selectedQuickTag={status === 'delivered' ? deliveredTagMode : undefined}
            onSelectQuickTag={status === 'delivered' ? setDeliveredTagMode : undefined}
            allowPdf
            disabled={!canEdit || Boolean(busyMessage)}
            testId="shipment-form-attachments"
          />
        )}

        {/* Item pool picker */}
        <fieldset
          disabled={Boolean(committedShipmentId)}
          className={committedShipmentId ? 'space-y-5 opacity-60' : 'space-y-5'}
        >
        {editingShipment ? (
          <>
            {/* Group 1: Items currently inside this shipment */}
            <section>
              <div className="mb-1.5 flex items-center justify-between px-1">
                <h3 className="text-[12px] font-semibold uppercase tracking-wide text-[#007AFF]">
                  {fmt(f.secBoundItems, { count: currentlyBoundItems.length })}
                </h3>
                {currentlyBoundItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => toggleGroupAll(currentlyBoundItems, allBoundSelected)}
                    className="text-[13px] font-semibold text-[#007AFF]"
                  >
                    {allBoundSelected ? f.clearAll : f.selectAll}
                  </button>
                )}
              </div>

              {currentlyBoundItems.length === 0 ? (
                <div className="ios-card px-4 py-5 text-center text-[13px] text-[#8E8E93]">
                  {f.emptyBoundItems}
                </div>
              ) : (
                <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
                  {currentlyBoundItems.map(renderPoolItemRow)}
                </div>
              )}
            </section>

            {/* Group 2: Unshipped items eligible to add */}
            <section>
              <div className="mb-1.5 flex items-center justify-between px-1">
                <h3 className="text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
                  {fmt(f.secUnshippedAvailable, { count: unshippedItems.length })}
                </h3>
                {unshippedItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() => toggleGroupAll(unshippedItems, allUnshippedSelected)}
                    className="text-[13px] font-semibold text-[#007AFF]"
                  >
                    {allUnshippedSelected ? f.clearAll : f.selectAll}
                  </button>
                )}
              </div>

              {unshippedItems.length === 0 ? (
                <div className="ios-card px-4 py-5 text-center text-[13px] text-[#8E8E93]">
                  {f.emptyUnshippedAvailable}
                </div>
              ) : (
                <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
                  {unshippedItems.map(renderPoolItemRow)}
                </div>
              )}
            </section>
          </>
        ) : (
          <section>
            <div className="mb-1.5 flex items-center justify-between px-1">
              <h3 className="text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
                {fmt(f.secPool, { count: unshippedItems.length })}
              </h3>
              {unshippedItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => toggleGroupAll(unshippedItems, allUnshippedSelected)}
                  className="text-[13px] font-semibold text-[#007AFF]"
                >
                  {allUnshippedSelected ? f.clearAll : f.selectAll}
                </button>
              )}
            </div>

            {unshippedItems.length === 0 ? (
              <div className="ios-card px-4 py-6 text-center text-[13px] text-[#8E8E93]">
                {f.emptyPool}
              </div>
            ) : (
              <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
                {unshippedItems.map(renderPoolItemRow)}
              </div>
            )}
          </section>
        )}
        </fieldset>
      </form>
    </SheetModal>
  );
}
