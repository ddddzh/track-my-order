import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  AttachmentRecord,
  AttachmentTargetType,
  CanonicalAttachmentTag,
  DatabaseSnapshot,
  ItemRecord,
  OrderRecord,
  ReturnRecord,
  ShipmentRecord,
  ShipmentStatus,
} from '../../../types/domain';
import type { ReturnTransitionDialogKind } from '../../../lib/statusTransitions';
import type { ReturnWindowInfo } from '../../../lib/returnWindow';
import { computeReturnWindow } from '../../../lib/returnWindow';
import {
  buildEntityMap,
  resolveOrderMerchant,
  resolveOrderPaymentCard,
  resolveReturnCarrier,
  resolveShipmentCarrier,
} from '../../../lib/google/schema';
import { deriveOrderSummary } from '../../../lib/statusEngine';
import { getReturnNextAction } from '../../../lib/statusTransitions';
import { getCustomShipmentLabel } from '../../../lib/stageStyles';
import { useI18n, type Locale } from '../../../i18n';
import { useAppStore } from '../../../store/useAppStore';
import { buildCanonicalOrderTitle } from '../../views/OrdersView';
import {
  buildOrderDetailZoneSlots,
  deriveOrderDetailLifecycle,
  type OrderDetailLifecycleGroups,
} from './orderDetailLifecycle';

type I18nDict = ReturnType<typeof useI18n>['dict'];

interface ResolvedOrderDetailData {
  order: OrderRecord;
  items: ItemRecord[];
  shipments: ShipmentRecord[];
  returns: ReturnRecord[];
  attachments: AttachmentRecord[];
  summary: ReturnType<typeof deriveOrderSummary>;
  windowInfo: ReturnWindowInfo;
  entityMap: ReturnType<typeof buildEntityMap>;
  cardDisplayName: string;
  displayTitle: string;
}

function resolveOrderDetailData(
  snapshot: DatabaseSnapshot | null,
  pendingAttachmentRecords: AttachmentRecord[] | undefined,
  selectedOrderId: string | null,
  locale: Locale,
  nowMs: number | undefined,
  unknownMerchant: string,
  unknownCard: string,
): ResolvedOrderDetailData | null {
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
  const merchantGroup = resolveOrderMerchant(order, entityMap, unknownMerchant);
  const cardGroup = resolveOrderPaymentCard(order, entityMap, unknownCard);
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
    cardDisplayName: cardGroup.displayName,
    displayTitle,
  };
}

function resolveAttachmentTargetLabel(
  att: AttachmentRecord | null,
  shipments: readonly ShipmentRecord[],
  returns: readonly ReturnRecord[],
  items: readonly ItemRecord[],
  dict: I18nDict,
  fmt: (template: string, vars?: Record<string, string | number>) => string,
): string | undefined {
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
}

