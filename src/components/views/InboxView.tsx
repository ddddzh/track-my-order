import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, CreditCard, Plus } from 'lucide-react';
import type {
  EntityRecord,
  ItemRecord,
  OrderRecord,
  ReturnRecord,
  ReturnStatus,
  ShipmentRecord,
} from '../../types/domain';
import type { ReturnTransitionDialogKind } from '../../lib/statusTransitions';
import { getReturnNextAction, getShipmentNextAction } from '../../lib/statusTransitions';
import {
  buildEntityMap,
  resolveOrderMerchant,
  resolveReturnCarrier,
  resolveShipmentCarrier,
} from '../../lib/google/schema';
import { getReturnActionTone, type QuickActionTone } from '../../lib/stageStyles';
import type { S5aCountdownDisplay } from '../../lib/returnWindow';
import {
  buildActionInbox,
  foldInboxInTransit,
  INBOX_SECTION_ORDER,
  IN_TRANSIT_FOLD_LIMIT,
  isDropoffReturnStatus,
  isReturnSettled,
  type InboxExpiringSoonEntry,
  type InboxInTransitEntry,
  type InboxKeepOrReturnEntry,
  type InboxReturnDropoffEntry,
  type InboxReturnProcessingEntry,
  type InboxSectionKey,
  type InboxUnshippedEntry,
  type MicroStepperDescriptor,
  type UnitBreakdownChip,
} from '../../lib/statusEngine';
import { summarizePendingRefunds } from '../../lib/refundEstimator';
import { getDict, useI18n, type Locale } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { buildCanonicalOrderTitle } from './OrdersView';
import { OrderTitleText } from '../ui/OrderTitleText';
import { SectionHeaderA3 } from '../ui/SectionHeaderA3';
import { MicroStepperStackLD1 } from '../ui/MicroStepperLD1';
import { UnitChipsC1 } from '../ui/UnitChipsC1';
import { QuickActionButtonB54, type QuickActionButtonLayout } from '../ui/QuickActionButtonB54';
import { TrackingLinkWithCopy } from '../ui/TrackingLinkWithCopy';
import { ReturnCountdownS5a } from '../ui/ReturnCountdownS5a';
import { InteractiveRow, RowChevronU2b } from '../ui/RowChevronU2b';
import { RefundConfirmSheet } from '../forms/RefundConfirmSheet';
import { ShipmentTransitionSheet } from '../forms/ShipmentTransitionSheet';
import { ReturnTransitionSheet } from '../forms/ReturnTransitionSheet';
import { ShipmentFormSheet } from '../forms/ShipmentFormSheet';
import { ReturnFormSheet } from '../forms/ReturnFormSheet';

export interface InboxViewSessionState {
  collapsedSections: Partial<Record<InboxSectionKey, boolean>>;
  inTransitExpanded: boolean;
}

function createDefaultInboxSessionState(): InboxViewSessionState {
  return {
    collapsedSections: {},
    inTransitExpanded: false,
  };
}

const inboxViewSessionByWorkspace = new Map<string, InboxViewSessionState>();

/** Reads persisted InboxView UI state (collapsed sections & In Transit fold toggle) for a workspace across tab switches. */
export function getInboxViewSessionState(workspaceId: string): InboxViewSessionState | undefined {
  return inboxViewSessionByWorkspace.get(workspaceId);
}

/** Merges a partial patch into a workspace's persisted InboxView session state. */
export function setInboxViewSessionState(
  workspaceId: string,
  patch: Partial<InboxViewSessionState>,
): InboxViewSessionState {
  const prev = inboxViewSessionByWorkspace.get(workspaceId) ?? createDefaultInboxSessionState();
  const next: InboxViewSessionState = { ...prev, ...patch };
  inboxViewSessionByWorkspace.set(workspaceId, next);
  return next;
}

/**
 * Toggles a single Inbox section's collapsed state and persists the updated map
 * for the workspace across tab switches.
 */
export function toggleInboxSectionCollapsed(
  workspaceId: string,
  current: Partial<Record<InboxSectionKey, boolean>>,
  key: InboxSectionKey,
): Partial<Record<InboxSectionKey, boolean>> {
  const next: Partial<Record<InboxSectionKey, boolean>> = {
    ...current,
    [key]: !current[key],
  };
  if (workspaceId) {
    setInboxViewSessionState(workspaceId, { collapsedSections: next });
  }
  return next;
}

/**
 * Toggles the In Transit >5 fold expanded state and persists it for the workspace
 * across tab switches.
 */
export function toggleInboxInTransitExpanded(
  workspaceId: string,
  current: boolean,
): boolean {
  const next = !current;
  if (workspaceId) {
    setInboxViewSessionState(workspaceId, { inTransitExpanded: next });
  }
  return next;
}

/** Clears persisted InboxView session state for one workspace (or all workspaces when omitted). */
export function resetInboxViewSessionState(workspaceId?: string): void {
  if (workspaceId) {
    inboxViewSessionByWorkspace.delete(workspaceId);
  } else {
    inboxViewSessionByWorkspace.clear();
  }
}

export interface InboxViewProps {
  /** Optional initial collapsed map for Inbox sections (overrides persisted session state when explicitly provided). */
  initialCollapsedSections?: Partial<Record<InboxSectionKey, boolean>>;
  /** Optional initial expanded state for In Transit >5 fold (overrides persisted session state when explicitly provided). */
  initialInTransitExpanded?: boolean;
  /** Optional reference timestamp in ms for deterministic return window & S5a countdown. */
  nowMs?: number;
}

export interface InboxRowTracking {
  carrier: string;
  trackingNumber: string;
  trackingUrl: string;
}

export type InboxActionEffect =
  | { type: 'keep_all'; itemIds: string[] }
  | { type: 'create_return'; order: OrderRecord; preselectedItemIds: string[] }
  | { type: 'create_shipment'; orderId: string; preselectedItemIds: string[] }
  | {
      type: 'shipment_transition';
      shipment: ShipmentRecord;
      targetStatus: 'shipped' | 'delivered';
      orderTitle: string;
    }
  | {
      type: 'return_direct_status';
      returnId: string;
      nextStatus: ReturnStatus;
      recordDate: boolean;
    }
  | {
      type: 'return_transition_sheet';
      ret: ReturnRecord;
      dialogKind: Exclude<ReturnTransitionDialogKind, 'none' | 'refunded'>;
      orderTitle: string;
    }
  | {
      type: 'refund_confirm_sheet';
      order: OrderRecord;
      ret: ReturnRecord;
      orderTitle: string;
    };

