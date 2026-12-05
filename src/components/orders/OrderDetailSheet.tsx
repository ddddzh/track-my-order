import { useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  CreditCard,
  ExternalLink,
  Mail,
  PackageCheck,
  Paperclip,
  Pencil,
  Plus,
  RotateCcw,
  Store,
  Trash2,
  Truck,
  Upload,
} from 'lucide-react';
import type {
  ItemDecision,
  ItemRecord,
  ReturnRecord,
  ShipmentRecord,
  ShipmentStatus,
} from '../../types/domain';
import { formatUsd } from '../../lib/id';
import { resolveTracking } from '../../lib/carrier';
import { computeReturnWindow } from '../../lib/returnWindow';
import { resolveItemImageUrl } from '../../lib/itemImage';
import { exportOrderToMarkdown } from '../../lib/markdownImporter';
import {
  deriveOrderSummary,
  getReturnSteps,
  isReturnSettled,
} from '../../lib/statusEngine';
import { getDrivePreviewUrl } from '../../lib/google/driveClient';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { SheetModal } from '../ui/SheetModal';
import { ItemThumbnail } from '../ui/ItemThumbnail';
import {
  OrderStatusBadge,
  ReturnStatusBadge,
  ReturnWindowBadge,
  ShipmentStatusBadge,
} from './StatusBadge';
import { OrderFormSheet } from '../forms/OrderFormSheet';
import { ItemFormSheet } from '../forms/ItemFormSheet';
import { ShipmentFormSheet } from '../forms/ShipmentFormSheet';
import { ReturnFormSheet } from '../forms/ReturnFormSheet';
import { RefundConfirmSheet } from '../forms/RefundConfirmSheet';

const SHIPMENT_STEPS: ShipmentStatus[] = ['pending', 'shipped', 'delivered'];

