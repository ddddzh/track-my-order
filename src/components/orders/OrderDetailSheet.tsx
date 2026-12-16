import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  CreditCard,
  Package,
  Pencil,
  Plus,
  RotateCcw,
  Store,
  Trash2,
  Truck,
  Upload,
} from 'lucide-react';
import type {
  AttachmentRecord,
  AttachmentTargetType,
  CanonicalAttachmentTag,
  ItemRecord,
  ReturnRecord,
  ShipmentRecord,
  ShipmentStatus,
} from '../../types/domain';
import type { ReturnTransitionDialogKind } from '../../lib/statusTransitions';
import { formatUsd } from '../../lib/id';
import { computeReturnWindow, needsReturnAction } from '../../lib/returnWindow';
import { resolveItemImageUrl } from '../../lib/itemImage';
import {
  buildEntityMap,
  resolveOrderMerchant,
  resolveOrderPaymentCard,
  resolveReturnCarrier,
  resolveShipmentCarrier,
} from '../../lib/google/schema';
import { deriveOrderSummary, isReturnSettled } from '../../lib/statusEngine';
import { getReturnNextAction, getShipmentNextAction } from '../../lib/statusTransitions';
import {
  DECIDE_THEME,
  getCustomShipmentLabel,
  KEPT_THEME,
  RETURN_STAGE_THEMES,
  SHIPMENT_STAGE_THEMES,
  UNSHIPPED_THEME,
  ZONE_RAILS,
} from '../../lib/stageStyles';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { SheetModal } from '../ui/SheetModal';
import { ItemThumbnail } from '../ui/ItemThumbnail';
import { TrackingLinkWithCopy } from '../ui/TrackingLinkWithCopy';
import { HairlineBox, HairlineStrip } from '../ui/HairlineStrip';
import { StatusActionPill } from '../ui/StatusActionPill';
import { FixedStatusSlots } from '../ui/FixedStatusSlots';
import { ReturnCountdownS5a } from '../ui/ReturnCountdownS5a';
import { shouldActivateRowClick, shouldActivateRowKeyDown } from '../ui/RowChevronU2b';
import { buildCanonicalOrderTitle } from '../views/OrdersView';
import { ItemDecisionBadge, OrderStatusBadge } from './StatusBadge';
import { OrderFormSheet } from '../forms/OrderFormSheet';
import { ItemFormSheet } from '../forms/ItemFormSheet';
import { ShipmentFormSheet } from '../forms/ShipmentFormSheet';
import { ReturnFormSheet } from '../forms/ReturnFormSheet';
import { RefundConfirmSheet } from '../forms/RefundConfirmSheet';
import { ShipmentTransitionSheet } from '../forms/ShipmentTransitionSheet';
import { ReturnTransitionSheet } from '../forms/ReturnTransitionSheet';
import { AttachmentLightbox } from '../attachments/AttachmentLightbox';
import { AttachmentUploadSheet } from '../attachments/AttachmentUploadSheet';
import {
  AttachmentListSection,
  ReturnProofStrip,
  ShipmentProofStrip,
} from '../attachments/AttachmentListSection';

const HAIRLINE_CARD_SHADOW =
  '0 0 0 0.5px rgba(60, 60, 67, 0.10), 0 1px 2px rgba(0, 0, 0, 0.03)';

export interface OrderDetailLifecycleGroups {
  shipmentMap: Map<string, ShipmentRecord>;
  shipmentIndexMap: Map<string, number>;
  unshippedItems: ItemRecord[];
  unassignedUnshippedUnits: number;
  activeShipments: Array<{ shipment: ShipmentRecord; seq: number; items: ItemRecord[] }>;
  deliveredShipments: Array<{ shipment: ShipmentRecord; seq: number; items: ItemRecord[] }>;
  deliveredToDecideItems: ItemRecord[];
  keptItems: ItemRecord[];
  unfiledReturnItems: ItemRecord[];
  activeReturnGroups: Array<{ ret: ReturnRecord; seq: number; items: ItemRecord[] }>;
  settledReturnGroups: Array<{ ret: ReturnRecord; seq: number; items: ItemRecord[] }>;
  cancelledItems: ItemRecord[];
}

/**
 * Partitions an order's items, shipments, and returns into the 3 detail-sheet macro zones,
 * strictly aligned with `deriveOrderSummary`:
 * items already marked `keep`/`return` OR bound in `ReturnItems` (`item.return_id` resolving
 * to a `ReturnRecord`) are NEVER counted as unshipped.
 */
export function deriveOrderDetailLifecycle(
  items: readonly ItemRecord[],
  shipments: readonly ShipmentRecord[],
  returns: readonly ReturnRecord[],
): OrderDetailLifecycleGroups {
  const shipmentMap = new Map(shipments.map((s) => [s.shipment_id, s]));
  const returnMap = new Map(returns.map((r) => [r.return_id, r]));

  const shipmentIndexMap = new Map<string, number>();
  shipments.forEach((s, idx) => shipmentIndexMap.set(s.shipment_id, idx + 1));

  const allItemsByShipment = new Map<string, ItemRecord[]>();
  const activeItemsByShipment = new Map<string, ItemRecord[]>();
  const returnItemsByReturnId = new Map<string, ItemRecord[]>();

  const unshippedItems: ItemRecord[] = [];
  const deliveredToDecideItems: ItemRecord[] = [];
  const keptItems: ItemRecord[] = [];
  const unfiledReturnItems: ItemRecord[] = [];
  const cancelledItems: ItemRecord[] = [];

  for (const item of items) {
    if (item.shipment_id && shipmentMap.has(item.shipment_id)) {
      const allList = allItemsByShipment.get(item.shipment_id) ?? [];
      allList.push(item);
      allItemsByShipment.set(item.shipment_id, allList);
    }

    if (item.decision === 'cancelled') {
      cancelledItems.push(item);
      continue;
    }

    const boundReturn = item.return_id ? returnMap.get(item.return_id) : undefined;
    const isReturnItem = item.decision === 'return' || Boolean(boundReturn);
    const isKeepItem = !isReturnItem && item.decision === 'keep';

    if (isReturnItem) {
      if (boundReturn) {
        const list = returnItemsByReturnId.get(boundReturn.return_id) ?? [];
        list.push(item);
        returnItemsByReturnId.set(boundReturn.return_id, list);
      } else {
        unfiledReturnItems.push(item);
      }
      continue;
    }

    if (isKeepItem) {
      keptItems.push(item);
      continue;
    }

    // decision === 'undecided' and NOT bound in any ReturnRecord
    const shp = item.shipment_id ? shipmentMap.get(item.shipment_id) : undefined;
    if (!shp) {
      unshippedItems.push(item);
    } else if (shp.status === 'delivered') {
      // Pool all delivered undecided items into the unified "To Decide" card;
      // item.shipment_id remains untouched so rolling back the shipment pulls them back automatically.
      deliveredToDecideItems.push(item);
    } else {
      const list = activeItemsByShipment.get(shp.shipment_id) ?? [];
      list.push(item);
      activeItemsByShipment.set(shp.shipment_id, list);
    }
  }

  const activeShipments: Array<{ shipment: ShipmentRecord; seq: number; items: ItemRecord[] }> = [];
  const deliveredShipments: Array<{ shipment: ShipmentRecord; seq: number; items: ItemRecord[] }> = [];

  shipments.forEach((shipment, idx) => {
    const seq = idx + 1;
    if (shipment.status === 'delivered') {
      deliveredShipments.push({
        shipment,
        seq,
        items: allItemsByShipment.get(shipment.shipment_id) ?? [],
      });
    } else {
      activeShipments.push({
        shipment,
        seq,
        items: activeItemsByShipment.get(shipment.shipment_id) ?? [],
      });
    }
  });

  const activeReturnGroups: Array<{ ret: ReturnRecord; seq: number; items: ItemRecord[] }> = [];
  const settledReturnGroups: Array<{ ret: ReturnRecord; seq: number; items: ItemRecord[] }> = [];
  returns.forEach((ret, idx) => {
    const seq = idx + 1;
    const rItems = returnItemsByReturnId.get(ret.return_id) ?? [];
    if (isReturnSettled(ret)) {
      settledReturnGroups.push({ ret, seq, items: rItems });
    } else {
      activeReturnGroups.push({ ret, seq, items: rItems });
    }
  });

  const unassignedUnshippedUnits = unshippedItems.reduce(
    (sum, item) => sum + Math.max(1, Number(item.quantity) || 1),
    0,
  );

  return {
    shipmentMap,
    shipmentIndexMap,
    unshippedItems,
    unassignedUnshippedUnits,
    activeShipments,
    deliveredShipments,
    deliveredToDecideItems,
    keptItems,
    unfiledReturnItems,
    activeReturnGroups,
    settledReturnGroups,
    cancelledItems,
  };
}