export interface InboxActionDescriptor {
  label: string;
  tooltip: string;
  tone: QuickActionTone;
  effect: InboxActionEffect;
}

const RETURN_STATUS_RANK: Record<ReturnStatus, number> = {
  pending: 0,
  requested: 1,
  packed: 2,
  shipped: 3,
  delivered: 4,
  return_completed: 5,
  refunded: 6,
};

function pickLeastProgressedReturn(returns: readonly ReturnRecord[]): ReturnRecord | null {
  if (returns.length === 0) return null;
  let chosen = returns[0];
  for (let i = 1; i < returns.length; i += 1) {
    if (RETURN_STATUS_RANK[returns[i].status] < RETURN_STATUS_RANK[chosen.status]) {
      chosen = returns[i];
    }
  }
  return chosen;
}

/**
 * Resolves the canonical `U4b` tracking pill payload for an Inbox row:
 * - Shown ONLY in `in_transit` (forward shipped parcel with tracking) and
 *   `return_processing` (mail return with tracking).
 * - NEVER shown in `expiring_soon`, `keep_or_return`, `return_dropoff`, or `unshipped`.
 */
export function resolveInboxRowTracking(
  section: InboxSectionKey,
  source: { shipment?: ShipmentRecord | null; ret?: ReturnRecord | null },
  entityMap: ReadonlyMap<string, EntityRecord>,
): InboxRowTracking | null {
  if (section === 'in_transit') {
    const shipment = source.shipment;
    if (!shipment) return null;
    const trackingNumber = shipment.tracking_number.trim();
    const trackingUrl = shipment.tracking_url.trim();
    if (!trackingNumber && !trackingUrl) return null;
    const resolvedCarrier = resolveShipmentCarrier(shipment, entityMap);
    return {
      carrier: resolvedCarrier.groupKey !== 'unknown' ? resolvedCarrier.displayName : '',
      trackingNumber,
      trackingUrl,
    };
  }

  if (section === 'return_processing') {
    const ret = source.ret;
    if (!ret || ret.return_method !== 'mail') return null;
    const trackingNumber = ret.tracking_number.trim();
    const trackingUrl = ret.tracking_url.trim();
    if (!trackingNumber && !trackingUrl) return null;
    const resolvedCarrier = resolveReturnCarrier(ret, entityMap);
    return {
      carrier: resolvedCarrier.groupKey !== 'unknown' ? resolvedCarrier.displayName : '',
      trackingNumber,
      trackingUrl,
    };
  }

  return null;
}

/**
 * Builds scoped `C1` unit breakdown chips for a single parcel row (`In Transit` or
 * `Unshipped` pending shipment), counting only that parcel's still-undecided bound units.
 * Emits `×1` as well so single-item and multi-item rows share a consistent layout rhythm.
 */
export function resolveParcelScopedUnitChips(
  shipmentId: string,
  kind: 'in_transit' | 'unshipped',
  orderItems: readonly ItemRecord[],
  returnById: ReadonlyMap<string, ReturnRecord>,
  locale?: Locale,
): UnitBreakdownChip[] {
  let count = 0;
  for (const item of orderItems) {
    if (item.shipment_id !== shipmentId) continue;
    if (item.decision !== 'undecided') continue;
    if (item.return_id && returnById.has(item.return_id)) continue;
    count += Math.max(1, Number(item.quantity) || 1);
  }
  if (count <= 0) return [];
  const label = getDict(locale).status.unitChip[kind];
  return [
    {
      kind,
      label,
      count,
      text: `${label} ×${count}`,
      emphasis: 'accent',
    },
  ];
}

/**
 * Builds scoped `C1` unit breakdown chips for a single return row (`Return Drop-off`
 * `kind: 'return'` or `Return Processing`), counting only non-cancelled units bound
 * to that `return_id`. Emits `×1` as well for uniform row height and balance.
 */
export function resolveReturnScopedUnitChips(
  returnId: string,
  orderItems: readonly ItemRecord[],
  locale?: Locale,
): UnitBreakdownChip[] {
  let count = 0;
  for (const item of orderItems) {
    if (item.return_id !== returnId) continue;
    if (item.decision === 'cancelled') continue;
    count += Math.max(1, Number(item.quantity) || 1);
  }
  if (count <= 0) return [];
  const label = getDict(locale).status.unitChip.return;
  return [
    {
      kind: 'return',
      label,
      count,
      text: `${label} ×${count}`,
      emphasis: 'accent',
    },
  ];
}

/** Resolves the pure-text `B5-4` quick action for a forward shipment (`Unshipped` / `In Transit`). */
export function resolveShipmentQuickAction(
  shipment: ShipmentRecord,
  orderTitle: string,
  locale?: Locale,
): InboxActionDescriptor | null {
  const next = getShipmentNextAction(shipment.status);
  if (!next) return null;
  const dict = getDict(locale);
  const label =
    next.labelKey === 'markShipped'
      ? dict.inbox.markShippedAction
      : dict.inbox.markDeliveredAction;
  return {
    label,
    tooltip: dict.transitions.shipment[next.labelKey],
    tone: 'blue',
    effect: {
      type: 'shipment_transition',
      shipment,
      targetStatus: next.nextStatus as 'shipped' | 'delivered',
      orderTitle,
    },
  };
}