export function OrderDetailSheet() {
  const { locale, dict, fmt } = useI18n();
  const {
    activeWorkspace,
    snapshot,
    selectedOrderId,
    busyMessage,
    setSelectedOrderId,
    deleteOrder,
    setItemsDecision,
    deleteItems,
    updateShipmentStatus,
    deleteShipment,
    updateReturnStatus,
    deleteReturn,
    uploadAttachment,
  } = useAppStore();

  const [viewMode, setViewMode] = useState<'grouped' | 'flat'>('grouped');
  const [copiedOrderNo, setCopiedOrderNo] = useState(false);
  const [copiedMd, setCopiedMd] = useState(false);
  const [selectedItemIds, setSelectedItemIds] = useState<string[]>([]);
  const [confirmDeleteOrder, setConfirmDeleteOrder] = useState(false);
  const [keptExpanded, setKeptExpanded] = useState(true);
  const [settledShipmentsExpanded, setSettledShipmentsExpanded] = useState(false);

  // Sub-sheets
  const [editOrderOpen, setEditOrderOpen] = useState(false);
  const [itemSheetState, setItemSheetState] = useState<{
    open: boolean;
    editing: ItemRecord | null;
  }>({ open: false, editing: null });
  const [shipmentSheetState, setShipmentSheetState] = useState<{
    open: boolean;
    editing: ShipmentRecord | null;
    preselected?: string[];
  }>({ open: false, editing: null });
  const [returnSheetState, setReturnSheetState] = useState<{
    open: boolean;
    editing: ReturnRecord | null;
    preselected?: string[];
  }>({ open: false, editing: null });
  const [refundConfirmTarget, setRefundConfirmTarget] = useState<ReturnRecord | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const data = useMemo(() => {
    if (!snapshot || !selectedOrderId) return null;
    const order = snapshot.orders.find((o) => o.order_id === selectedOrderId);
    if (!order) return null;
    const items = snapshot.items.filter((i) => i.order_id === order.order_id);
    const shipments = snapshot.shipments.filter((s) => s.order_id === order.order_id);
    const returns = snapshot.returns.filter((r) => r.order_id === order.order_id);
    const attachments = snapshot.attachments.filter((a) => a.order_id === order.order_id);
    const summary = deriveOrderSummary(order, items, shipments, returns, locale);
    const windowInfo = computeReturnWindow(order, shipments, undefined, locale);
    return { order, items, shipments, returns, attachments, summary, windowInfo };
  }, [snapshot, selectedOrderId, locale]);

  // Partition every item cleanly into lifecycle & tracking-number groups (zero duplication!)
  const lifecycleGroups = useMemo(() => {
    if (!data) return null;
    const { items, shipments, returns } = data;
    const shipmentMap = new Map(shipments.map((s) => [s.shipment_id, s]));
    const returnMap = new Map(returns.map((r) => [r.return_id, r]));

    const unshippedItems: ItemRecord[] = [];
    const pendingShipmentGroups: Array<{ shipment: ShipmentRecord; items: ItemRecord[] }> = [];
    const inTransitShipmentGroups: Array<{ shipment: ShipmentRecord; items: ItemRecord[] }> = [];
    const deliveredUndecidedGroups: Array<{ shipment: ShipmentRecord; items: ItemRecord[] }> = [];
    const settledShipments: ShipmentRecord[] = [];

    const keptItems: ItemRecord[] = [];
    const unfiledReturnItems: ItemRecord[] = [];
    const cancelledItems: ItemRecord[] = [];

    const undecidedByShipment = new Map<string, ItemRecord[]>();
    const returnItemsByReturnId = new Map<string, ItemRecord[]>();

    for (const item of items) {
      if (item.decision === 'cancelled') {
        cancelledItems.push(item);
        continue;
      }
      if (item.decision === 'keep') {
        keptItems.push(item);
        continue;
      }
      if (item.decision === 'return') {
        if (item.return_id && returnMap.has(item.return_id)) {
          const list = returnItemsByReturnId.get(item.return_id) ?? [];
          list.push(item);
          returnItemsByReturnId.set(item.return_id, list);
        } else {
          unfiledReturnItems.push(item);
        }
        continue;
      }

      // Remaining items: decision === 'undecided'
      if (!item.shipment_id || !shipmentMap.has(item.shipment_id)) {
        unshippedItems.push(item);
      } else {
        const list = undecidedByShipment.get(item.shipment_id) ?? [];
        list.push(item);
        undecidedByShipment.set(item.shipment_id, list);
      }
    }

    for (const shipment of shipments) {
      const groupItems = undecidedByShipment.get(shipment.shipment_id) ?? [];
      if (groupItems.length === 0) {
        settledShipments.push(shipment);
        continue;
      }
      if (shipment.status === 'pending') {
        pendingShipmentGroups.push({ shipment, items: groupItems });
      } else if (shipment.status === 'shipped') {
        inTransitShipmentGroups.push({ shipment, items: groupItems });
      } else {
        deliveredUndecidedGroups.push({ shipment, items: groupItems });
      }
    }

    const activeReturnGroups: Array<{ ret: ReturnRecord; items: ItemRecord[] }> = [];
    const settledReturnGroups: Array<{ ret: ReturnRecord; items: ItemRecord[] }> = [];
    for (const ret of returns) {
      const rItems = returnItemsByReturnId.get(ret.return_id) ?? [];
      if (isReturnSettled(ret)) {
        settledReturnGroups.push({ ret, items: rItems });
      } else {
        activeReturnGroups.push({ ret, items: rItems });
      }
    }

    return {
      unshippedItems,
      pendingShipmentGroups,
      inTransitShipmentGroups,
      deliveredUndecidedGroups,
      settledShipments,
      keptItems,
      unfiledReturnItems,
      activeReturnGroups,
      settledReturnGroups,
      cancelledItems,
    };
  }, [data]);

  if (!activeWorkspace || !snapshot || !data || !lifecycleGroups) return null;

  const { order, items, shipments, returns, attachments, summary, windowInfo } = data;
  const canEdit = activeWorkspace.canEdit;
  const allDbItems = snapshot.items;
  const d = dict.detail;
  const shipmentLabelMap = new Map(
    shipments.map((s) => [s.shipment_id, s.label || d.parcelFallback]),
  );

  const handleClose = () => {
    setSelectedItemIds([]);
    setConfirmDeleteOrder(false);
    setSelectedOrderId(null);
  };

  const toggleSelectItem = (id: string) => {
    setSelectedItemIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const copyOrderNo = async () => {
    if (!order.order_number) return;
    try {
      await navigator.clipboard.writeText(order.order_number);
      setCopiedOrderNo(true);
      setTimeout(() => setCopiedOrderNo(false), 1500);
    } catch {
      // ignore
    }
  };

  const copyMarkdownBackup = async () => {
    try {
      const md = exportOrderToMarkdown(order, items, shipments, returns);
      await navigator.clipboard.writeText(md);
      setCopiedMd(true);
      setTimeout(() => setCopiedMd(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await uploadAttachment(order.order_id, {
      file,
      targetType: 'order',
      targetId: order.order_id,
      category: file.type.includes('pdf') ? 'return_label' : 'photo',
    });
  };

  const unshippedItemIds = items
    .filter((i) => !i.shipment_id && i.decision !== 'cancelled')
    .map((i) => i.item_id);

  // Compact reusable item row inside lifecycle cards
  const renderItemRow = (
    item: ItemRecord,
    opts?: {
      showDecisionButtons?: boolean;
      showOriginShipment?: boolean;
      showCheckbox?: boolean;
    },
  ) => {
    const thumbUrl = resolveItemImageUrl(item, allDbItems);
    const checked = selectedItemIds.includes(item.item_id);
    const shpLabel = item.shipment_id ? shipmentLabelMap.get(item.shipment_id) : '';

    return (
      <div key={item.item_id} className="flex items-start gap-3 px-4 py-3">
        {opts?.showCheckbox && canEdit && (
          <button
            type="button"
            onClick={() => toggleSelectItem(item.item_id)}
            aria-label={item.name}
            className={`mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition ${
              checked ? 'border-[#007AFF] bg-[#007AFF] text-white' : 'border-[#C7C7CC] bg-white'
            }`}
          >
            {checked && <Check className="h-3.5 w-3.5 stroke-[3]" />}
          </button>
        )}

        <ItemThumbnail imageUrl={thumbUrl} alt={item.name} size="md" />

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="text-[14px] font-semibold leading-snug text-[#1C1C1E]">
              {item.name}
            </div>
            {canEdit && (
              <button
                type="button"
                onClick={() => setItemSheetState({ open: true, editing: item })}
                className="shrink-0 rounded-lg p-1 text-[#8E8E93] hover:bg-[#F2F2F7] hover:text-[#1C1C1E]"
                title={d.editItemTooltip}
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[12px] text-[#6E6E73]">
            {item.variant && <span>{item.variant}</span>}
            {item.sku && (
              <span className="rounded bg-[#F2F2F7] px-1.5 py-0.5 font-mono text-[11px] text-[#48484A]">
                {item.sku}
              </span>
            )}
            {item.size && (
              <span className="rounded bg-[#F2F2F7] px-1.5 py-0.5 font-semibold text-[#1C1C1E]">
                {item.size}
              </span>
            )}
            {item.quantity > 1 && (
              <span className="rounded bg-[#007AFF]/10 px-1.5 py-0.5 font-semibold text-[#007AFF]">
                ×{item.quantity}
              </span>
            )}
            {item.unit_price !== null && (
              <span className="tabular-nums text-[#8E8E93]">{formatUsd(item.unit_price)}</span>
            )}
            {opts?.showOriginShipment && shpLabel && (
              <span className="rounded-full bg-[#F2F2F7] px-2 py-0.5 text-[11px] text-[#8E8E93]">
                {shpLabel}
              </span>
            )}
          </div>

          {opts?.showDecisionButtons && canEdit && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {(
                [
                  {
                    id: 'keep',
                    label: dict.status.decision.keep,
                    activeCls: 'bg-[#34C759] text-white',
                  },
                  {
                    id: 'return',
                    label: dict.status.decision.return,
                    activeCls: 'bg-[#5856D6] text-white',
                  },
                  ...(item.decision !== 'undecided'
                    ? [
                        {
                          id: 'undecided',
                          label: d.backToUndecided,
                          activeCls: 'bg-[#FF9500] text-white',
                        },
                      ]
                    : []),
                ] as Array<{ id: ItemDecision; label: string; activeCls: string }>
              ).map((btn) => {
                const isCurrent = item.decision === btn.id;
                return (
                  <button
                    key={btn.id}
                    type="button"
                    disabled={Boolean(busyMessage)}
                    onClick={() => setItemsDecision([item.item_id], btn.id)}
                    className={`rounded-full px-3 py-1 text-[11px] font-semibold transition active:scale-95 ${
                      isCurrent
                        ? btn.activeCls
                        : btn.id === 'keep'
                          ? 'bg-[#34C759]/12 text-[#1E8739] hover:bg-[#34C759]/20'
                          : btn.id === 'return'
                            ? 'bg-[#5856D6]/10 text-[#5856D6] hover:bg-[#5856D6]/18'
                            : 'bg-[#F2F2F7] text-[#6E6E73] hover:bg-[#E5E5EA]'
                    }`}
                  >
                    {btn.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  };

  // Reusable Shipment Group Card (header with tracking link + 3-step evolution + contained items!)
  const renderShipmentCard = (
    shipment: ShipmentRecord,
    groupItems: ItemRecord[],
    isDeliveredPendingDecision: boolean,
  ) => {
    const tracking = resolveTracking({
      carrier: shipment.carrier,
      trackingNumber: shipment.tracking_number,
      trackingUrl: shipment.tracking_url,
    });
    const units = groupItems.reduce((s, i) => s + i.quantity, 0);

    return (
      <div key={shipment.shipment_id} className="ios-card overflow-hidden">
        {/* Shipment Header */}
        <div className="border-b border-black/[0.06] bg-[#FAFAFC] px-4 py-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[14px] font-bold text-[#1C1C1E]">
                  {shipment.label || d.parcelFallback}
                </span>
                <ShipmentStatusBadge status={shipment.status} />
                {units > 0 && (
                  <span className="text-[12px] text-[#8E8E93]">
                    {fmt(dict.inbox.itemsCount, { count: units })}
                  </span>
                )}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px]">
                {tracking.carrier && (
                  <span className="font-semibold text-[#007AFF]">{tracking.carrier}</span>
                )}
                {tracking.url ? (
                  <a
                    href={tracking.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 break-all font-mono text-[#007AFF] hover:underline"
                  >
                    {tracking.trackingNumber || d.trackParcel}
                    <ExternalLink className="h-3 w-3 shrink-0" />
                  </a>
                ) : (
                  <span className="font-mono text-[#8E8E93]">
                    {tracking.trackingNumber || dict.app.noTracking}
                  </span>
                )}
              </div>
            </div>

            {canEdit && (
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => setShipmentSheetState({ open: true, editing: shipment })}
                  className="rounded-lg p-1.5 text-[#8E8E93] hover:bg-black/[0.05]"
                  title={d.editParcelTooltip}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => deleteShipment(shipment.shipment_id)}
                  className="rounded-lg p-1.5 text-[#8E8E93] hover:bg-[#FF3B30]/10 hover:text-[#FF3B30]"
                  title={d.deleteParcelTooltip}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Inline Shipment Status Evolution Stepper */}
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center rounded-full bg-[#E5E5EA]/70 p-0.5 text-[11px] font-semibold">
              {SHIPMENT_STEPS.map((step) => {
                const active = shipment.status === step;
                return (
                  <button
                    key={step}
                    type="button"
                    disabled={!canEdit || Boolean(busyMessage)}
                    onClick={() => updateShipmentStatus(shipment.shipment_id, step)}
                    className={`rounded-full px-2.5 py-1 transition ${
                      active
                        ? step === 'delivered'
                          ? 'bg-[#34C759] text-white shadow-sm'
                          : step === 'shipped'
                            ? 'bg-[#007AFF] text-white shadow-sm'
                            : 'bg-white text-[#1C1C1E] shadow-sm'
                        : 'text-[#6E6E73] hover:text-[#1C1C1E]'
                    }`}
                  >
                    {dict.status.shipment[step]}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2.5 text-[11px] tabular-nums text-[#8E8E93]">
              {shipment.ship_date && (
                <span>{fmt(d.shipDateShort, { date: shipment.ship_date })}</span>
              )}
              {shipment.deliver_date && (
                <span>{fmt(d.deliverDateShort, { date: shipment.deliver_date })}</span>
              )}
            </div>
          </div>

          {/* Batch quick-decision bar when parcel is delivered and items await decision */}
          {isDeliveredPendingDecision && canEdit && groupItems.length > 1 && (
            <div className="mt-2.5 flex items-center gap-2 border-t border-black/[0.05] pt-2.5">
              <span className="text-[11px] text-[#8E8E93]">{d.parcelBatchAction}</span>
              <button
                type="button"
                disabled={Boolean(busyMessage)}
                onClick={() =>
                  setItemsDecision(
                    groupItems.map((i) => i.item_id),
                    'keep',
                  )
                }
                className="rounded-full bg-[#34C759]/14 px-2.5 py-0.5 text-[11px] font-semibold text-[#1E8739]"
              >
                {d.parcelKeepAll}
              </button>
              <button
                type="button"
                disabled={Boolean(busyMessage)}
                onClick={() =>
                  setReturnSheetState({
                    open: true,
                    editing: null,
                    preselected: groupItems.map((i) => i.item_id),
                  })
                }
                className="rounded-full bg-[#5856D6]/12 px-2.5 py-0.5 text-[11px] font-semibold text-[#5856D6]"
              >
                {d.parcelReturnAll}
              </button>
            </div>
          )}
        </div>

        {/* Contained items */}
        <div className="divide-y divide-black/[0.06]">
          {groupItems.map((item) =>
            renderItemRow(item, {
              showDecisionButtons: isDeliveredPendingDecision,
            }),
          )}
        </div>
      </div>
    );
  };

  // Reusable Return Group Card
  const renderReturnCard = (ret: ReturnRecord, boundItems: ItemRecord[]) => {
    const steps = getReturnSteps(ret.return_method);
    const settled = isReturnSettled(ret);
    const tracking = resolveTracking({
      carrier: ret.carrier,
      trackingNumber: ret.tracking_number,
      trackingUrl: ret.tracking_url,
    });

    return (
      <div key={ret.return_id} className="ios-card overflow-hidden">
        <div
          className={`border-b border-black/[0.06] px-4 py-3 ${
            settled ? 'bg-[#34C759]/[0.06]' : 'bg-[#5856D6]/[0.05]'
          }`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 text-[14px] font-bold text-[#1C1C1E]">
                  {ret.return_method === 'in_store' ? (
                    <Store className="h-4 w-4 text-[#5856D6]" />
                  ) : (
                    <Mail className="h-4 w-4 text-[#5856D6]" />
                  )}
                  {ret.return_method === 'in_store'
                    ? dict.status.returnMethod.in_store
                    : dict.status.returnMethod.mail}
                </span>
                <ReturnStatusBadge status={ret.status} />
                <span className="text-[12px] font-semibold tabular-nums text-[#5856D6]">
                  {ret.refund_amount !== null
                    ? formatUsd(ret.refund_amount)
                    : dict.inbox.returnTbdAmount}
                </span>
              </div>

              {ret.return_method === 'mail' && (tracking.trackingNumber || tracking.url) && (
                <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px]">
                  {tracking.carrier && (
                    <span className="font-semibold text-[#3A3A3C]">{tracking.carrier}</span>
                  )}
                  {tracking.url ? (
                    <a
                      href={tracking.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 break-all font-mono text-[#007AFF] hover:underline"
                    >
                      {tracking.trackingNumber || d.trackReturn}
                      <ExternalLink className="h-3 w-3 shrink-0" />
                    </a>
                  ) : (
                    <span className="font-mono text-[#8E8E93]">{tracking.trackingNumber}</span>
                  )}
                </div>
              )}

              {ret.rma_number && (
                <p className="mt-0.5 text-[12px] text-[#6E6E73]">
                  {ret.return_method === 'in_store' ? d.storeReceiptLabel : d.rmaLabel}
                  {ret.rma_number}
                </p>
              )}
            </div>

            {canEdit && (
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => setReturnSheetState({ open: true, editing: ret })}
                  className="rounded-lg p-1.5 text-[#8E8E93] hover:bg-black/[0.05]"
                  title={d.editReturnTooltip}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => deleteReturn(ret.return_id)}
                  className="rounded-lg p-1.5 text-[#8E8E93] hover:bg-[#FF3B30]/10 hover:text-[#FF3B30]"
                  title={d.deleteReturnTooltip}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>

          {/* Return Evolution Stepper — jump-step enabled */}
          <div className="mt-3 flex flex-wrap gap-1.5">
            {steps.map((step) => {
              const active = ret.status === step;
              return (
                <button
                  key={step}
                  type="button"
                  disabled={!canEdit || Boolean(busyMessage)}
                  onClick={() => {
                    if (step === 'refunded' && ret.status !== 'refunded') {
                      setRefundConfirmTarget(ret);
                    } else {
                      void updateReturnStatus(ret.return_id, step);
                    }
                  }}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition active:scale-95 ${
                    active
                      ? step === 'refunded'
                        ? 'bg-[#34C759] text-white shadow-sm'
                        : 'bg-[#5856D6] text-white shadow-sm'
                      : 'bg-white text-[#48484A] ring-1 ring-black/[0.07] hover:bg-[#F2F2F7]'
                  }`}
                >
                  {dict.status.returnStatus[step]}
                </button>
              );
            })}
          </div>
        </div>

        {/* Returned items */}
        {boundItems.length > 0 && (
          <div className="divide-y divide-black/[0.06]">
            {boundItems.map((item) => renderItemRow(item, { showOriginShipment: true }))}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      <SheetModal
        open={Boolean(selectedOrderId)}
        onClose={handleClose}
        variant="drawer"
        title={order.merchant}
        subtitle={`${order.order_date || dict.app.noDate} · ${formatUsd(order.total_amount)}`}
        headerAction={
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={copyMarkdownBackup}
              className="rounded-full bg-black/[0.05] px-2.5 py-1.5 text-[12px] font-medium text-[#48484A] hover:bg-black/[0.09]"
              title={d.copyMd}
            >
              {copiedMd ? d.copiedMd : d.copyMd}
            </button>
            {canEdit && (
              <button
                type="button"
                onClick={() => setEditOrderOpen(true)}
                className="rounded-full bg-[#007AFF]/10 px-3 py-1.5 text-[13px] font-semibold text-[#007AFF] hover:bg-[#007AFF]/15"
              >
                {dict.app.edit}
              </button>
            )}
          </div>
        }
      >
        <div className="space-y-5 pb-6">
          {/* Top Overview Card */}
          <section className="ios-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <OrderStatusBadge code={summary.code} label={summary.label} />
                {!summary.isSettled && <ReturnWindowBadge info={windowInfo} />}
              </div>
              <span className="text-[20px] font-bold tabular-nums tracking-tight text-[#1C1C1E]">
                {formatUsd(order.total_amount)}
              </span>
            </div>

            <div className="mt-3 grid grid-cols-1 gap-2 text-[13px] text-[#6E6E73] sm:grid-cols-2">
              <div className="flex items-center gap-1.5">
                <span className="text-[#8E8E93]">{d.orderNoLabel}</span>
                <span className="truncate font-mono text-[#1C1C1E]">
                  {order.order_number || '—'}
                </span>
                {order.order_number && (
                  <button
                    type="button"
                    onClick={copyOrderNo}
                    className="rounded-md p-1 text-[#007AFF] hover:bg-[#007AFF]/10"
                    title={d.copyOrderNo}
                  >
                    {copiedOrderNo ? (
                      <Check className="h-3.5 w-3.5 text-[#34C759]" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <CreditCard className="h-3.5 w-3.5 shrink-0 text-[#8E8E93]" />
                <span className="truncate text-[#1C1C1E]">
                  {order.card || dict.app.unknownCard}
                </span>
              </div>
            </div>

            {order.notes && (
              <p className="mt-3 rounded-xl bg-[#F2F2F7] px-3 py-2 text-[12px] leading-relaxed text-[#48484A]">
                {order.notes}
              </p>
            )}

            {windowInfo.hasWindow && (
              <div
                className={`mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-[12px] ${
                  windowInfo.urgency === 'expired'
                    ? 'bg-[#FF3B30]/10 text-[#D70015]'
                    : windowInfo.urgency === 'urgent'
                      ? 'bg-[#FF9500]/12 text-[#9E5200]'
                      : 'bg-[#F2F2F7] text-[#48484A]'
                }`}
              >
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <Clock className="h-3.5 w-3.5 shrink-0" />
                  {windowInfo.summaryText}
                </span>
                {windowInfo.reminderDate && (
                  <span className="tabular-nums text-[11px] opacity-80">
                    {fmt(dict.returnWindow.reminderPrefix, { date: windowInfo.reminderDate })}
                  </span>
                )}
              </div>
            )}
          </section>

          {/* Quick Actions Bar */}
          {canEdit && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <button
                type="button"
                onClick={() => setItemSheetState({ open: true, editing: null })}
                className="ios-card flex items-center justify-center gap-1.5 px-3 py-2.5 text-[13px] font-semibold text-[#007AFF] active:scale-[0.98]"
              >
                <Plus className="h-4 w-4" />
                {d.addItem}
              </button>
              <button
                type="button"
                onClick={() => setShipmentSheetState({ open: true, editing: null })}
                className="ios-card flex items-center justify-center gap-1.5 px-3 py-2.5 text-[13px] font-semibold text-[#007AFF] active:scale-[0.98]"
              >
                <Truck className="h-4 w-4" />
                {d.addShipment}
                {unshippedItemIds.length > 0 && (
                  <span className="rounded-full bg-[#007AFF] px-1.5 text-[10px] text-white">
                    {summary.unshippedUnits}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setReturnSheetState({ open: true, editing: null })}
                className="ios-card flex items-center justify-center gap-1.5 px-3 py-2.5 text-[13px] font-semibold text-[#5856D6] active:scale-[0.98]"
              >
                <RotateCcw className="h-4 w-4" />
                {d.startReturn}
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="ios-card flex items-center justify-center gap-1.5 px-3 py-2.5 text-[13px] font-semibold text-[#3A3A3C] active:scale-[0.98]"
              >
                <Upload className="h-4 w-4" />
                {d.uploadFile}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,application/pdf,*/*"
                onChange={handleFileChange}
                className="hidden"
              />
            </div>
          )}

          {/* View Mode Switcher: Unified Lifecycle Groups (Default) vs Flat Multi-select */}
          <div className="flex items-center justify-between gap-2">
            <h3 className="px-1 text-[13px] font-semibold text-[#6E6E73]">
              {fmt(d.lifecycleTitle, { units: summary.totalUnits })}
            </h3>
            <div className="grid grid-cols-2 rounded-[9px] bg-[#E5E5EA]/70 p-0.5 text-[12px] font-medium">
              <button
                type="button"
                onClick={() => {
                  setViewMode('grouped');
                  setSelectedItemIds([]);
                }}
                className={`rounded-[7px] px-2.5 py-1 transition ${
                  viewMode === 'grouped'
                    ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
                    : 'text-[#6E6E73]'
                }`}
              >
                {d.viewGrouped}
              </button>
              <button
                type="button"
                onClick={() => setViewMode('flat')}
                className={`rounded-[7px] px-2.5 py-1 transition ${
                  viewMode === 'flat'
                    ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
                    : 'text-[#6E6E73]'
                }`}
              >
                {d.viewFlat}
              </button>
            </div>
          </div>

          {viewMode === 'flat' ? (
            /* Flat multi-select view for cross-group batch actions */
            <section className="space-y-2.5">
              {canEdit && selectedItemIds.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 rounded-2xl bg-[#1C1C1E] p-2.5 text-[12px] text-white shadow-md">
                  <span className="px-1.5 font-medium">
                    {fmt(d.bulkSelected, { count: selectedItemIds.length })}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      await setItemsDecision(selectedItemIds, 'keep');
                      setSelectedItemIds([]);
                    }}
                    className="rounded-lg bg-[#34C759] px-2.5 py-1 font-semibold text-white"
                  >
                    {dict.status.decision.keep}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShipmentSheetState({
                        open: true,
                        editing: null,
                        preselected: selectedItemIds,
                      });
                      setSelectedItemIds([]);
                    }}
                    className="rounded-lg bg-[#007AFF] px-2.5 py-1 font-semibold text-white"
                  >
                    {d.bulkAssignParcel}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setReturnSheetState({
                        open: true,
                        editing: null,
                        preselected: selectedItemIds,
                      });
                      setSelectedItemIds([]);
                    }}
                    className="rounded-lg bg-[#5856D6] px-2.5 py-1 font-semibold text-white"
                  >
                    {d.startReturn}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await deleteItems(selectedItemIds);
                      setSelectedItemIds([]);
                    }}
                    className="ml-auto rounded-lg bg-[#FF3B30] px-2.5 py-1 font-semibold text-white"
                  >
                    {dict.app.delete}
                  </button>
                </div>
              )}
              <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
                {items.length === 0 ? (
                  <div className="px-4 py-8 text-center text-[13px] text-[#8E8E93]">
                    {d.emptyOrder}
                  </div>
                ) : (
                  items.map((item) =>
                    renderItemRow(item, {
                      showCheckbox: true,
                      showOriginShipment: true,
                      showDecisionButtons: true,
                    }),
                  )
                )}
              </div>
            </section>
          ) : (
            /* UNIFIED LIFECYCLE & TRACKING-NUMBER GROUPED VIEW */
            <div className="space-y-5">
              {/* Group A: Unshipped */}
              {(lifecycleGroups.unshippedItems.length > 0 ||
                lifecycleGroups.pendingShipmentGroups.length > 0) && (
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between px-1">
                    <h4 className="text-[12px] font-bold uppercase tracking-wide text-[#8E8E93]">
                      {fmt(d.groupUnshipped, { units: summary.unshippedUnits })}
                    </h4>
                    {canEdit && lifecycleGroups.unshippedItems.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setShipmentSheetState({
                            open: true,
                            editing: null,
                            preselected: lifecycleGroups.unshippedItems.map((i) => i.item_id),
                          })
                        }
                        className="text-[12px] font-semibold text-[#007AFF]"
                      >
                        {d.assignTracking}
                      </button>
                    )}
                  </div>

                  {lifecycleGroups.unshippedItems.length > 0 && (
                    <div className="ios-card overflow-hidden">
                      <div className="flex items-center justify-between border-b border-black/[0.06] bg-[#FAFAFC] px-4 py-2.5 text-[12px] text-[#6E6E73]">
                        <span>{d.noTrackingYet}</span>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() =>
                              setShipmentSheetState({
                                open: true,
                                editing: null,
                                preselected: lifecycleGroups.unshippedItems.map((i) => i.item_id),
                              })
                            }
                            className="rounded-full bg-[#007AFF] px-2.5 py-0.5 text-[11px] font-semibold text-white"
                          >
                            {d.addTrackingBtn}
                          </button>
                        )}
                      </div>
                      <div className="divide-y divide-black/[0.06]">
                        {lifecycleGroups.unshippedItems.map((item) => renderItemRow(item))}
                      </div>
                    </div>
                  )}

                  {lifecycleGroups.pendingShipmentGroups.map(({ shipment, items: gItems }) =>
                    renderShipmentCard(shipment, gItems, false),
                  )}
                </section>
              )}

              {/* Group B: In Transit · By Tracking */}
              {lifecycleGroups.inTransitShipmentGroups.length > 0 && (
                <section className="space-y-2.5">
                  <h4 className="px-1 text-[12px] font-bold uppercase tracking-wide text-[#007AFF]">
                    {fmt(d.groupInTransit, {
                      count: lifecycleGroups.inTransitShipmentGroups.length,
                    })}
                  </h4>
                  {lifecycleGroups.inTransitShipmentGroups.map(({ shipment, items: gItems }) =>
                    renderShipmentCard(shipment, gItems, false),
                  )}
                </section>
              )}

              {/* Group C: Delivered · Decide */}
              {lifecycleGroups.deliveredUndecidedGroups.length > 0 && (
                <section className="space-y-2.5">
                  <h4 className="px-1 text-[12px] font-bold uppercase tracking-wide text-[#FF9500]">
                    {fmt(d.groupDeliveredDecide, {
                      count: lifecycleGroups.deliveredUndecidedGroups.length,
                    })}
                  </h4>
                  {lifecycleGroups.deliveredUndecidedGroups.map(({ shipment, items: gItems }) =>
                    renderShipmentCard(shipment, gItems, true),
                  )}
                </section>
              )}

              {/* Group E: Returns */}
              {(lifecycleGroups.unfiledReturnItems.length > 0 ||
                lifecycleGroups.activeReturnGroups.length > 0 ||
                lifecycleGroups.settledReturnGroups.length > 0) && (
                <section className="space-y-2.5">
                  <div className="flex items-center justify-between px-1">
                    <h4 className="text-[12px] font-bold uppercase tracking-wide text-[#5856D6]">
                      {fmt(d.groupReturns, {
                        units: summary.returnUnits,
                        count: returns.length,
                      })}
                    </h4>
                  </div>

                  {lifecycleGroups.unfiledReturnItems.length > 0 && (
                    <div className="ios-card overflow-hidden ring-1 ring-[#5856D6]/25">
                      <div className="flex items-center justify-between gap-2 border-b border-black/[0.06] bg-[#5856D6]/[0.08] px-4 py-2.5">
                        <span className="text-[13px] font-semibold text-[#5856D6]">
                          {d.unfiledReturnsHeader}
                        </span>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() =>
                              setReturnSheetState({
                                open: true,
                                editing: null,
                                preselected: lifecycleGroups.unfiledReturnItems.map(
                                  (i) => i.item_id,
                                ),
                              })
                            }
                            className="shrink-0 rounded-full bg-[#5856D6] px-3 py-1 text-[12px] font-semibold text-white"
                          >
                            {d.createReturnRecord}
                          </button>
                        )}
                      </div>
                      <div className="divide-y divide-black/[0.06]">
                        {lifecycleGroups.unfiledReturnItems.map((item) =>
                          renderItemRow(item, {
                            showOriginShipment: true,
                            showDecisionButtons: true,
                          }),
                        )}
                      </div>
                    </div>
                  )}

                  {lifecycleGroups.activeReturnGroups.map(({ ret, items: rItems }) =>
                    renderReturnCard(ret, rItems),
                  )}

                  {lifecycleGroups.settledReturnGroups.map(({ ret, items: rItems }) =>
                    renderReturnCard(ret, rItems),
                  )}
                </section>
              )}

              {/* Group D: Kept */}
              {lifecycleGroups.keptItems.length > 0 && (
                <section className="space-y-2">
                  <button
                    type="button"
                    onClick={() => setKeptExpanded((v) => !v)}
                    className="flex w-full items-center justify-between px-1 text-[12px] font-bold uppercase tracking-wide text-[#1E8739]"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <PackageCheck className="h-4 w-4" />
                      {fmt(d.groupKept, { units: summary.keepUnits })}
                    </span>
                    {keptExpanded ? (
                      <ChevronUp className="h-4 w-4" />
                    ) : (
                      <ChevronDown className="h-4 w-4" />
                    )}
                  </button>
                  {keptExpanded && (
                    <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
                      {lifecycleGroups.keptItems.map((item) =>
                        renderItemRow(item, {
                          showOriginShipment: true,
                          showDecisionButtons: true,
                        }),
                      )}
                    </div>
                  )}
                </section>
              )}

              {/* Cancelled items */}
              {lifecycleGroups.cancelledItems.length > 0 && (
                <section className="space-y-2">
                  <h4 className="px-1 text-[12px] font-bold uppercase tracking-wide text-[#FF3B30]">
                    {fmt(d.groupCancelled, { count: lifecycleGroups.cancelledItems.length })}
                  </h4>
                  <div className="ios-card divide-y divide-black/[0.06] overflow-hidden opacity-80">
                    {lifecycleGroups.cancelledItems.map((item) =>
                      renderItemRow(item, { showDecisionButtons: true }),
                    )}
                  </div>
                </section>
              )}

              {/* Completed Forward Parcels */}
              {lifecycleGroups.settledShipments.length > 0 && (
                <section>
                  <button
                    type="button"
                    onClick={() => setSettledShipmentsExpanded((v) => !v)}
                    className="flex w-full items-center justify-between rounded-xl px-1 py-1 text-[12px] font-medium text-[#8E8E93] hover:text-[#3A3A3C]"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <CheckCircle2 className="h-3.5 w-3.5 text-[#34C759]" />
                      {fmt(d.completedShipments, {
                        count: lifecycleGroups.settledShipments.length,
                      })}
                    </span>
                    {settledShipmentsExpanded ? (
                      <ChevronUp className="h-4 w-4" />
                    ) : (
                      <ChevronDown className="h-4 w-4" />
                    )}
                  </button>
                  {settledShipmentsExpanded && (
                    <div className="mt-2 space-y-2">
                      {lifecycleGroups.settledShipments.map((s) =>
                        renderShipmentCard(s, [], false),
                      )}
                    </div>
                  )}
                </section>
              )}

              {items.length === 0 && shipments.length === 0 && returns.length === 0 && (
                <div className="ios-card px-4 py-8 text-center text-[13px] text-[#8E8E93]">
                  {d.emptyOrder}
                </div>
              )}
            </div>
          )}

          {/* Section: Attachments */}
          <section>
            <div className="mb-2 flex items-center justify-between px-1">
              <h3 className="text-[13px] font-semibold text-[#6E6E73]">
                {fmt(d.attachmentsTitle, { count: attachments.length })}
              </h3>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="text-[13px] font-semibold text-[#007AFF]"
                >
                  {d.uploadBtn}
                </button>
              )}
            </div>
            {attachments.length === 0 ? (
              <div className="ios-card px-4 py-5 text-center text-[13px] text-[#8E8E93]">
                {d.attachmentsEmpty}
              </div>
            ) : (
              <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
                {attachments.map((att) => {
                  const previewHref =
                    att.web_view_link ||
                    (activeWorkspace.mode === 'google' ? getDrivePreviewUrl(att.drive_file_id) : '');
                  return (
                    <div
                      key={att.attachment_id}
                      className="flex items-center justify-between gap-3 px-4 py-3 text-[13px]"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Paperclip className="h-4 w-4 shrink-0 text-[#8E8E93]" />
                        <div className="min-w-0">
                          <div className="truncate font-medium text-[#1C1C1E]">{att.file_name}</div>
                          <div className="text-[11px] text-[#8E8E93]">
                            {att.category} · {(att.file_size / 1024).toFixed(0)} KB
                          </div>
                        </div>
                      </div>
                      {previewHref && (
                        <a
                          href={previewHref}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#007AFF]/10 px-2.5 py-1 text-[12px] font-semibold text-[#007AFF]"
                        >
                          {d.viewAttachment}
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Delete Order */}
          {canEdit && (
            <div className="pt-2">
              {!confirmDeleteOrder ? (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteOrder(true)}
                  className="flex w-full items-center justify-center gap-1.5 rounded-2xl bg-white py-3 text-[14px] font-semibold text-[#FF3B30] shadow-sm ring-1 ring-black/[0.06] hover:bg-[#FF3B30]/[0.04]"
                >
                  <Trash2 className="h-4 w-4" />
                  {d.deleteOrder}
                </button>
              ) : (
                <div className="flex items-center justify-between gap-3 rounded-2xl bg-[#FF3B30]/10 p-3.5 text-[13px] text-[#D70015]">
                  <span className="font-medium">{d.deleteOrderWarn}</span>
                  <div className="flex shrink-0 gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteOrder(false)}
                      className="rounded-lg bg-white px-3 py-1.5 text-[12px] font-medium text-[#3A3A3C]"
                    >
                      {dict.app.cancel}
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteOrder(order.order_id)}
                      className="rounded-lg bg-[#FF3B30] px-3 py-1.5 text-[12px] font-semibold text-white"
                    >
                      {dict.app.confirmDelete}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </SheetModal>

      {/* Nested Action Sheets */}
      <OrderFormSheet
        open={editOrderOpen}
        onClose={() => setEditOrderOpen(false)}
        editingOrder={order}
      />
      <ItemFormSheet
        open={itemSheetState.open}
        onClose={() => setItemSheetState({ open: false, editing: null })}
        orderId={order.order_id}
        editingItem={itemSheetState.editing}
      />
      <ShipmentFormSheet
        open={shipmentSheetState.open}
        onClose={() => setShipmentSheetState({ open: false, editing: null })}
        orderId={order.order_id}
        orderItems={items}
        existingShipmentsCount={shipments.length}
        editingShipment={shipmentSheetState.editing}
        preselectedItemIds={shipmentSheetState.preselected}
      />
      <ReturnFormSheet
        open={returnSheetState.open}
        onClose={() => setReturnSheetState({ open: false, editing: null })}
        order={order}
        orderItems={items}
        editingReturn={returnSheetState.editing}
        preselectedItemIds={returnSheetState.preselected}
      />
      <RefundConfirmSheet
        open={Boolean(refundConfirmTarget)}
        onClose={() => setRefundConfirmTarget(null)}
        order={order}
        ret={refundConfirmTarget}
      />
    </>
  );
}