export interface OrderDetailSheetProps {
  nowMs?: number;
}

export function OrderDetailSheet({ nowMs }: OrderDetailSheetProps) {
  const { locale, dict, fmt } = useI18n();
  const {
    activeWorkspace,
    snapshot,
    pendingAttachmentRecords,
    selectedOrderId,
    orderFocusTarget,
    busyMessage,
    setSelectedOrderId,
    clearOrderFocusTarget,
    deleteOrder,
    setItemsDecision,
    deleteItems,
    deleteShipment,
    updateReturnStatus,
    deleteReturn,
  } = useAppStore();

  const [viewMode, setViewMode] = useState<'grouped' | 'flat'>('grouped');
  const [copiedOrderNo, setCopiedOrderNo] = useState(false);
  const [selectedItemIds, setSelectedItemIds] = useState<string[]>([]);
  const [confirmDeleteOrder, setConfirmDeleteOrder] = useState(false);
  const [keptExpanded, setKeptExpanded] = useState(true);
  const [expandedDeliveredIds, setExpandedDeliveredIds] = useState<Record<string, boolean>>({});
  const [highlightedKey, setHighlightedKey] = useState<string | null>(null);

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

  // Action-driven transition sheets
  const [shipmentTransition, setShipmentTransition] = useState<{
    shipment: ShipmentRecord;
    targetStatus: Extract<ShipmentStatus, 'shipped' | 'delivered'>;
  } | null>(null);
  const [returnTransition, setReturnTransition] = useState<{
    ret: ReturnRecord;
    dialogKind: Exclude<ReturnTransitionDialogKind, 'none' | 'refunded'>;
  } | null>(null);
  const [refundConfirmTarget, setRefundConfirmTarget] = useState<ReturnRecord | null>(null);
  const [uploadSheetState, setUploadSheetState] = useState<{
    open: boolean;
    initialTag?: CanonicalAttachmentTag;
    initialTargetType?: AttachmentTargetType;
    initialTargetId?: string;
  }>({ open: false });
  const [previewAttachmentId, setPreviewAttachmentId] = useState<string | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const data = useMemo(() => {
    if (!snapshot || !selectedOrderId) return null;
    const order = snapshot.orders.find((o) => o.order_id === selectedOrderId);
    if (!order) return null;
    const entityMap = buildEntityMap(snapshot.entities ?? []);
    const items = snapshot.items.filter((i) => i.order_id === order.order_id);
    const shipments = snapshot.shipments.filter((s) => s.order_id === order.order_id);
    const returns = snapshot.returns.filter((r) => r.order_id === order.order_id);
    const attachments = [
      ...snapshot.attachments.filter((a) => a.order_id === order.order_id),
      ...(pendingAttachmentRecords ?? []).filter((a) => a.order_id === order.order_id),
    ];
    const summary = deriveOrderSummary(order, items, shipments, returns, locale);
    const windowInfo = computeReturnWindow(order, shipments, nowMs, locale);
    const merchantGroup = resolveOrderMerchant(order, entityMap, dict.app.unknownMerchant);
    const cardGroup = resolveOrderPaymentCard(order, entityMap, dict.app.unknownCard);
    const displayTitle = buildCanonicalOrderTitle(order, items, merchantGroup);
    return {
      order,
      items,
      shipments,
      returns,
      attachments,
      summary,
      windowInfo,
      entityMap,
      cardGroup,
      displayTitle,
    };
  }, [
    snapshot,
    pendingAttachmentRecords,
    selectedOrderId,
    locale,
    nowMs,
    dict.app.unknownMerchant,
    dict.app.unknownCard,
  ]);

  useEffect(() => {
    setSelectedItemIds([]);
    setConfirmDeleteOrder(false);
    setExpandedDeliveredIds({});
    setShipmentTransition(null);
    setReturnTransition(null);
    setRefundConfirmTarget(null);
    setUploadSheetState({ open: false });
    setPreviewAttachmentId(null);
  }, [selectedOrderId]);

  // Partition into 3 macro zones:
  // 1. Fulfillment: unshipped items + pending/shipped parcels + individually collapsible delivered parcels
  // 2. Delivered: unified To-Decide pool (all delivered undecided items, keeping shipment_id!) + Kept items
  // 3. Returns & Refunds: active + settled returns
  const lifecycleGroups = useMemo(() => {
    if (!data) return null;
    return deriveOrderDetailLifecycle(data.items, data.shipments, data.returns);
  }, [data]);

  // Deep-focus scroll & highlight when jumping from ShipmentDetailSheet / ReturnDetailSheet
  useEffect(() => {
    if (!selectedOrderId || !orderFocusTarget || !lifecycleGroups) return;
    setViewMode('grouped');
    if (
      orderFocusTarget.type === 'shipment' &&
      lifecycleGroups.deliveredShipments.some((s) => s.shipment.shipment_id === orderFocusTarget.id)
    ) {
      setExpandedDeliveredIds((prev) => ({ ...prev, [orderFocusTarget.id]: true }));
    }

    const focusKey = `${orderFocusTarget.type}:${orderFocusTarget.id}`;
    setHighlightedKey(focusKey);

    const scrollTimer = window.setTimeout(() => {
      const container = scrollContainerRef.current;
      const targetEl = container?.querySelector<HTMLElement>(`[data-focus-key="${focusKey}"]`);
      targetEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 90);

    const clearTimer = window.setTimeout(() => {
      setHighlightedKey((prev) => (prev === focusKey ? null : prev));
      clearOrderFocusTarget();
    }, 3200);

    return () => {
      window.clearTimeout(scrollTimer);
      window.clearTimeout(clearTimer);
    };
  }, [selectedOrderId, orderFocusTarget, lifecycleGroups, clearOrderFocusTarget]);

  if (!activeWorkspace || !snapshot || !data || !lifecycleGroups) return null;

  const {
    order,
    items,
    shipments,
    returns,
    attachments,
    summary,
    windowInfo,
    entityMap,
    cardGroup,
    displayTitle,
  } = data;
  const canEdit = activeWorkspace.canEdit;
  const allDbItems = snapshot.items;
  const d = dict.detail;

  const getCanonicalShipmentCarrier = (shp: ShipmentRecord): string => {
    const resolved = resolveShipmentCarrier(shp, entityMap);
    return resolved.groupKey !== 'unknown' ? resolved.displayName : '';
  };

  const getCanonicalReturnCarrier = (ret: ReturnRecord): string => {
    const resolved = resolveReturnCarrier(ret, entityMap);
    return resolved.groupKey !== 'unknown' ? resolved.displayName : '';
  };

  const getOriginShipmentTag = (shipmentId: string): string => {
    if (!shipmentId) return '';
    const shp = lifecycleGroups.shipmentMap.get(shipmentId);
    if (!shp) return '';
    const seq = lifecycleGroups.shipmentIndexMap.get(shipmentId);
    const custom = getCustomShipmentLabel(shp);
    if (custom) return seq ? `#${seq} ${custom}` : custom;
    return [seq ? `#${seq}` : '', getCanonicalShipmentCarrier(shp)].filter(Boolean).join(' ');
  };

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

  const toggleDeliveredExpand = (shipmentId: string) => {
    setExpandedDeliveredIds((prev) => ({ ...prev, [shipmentId]: !prev[shipmentId] }));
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

  const openAttachmentUpload = (opts?: {
    initialTag?: CanonicalAttachmentTag;
    initialTargetType?: AttachmentTargetType;
    initialTargetId?: string;
  }) => {
    setUploadSheetState({
      open: true,
      initialTag: opts?.initialTag ?? 'order_screenshot',
      initialTargetType: opts?.initialTargetType ?? 'order',
      initialTargetId: opts?.initialTargetId ?? order.order_id,
    });
  };

  const previewAttachment = previewAttachmentId
    ? attachments.find((a) => a.attachment_id === previewAttachmentId) ?? null
    : null;

  const resolveAttachmentTargetLabel = (att: AttachmentRecord | null): string | undefined => {
    if (!att) return undefined;
    if (att.target_type === 'shipment') {
      const idx = shipments.findIndex((s) => s.shipment_id === att.target_id);
      return idx >= 0 ? fmt(dict.attachments.scopeParcel, { seq: idx + 1 }) : undefined;
    }
    if (att.target_type === 'return') {
      const idx = returns.findIndex((r) => r.return_id === att.target_id);
      return idx >= 0 ? fmt(dict.attachments.scopeReturn, { seq: idx + 1 }) : undefined;
    }
    if (att.target_type === 'item') {
      const found = items.find((i) => i.item_id === att.target_id);
      return found ? `${dict.attachments.scopeItem} · ${found.name}` : dict.attachments.scopeItem;
    }
    return dict.attachments.scopeOrder;
  };

  const triggerReturnNextAction = (ret: ReturnRecord) => {
    const action = getReturnNextAction(ret);
    if (!action) return;
    if (action.dialog === 'none') {
      void updateReturnStatus(ret.return_id, action.nextStatus, {
        recordDate: action.recordDate,
      });
    } else if (action.dialog === 'refunded') {
      setRefundConfirmTarget(ret);
    } else {
      setReturnTransition({ ret, dialogKind: action.dialog });
    }
  };

  const selectedDecideIds = selectedItemIds.filter((id) =>
    lifecycleGroups.deliveredToDecideItems.some((it) => it.item_id === id),
  );

  // Reusable Hairline Card (#5: 0.5px neutral ring + tinted header + bg-white/75 item body)
  const renderItemRow = (
    item: ItemRecord,
    opts?: {
      showKeepButton?: boolean;
      showUndoButton?: boolean;
      showOriginShipment?: boolean;
      showCheckbox?: boolean;
      showDecisionBadge?: boolean;
      compact?: boolean;
    },
  ) => {
    const thumbUrl = resolveItemImageUrl(item, allDbItems);
    const checked = selectedItemIds.includes(item.item_id);
    const originTag = opts?.showOriginShipment ? getOriginShipmentTag(item.shipment_id) : '';

    return (
      <div
        key={item.item_id}
        className={`flex items-start gap-2.5 px-3.5 ${opts?.compact ? 'py-2' : 'py-2.5'}`}
      >
        {opts?.showCheckbox && canEdit && (
          <button
            type="button"
            onClick={() => toggleSelectItem(item.item_id)}
            aria-label={item.name}
            className={`mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border transition ${
              checked
                ? 'border-[#B45309] bg-[#B45309] text-white'
                : 'border-[#C7C7CC] bg-white hover:border-[#B45309]/60'
            }`}
          >
            {checked && <Check className="h-3 w-3 stroke-[3]" />}
          </button>
        )}

        <ItemThumbnail imageUrl={thumbUrl} alt={item.name} size={opts?.compact ? 'sm' : 'md'} />

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="text-[13.5px] font-semibold leading-snug text-[#1C1C1E]">
              {item.name}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {opts?.showKeepButton && canEdit && item.decision === 'undecided' && (
                <button
                  type="button"
                  disabled={Boolean(busyMessage)}
                  onClick={() => setItemsDecision([item.item_id], 'keep')}
                  className="shrink-0 rounded-full bg-[#FDE68A]/75 px-2.5 py-0.5 text-[11px] font-semibold text-[#92400E] transition hover:bg-[#FDE68A] active:scale-95"
                >
                  {dict.status.decision.keep}
                </button>
              )}
              {opts?.showUndoButton && canEdit && item.decision !== 'undecided' && (
                <button
                  type="button"
                  disabled={Boolean(busyMessage)}
                  onClick={() => setItemsDecision([item.item_id], 'undecided')}
                  className="px-1 py-0.5 text-[11px] font-medium text-[#8E8E93] transition hover:text-[#1C1C1E]"
                >
                  {d.backToUndecided}
                </button>
              )}
              {canEdit && (
                <button
                  type="button"
                  onClick={() => setItemSheetState({ open: true, editing: item })}
                  className="rounded-md p-1 text-[#8E8E93] hover:bg-black/[0.05] hover:text-[#1C1C1E]"
                  title={d.editItemTooltip}
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
            <HairlineStrip
              items={[
                item.variant.trim() && <span className="text-[#52525B]">{item.variant.trim()}</span>,
                item.sku.trim() && <span className="font-mono text-[#6E6E73]">{item.sku.trim()}</span>,
                item.size.trim() && (
                  <span className="font-semibold text-[#1C1C1E]">{item.size.trim()}</span>
                ),
                item.quantity > 1 && (
                  <span className="font-semibold text-[#1D4ED8]">×{item.quantity}</span>
                ),
                item.unit_price !== null && (
                  <span className="tabular-nums text-[#6E6E73]">{formatUsd(item.unit_price)}</span>
                ),
                originTag && <span className="font-mono text-[#6E6E73]">{originTag}</span>,
              ]}
            />
            {opts?.showDecisionBadge && <ItemDecisionBadge decision={item.decision} />}
          </div>
        </div>
      </div>
    );
  };

  // Active Forward Shipment Card (pending / shipped)
  // Desktop (sm:): fits title + tracking + copy + merged status/action on ONE clean row whenever space permits; Mobile: wraps cleanly into 2 rows
  const renderActiveShipmentCard = (
    shipment: ShipmentRecord,
    seq: number,
    groupItems: ItemRecord[],
  ) => {
    const theme = SHIPMENT_STAGE_THEMES[shipment.status];
    const nextAction = getShipmentNextAction(shipment.status);
    const customLabel = getCustomShipmentLabel(shipment);
    const focusKey = `shipment:${shipment.shipment_id}`;
    const isHighlighted = highlightedKey === focusKey;

    return (
      <div
        key={shipment.shipment_id}
        data-focus-key={focusKey}
        style={{ backgroundColor: theme.cardBg, boxShadow: HAIRLINE_CARD_SHADOW }}
        className={`overflow-hidden rounded-[16px] transition-shadow duration-300 ${
          isHighlighted ? 'ring-2 ring-[#2563EB] ring-offset-2 ring-offset-[#F2F2F7]' : ''
        }`}
      >
        <div className="border-b border-black/[0.05] px-3.5 py-2.5">
          {/* Desktop 1-line / Mobile 2-line header with Style 5 transparent hairline boxes */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <TrackingLinkWithCopy
                seq={seq}
                customLabel={customLabel}
                carrier={getCanonicalShipmentCarrier(shipment)}
                trackingNumber={shipment.tracking_number}
                trackingUrl={shipment.tracking_url}
                linkColor={theme.accentText}
                compact
              />
              {shipment.ship_date && (
                <HairlineBox>
                  <span className="text-[11px] tabular-nums text-[#52525B]">
                    {fmt(d.shipDateShort, { date: shipment.ship_date })}
                  </span>
                </HairlineBox>
              )}
            </div>

            <div className="flex shrink-0 items-center justify-between gap-2 sm:justify-end">
              <StatusActionPill
                statusLabel={dict.status.shipment[shipment.status]}
                actionLabel={
                  canEdit && nextAction ? dict.transitions.shipment[nextAction.labelKey] : null
                }
                actionBg={theme.pillBg}
                actionColor={theme.pillText}
                disabled={Boolean(busyMessage)}
                onAction={
                  canEdit && nextAction
                    ? () =>
                        setShipmentTransition({
                          shipment,
                          targetStatus: nextAction.nextStatus as Extract<
                            ShipmentStatus,
                            'shipped' | 'delivered'
                          >,
                        })
                    : undefined
                }
              />
              {canEdit && (
                <div className="hairline-box inline-flex shrink-0 items-center overflow-hidden rounded-[7px] bg-transparent divide-x divide-black/[0.13]">
                  <button
                    type="button"
                    onClick={() => setShipmentSheetState({ open: true, editing: shipment })}
                    className="px-1.5 py-1 text-[#6E6E73] transition hover:bg-black/[0.05] hover:text-[#1C1C1E]"
                    title={d.editParcelTooltip}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteShipment(shipment.shipment_id)}
                    className="px-1.5 py-1 text-[#6E6E73] transition hover:bg-[#FF3B30]/10 hover:text-[#FF3B30]"
                    title={d.deleteParcelTooltip}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>
          <ShipmentProofStrip
            attachments={attachments.filter(
              (a) => a.target_type === 'shipment' && a.target_id === shipment.shipment_id,
            )}
            onPreview={(att) => setPreviewAttachmentId(att.attachment_id)}
          />
        </div>

        {groupItems.length > 0 && (
          <div className="divide-y divide-black/[0.05] bg-white/75">
            {groupItems.map((item) => renderItemRow(item))}
          </div>
        )}
      </div>
    );
  };

  // Individually Collapsible Delivered Shipment Card (calm settled gray #E6E6EB; Style 5 hairline frames; ship/deliver dates tucked inside expanded view!)
  const renderDeliveredShipmentCard = (
    shipment: ShipmentRecord,
    seq: number,
    parcelItems: ItemRecord[],
  ) => {
    const theme = SHIPMENT_STAGE_THEMES.delivered;
    const customLabel = getCustomShipmentLabel(shipment);
    const expanded = Boolean(expandedDeliveredIds[shipment.shipment_id]);
    const totalUnits = parcelItems.reduce(
      (sum, i) => sum + Math.max(1, Number(i.quantity) || 1),
      0,
    );
    const focusKey = `shipment:${shipment.shipment_id}`;
    const isHighlighted = highlightedKey === focusKey;

    return (
      <div
        key={shipment.shipment_id}
        data-focus-key={focusKey}
        style={{ backgroundColor: theme.cardBg, boxShadow: HAIRLINE_CARD_SHADOW }}
        className={`overflow-hidden rounded-[16px] transition-shadow duration-300 ${
          isHighlighted ? 'ring-2 ring-[#2563EB] ring-offset-2 ring-offset-[#F2F2F7]' : ''
        }`}
      >
        <div
          role="button"
          tabIndex={0}
          onClick={(e) => {
            if (shouldActivateRowClick(e)) {
              toggleDeliveredExpand(shipment.shipment_id);
            }
          }}
          onKeyDown={(e) => {
            if (shouldActivateRowKeyDown(e)) {
              e.preventDefault();
              toggleDeliveredExpand(shipment.shipment_id);
            }
          }}
          className="flex cursor-pointer flex-col gap-2 px-3.5 py-2.5 transition hover:bg-black/[0.025] sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="min-w-0 flex-1">
            <TrackingLinkWithCopy
              seq={seq}
              customLabel={customLabel}
              carrier={getCanonicalShipmentCarrier(shipment)}
              trackingNumber={shipment.tracking_number}
              trackingUrl={shipment.tracking_url}
              linkColor="#3A3A3C"
              compact
            />
          </div>

          <div className="flex shrink-0 items-center justify-between gap-2 sm:justify-end">
            <HairlineStrip
              items={[
                <span className="whitespace-nowrap text-[11px] font-semibold text-[#3A3A3C]">
                  ✓ {dict.status.shipment.delivered}
                </span>,
                totalUnits > 0 && (
                  <span className="whitespace-nowrap text-[11px] tabular-nums text-[#52525B]">
                    {fmt(dict.inbox.itemsCount, { count: totalUnits })}
                  </span>
                ),
              ]}
            />
            <div className="hairline-box inline-flex shrink-0 items-center overflow-hidden rounded-[7px] bg-transparent divide-x divide-black/[0.13]">
              {canEdit && (
                <>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShipmentSheetState({ open: true, editing: shipment });
                    }}
                    className="px-1.5 py-1 text-[#6E6E73] transition hover:bg-black/[0.06] hover:text-[#1C1C1E]"
                    title={d.editParcelTooltip}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteShipment(shipment.shipment_id);
                    }}
                    className="px-1.5 py-1 text-[#6E6E73] transition hover:bg-[#FF3B30]/10 hover:text-[#FF3B30]"
                    title={d.deleteParcelTooltip}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </>
              )}
              <span className="inline-flex items-center px-1.5 py-1 text-[#6E6E73]">
                {expanded ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </span>
            </div>
          </div>
        </div>

        {/* Expanded body: ship/deliver dates tucked cleanly inside + items list */}
        {expanded && (
          <div className="divide-y divide-black/[0.05] border-t border-black/[0.05] bg-white/75">
            {(shipment.ship_date ||
              shipment.deliver_date ||
              attachments.some(
                (a) => a.target_type === 'shipment' && a.target_id === shipment.shipment_id,
              )) && (
              <div className="bg-[#FAFAFC]/80 px-3.5 py-2 text-[11px]">
                {(shipment.ship_date || shipment.deliver_date) && (
                  <HairlineStrip
                    items={[
                      shipment.ship_date && (
                        <span className="tabular-nums text-[#52525B]">
                          {fmt(d.shipDateShort, { date: shipment.ship_date })}
                        </span>
                      ),
                      shipment.deliver_date && (
                        <span className="tabular-nums text-[#1C1C1E]">
                          {fmt(d.deliverDateShort, { date: shipment.deliver_date })}
                        </span>
                      ),
                    ]}
                  />
                )}
                <ShipmentProofStrip
                  attachments={attachments.filter(
                    (a) => a.target_type === 'shipment' && a.target_id === shipment.shipment_id,
                  )}
                  onPreview={(att) => setPreviewAttachmentId(att.attachment_id)}
                />
              </div>
            )}
            {parcelItems.length === 0 ? (
              <div className="px-3.5 py-3 text-[12px] text-[#8E8E93]">{d.noItemsInParcel}</div>
            ) : (
              parcelItems.map((item) =>
                renderItemRow(item, {
                  showDecisionBadge: true,
                  compact: true,
                }),
              )
            )}
          </div>
        )}
      </div>
    );
  };

  // Return Card (7-stage Palette 1 progressive tint -> calm gray #E6E6EB on refunded, Pattern #5 merged pill, 1-line desktop / 2-line mobile)
  const renderReturnCard = (ret: ReturnRecord, seq: number, boundItems: ItemRecord[]) => {
    const settled = isReturnSettled(ret);
    const theme = RETURN_STAGE_THEMES[ret.status];
    const nextAction = getReturnNextAction(ret);
    const focusKey = `return:${ret.return_id}`;
    const isHighlighted = highlightedKey === focusKey;

    const latestDate =
      ret.refunded_date || ret.completed_date || ret.deliver_date || ret.ship_date || '';

    return (
      <div
        key={ret.return_id}
        data-focus-key={focusKey}
        style={{ backgroundColor: theme.cardBg, boxShadow: HAIRLINE_CARD_SHADOW }}
        className={`overflow-hidden rounded-[16px] transition-shadow duration-300 ${
          isHighlighted ? 'ring-2 ring-[#6D28D9] ring-offset-2 ring-offset-[#F2F2F7]' : ''
        }`}
      >
        <div className="space-y-1.5 border-b border-black/[0.05] px-3.5 py-2.5">
          {/* Desktop 1-line / Mobile 2-line header with Style 5 hairline frames */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-[12px]">
              <HairlineStrip
                items={[
                  <span className="font-mono text-[11.5px] font-bold text-[#1C1C1E]">R{seq}</span>,
                  <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#1C1C1E]">
                    {ret.return_method === 'in_store' ? (
                      <Store className="h-3.5 w-3.5 text-[#5B21B6]" />
                    ) : (
                      <Package className="h-3.5 w-3.5 text-[#5B21B6]" />
                    )}
                    {ret.return_method === 'in_store'
                      ? dict.status.returnMethod.in_store
                      : dict.status.returnMethod.mail}
                  </span>,
                  <span className="text-[11.5px] font-semibold tabular-nums text-[#3A3A3C]">
                    {ret.refund_amount !== null
                      ? formatUsd(ret.refund_amount)
                      : dict.inbox.returnTbdAmount}
                  </span>,
                ]}
              />
              {ret.return_method === 'mail' && (ret.tracking_number || ret.tracking_url) && (
                <TrackingLinkWithCopy
                  carrier={getCanonicalReturnCarrier(ret)}
                  trackingNumber={ret.tracking_number}
                  trackingUrl={ret.tracking_url}
                  linkColor={ZONE_RAILS.returns.accent}
                  compact
                />
              )}
              {latestDate && (
                <HairlineBox>
                  <span className="text-[11px] tabular-nums text-[#52525B]">{latestDate}</span>
                </HairlineBox>
              )}
            </div>

            <div className="flex shrink-0 items-center justify-between gap-2 sm:justify-end">
              <StatusActionPill
                statusLabel={dict.status.returnStatus[ret.status]}
                actionLabel={
                  canEdit && nextAction ? dict.transitions.ret[nextAction.labelKey] : null
                }
                actionBg={theme.pillBg}
                actionColor={theme.pillText}
                settled={settled}
                disabled={Boolean(busyMessage)}
                onAction={canEdit && nextAction ? () => triggerReturnNextAction(ret) : undefined}
              />
              {canEdit && (
                <div className="hairline-box inline-flex shrink-0 items-center overflow-hidden rounded-[7px] bg-transparent divide-x divide-black/[0.13]">
                  <button
                    type="button"
                    onClick={() => setReturnSheetState({ open: true, editing: ret })}
                    className="px-1.5 py-1 text-[#6E6E73] transition hover:bg-black/[0.05] hover:text-[#1C1C1E]"
                    title={d.editReturnTooltip}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteReturn(ret.return_id)}
                    className="px-1.5 py-1 text-[#6E6E73] transition hover:bg-[#FF3B30]/10 hover:text-[#FF3B30]"
                    title={d.deleteReturnTooltip}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>

          {ret.rma_number && (
            <div className="text-[11px]">
              <HairlineBox>
                <span className="text-[#6E6E73]">
                  {ret.return_method === 'in_store' ? d.storeReceiptLabel : d.rmaLabel}
                </span>
                <span className="ml-1 font-mono text-[#1C1C1E]">{ret.rma_number}</span>
              </HairlineBox>
            </div>
          )}

          <ReturnProofStrip
            ret={ret}
            attachments={attachments.filter(
              (a) => a.target_type === 'return' && a.target_id === ret.return_id,
            )}
            canEdit={canEdit}
            onPreview={(att) => setPreviewAttachmentId(att.attachment_id)}
            onQuickUpload={(presetTag) =>
              openAttachmentUpload({
                initialTag: presetTag,
                initialTargetType: 'return',
                initialTargetId: ret.return_id,
              })
            }
          />
        </div>

        {boundItems.length > 0 && (
          <div className="divide-y divide-black/[0.05] bg-white/75">
            {boundItems.map((item) => renderItemRow(item, { showOriginShipment: true }))}
          </div>
        )}
      </div>
    );
  };

  // Vertical Timeline Rail Zone Wrapper (Style 2 backbone + neutral dark title + fixed-slot counters!)
  const renderTimelineZone = (
    title: string,
    railColor: string,
    slots: Array<{ label: string; count: number; bg: string; text: string }>,
    content: React.ReactNode,
  ) => (
    <section className="relative pl-5">
      <div
        className="absolute bottom-1 left-[6px] top-3 w-[2px] rounded-full"
        style={{ backgroundColor: `${railColor}33` }}
      />
      <div
        className="absolute left-0 top-1.5 h-3.5 w-3.5 rounded-full ring-[3px] ring-[#F2F2F7]"
        style={{ backgroundColor: railColor }}
      />
      <div className="space-y-2.5">
        <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
          <h4 className="text-[14px] font-bold tracking-tight text-[#1C1C1E]">{title}</h4>
          <FixedStatusSlots slots={slots} />
        </div>
        <div className="space-y-2.5">{content}</div>
      </div>
    </section>
  );

  // Compute granular 5-slot counts for Returns zone
  const returnCountBy = (statuses: ReturnRecord['status'][]) =>
    returns.filter((r) => statuses.includes(r.status)).length;

  const fulfillmentSlots = [
    {
      label: d.slotUnshipped,
      count: summary.unshippedUnits,
      bg: UNSHIPPED_THEME.pillBg,
      text: UNSHIPPED_THEME.pillText,
    },
    {
      label: d.slotInTransit,
      count: lifecycleGroups.activeShipments.length,
      bg: SHIPMENT_STAGE_THEMES.shipped.pillBg,
      text: SHIPMENT_STAGE_THEMES.shipped.pillText,
    },
    {
      label: d.slotDelivered,
      count: lifecycleGroups.deliveredShipments.length,
      bg: SHIPMENT_STAGE_THEMES.delivered.pillBg,
      text: SHIPMENT_STAGE_THEMES.delivered.pillText,
    },
  ];

  const deliveredSlots = [
    {
      label: d.slotToDecide,
      count: summary.deliveredUndecidedUnits,
      bg: DECIDE_THEME.pillBg,
      text: DECIDE_THEME.pillText,
    },
    {
      label: d.slotKept,
      count: summary.keepUnits,
      bg: KEPT_THEME.pillBg,
      text: KEPT_THEME.pillText,
    },
  ];

  const returnSlots = [
    {
      label: d.slotRetToMail,
      count: returnCountBy(['pending', 'requested', 'packed']),
      bg: RETURN_STAGE_THEMES.requested.pillBg,
      text: RETURN_STAGE_THEMES.requested.pillText,
    },
    {
      label: d.slotRetMailed,
      count: returnCountBy(['shipped']),
      bg: RETURN_STAGE_THEMES.shipped.pillBg,
      text: RETURN_STAGE_THEMES.shipped.pillText,
    },
    {
      label: d.slotRetDelivered,
      count: returnCountBy(['delivered']),
      bg: RETURN_STAGE_THEMES.delivered.pillBg,
      text: RETURN_STAGE_THEMES.delivered.pillText,
    },
    {
      label: d.slotRetReturned,
      count: returnCountBy(['return_completed']),
      bg: RETURN_STAGE_THEMES.return_completed.pillBg,
      text: RETURN_STAGE_THEMES.return_completed.pillText,
    },
    {
      label: d.slotRetRefunded,
      count: returnCountBy(['refunded']),
      bg: RETURN_STAGE_THEMES.refunded.pillBg,
      text: RETURN_STAGE_THEMES.refunded.pillText,
    },
  ];

  // Pinned multi-select action footer whenever user checks 1+ items
  const selectionFooter =
    canEdit && selectedItemIds.length > 0 ? (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px] font-semibold text-[#1C1C1E]">
          {fmt(d.selectedBarCount, { count: selectedItemIds.length })}
        </span>
        <button
          type="button"
          disabled={Boolean(busyMessage)}
          onClick={async () => {
            await setItemsDecision(selectedItemIds, 'keep');
            setSelectedItemIds([]);
          }}
          className="rounded-full bg-white px-3 py-1.5 text-[12px] font-semibold text-[#B45309] shadow-sm ring-1 ring-black/[0.08] hover:bg-black/[0.03]"
        >
          {d.keepSelected}
        </button>
        <button
          type="button"
          disabled={Boolean(busyMessage)}
          onClick={() => {
            setReturnSheetState({
              open: true,
              editing: null,
              preselected: [...selectedItemIds],
            });
            setSelectedItemIds([]);
          }}
          className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 text-[12px] font-semibold text-[#5B21B6] shadow-sm ring-1 ring-black/[0.08] hover:bg-black/[0.03]"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          {fmt(d.returnSelected, { count: selectedItemIds.length })}
        </button>
        {viewMode === 'flat' && (
          <>
            <button
              type="button"
              onClick={() => {
                setShipmentSheetState({
                  open: true,
                  editing: null,
                  preselected: [...selectedItemIds],
                });
                setSelectedItemIds([]);
              }}
              className="rounded-full bg-white px-3 py-1.5 text-[12px] font-semibold text-[#1D4ED8] shadow-sm ring-1 ring-black/[0.08]"
            >
              {d.bulkAssignParcel}
            </button>
            <button
              type="button"
              onClick={async () => {
                await deleteItems(selectedItemIds);
                setSelectedItemIds([]);
              }}
              className="rounded-full bg-[#FF3B30]/12 px-3 py-1.5 text-[12px] font-semibold text-[#D70015]"
            >
              {dict.app.delete}
            </button>
          </>
        )}
        <button
          type="button"
          onClick={() => setSelectedItemIds([])}
          className="ml-auto text-[12px] font-medium text-[#8E8E93] hover:text-[#1C1C1E]"
        >
          {d.clearSelection}
        </button>
      </div>
    ) : undefined;

  const hasFulfillmentZone =
    lifecycleGroups.unshippedItems.length > 0 ||
    lifecycleGroups.activeShipments.length > 0 ||
    lifecycleGroups.deliveredShipments.length > 0;

  const hasDeliveredZone =
    lifecycleGroups.deliveredToDecideItems.length > 0 || lifecycleGroups.keptItems.length > 0;

  const hasReturnsZone =
    lifecycleGroups.unfiledReturnItems.length > 0 ||
    lifecycleGroups.activeReturnGroups.length > 0 ||
    lifecycleGroups.settledReturnGroups.length > 0;

  return (
    <>
      <SheetModal
        open={Boolean(selectedOrderId)}
        onClose={handleClose}
        variant="drawer"
        title={displayTitle}
        subtitle={`${order.order_date || dict.app.noDate} · ${formatUsd(order.total_amount)}`}
        scrollContainerRef={scrollContainerRef}
        footer={selectionFooter}
        headerAction={
          canEdit ? (
            <button
              type="button"
              onClick={() => setEditOrderOpen(true)}
              className="rounded-full bg-[#007AFF]/10 px-3 py-1.5 text-[13px] font-semibold text-[#007AFF] hover:bg-[#007AFF]/15"
            >
              {dict.app.edit}
            </button>
          ) : undefined
        }
      >
        <div className="space-y-5 pb-6">
          {/* Top Overview Card */}
          <section className="ios-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <OrderStatusBadge code={summary.code} label={summary.label} />
                <ReturnCountdownS5a windowInfo={windowInfo} summary={summary} />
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
                      <Check className="h-3.5 w-3.5 text-[#1C1C1E]" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <CreditCard className="h-3.5 w-3.5 shrink-0 text-[#8E8E93]" />
                <span data-detail-payment-card="true" className="truncate text-[#1C1C1E]">
                  {cardGroup.displayName}
                </span>
              </div>
            </div>

            {order.notes && (
              <p className="mt-3 rounded-xl bg-[#F2F2F7] px-3 py-2 text-[12px] leading-relaxed text-[#48484A]">
                {order.notes}
              </p>
            )}

            {windowInfo.hasWindow &&
              (needsReturnAction(summary) ||
                (!summary.isSettled && windowInfo.urgency === 'pending_anchor')) && (
                <div
                  data-detail-window-banner="true"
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
                {lifecycleGroups.unassignedUnshippedUnits > 0 && (
                  <span
                    data-detail-unshipped-badge="true"
                    className="rounded-full bg-[#007AFF] px-1.5 text-[10px] text-white"
                  >
                    {lifecycleGroups.unassignedUnshippedUnits}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setReturnSheetState({ open: true, editing: null })}
                className="ios-card flex items-center justify-center gap-1.5 px-3 py-2.5 text-[13px] font-semibold text-[#5B21B6] active:scale-[0.98]"
              >
                <RotateCcw className="h-4 w-4" />
                {d.startReturn}
              </button>
              <button
                type="button"
                onClick={() => openAttachmentUpload()}
                className="ios-card flex items-center justify-center gap-1.5 px-3 py-2.5 text-[13px] font-semibold text-[#3A3A3C] active:scale-[0.98]"
              >
                <Upload className="h-4 w-4" />
                {d.uploadFile}
              </button>
            </div>
          )}

          {/* View Mode Switcher */}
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
                onClick={() => {
                  setViewMode('flat');
                  setSelectedItemIds([]);
                }}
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
            <section className="space-y-2.5">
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
                      showKeepButton: item.decision === 'undecided',
                      showDecisionBadge: true,
                    }),
                  )
                )}
              </div>
            </section>
          ) : (
            /* LOCKED DESIGN: Vertical Timeline Rail + Palette 1 Hairline Cards + Pattern #5 Merged Pills */
            <div className="space-y-5">
              {/* ZONE 1: FULFILLMENT & SHIPPING */}
              {hasFulfillmentZone &&
                renderTimelineZone(
                  d.zoneFulfillment,
                  ZONE_RAILS.fulfillment.rail,
                  fulfillmentSlots,
                  <>
                    {/* Unshipped items */}
                    {lifecycleGroups.unshippedItems.length > 0 && (
                      <div
                        style={{
                          backgroundColor: UNSHIPPED_THEME.cardBg,
                          boxShadow: HAIRLINE_CARD_SHADOW,
                        }}
                        className="overflow-hidden rounded-[16px]"
                      >
                        <div className="flex flex-col gap-1.5 border-b border-black/[0.05] px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                          <HairlineStrip
                            items={[
                              <span className="text-[12px] font-bold text-[#1C1C1E]">
                                {d.subUnshipped}
                              </span>,
                              <span className="text-[11.5px] font-medium tabular-nums text-[#52525B]">
                                {fmt(dict.inbox.itemsCount, {
                                  count: lifecycleGroups.unassignedUnshippedUnits,
                                })}
                              </span>,
                            ]}
                          />
                          {canEdit && (
                            <StatusActionPill
                              actionLabel={d.addShipment}
                              actionBg={SHIPMENT_STAGE_THEMES.shipped.pillBg}
                              actionColor={SHIPMENT_STAGE_THEMES.shipped.pillText}
                              onAction={() =>
                                setShipmentSheetState({
                                  open: true,
                                  editing: null,
                                  preselected: lifecycleGroups.unshippedItems.map((i) => i.item_id),
                                })
                              }
                            />
                          )}
                        </div>
                        <div className="divide-y divide-black/[0.05] bg-white/75">
                          {lifecycleGroups.unshippedItems.map((item) => renderItemRow(item))}
                        </div>
                      </div>
                    )}

                    {/* Active Shipments (pending / shipped) */}
                    {lifecycleGroups.activeShipments.map(({ shipment, seq, items: gItems }) =>
                      renderActiveShipmentCard(shipment, seq, gItems),
                    )}

                    {/* Delivered Shipments — individually collapsible calm gray cards */}
                    {lifecycleGroups.deliveredShipments.map(({ shipment, seq, items: pItems }) =>
                      renderDeliveredShipmentCard(shipment, seq, pItems),
                    )}
                  </>,
                )}

              {/* ZONE 2: DELIVERED (Unified To-Decide pool + Collapsible Kept) */}
              {hasDeliveredZone &&
                renderTimelineZone(
                  d.zoneDelivered,
                  ZONE_RAILS.delivered.rail,
                  deliveredSlots,
                  <>
                    {/* Unified To-Decide Card (all delivered undecided items across all delivered parcels) */}
                    {lifecycleGroups.deliveredToDecideItems.length > 0 && (
                      <div
                        style={{
                          backgroundColor: DECIDE_THEME.cardBg,
                          boxShadow: HAIRLINE_CARD_SHADOW,
                        }}
                        className="overflow-hidden rounded-[16px]"
                      >
                        <div className="flex flex-col gap-2 border-b border-black/[0.05] px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                          <HairlineStrip
                            items={[
                              <span className="text-[12px] font-bold text-[#1C1C1E]">
                                {d.subToDecide}
                              </span>,
                              <span className="text-[11.5px] font-semibold tabular-nums text-[#92400E]">
                                {fmt(dict.inbox.itemsCount, {
                                  count: lifecycleGroups.deliveredToDecideItems.reduce(
                                    (s, i) => s + i.quantity,
                                    0,
                                  ),
                                })}
                              </span>,
                            ]}
                          />

                          {canEdit && (
                            <div className="flex flex-wrap items-center gap-2">
                              {selectedDecideIds.length > 0 ? (
                                <StatusActionPill
                                  statusLabel={fmt(d.selectedBarCount, {
                                    count: selectedDecideIds.length,
                                  })}
                                  actionLabel={d.startReturn}
                                  actionBg={DECIDE_THEME.pillBg}
                                  actionColor={DECIDE_THEME.pillText}
                                  disabled={Boolean(busyMessage)}
                                  onAction={() => {
                                    setReturnSheetState({
                                      open: true,
                                      editing: null,
                                      preselected: [...selectedDecideIds],
                                    });
                                    setSelectedItemIds([]);
                                  }}
                                />
                              ) : (
                                <>
                                  <span className="text-[11px] text-[#92400E]/70">
                                    {d.decideHintSelect}
                                  </span>
                                  {lifecycleGroups.deliveredToDecideItems.length > 1 && (
                                    <StatusActionPill
                                      actionLabel={d.parcelKeepAll}
                                      actionBg={DECIDE_THEME.pillBg}
                                      actionColor={DECIDE_THEME.pillText}
                                      disabled={Boolean(busyMessage)}
                                      onAction={() =>
                                        setItemsDecision(
                                          lifecycleGroups.deliveredToDecideItems.map(
                                            (i) => i.item_id,
                                          ),
                                          'keep',
                                        )
                                      }
                                    />
                                  )}
                                </>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="divide-y divide-black/[0.05] bg-white/75">
                          {lifecycleGroups.deliveredToDecideItems.map((item) =>
                            renderItemRow(item, {
                              showCheckbox: true,
                              showKeepButton: true,
                              showOriginShipment: true,
                            }),
                          )}
                        </div>
                      </div>
                    )}

                    {/* Kept Items (calm settled gray, collapsible) */}
                    {lifecycleGroups.keptItems.length > 0 && (
                      <div
                        style={{
                          backgroundColor: KEPT_THEME.cardBg,
                          boxShadow: HAIRLINE_CARD_SHADOW,
                        }}
                        className="overflow-hidden rounded-[16px]"
                      >
                        <button
                          type="button"
                          onClick={() => setKeptExpanded((v) => !v)}
                          className="flex w-full items-center justify-between px-3.5 py-2.5 text-[12px] font-semibold text-[#48484A] hover:bg-black/[0.025]"
                        >
                          <span>
                            ✓ {fmt(d.groupKept, { units: summary.keepUnits })}
                          </span>
                          {keptExpanded ? (
                            <ChevronUp className="h-4 w-4 text-[#8E8E93]" />
                          ) : (
                            <ChevronDown className="h-4 w-4 text-[#8E8E93]" />
                          )}
                        </button>
                        {keptExpanded && (
                          <div className="divide-y divide-black/[0.05] border-t border-black/[0.05] bg-white/75">
                            {lifecycleGroups.keptItems.map((item) =>
                              renderItemRow(item, {
                                showOriginShipment: true,
                                showUndoButton: true,
                              }),
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </>,
                )}

              {/* ZONE 3: RETURNS & REFUNDS */}
              {hasReturnsZone &&
                renderTimelineZone(
                  d.zoneReturns,
                  ZONE_RAILS.returns.rail,
                  returnSlots,
                  <>
                    {/* Legacy fallback if historical DB has items marked return without a ReturnRecord */}
                    {lifecycleGroups.unfiledReturnItems.length > 0 && (
                      <div
                        style={{
                          backgroundColor: RETURN_STAGE_THEMES.pending.cardBg,
                          boxShadow: HAIRLINE_CARD_SHADOW,
                        }}
                        className="overflow-hidden rounded-[16px]"
                      >
                        <div className="flex flex-col gap-1.5 border-b border-black/[0.05] px-3.5 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                          <span className="text-[12px] font-semibold text-[#6B21A8]">
                            {d.unfiledReturnsHeader}
                          </span>
                          {canEdit && (
                            <StatusActionPill
                              statusLabel={dict.status.returnStatus.pending}
                              actionLabel={d.createReturnRecord}
                              actionBg={RETURN_STAGE_THEMES.pending.pillBg}
                              actionColor={RETURN_STAGE_THEMES.pending.pillText}
                              onAction={() =>
                                setReturnSheetState({
                                  open: true,
                                  editing: null,
                                  preselected: lifecycleGroups.unfiledReturnItems.map(
                                    (i) => i.item_id,
                                  ),
                                })
                              }
                            />
                          )}
                        </div>
                        <div className="divide-y divide-black/[0.05] bg-white/75">
                          {lifecycleGroups.unfiledReturnItems.map((item) =>
                            renderItemRow(item, {
                              showOriginShipment: true,
                              showUndoButton: true,
                            }),
                          )}
                        </div>
                      </div>
                    )}

                    {lifecycleGroups.activeReturnGroups.map(({ ret, seq, items: rItems }) =>
                      renderReturnCard(ret, seq, rItems),
                    )}

                    {lifecycleGroups.settledReturnGroups.map(({ ret, seq, items: rItems }) =>
                      renderReturnCard(ret, seq, rItems),
                    )}
                  </>,
                )}

              {/* Cancelled items (quiet muted block only when present) */}
              {lifecycleGroups.cancelledItems.length > 0 && (
                <section className="space-y-2 pl-5">
                  <h4 className="text-[12px] font-bold uppercase tracking-wide text-[#8E8E93]">
                    {fmt(d.groupCancelled, { count: lifecycleGroups.cancelledItems.length })}
                  </h4>
                  <div
                    style={{ backgroundColor: '#EFEFF4', boxShadow: HAIRLINE_CARD_SHADOW }}
                    className="divide-y divide-black/[0.05] overflow-hidden rounded-[16px] opacity-80"
                  >
                    {lifecycleGroups.cancelledItems.map((item) =>
                      renderItemRow(item, { showUndoButton: true }),
                    )}
                  </div>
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
          <AttachmentListSection
            title={fmt(d.attachmentsTitle, { count: attachments.length })}
            emptyText={d.attachmentsEmpty}
            attachments={attachments}
            workspaceMode={activeWorkspace.mode}
            canEdit={canEdit}
            shipments={shipments}
            returns={returns}
            items={items}
            orderFolderId={order.attachments_folder_id}
            showFilters
            onPreview={(att) => setPreviewAttachmentId(att.attachment_id)}
            onOpenUpload={(presetTag) =>
              openAttachmentUpload(presetTag ? { initialTag: presetTag } : undefined)
            }
          />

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

      {/* Action-Driven Status Transition Confirmation Sheets */}
      <ShipmentTransitionSheet
        open={Boolean(shipmentTransition)}
        onClose={() => setShipmentTransition(null)}
        shipment={shipmentTransition?.shipment ?? null}
        targetStatus={shipmentTransition?.targetStatus ?? null}
        orderTitle={displayTitle}
      />
      <ReturnTransitionSheet
        open={Boolean(returnTransition)}
        onClose={() => setReturnTransition(null)}
        ret={returnTransition?.ret ?? null}
        dialogKind={returnTransition?.dialogKind ?? null}
        orderTitle={displayTitle}
      />
      <RefundConfirmSheet
        open={Boolean(refundConfirmTarget)}
        onClose={() => setRefundConfirmTarget(null)}
        order={order}
        ret={refundConfirmTarget}
        orderTitle={displayTitle}
      />
      <AttachmentUploadSheet
        open={uploadSheetState.open}
        onClose={() => setUploadSheetState({ open: false })}
        order={order}
        shipments={shipments}
        returns={returns}
        initialTag={uploadSheetState.initialTag}
        initialTargetType={uploadSheetState.initialTargetType}
        initialTargetId={uploadSheetState.initialTargetId}
      />
      <AttachmentLightbox
        attachment={previewAttachment}
        onClose={() => setPreviewAttachmentId(null)}
        canEdit={canEdit}
        workspaceMode={activeWorkspace.mode}
        targetLabel={resolveAttachmentTargetLabel(previewAttachment)}
      />
    </>
  );
}