/** Resolves the pure-text `B5-4` quick action for an active `ReturnRecord` (`Return Drop-off` / `Return Processing` / `Expiring Soon`). */
export function resolveReturnQuickAction(
  order: OrderRecord,
  ret: ReturnRecord,
  orderTitle: string,
  locale?: Locale,
): InboxActionDescriptor | null {
  const next = getReturnNextAction(ret);
  if (!next) return null;
  const dict = getDict(locale);

  let label: string;
  switch (next.labelKey) {
    case 'markRequested':
      label = dict.inbox.markRequestedAction;
      break;
    case 'markPacked':
      label = dict.inbox.markPackedAction;
      break;
    case 'markShipped':
      label = dict.inbox.markMailedAction;
      break;
    case 'markDelivered':
      label = dict.inbox.markDeliveredAction;
      break;
    case 'markCompleted':
      label = dict.inbox.markProcessedAction;
      break;
    case 'markInStoreCompleted':
      label = dict.inbox.markInStoreDoneAction;
      break;
    case 'markRefunded':
      label = dict.inbox.markRefundedAction;
      break;
  }

  const tone = getReturnActionTone(ret.status);
  const tooltip = dict.transitions.ret[next.labelKey];

  if (next.dialog === 'none') {
    return {
      label,
      tooltip,
      tone,
      effect: {
        type: 'return_direct_status',
        returnId: ret.return_id,
        nextStatus: next.nextStatus,
        recordDate: next.recordDate,
      },
    };
  }

  if (next.dialog === 'refunded') {
    return {
      label,
      tooltip,
      tone,
      effect: {
        type: 'refund_confirm_sheet',
        order,
        ret,
        orderTitle,
      },
    };
  }

  return {
    label,
    tooltip,
    tone,
    effect: {
      type: 'return_transition_sheet',
      ret,
      dialogKind: next.dialog,
      orderTitle,
    },
  };
}

/** Resolves the `B5-4` quick action for an `Expiring Soon` row, mirroring `deriveOrderSectionSteppers` priority. */
export function resolveExpiringSoonQuickAction(
  entry: InboxExpiringSoonEntry,
  orderItems: readonly ItemRecord[],
  orderReturns: readonly ReturnRecord[],
  returnById: ReadonlyMap<string, ReturnRecord>,
  orderTitle: string,
  locale?: Locale,
): InboxActionDescriptor | null {
  const dict = getDict(locale);

  if (entry.deliveredUndecidedItemIds.length > 0) {
    return {
      label: dict.inbox.keepAll,
      tooltip: dict.inbox.keepAll,
      tone: 'green',
      effect: {
        type: 'keep_all',
        itemIds: entry.deliveredUndecidedItemIds,
      },
    };
  }

  const activeDropoffs = orderReturns.filter(
    (r) => !isReturnSettled(r) && isDropoffReturnStatus(r.status),
  );
  const primaryMail = pickLeastProgressedReturn(
    activeDropoffs.filter((r) => r.return_method === 'mail'),
  );
  if (primaryMail) {
    return resolveReturnQuickAction(entry.order, primaryMail, orderTitle, locale);
  }

  if (entry.summary.unboundReturnUnits > 0) {
    const preselectedItemIds = orderItems
      .filter((i) => i.decision === 'return' && (!i.return_id || !returnById.has(i.return_id)))
      .map((i) => i.item_id);
    return {
      label: dict.inbox.createReturnAction,
      tooltip: dict.inbox.createReturnAction,
      tone: 'purple',
      effect: {
        type: 'create_return',
        order: entry.order,
        preselectedItemIds,
      },
    };
  }

  const primaryStore = pickLeastProgressedReturn(
    activeDropoffs.filter((r) => r.return_method === 'in_store'),
  );
  if (primaryStore) {
    return resolveReturnQuickAction(entry.order, primaryStore, orderTitle, locale);
  }

  return null;
}

/** Resolves the `B5-4` quick action for a `Keep or Return` row. */
export function resolveKeepOrReturnQuickAction(
  entry: InboxKeepOrReturnEntry,
  locale?: Locale,
): InboxActionDescriptor | null {
  if (entry.deliveredUndecidedItemIds.length === 0) return null;
  const dict = getDict(locale);
  return {
    label: dict.inbox.keepAll,
    tooltip: dict.inbox.keepAll,
    tone: 'green',
    effect: {
      type: 'keep_all',
      itemIds: entry.deliveredUndecidedItemIds,
    },
  };
}

/** Resolves the `B5-4` quick action for a `Return Drop-off` row (existing return or unbound return items). */
export function resolveReturnDropoffQuickAction(
  entry: InboxReturnDropoffEntry,
  orderItems: readonly ItemRecord[],
  returnById: ReadonlyMap<string, ReturnRecord>,
  orderTitle: string,
  locale?: Locale,
): InboxActionDescriptor | null {
  if (entry.kind === 'return') {
    return resolveReturnQuickAction(entry.order, entry.ret, orderTitle, locale);
  }
  const dict = getDict(locale);
  const preselectedItemIds = orderItems
    .filter((i) => i.decision === 'return' && (!i.return_id || !returnById.has(i.return_id)))
    .map((i) => i.item_id);
  return {
    label: dict.inbox.createReturnAction,
    tooltip: dict.inbox.createReturnAction,
    tone: 'purple',
    effect: {
      type: 'create_return',
      order: entry.order,
      preselectedItemIds,
    },
  };
}

/** Resolves the `B5-4` quick action for an `Unshipped` row (pending shipment or unassigned order items). */
export function resolveUnshippedQuickAction(
  entry: InboxUnshippedEntry,
  orderItems: readonly ItemRecord[],
  shipmentById: ReadonlyMap<string, ShipmentRecord>,
  returnById: ReadonlyMap<string, ReturnRecord>,
  orderTitle: string,
  locale?: Locale,
): InboxActionDescriptor | null {
  if (entry.kind === 'pending_shipment') {
    return resolveShipmentQuickAction(entry.shipment, orderTitle, locale);
  }
  const dict = getDict(locale);
  const preselectedItemIds = orderItems
    .filter(
      (i) =>
        i.decision === 'undecided' &&
        !(i.return_id && returnById.has(i.return_id)) &&
        !(i.shipment_id && shipmentById.has(i.shipment_id)),
    )
    .map((i) => i.item_id);
  return {
    label: dict.detail.addShipment,
    tooltip: dict.detail.addShipment,
    tone: 'blue',
    effect: {
      type: 'create_shipment',
      orderId: entry.order.order_id,
      preselectedItemIds,
    },
  };
}

/** Resolves the `B5-4` quick action for an `In Transit` parcel row. */
export function resolveInTransitQuickAction(
  entry: InboxInTransitEntry,
  orderTitle: string,
  locale?: Locale,
): InboxActionDescriptor | null {
  return resolveShipmentQuickAction(entry.shipment, orderTitle, locale);
}

/** Resolves the `B5-4` quick action for a `Return Processing` return row. */
export function resolveReturnProcessingQuickAction(
  entry: InboxReturnProcessingEntry,
  orderTitle: string,
  locale?: Locale,
): InboxActionDescriptor | null {
  return resolveReturnQuickAction(entry.order, entry.ret, orderTitle, locale);
}