function useOrderDeepFocusScroll(params: {
  selectedOrderId: string | null;
  orderFocusTarget: { type: 'shipment' | 'return'; id: string } | null;
  lifecycleGroups: OrderDetailLifecycleGroups | null;
  scrollContainerRef: React.RefObject<HTMLDivElement>;
  setViewMode: React.Dispatch<React.SetStateAction<'grouped' | 'flat'>>;
  setExpandedDeliveredIds: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  setHighlightedKey: React.Dispatch<React.SetStateAction<string | null>>;
  clearOrderFocusTarget: () => void;
}) {
  const {
    selectedOrderId,
    orderFocusTarget,
    lifecycleGroups,
    scrollContainerRef,
    setViewMode,
    setExpandedDeliveredIds,
    setHighlightedKey,
    clearOrderFocusTarget,
  } = params;

  useEffect(() => {
    if (!selectedOrderId || !orderFocusTarget || !lifecycleGroups) return;
    setViewMode('grouped');
    if (
      orderFocusTarget.type === 'shipment' &&
      lifecycleGroups.deliveredShipments.some(
        (s) => s.shipment.shipment_id === orderFocusTarget.id,
      )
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
  }, [
    selectedOrderId,
    orderFocusTarget,
    lifecycleGroups,
    scrollContainerRef,
    setViewMode,
    setExpandedDeliveredIds,
    setHighlightedKey,
    clearOrderFocusTarget,
  ]);
}

function useOrderDetailSheetModals(selectedOrderId: string | null) {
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

  useEffect(() => {
    setEditOrderOpen(false);
    setItemSheetState({ open: false, editing: null });
    setShipmentSheetState({ open: false, editing: null });
    setReturnSheetState({ open: false, editing: null });
    setShipmentTransition(null);
    setReturnTransition(null);
    setRefundConfirmTarget(null);
    setUploadSheetState({ open: false });
    setPreviewAttachmentId(null);
  }, [selectedOrderId]);

  return {
    editOrderOpen,
    setEditOrderOpen,
    itemSheetState,
    setItemSheetState,
    shipmentSheetState,
    setShipmentSheetState,
    returnSheetState,
    setReturnSheetState,
    shipmentTransition,
    setShipmentTransition,
    returnTransition,
    setReturnTransition,
    refundConfirmTarget,
    setRefundConfirmTarget,
    uploadSheetState,
    setUploadSheetState,
    previewAttachmentId,
    setPreviewAttachmentId,
  };
}

function createDetailEntityResolvers(
  entityMap: ReturnType<typeof buildEntityMap>,
  lifecycleGroups: OrderDetailLifecycleGroups,
) {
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

  return { getCanonicalShipmentCarrier, getCanonicalReturnCarrier, getOriginShipmentTag };
}

export function useOrderDetailSheet(nowMs?: number) {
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
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const modals = useOrderDetailSheetModals(selectedOrderId);

  const data = useMemo(
    () =>
      resolveOrderDetailData(
        snapshot,
        pendingAttachmentRecords,
        selectedOrderId,
        locale,
        nowMs,
        dict.app.unknownMerchant,
        dict.app.unknownCard,
      ),
    [
      snapshot,
      pendingAttachmentRecords,
      selectedOrderId,
      locale,
      nowMs,
      dict.app.unknownMerchant,
      dict.app.unknownCard,
    ],
  );

  useEffect(() => {
    setSelectedItemIds([]);
    setConfirmDeleteOrder(false);
    setExpandedDeliveredIds({});
    setCopiedOrderNo(false);
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, [selectedOrderId]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const lifecycleGroups = useMemo(
    () => (data ? deriveOrderDetailLifecycle(data.items, data.shipments, data.returns) : null),
    [data],
  );

  useOrderDeepFocusScroll({
    selectedOrderId,
    orderFocusTarget,
    lifecycleGroups,
    scrollContainerRef,
    setViewMode,
    setExpandedDeliveredIds,
    setHighlightedKey,
    clearOrderFocusTarget,
  });

  if (!activeWorkspace || !snapshot || !data || !lifecycleGroups) return null;

  const { order, items, shipments, returns, attachments, summary, entityMap } = data;
  const resolvers = createDetailEntityResolvers(entityMap, lifecycleGroups);

  const openAttachmentUpload = (opts?: {
    initialTag?: CanonicalAttachmentTag;
    initialTargetType?: AttachmentTargetType;
    initialTargetId?: string;
  }) => {
    modals.setUploadSheetState({
      open: true,
      initialTag: opts?.initialTag ?? 'order_screenshot',
      initialTargetType: opts?.initialTargetType ?? 'order',
      initialTargetId: opts?.initialTargetId ?? order.order_id,
    });
  };

  const triggerReturnNextAction = (ret: ReturnRecord) => {
    const action = getReturnNextAction(ret);
    if (!action) return;
    if (action.dialog === 'none') {
      void updateReturnStatus(ret.return_id, action.nextStatus, { recordDate: action.recordDate });
    } else if (action.dialog === 'refunded') {
      modals.setRefundConfirmTarget(ret);
    } else {
      modals.setReturnTransition({ ret, dialogKind: action.dialog });
    }
  };

  const previewAttachment = modals.previewAttachmentId
    ? attachments.find((a) => a.attachment_id === modals.previewAttachmentId) ?? null
    : null;

  return {
    dict,
    fmt,
    activeWorkspace,
    allDbItems: snapshot.items,
    selectedOrderId,
    busyMessage,
    data,
    lifecycleGroups,
    slots: buildOrderDetailZoneSlots(dict.detail, summary, lifecycleGroups, returns),
    viewMode,
    setViewMode,
    copiedOrderNo,
    selectedItemIds,
    setSelectedItemIds,
    confirmDeleteOrder,
    setConfirmDeleteOrder,
    keptExpanded,
    setKeptExpanded,
    expandedDeliveredIds,
    highlightedKey,
    scrollContainerRef,
    ...modals,
    ...resolvers,
    previewAttachment,
    previewAttachmentTargetLabel: resolveAttachmentTargetLabel(
      previewAttachment,
      shipments,
      returns,
      items,
      dict,
      fmt,
    ),
    openAttachmentUpload,
    triggerReturnNextAction,
    handleClose: () => {
      setSelectedItemIds([]);
      setConfirmDeleteOrder(false);
      setSelectedOrderId(null);
    },
    toggleSelectItem: (id: string) => {
      setSelectedItemIds((prev) =>
        prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
      );
    },
    toggleDeliveredExpand: (shipmentId: string) => {
      setExpandedDeliveredIds((prev) => ({ ...prev, [shipmentId]: !prev[shipmentId] }));
    },
    copyOrderNo: async () => {
      if (!order.order_number) return;
      const targetOrderId = order.order_id;
      try {
        await navigator.clipboard.writeText(order.order_number);
        if (useAppStore.getState().selectedOrderId !== targetOrderId) return;
        setCopiedOrderNo(true);
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => {
          copyTimerRef.current = null;
          setCopiedOrderNo(false);
        }, 1500);
      } catch {
        // ignore
      }
    },
    deleteOrder,
    setItemsDecision,
    deleteItems,
    deleteShipment,
    deleteReturn,
  };
}
