import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Minus, Package, Plus, Sparkles, Store, Truck } from 'lucide-react';
import type {
  ItemRecord,
  OrderRecord,
  ReturnMethod,
  ReturnRecord,
  ReturnStatus,
} from '../../types/domain';
import { detectCarrier } from '../../lib/carrier';
import { getDefaultTagForReturnForm } from '../../lib/attachmentTags';
import { getEntityCandidates, resolveReturnCarrier } from '../../lib/google/schema';
import { getReturnSteps } from '../../lib/statusEngine';
import { computeRefundSuggestions } from '../../lib/refundEstimator';
import { resolveItemImageUrl } from '../../lib/itemImage';
import { todayDateString } from '../../lib/id';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { SheetModal } from '../ui/SheetModal';
import { ItemThumbnail } from '../ui/ItemThumbnail';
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
  buildDirtyReturnPatch,
  parseCurrencyAmount,
  type ReturnFormBaseline,
} from './formDirtyPatch';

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
  const f = dict.forms.ret;

  const carrierCandidates = useMemo(
    () => (snapshot ? getEntityCandidates(snapshot, 'carrier') : []),
    [snapshot],
  );

  const initialCarrier = editingReturn
    ? resolveReturnCarrier(editingReturn, snapshot?.entities ?? [])
    : null;

  const [returnMethod, setReturnMethod] = useState<ReturnMethod>(
    () => editingReturn?.return_method ?? 'mail',
  );
  const [status, setStatus] = useState<ReturnStatus>(() => editingReturn?.status ?? 'pending');
  const [rmaNumber, setRmaNumber] = useState(() => editingReturn?.rma_number ?? '');
  const [trackingNumber, setTrackingNumber] = useState(() => editingReturn?.tracking_number ?? '');
  const [trackingUrl, setTrackingUrl] = useState(() => editingReturn?.tracking_url ?? '');
  const [carrierState, setCarrierState] = useState<CarrierFieldState>(() =>
    editingReturn
      ? computeInitialCarrierState(
          initialCarrier?.displayName || editingReturn.carrier,
          initialCarrier?.entityId || editingReturn.carrier_id,
          editingReturn.tracking_number,
          editingReturn.tracking_url,
        )
      : { carrier: '', carrierId: '', manuallyOverridden: false },
  );
  const [refundAmount, setRefundAmount] = useState(() =>
    editingReturn && editingReturn.refund_amount !== null ? String(editingReturn.refund_amount) : '',
  );
  const [notes, setNotes] = useState(() => editingReturn?.notes ?? '');

  const [requestedDate, setRequestedDate] = useState(() => editingReturn?.requested_date ?? '');
  const [packedDate, setPackedDate] = useState(() => editingReturn?.packed_date ?? '');
  const [shipDate, setShipDate] = useState(() => editingReturn?.ship_date ?? '');
  const [deliverDate, setDeliverDate] = useState(() => editingReturn?.deliver_date ?? '');
  const [completedDate, setCompletedDate] = useState(() => editingReturn?.completed_date ?? '');
  const [refundedDate, setRefundedDate] = useState(() => editingReturn?.refunded_date ?? '');

  const [selectedQty, setSelectedQty] = useState<Record<string, number>>({});
  const [committedReturnId, setCommittedReturnId] = useState<string | null>(null);
  const initialBaselineRef = useRef<ReturnFormBaseline | null>(null);
  const staged = useStagedAttachments();

  const eligibleItems = useMemo(
    () => orderItems.filter((i) => !i.return_id && i.decision !== 'cancelled'),
    [orderItems],
  );

  useEffect(() => {
    staged.reset();
    setCommittedReturnId(null);
    if (!open) {
      return;
    }
    if (editingReturn) {
      const resolvedCarrier = resolveReturnCarrier(editingReturn, snapshot?.entities ?? []);
      const initCarrierState = computeInitialCarrierState(
        resolvedCarrier.displayName || editingReturn.carrier,
        resolvedCarrier.entityId || editingReturn.carrier_id,
        editingReturn.tracking_number,
        editingReturn.tracking_url,
      );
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

      initialBaselineRef.current = {
        returnMethod: editingReturn.return_method,
        rmaNumber: editingReturn.rma_number,
        carrier: editingReturn.return_method === 'mail' ? initCarrierState.carrier : '',
        carrierId: editingReturn.return_method === 'mail' ? initCarrierState.carrierId : '',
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
    } else {
      initialBaselineRef.current = null;
      setReturnMethod('mail');
      setStatus('pending');
      setRmaNumber('');
      setTrackingNumber('');
      setTrackingUrl('');
      setCarrierState({ carrier: '', carrierId: '', manuallyOverridden: false });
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingReturn?.return_id]);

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
        locale,
      ),
    [order, orderItems, editingReturn, boundItemsForEditing, selectedBindings, locale],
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

  const { drafts: attachmentDrafts, hasCompressingDrafts } = staged;
  const isDropoffCodeStage =
    status === 'pending' || status === 'requested' || status === 'packed';
  const primaryAttachmentTag = getDefaultTagForReturnForm(returnMethod, status);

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
    if (!canEdit || hasCompressingDrafts) return;
    const validRefund = parseCurrencyAmount(refundAmount);
    const validStatus = steps.includes(status) ? status : 'pending';
    const submitCarrier = returnMethod === 'mail' ? carrierState.carrier : '';
    const submitCarrierId = returnMethod === 'mail' ? carrierState.carrierId : '';

    if (editingReturn) {
      const dirtyPatch = buildDirtyReturnPatch({
        base: initialBaselineRef.current,
        returnMethod,
        rmaNumber,
        submitCarrier,
        submitCarrierId,
        trackingNumber,
        trackingUrl,
        validStatus,
        requestedDate,
        packedDate,
        shipDate,
        deliverDate,
        completedDate,
        refundedDate,
        validRefund,
        notes,
      });
      if (Object.keys(dirtyPatch).length > 0) {
        await updateReturn(editingReturn.return_id, dirtyPatch);
      }
      onClose();
      return;
    }

    staged.setUploadError(null);
    let targetReturnId = committedReturnId;
    if (!targetReturnId) {
      const createdId = await createReturnForOrder(
        order.order_id,
        {
          return_method: returnMethod,
          rma_number: rmaNumber,
          carrier: submitCarrier,
          carrier_id: submitCarrierId,
          tracking_number: trackingNumber,
          tracking_url: trackingUrl,
          status: validStatus,
          refund_amount: validRefund,
          notes,
        },
        selectedBindings,
        { awaitRemotePersist: attachmentDrafts.length > 0 },
      );
      if (!createdId) return;
      targetReturnId = createdId;
      setCommittedReturnId(createdId);
    }

    if (attachmentDrafts.length > 0) {
      const uploadItems = stagedDraftsToUploadItems(attachmentDrafts, 'return', targetReturnId, {
        dateStr: todayDateString(),
      });
      const res = await uploadAttachments(order.order_id, uploadItems, {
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
    onClose();
  };

  const allDbItems = snapshot?.items ?? orderItems;

  return (
    <SheetModal
      open={open}
      onClose={onClose}
      title={editingReturn ? f.editTitle : f.createTitle}
      subtitle={f.createSub}
      footer={
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2.5 text-[15px] font-medium text-[#6E6E73]"
          >
            {committedReturnId ? dict.attachments.doneSkipAttachments : dict.app.cancel}
          </button>
          <button
            type="submit"
            form="return-form"
            disabled={!canEdit || Boolean(busyMessage) || hasCompressingDrafts}
            className="flex-1 rounded-xl bg-[#5856D6] px-5 py-2.5 text-[15px] font-semibold text-white shadow-sm disabled:opacity-40 sm:flex-none"
          >
            {committedReturnId
              ? attachmentDrafts.length > 0
                ? fmt(dict.attachments.retryUploadSubmit, { count: attachmentDrafts.length })
                : dict.app.close
              : editingReturn
                ? dict.app.saveChanges
                : fmt(f.createSubmit, {
                    units: selectedBindings.reduce((s, b) => s + b.bindQty, 0),
                  })}
          </button>
        </div>
      }
    >
      <form id="return-form" onSubmit={handleSubmit} className="space-y-5">
        <fieldset
          disabled={Boolean(committedReturnId)}
          className={committedReturnId ? 'space-y-5 opacity-60' : 'space-y-5'}
        >
        <div className="grid grid-cols-2 rounded-[12px] bg-[#E5E5EA]/80 p-1 text-[14px] font-medium">
          <button
            type="button"
            onClick={() => {
              setReturnMethod('mail');
              syncStagedTagsForReturnContext('mail', status);
            }}
            className={`flex items-center justify-center gap-1.5 rounded-[9px] py-2 transition ${
              returnMethod === 'mail'
                ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
                : 'text-[#6E6E73]'
            }`}
          >
            <Package className="h-4 w-4" aria-hidden="true" />
            {dict.status.returnMethod.mail}
          </button>
          <button
            type="button"
            onClick={() => {
              const nextStatus = ['pending', 'return_completed', 'refunded'].includes(status)
                ? status
                : 'pending';
              setReturnMethod('in_store');
              if (nextStatus !== status) {
                setStatus(nextStatus);
              }
              syncStagedTagsForReturnContext('in_store', nextStatus);
            }}
            className={`flex items-center justify-center gap-1.5 rounded-[9px] py-2 transition ${
              returnMethod === 'in_store'
                ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
                : 'text-[#6E6E73]'
            }`}
          >
            <Store className="h-4 w-4" aria-hidden="true" />
            {dict.status.returnMethod.in_store}
          </button>
        </div>

        {/* Item Picker (Create mode — put BEFORE refund amount so suggestions update live!) */}
        {!editingReturn && (
          <section>
            <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
              {f.secItems}
            </h3>
            {eligibleItems.length === 0 ? (
              <div className="ios-card px-4 py-6 text-center text-[13px] text-[#8E8E93]">
                {f.emptyItems}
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
                            {item.quantity > 1
                              ? ` · ${fmt(dict.forms.shipment.qtyTotal, { qty: item.quantity })}`
                              : ''}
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

        {/* Status, Refund Amount (+ smart estimation chips), Tracking & Return Carrier */}
        <section className="ios-card divide-y divide-black/[0.07] overflow-visible">
          <div className="p-3.5">
            <label className="mb-2 block text-[12px] font-medium text-[#8E8E93]">
              {f.statusLabel}
            </label>
            <div className="flex flex-wrap gap-1.5">
              {steps.map((step) => (
                <button
                  key={step}
                  type="button"
                  onClick={() => {
                    setStatus(step);
                    syncStagedTagsForReturnContext(returnMethod, step);
                  }}
                  className={`rounded-full px-3 py-1.5 text-[12px] font-semibold transition ${
                    status === step
                      ? step === 'refunded'
                        ? 'bg-[#34C759] text-white'
                        : 'bg-[#5856D6] text-white'
                      : 'bg-[#F2F2F7] text-[#3A3A3C] hover:bg-[#E5E5EA]'
                  }`}
                >
                  {dict.status.returnStatus[step]}
                </button>
              ))}
            </div>
          </div>

          <div className="p-3.5">
            <div className="flex items-center justify-between">
              <label className="text-[12px] font-medium text-[#8E8E93]">{f.refundLabel}</label>
              {refundAmount && (
                <button
                  type="button"
                  onClick={() => setRefundAmount('')}
                  className="text-[11px] font-medium text-[#8E8E93] hover:text-[#1C1C1E]"
                >
                  {f.clearRefund}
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
                placeholder={f.refundPlaceholder}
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
              {returnMethod === 'in_store' ? f.storeFieldLabel : f.rmaFieldLabel}
            </label>
            <input
              type="text"
              value={rmaNumber}
              onChange={(e) => setRmaNumber(e.target.value)}
              placeholder={returnMethod === 'in_store' ? f.storeFieldPlaceholder : 'RMA-...'}
              className="mt-1 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
            />
          </div>

          {returnMethod === 'mail' && (
            <>
              <div className="p-3.5">
                <div className="flex items-center justify-between">
                  <label className="text-[12px] font-medium text-[#8E8E93]">
                    {f.trackingNumberLabel}
                  </label>
                  {detectedFromTracking && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-[#007AFF]/10 px-2 py-0.5 text-[11px] font-semibold text-[#007AFF]">
                      <Truck className="h-3 w-3" aria-hidden="true" />
                      {fmt(dict.forms.shipment.autoCarrier, { carrier: detectedFromTracking })}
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

              <div className="p-3.5" data-return-carrier-field="true">
                <MetadataCombobox
                  entityType="carrier"
                  label={f.carrierLabel}
                  value={carrierState.carrier}
                  entityId={carrierState.carrierId}
                  candidates={carrierCandidates}
                  placeholder={detectedFromTracking || f.carrierPlaceholder}
                  disabled={!canEdit}
                  testId="return-carrier-combobox"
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
            </>
          )}

          <div className="p-3.5">
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={f.notesPlaceholder}
              className="w-full bg-transparent text-[#1C1C1E] placeholder:text-[#C7C7CC] focus:outline-none"
            />
          </div>
        </section>
        </fieldset>

        {/* Optional Auto-Tagged Return Proof / Drop-off QR Code (Create mode) */}
        {!editingReturn && (
          <ContextualAttachmentDropzone
            active={open}
            controller={staged}
            primaryTag={primaryAttachmentTag}
            resolveTagForFile={(file) => getDefaultTagForReturnForm(returnMethod, status, file)}
            allowPdf
            pdfAutoNote={isDropoffCodeStage}
            disabled={!canEdit || Boolean(busyMessage)}
            testId="return-form-attachments"
          />
        )}

        {editingReturn && (
          <section>
            <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
              {f.secDates}
            </h3>
            <div className="ios-card grid grid-cols-2 divide-x divide-y divide-black/[0.07] overflow-hidden">
              {returnMethod === 'mail' && (
                <>
                  <div className="p-3">
                    <label className="block text-[11px] text-[#8E8E93]">{f.dateRequested}</label>
                    <input
                      type="date"
                      value={requestedDate}
                      onChange={(e) => setRequestedDate(e.target.value)}
                      className="mt-1 w-full bg-transparent text-[#1C1C1E] focus:outline-none"
                    />
                  </div>
                  <div className="p-3">
                    <label className="block text-[11px] text-[#8E8E93]">{f.datePacked}</label>
                    <input
                      type="date"
                      value={packedDate}
                      onChange={(e) => setPackedDate(e.target.value)}
                      className="mt-1 w-full bg-transparent text-[#1C1C1E] focus:outline-none"
                    />
                  </div>
                  <div className="p-3">
                    <label className="block text-[11px] text-[#8E8E93]">{f.dateShipped}</label>
                    <input
                      type="date"
                      value={shipDate}
                      onChange={(e) => setShipDate(e.target.value)}
                      className="mt-1 w-full bg-transparent text-[#1C1C1E] focus:outline-none"
                    />
                  </div>
                  <div className="p-3">
                    <label className="block text-[11px] text-[#8E8E93]">{f.dateDelivered}</label>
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
                <label className="block text-[11px] text-[#8E8E93]">{f.dateCompleted}</label>
                <input
                  type="date"
                  value={completedDate}
                  onChange={(e) => setCompletedDate(e.target.value)}
                  className="mt-1 w-full bg-transparent text-[#1C1C1E] focus:outline-none"
                />
              </div>
              <div className="p-3">
                <label className="block text-[11px] text-[#8E8E93]">{f.dateRefunded}</label>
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