/**
 * Computes the `LM` 375px mobile Row 2 left-column line count and matching `B5-4` button layout:
 * - `>= 2` left lines (e.g. stepper + chips/tracking, or 2 stacked steppers) -> `'mobile-2line'` (`w-[96px] self-stretch min-h-[45px]`)
 * - `0` or `1` left line (e.g. stepper only, chips only, or single-item unsplit `Keep or Return`) -> `'mobile-1line'` (`w-[96px] min-h-[40px]`)
 */
export function resolveMobileButtonLayout(
  stepperCount: number,
  hasMetaLine: boolean,
): { leftLineCount: number; buttonLayout: QuickActionButtonLayout } {
  const leftLineCount = stepperCount + (hasMetaLine ? 1 : 0);
  return {
    leftLineCount,
    buttonLayout: leftLineCount >= 2 ? 'mobile-2line' : 'mobile-1line',
  };
}

export interface InboxActionHandlers {
  setItemsDecision: (itemIds: string[], decision: 'keep') => void;
  updateReturnStatus: (
    returnId: string,
    nextStatus: ReturnStatus,
    options: { recordDate: boolean },
  ) => void;
  openCreateReturn: (payload: { order: OrderRecord; preselectedItemIds: string[] }) => void;
  openCreateShipment: (payload: { orderId: string; preselectedItemIds: string[] }) => void;
  openShipmentTransition: (payload: {
    shipment: ShipmentRecord;
    targetStatus: 'shipped' | 'delivered';
    orderTitle: string;
  }) => void;
  openReturnTransition: (payload: {
    ret: ReturnRecord;
    dialogKind: Exclude<ReturnTransitionDialogKind, 'none' | 'refunded'>;
    orderTitle: string;
  }) => void;
  openConfirmRefund: (payload: {
    order: OrderRecord;
    ret: ReturnRecord;
    orderTitle: string;
  }) => void;
}

/**
 * Dispatches an `InboxActionEffect` to the appropriate store mutation or transition/creation modal.
 * Strictly no-ops when `!canEdit` (read-only workspace) or `isBusy`.
 */
export function dispatchInboxActionEffect(
  effect: InboxActionEffect,
  handlers: InboxActionHandlers,
  options: { canEdit: boolean; isBusy: boolean },
): boolean {
  if (!options.canEdit || options.isBusy) return false;
  switch (effect.type) {
    case 'keep_all':
      handlers.setItemsDecision(effect.itemIds, 'keep');
      return true;
    case 'create_return':
      handlers.openCreateReturn({
        order: effect.order,
        preselectedItemIds: effect.preselectedItemIds,
      });
      return true;
    case 'create_shipment':
      handlers.openCreateShipment({
        orderId: effect.orderId,
        preselectedItemIds: effect.preselectedItemIds,
      });
      return true;
    case 'shipment_transition':
      handlers.openShipmentTransition({
        shipment: effect.shipment,
        targetStatus: effect.targetStatus,
        orderTitle: effect.orderTitle,
      });
      return true;
    case 'return_direct_status':
      handlers.updateReturnStatus(effect.returnId, effect.nextStatus, {
        recordDate: effect.recordDate,
      });
      return true;
    case 'return_transition_sheet':
      handlers.openReturnTransition({
        ret: effect.ret,
        dialogKind: effect.dialogKind,
        orderTitle: effect.orderTitle,
      });
      return true;
    case 'refund_confirm_sheet':
      handlers.openConfirmRefund({
        order: effect.order,
        ret: effect.ret,
        orderTitle: effect.orderTitle,
      });
      return true;
  }
}

interface InboxTaskRowProps {
  testId: string;
  section: InboxSectionKey;
  title: string;
  steppers: readonly MicroStepperDescriptor[];
  unitBreakdown: readonly UnitBreakdownChip[];
  tracking?: InboxRowTracking | null;
  countdown?: S5aCountdownDisplay | null;
  action?: InboxActionDescriptor | null;
  canEdit: boolean;
  disabled: boolean;
  onActivate: () => void;
  onAction: (effect: InboxActionEffect) => void;
}

/**
 * Strictly decoupled Desktop (`hidden md:flex`) + 375px Mobile `LM` (`md:hidden`) Inbox row:
 * - Outer container is `<InteractiveRow>` (`<div role="button" tabIndex={0}>`), guaranteeing ZERO nested `<button>`.
 * - ZERO dollar amounts on both desktop and mobile order/return rows.
 * - Tracking pill rendered ONLY when `tracking` is provided (`In Transit` & `Return Processing` mail returns only).
 */
function InboxTaskRow({
  testId,
  section,
  title,
  steppers,
  unitBreakdown,
  tracking = null,
  countdown = null,
  action = null,
  canEdit,
  disabled,
  onActivate,
  onAction,
}: InboxTaskRowProps) {
  const hasSteppers = steppers.length > 0;
  const visibleChips = unitBreakdown.filter((chip) => chip.count > 0);
  const hasMeta = visibleChips.length > 0 || Boolean(tracking);
  const hasVisibleCountdown = Boolean(countdown && countdown.visible && countdown.tier && countdown.label);
  const showAction = canEdit && Boolean(action);

  const { leftLineCount, buttonLayout: mobileButtonLayout } = resolveMobileButtonLayout(
    steppers.length,
    hasMeta,
  );
  const showMobileRow2 = leftLineCount > 0 || showAction;

  return (
    <InteractiveRow
      onActivate={onActivate}
      ariaLabel={title}
      data-testid={testId}
      className="px-3.5 py-3 text-left transition-colors hover:bg-black/[0.02] active:bg-black/[0.035] md:px-4 md:py-3.5"
    >
      {/* =================================================================== */}
      {/* Desktop Layout (`hidden md:flex`) — Aligned 196px LD1+S1 Column     */}
      {/* =================================================================== */}
      <div
        data-inbox-row-desktop="true"
        data-inbox-section={section}
        className="hidden items-center gap-3 md:flex"
      >
        {/* Left Main Info: Row 1 Order Title + Row 2 C1 Chips &/or U4b Tracking */}
        <div className={`min-w-0 flex-1 ${hasMeta ? 'space-y-1.5' : ''}`}>
          <OrderTitleText
            title={title}
            className="block truncate text-[14.5px] leading-snug tracking-tight text-[#1C1C1E]"
          />
          {hasMeta && (
            <div data-inbox-meta="desktop" className="flex min-w-0 flex-wrap items-center gap-1.5">
              <UnitChipsC1 chips={visibleChips} />
              {tracking && (
                <TrackingLinkWithCopy
                  carrier={tracking.carrier}
                  trackingNumber={tracking.trackingNumber}
                  trackingUrl={tracking.trackingUrl}
                  compact
                  truncate
                />
              )}
            </div>
          )}
        </div>

        {/* Fixed 196px Status Column (`LD1 + S1` vertical alignment; empty 0-step slot for Keep or Return) */}
        <div
          data-inbox-status-col="true"
          data-inbox-section={section}
          data-status-empty={hasSteppers ? 'false' : 'true'}
          className="flex w-[196px] shrink-0 items-center justify-end"
        >
          {hasSteppers && <MicroStepperStackLD1 steppers={steppers} size="desktop" />}
        </div>

        {/* Right Cluster: Fixed-width S5a Countdown Slot + Fixed-width B5-4 Inline Button Slot + U2b Chevron */}
        <div data-inbox-right-cluster="desktop" className="flex shrink-0 items-center gap-2.5">
          <div
            data-inbox-countdown-slot="desktop"
            className="flex w-[90px] shrink-0 items-center justify-end"
          >
            {hasVisibleCountdown && countdown && <ReturnCountdownS5a countdown={countdown} />}
          </div>

          {canEdit && (
            <div
              data-inbox-action-slot="desktop"
              className="flex w-[104px] shrink-0 items-center justify-end"
            >
              {action && (
                <QuickActionButtonB54
                  label={action.label}
                  tone={action.tone}
                  title={action.tooltip}
                  layout="inline"
                  disabled={disabled}
                  onClick={() => onAction(action.effect)}
                />
              )}
            </div>
          )}

          <div className="flex w-[16px] shrink-0 items-center justify-end">
            <RowChevronU2b size="md" />
          </div>
        </div>
      </div>

      {/* =================================================================== */}
      {/* 375px Mobile Layout (`md:hidden`, Locked `LM` Spec)                 */}
      {/* =================================================================== */}
      <div
        data-inbox-row-mobile="true"
        data-inbox-section={section}
        className="block md:hidden"
      >
        {/* LM Row 1: Left `OrderTitleText + RowChevronU2b` hugging title; Right exclusively S5a countdown */}
        <div data-lm-row="1" className="flex items-center justify-between gap-2">
          <div data-lm-title-group="true" className="flex min-w-0 flex-1 items-center gap-0.5">
            <OrderTitleText
              title={title}
              className="min-w-0 truncate text-[14px] leading-snug tracking-tight text-[#1C1C1E]"
            />
            <RowChevronU2b size="sm" />
          </div>
          {hasVisibleCountdown && countdown && (
            <div
              data-lm-countdown-slot="true"
              className="flex shrink-0 items-center justify-end"
            >
              <ReturnCountdownS5a countdown={countdown} />
            </div>
          )}
        </div>

        {/* LM Row 2: Left stacked (Stepper line 1 + Chips/Tracking line 2); Right fixed 96px B5-4 button */}
        {showMobileRow2 && (
          <div
            data-lm-row="2"
            data-lm-left-lines={leftLineCount}
            className="mt-2 flex items-stretch justify-between gap-2"
          >
            <div className="flex min-w-0 flex-1 flex-col justify-center gap-1.5">
              {hasSteppers && <MicroStepperStackLD1 steppers={steppers} size="mobile" />}
              {hasMeta && (
                <div
                  data-inbox-meta="mobile"
                  className="flex min-w-0 flex-wrap items-center gap-1.5"
                >
                  <UnitChipsC1 chips={visibleChips} />
                  {tracking && (
                    <TrackingLinkWithCopy
                      carrier={tracking.carrier}
                      trackingNumber={tracking.trackingNumber}
                      trackingUrl={tracking.trackingUrl}
                      compact
                      truncate
                    />
                  )}
                </div>
              )}
            </div>

            {showAction && action && (
              <QuickActionButtonB54
                label={action.label}
                tone={action.tone}
                title={action.tooltip}
                layout={mobileButtonLayout}
                disabled={disabled}
                onClick={() => onAction(action.effect)}
              />
            )}
          </div>
        )}
      </div>
    </InteractiveRow>
  );
}

export function InboxView({
  initialCollapsedSections,
  initialInTransitExpanded,
  nowMs,
}: InboxViewProps) {
  const { locale, dict, fmt } = useI18n();
  const {
    activeWorkspace,
    snapshot,
    busyMessage,
    openOrderDetail,
    openShipmentDetail,
    openReturnDetail,
    setNewOrderSheetOpen,
    updateReturnStatus,
    setItemsDecision,
  } = useAppStore();

  const workspaceId = activeWorkspace?.id ?? '';
  const savedSession = workspaceId ? inboxViewSessionByWorkspace.get(workspaceId) : undefined;

  const [collapsedSections, setCollapsedSections] = useState<
    Partial<Record<InboxSectionKey, boolean>>
  >(() => initialCollapsedSections ?? savedSession?.collapsedSections ?? {});
  const [inTransitExpanded, setInTransitExpanded] = useState<boolean>(
    () => initialInTransitExpanded ?? savedSession?.inTransitExpanded ?? false,
  );

  const [shipmentTransition, setShipmentTransition] = useState<{
    shipment: ShipmentRecord;
    targetStatus: 'shipped' | 'delivered';
    orderTitle: string;
  } | null>(null);

  const [returnTransition, setReturnTransition] = useState<{
    ret: ReturnRecord;
    dialogKind: Exclude<ReturnTransitionDialogKind, 'none' | 'refunded'>;
    orderTitle: string;
  } | null>(null);

  const [confirmRefund, setConfirmRefund] = useState<{
    order: OrderRecord;
    ret: ReturnRecord;
    orderTitle: string;
  } | null>(null);

  const [createShipmentOrder, setCreateShipmentOrder] = useState<{
    orderId: string;
    preselectedItemIds: string[];
  } | null>(null);

  const [createReturnOrder, setCreateReturnOrder] = useState<{
    order: OrderRecord;
    preselectedItemIds: string[];
  } | null>(null);

  // When switching workspaces while InboxView remains mounted, load the new workspace's session state
  const prevWorkspaceIdRef = useRef(workspaceId);
  useEffect(() => {
    if (prevWorkspaceIdRef.current === workspaceId) return;
    prevWorkspaceIdRef.current = workspaceId;
    const next = workspaceId ? inboxViewSessionByWorkspace.get(workspaceId) : undefined;
    setCollapsedSections(next?.collapsedSections ?? {});
    setInTransitExpanded(next?.inTransitExpanded ?? false);
    setShipmentTransition(null);
    setReturnTransition(null);
    setConfirmRefund(null);
    setCreateShipmentOrder(null);
    setCreateReturnOrder(null);
  }, [workspaceId]);

  const entityMap = useMemo(
    () => buildEntityMap(snapshot?.entities ?? []),
    [snapshot?.entities],
  );

  const inbox = useMemo(() => {
    if (!snapshot) return null;
    return buildActionInbox(
      snapshot.orders,
      snapshot.items,
      snapshot.shipments,
      snapshot.returns,
      nowMs ?? Date.now(),
      locale,
      snapshot.entities,
    );
  }, [snapshot, locale, nowMs]);

  const lookups = useMemo(() => {
    const itemsByOrder = new Map<string, ItemRecord[]>();
    const shipmentsByOrder = new Map<string, ShipmentRecord[]>();
    const returnsByOrder = new Map<string, ReturnRecord[]>();
    const shipmentById = new Map<string, ShipmentRecord>();
    const returnById = new Map<string, ReturnRecord>();
    const orderById = new Map<string, OrderRecord>();

    for (const order of snapshot?.orders ?? []) {
      orderById.set(order.order_id, order);
    }
    for (const item of snapshot?.items ?? []) {
      const list = itemsByOrder.get(item.order_id);
      if (list) list.push(item);
      else itemsByOrder.set(item.order_id, [item]);
    }
    for (const shipment of snapshot?.shipments ?? []) {
      shipmentById.set(shipment.shipment_id, shipment);
      const list = shipmentsByOrder.get(shipment.order_id);
      if (list) list.push(shipment);
      else shipmentsByOrder.set(shipment.order_id, [shipment]);
    }
    for (const ret of snapshot?.returns ?? []) {
      returnById.set(ret.return_id, ret);
      const list = returnsByOrder.get(ret.order_id);
      if (list) list.push(ret);
      else returnsByOrder.set(ret.order_id, [ret]);
    }

    return {
      orderById,
      itemsByOrder,
      shipmentsByOrder,
      returnsByOrder,
      shipmentById,
      returnById,
    };
  }, [snapshot?.orders, snapshot?.items, snapshot?.shipments, snapshot?.returns]);

  if (!activeWorkspace || !snapshot || !inbox) return null;

  const canEdit = activeWorkspace.canEdit;
  const isBusy = Boolean(busyMessage);

  const toggleSection = (key: InboxSectionKey) => {
    const next = toggleInboxSectionCollapsed(workspaceId, collapsedSections, key);
    setCollapsedSections(next);
  };

  const toggleInTransitExpanded = () => {
    const next = toggleInboxInTransitExpanded(workspaceId, inTransitExpanded);
    setInTransitExpanded(next);
  };

  const getOrderTitle = (order: OrderRecord) => {
    const merchantGroup = resolveOrderMerchant(order, entityMap, dict.app.unknownMerchant);
    return buildCanonicalOrderTitle(
      order,
      lookups.itemsByOrder.get(order.order_id) ?? [],
      merchantGroup,
    );
  };

  const executeActionEffect = (effect: InboxActionEffect) => {
    dispatchInboxActionEffect(
      effect,
      {
        setItemsDecision: (itemIds, decision) => {
          void setItemsDecision(itemIds, decision);
        },
        updateReturnStatus: (returnId, nextStatus, options) => {
          void updateReturnStatus(returnId, nextStatus, options);
        },
        openCreateReturn: setCreateReturnOrder,
        openCreateShipment: setCreateShipmentOrder,
        openShipmentTransition: setShipmentTransition,
        openReturnTransition: setReturnTransition,
        openConfirmRefund: setConfirmRefund,
      },
      { canEdit, isBusy },
    );
  };

  const foldedInTransit = foldInboxInTransit(
    inbox.sections.in_transit,
    inTransitExpanded,
    IN_TRANSIT_FOLD_LIMIT,
  );

  const sectionCounts: Record<InboxSectionKey, number> = {
    expiring_soon: inbox.sections.expiring_soon.length,
    keep_or_return: inbox.sections.keep_or_return.length,
    return_dropoff: inbox.sections.return_dropoff.length,
    unshipped: inbox.sections.unshipped.length,
    in_transit: inbox.sections.in_transit.length,
    return_processing: inbox.returnProcessingEntries.length,
  };

  const renderSectionBody = (sectionKey: InboxSectionKey, controlsId: string) => {
    switch (sectionKey) {
      case 'expiring_soon':
        return (
          <div id={controlsId} className="ios-card divide-y divide-black/[0.06] overflow-hidden">
            {inbox.sections.expiring_soon.map((entry) => {
              const title = getOrderTitle(entry.order);
              const orderItems = lookups.itemsByOrder.get(entry.order.order_id) ?? [];
              const orderReturns = lookups.returnsByOrder.get(entry.order.order_id) ?? [];
              const action = resolveExpiringSoonQuickAction(
                entry,
                orderItems,
                orderReturns,
                lookups.returnById,
                title,
                locale,
              );
              return (
                <InboxTaskRow
                  key={entry.order.order_id}
                  testId={`inbox-row-expiring_soon-${entry.order.order_id}`}
                  section="expiring_soon"
                  title={title}
                  steppers={entry.steppers}
                  unitBreakdown={entry.unitBreakdown}
                  tracking={null}
                  countdown={entry.countdown}
                  action={action}
                  canEdit={canEdit}
                  disabled={isBusy}
                  onActivate={() => openOrderDetail(entry.order.order_id)}
                  onAction={executeActionEffect}
                />
              );
            })}
          </div>
        );

      case 'keep_or_return':
        return (
          <div id={controlsId} className="ios-card divide-y divide-black/[0.06] overflow-hidden">
            {inbox.sections.keep_or_return.map((entry) => {
              const title = getOrderTitle(entry.order);
              const action = resolveKeepOrReturnQuickAction(entry, locale);
              return (
                <InboxTaskRow
                  key={entry.order.order_id}
                  testId={`inbox-row-keep_or_return-${entry.order.order_id}`}
                  section="keep_or_return"
                  title={title}
                  steppers={[]}
                  unitBreakdown={entry.unitBreakdown}
                  tracking={null}
                  countdown={entry.countdown}
                  action={action}
                  canEdit={canEdit}
                  disabled={isBusy}
                  onActivate={() => openOrderDetail(entry.order.order_id)}
                  onAction={executeActionEffect}
                />
              );
            })}
          </div>
        );

      case 'return_dropoff':
        return (
          <div id={controlsId} className="ios-card divide-y divide-black/[0.06] overflow-hidden">
            {inbox.sections.return_dropoff.map((entry) => {
              const title = getOrderTitle(entry.order);
              const orderItems = lookups.itemsByOrder.get(entry.order.order_id) ?? [];
              const rowUnitBreakdown =
                entry.kind === 'return'
                  ? resolveReturnScopedUnitChips(entry.ret.return_id, orderItems, locale)
                  : entry.unitBreakdown;
              const action = resolveReturnDropoffQuickAction(
                entry,
                orderItems,
                lookups.returnById,
                title,
                locale,
              );
              return (
                <InboxTaskRow
                  key={entry.id}
                  testId={`inbox-row-return_dropoff-${entry.id}`}
                  section="return_dropoff"
                  title={title}
                  steppers={[entry.stepper]}
                  unitBreakdown={rowUnitBreakdown}
                  tracking={null}
                  countdown={entry.countdown}
                  action={action}
                  canEdit={canEdit}
                  disabled={isBusy}
                  onActivate={() =>
                    entry.kind === 'return'
                      ? openReturnDetail(entry.ret.return_id)
                      : openOrderDetail(entry.order.order_id)
                  }
                  onAction={executeActionEffect}
                />
              );
            })}
          </div>
        );

      case 'unshipped':
        return (
          <div id={controlsId} className="ios-card divide-y divide-black/[0.06] overflow-hidden">
            {inbox.sections.unshipped.map((entry) => {
              const title = getOrderTitle(entry.order);
              const orderItems = lookups.itemsByOrder.get(entry.order.order_id) ?? [];
              const rowUnitBreakdown =
                entry.kind === 'pending_shipment'
                  ? resolveParcelScopedUnitChips(
                      entry.shipment.shipment_id,
                      'unshipped',
                      orderItems,
                      lookups.returnById,
                      locale,
                    )
                  : entry.unitBreakdown;
              const action = resolveUnshippedQuickAction(
                entry,
                orderItems,
                lookups.shipmentById,
                lookups.returnById,
                title,
                locale,
              );
              return (
                <InboxTaskRow
                  key={entry.id}
                  testId={`inbox-row-unshipped-${entry.id}`}
                  section="unshipped"
                  title={title}
                  steppers={[entry.stepper]}
                  unitBreakdown={rowUnitBreakdown}
                  tracking={null}
                  countdown={null}
                  action={action}
                  canEdit={canEdit}
                  disabled={isBusy}
                  onActivate={() =>
                    entry.kind === 'pending_shipment'
                      ? openShipmentDetail(entry.shipment.shipment_id)
                      : openOrderDetail(entry.order.order_id)
                  }
                  onAction={executeActionEffect}
                />
              );
            })}
          </div>
        );

      case 'in_transit':
        return (
          <div id={controlsId} className="ios-card overflow-hidden">
            <div className="divide-y divide-black/[0.06]">
              {foldedInTransit.visible.map((entry) => {
                const title = getOrderTitle(entry.order);
                const orderItems = lookups.itemsByOrder.get(entry.order.order_id) ?? [];
                const rowUnitBreakdown = resolveParcelScopedUnitChips(
                  entry.shipment.shipment_id,
                  'in_transit',
                  orderItems,
                  lookups.returnById,
                  locale,
                );
                const tracking = resolveInboxRowTracking(
                  'in_transit',
                  { shipment: entry.shipment },
                  entityMap,
                );
                const action = resolveInTransitQuickAction(entry, title, locale);
                return (
                  <InboxTaskRow
                    key={entry.shipment.shipment_id}
                    testId={`inbox-row-in_transit-${entry.shipment.shipment_id}`}
                    section="in_transit"
                    title={title}
                    steppers={[entry.stepper]}
                    unitBreakdown={rowUnitBreakdown}
                    tracking={tracking}
                    countdown={null}
                    action={action}
                    canEdit={canEdit}
                    disabled={isBusy}
                    onActivate={() => openShipmentDetail(entry.shipment.shipment_id)}
                    onAction={executeActionEffect}
                  />
                );
              })}
            </div>

            {foldedInTransit.totalCount > IN_TRANSIT_FOLD_LIMIT && (
              <button
                type="button"
                data-inbox-intransit-fold-toggle="true"
                aria-expanded={inTransitExpanded}
                onClick={toggleInTransitExpanded}
                className="flex min-h-[40px] w-full items-center justify-center gap-1 border-t border-black/[0.06] bg-[#FAFAFC] px-4 py-2 text-[12.5px] font-semibold text-[#007AFF] transition-colors hover:bg-[#F2F2F7] active:bg-[#E5E5EA]/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#007AFF]/40 md:min-h-[36px]"
              >
                <span>
                  {inTransitExpanded
                    ? dict.inbox.showLessInTransit
                    : fmt(dict.inbox.showAllInTransit, { count: foldedInTransit.totalCount })}
                </span>
                {inTransitExpanded ? (
                  <ChevronUp className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} aria-hidden="true" />
                ) : (
                  <ChevronDown
                    className="h-3.5 w-3.5 shrink-0"
                    strokeWidth={2.2}
                    aria-hidden="true"
                  />
                )}
              </button>
            )}
          </div>
        );

      case 'return_processing':
        return (
          <div id={controlsId} className="space-y-3">
            {inbox.sections.return_processing.map((group) => {
              const groupAgg = summarizePendingRefunds(
                group.entries.map((e) => e.ret),
                locale,
              );
              return (
                <div
                  key={group.groupKey}
                  data-inbox-card-group={group.groupKey}
                  data-inbox-card-entity-id={group.entityId || undefined}
                  className="ios-card overflow-hidden"
                >
                  <div
                    data-inbox-card-group-header="true"
                    className="flex items-center justify-between gap-2 border-b border-black/[0.06] bg-[#FAFAFC] px-3.5 py-2 md:px-4"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <CreditCard
                        className="h-3.5 w-3.5 shrink-0 text-[#4338CA]"
                        strokeWidth={1.9}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 truncate text-[12px] font-semibold text-[#3A3A3C]">
                        {group.cardName}
                      </span>
                      <span
                        data-card-group-count="true"
                        className="inline-flex h-[18px] min-w-[20px] shrink-0 items-center justify-center rounded-full bg-[#E0E7FF] px-1.5 text-[11px] font-semibold tabular-nums leading-none text-[#4338CA]"
                      >
                        {group.entries.length}
                      </span>
                    </div>
                    {groupAgg.knownCount > 0 && (
                      <span
                        data-card-group-refund-total="true"
                        className="hidden shrink-0 text-[12px] font-semibold tabular-nums text-[#4338CA] md:inline"
                      >
                        {groupAgg.displayTotal}
                      </span>
                    )}
                  </div>

                  <div className="divide-y divide-black/[0.06]">
                    {group.entries.map((entry) => {
                      const title = getOrderTitle(entry.order);
                      const orderItems = lookups.itemsByOrder.get(entry.order.order_id) ?? [];
                      const rowUnitBreakdown = resolveReturnScopedUnitChips(
                        entry.ret.return_id,
                        orderItems,
                        locale,
                      );
                      const tracking = resolveInboxRowTracking(
                        'return_processing',
                        { ret: entry.ret },
                        entityMap,
                      );
                      const action = resolveReturnProcessingQuickAction(entry, title, locale);
                      return (
                        <InboxTaskRow
                          key={entry.ret.return_id}
                          testId={`inbox-row-return_processing-${entry.ret.return_id}`}
                          section="return_processing"
                          title={title}
                          steppers={[entry.stepper]}
                          unitBreakdown={rowUnitBreakdown}
                          tracking={tracking}
                          countdown={null}
                          action={action}
                          canEdit={canEdit}
                          disabled={isBusy}
                          onActivate={() => openReturnDetail(entry.ret.return_id)}
                          onAction={executeActionEffect}
                        />
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        );
    }
  };

  const activeReturnFormOrder = createReturnOrder
    ? lookups.orderById.get(createReturnOrder.order.order_id) ?? createReturnOrder.order
    : null;

  return (
    <div data-inbox-view="true" className="space-y-5">
      {/* Desktop Top Bar: Title ONLY (no redundant count subtitle) + normal-sized + New Order */}
      <div
        data-inbox-topbar="true"
        className="hidden lg:flex lg:items-center lg:justify-between"
      >
        <h1 className="text-[28px] font-bold tracking-tight text-[#1C1C1E]">{dict.nav.inbox}</h1>
        {canEdit && (
          <button
            type="button"
            onClick={() => setNewOrderSheetOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#007AFF] px-4 py-2 text-[14px] font-semibold text-white shadow-sm hover:bg-[#0066D6]"
          >
            <Plus className="h-4 w-4 stroke-[2.5]" aria-hidden="true" />
            {dict.nav.newOrder}
          </button>
        )}
      </div>

      {/* Exact 6 Action-Priority Sections (`C3` order via `SectionHeaderA3`, empty 0 skeletons remain visible) */}
      <div className="space-y-5">
        {INBOX_SECTION_ORDER.map((sectionKey) => {
          const count = sectionCounts[sectionKey];
          const collapsed = Boolean(collapsedSections[sectionKey]);
          const controlsId = `inbox-section-${sectionKey}`;

          return (
            <section
              key={sectionKey}
              data-inbox-section-block={sectionKey}
              className="space-y-2"
            >
              <SectionHeaderA3
                title={dict.inbox.sections[sectionKey]}
                count={count}
                tone={sectionKey}
                collapsible
                collapsed={collapsed}
                controlsId={controlsId}
                onToggleCollapse={() => toggleSection(sectionKey)}
              />

              {count > 0 && !collapsed && renderSectionBody(sectionKey, controlsId)}
            </section>
          );
        })}
      </div>

      {/* Transition & Creation Sheets */}
      <ShipmentTransitionSheet
        open={Boolean(shipmentTransition)}
        onClose={() => setShipmentTransition(null)}
        shipment={shipmentTransition?.shipment ?? null}
        targetStatus={shipmentTransition?.targetStatus ?? null}
        orderTitle={shipmentTransition?.orderTitle}
      />

      <ReturnTransitionSheet
        open={Boolean(returnTransition)}
        onClose={() => setReturnTransition(null)}
        ret={returnTransition?.ret ?? null}
        dialogKind={returnTransition?.dialogKind ?? null}
        orderTitle={returnTransition?.orderTitle}
      />

      <RefundConfirmSheet
        open={Boolean(confirmRefund)}
        onClose={() => setConfirmRefund(null)}
        order={confirmRefund?.order ?? null}
        ret={confirmRefund?.ret ?? null}
        orderTitle={confirmRefund?.orderTitle}
      />

      {createShipmentOrder && (
        <ShipmentFormSheet
          open={Boolean(createShipmentOrder)}
          onClose={() => setCreateShipmentOrder(null)}
          orderId={createShipmentOrder.orderId}
          orderItems={lookups.itemsByOrder.get(createShipmentOrder.orderId) ?? []}
          existingShipmentsCount={
            (lookups.shipmentsByOrder.get(createShipmentOrder.orderId) ?? []).length
          }
          preselectedItemIds={createShipmentOrder.preselectedItemIds}
        />
      )}

      {createReturnOrder && activeReturnFormOrder && (
        <ReturnFormSheet
          open={Boolean(createReturnOrder)}
          onClose={() => setCreateReturnOrder(null)}
          order={activeReturnFormOrder}
          orderItems={lookups.itemsByOrder.get(activeReturnFormOrder.order_id) ?? []}
          preselectedItemIds={createReturnOrder.preselectedItemIds}
        />
      )}
    </div>
  );
}
