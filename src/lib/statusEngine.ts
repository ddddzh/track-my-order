import type {
  DerivedOrderSummary,
  EntityRecord,
  ItemRecord,
  OrderRecord,
  ReturnMethod,
  ReturnRecord,
  ReturnStatus,
  ShipmentRecord,
  ShipmentStatus,
} from '../types/domain';
import { fmt, getDict, type Locale } from '../i18n';
import {
  buildEntityMap,
  resolveOrderMerchant,
  resolveOrderPaymentCard,
  type ResolvedEntityGroup,
} from './google/schema';
import {
  computeReturnWindow,
  diffDaysFromToday,
  evaluateS5aCountdown,
  isValidIsoDate,
  needsReturnAction,
  type ReturnWindowInfo,
  type S5aCountdownDisplay,
} from './returnWindow';
import type { StepperPaletteKey, UnitBreakdownKind } from './stageStyles';

export { needsReturnAction };

export function getShipmentStatusLabel(status: ShipmentStatus, locale?: Locale): string {
  return getDict(locale).status.shipment[status];
}

export function getReturnStatusLabel(status: ReturnStatus, locale?: Locale): string {
  return getDict(locale).status.returnStatus[status];
}

export const MAIL_RETURN_STEPS: ReturnStatus[] = [
  'pending',
  'requested',
  'packed',
  'shipped',
  'delivered',
  'return_completed',
  'refunded',
];

export const IN_STORE_RETURN_STEPS: ReturnStatus[] = [
  'pending',
  'return_completed',
  'refunded',
];

export function getReturnSteps(method: ReturnMethod): ReturnStatus[] {
  return method === 'in_store' ? IN_STORE_RETURN_STEPS : MAIL_RETURN_STEPS;
}

export function isReturnSettled(ret: Pick<ReturnRecord, 'status'>): boolean {
  return ret.status === 'refunded';
}

export function isDropoffReturnStatus(status: ReturnStatus): boolean {
  return status === 'pending' || status === 'requested' || status === 'packed';
}

export function isProcessingReturnStatus(status: ReturnStatus): boolean {
  return status === 'shipped' || status === 'delivered' || status === 'return_completed';
}

export interface ExtendedOrderSummary extends DerivedOrderSummary {
  /** Delivered items still awaiting keep/return decision */
  deliveredUndecidedUnits: number;
  /** Items marked return without a bound ReturnRecord */
  unboundReturnUnits: number;
  /** Active returns awaiting drop-off / mail-out (pending | requested | packed) */
  dropoffReturnCount: number;
  /** Active returns in transit, delivered to warehouse, or awaiting refund (shipped | delivered | return_completed) */
  awaitingRefundReturnCount: number;
  /** Alias for shippedUnits (active undecided items in transit) */
  inTransitUnits: number;
  /** Alias for keepUnits (active items marked keep) */
  keptUnits: number;
  /** Items bound to a settled (refunded) return */
  refundedUnits: number;
  /** Items in an active return (unbound + unrefunded return records) */
  activeReturnUnits: number;
  /** Cancelled item units */
  cancelledUnits: number;
}

export function deriveOrderSummary(
  order: OrderRecord,
  orderItems: ItemRecord[],
  orderShipments: ShipmentRecord[],
  orderReturns: ReturnRecord[],
  locale?: Locale,
): ExtendedOrderSummary {
  const dict = getDict(locale);
  const stOrder = dict.status.order;
  const stDetail = dict.status.orderDetail;

  const shipmentById = new Map<string, ShipmentRecord>();
  for (const s of orderShipments) {
    shipmentById.set(s.shipment_id, s);
  }

  const returnById = new Map<string, ReturnRecord>();
  for (const r of orderReturns) {
    returnById.set(r.return_id, r);
  }

  let totalUnits = 0;
  let activeUnits = 0;
  let cancelledUnits = 0;
  let unshippedUnits = 0;
  let shippedUnits = 0;
  let deliveredUnits = 0;
  let undecidedUnits = 0;
  let deliveredUndecidedUnits = 0;
  let keepUnits = 0;
  let returnUnits = 0;
  let unboundReturnUnits = 0;
  let activeReturnUnits = 0;
  let refundedUnits = 0;

  for (const item of orderItems) {
    const qty = Math.max(1, Number(item.quantity) || 1);
    totalUnits += qty;

    if (item.decision === 'cancelled') {
      cancelledUnits += qty;
      continue;
    }

    activeUnits += qty;

    const shipment = item.shipment_id ? shipmentById.get(item.shipment_id) : undefined;
    const boundReturn = item.return_id ? returnById.get(item.return_id) : undefined;
    const isReturnItem = item.decision === 'return' || Boolean(boundReturn);
    const isKeepItem = !isReturnItem && item.decision === 'keep';
    const isEffectivelyDelivered =
      shipment?.status === 'delivered' || isKeepItem || isReturnItem;

    // Decided items (keep/return) or items bound in ReturnItems are ALWAYS treated as delivered
    // so orders are never stuck in ordered/unshipped.
    if (isEffectivelyDelivered) {
      deliveredUnits += qty;
    } else if (shipment?.status === 'shipped') {
      shippedUnits += qty;
    } else {
      unshippedUnits += qty;
    }

    if (isReturnItem) {
      returnUnits += qty;
      if (!boundReturn) {
        unboundReturnUnits += qty;
        activeReturnUnits += qty;
      } else if (isReturnSettled(boundReturn)) {
        refundedUnits += qty;
      } else {
        activeReturnUnits += qty;
      }
    } else if (isKeepItem) {
      keepUnits += qty;
    } else {
      undecidedUnits += qty;
      if (shipment?.status === 'delivered') {
        deliveredUndecidedUnits += qty;
      }
    }
  }

  const shipmentCount = orderShipments.length;
  const deliveredShipmentCount = orderShipments.filter((s) => s.status === 'delivered').length;
  const returnCount = orderReturns.length;
  const unrefundedReturns = orderReturns.filter((r) => !isReturnSettled(r));
  const unrefundedReturnCount = unrefundedReturns.length;
  const dropoffReturnCount = unrefundedReturns.filter((r) =>
    isDropoffReturnStatus(r.status),
  ).length;
  const awaitingRefundReturnCount = unrefundedReturns.filter((r) =>
    isProcessingReturnStatus(r.status),
  ).length;

  const baseCounts = {
    totalUnits,
    activeUnits,
    cancelledUnits,
    unshippedUnits,
    shippedUnits,
    inTransitUnits: shippedUnits,
    deliveredUnits,
    undecidedUnits,
    deliveredUndecidedUnits,
    keepUnits,
    keptUnits: keepUnits,
    returnUnits,
    unboundReturnUnits,
    activeReturnUnits,
    refundedUnits,
    shipmentCount,
    deliveredShipmentCount,
    returnCount,
    unrefundedReturnCount,
    dropoffReturnCount,
    awaitingRefundReturnCount,
  };

  if (order.status_override === 'cancelled') {
    return {
      ...baseCounts,
      code: 'cancelled',
      label: stOrder.cancelled,
      detail: stDetail.manualCancelled,
      isSettled: true,
    };
  }
  if (order.status_override === 'archived') {
    return {
      ...baseCounts,
      code: 'archived',
      label: stOrder.archived,
      detail: stDetail.manualArchived,
      isSettled: true,
    };
  }

  if (activeUnits === 0) {
    if (totalUnits > 0) {
      return {
        ...baseCounts,
        code: 'cancelled',
        label: stOrder.cancelled,
        detail: stDetail.allCancelled,
        isSettled: true,
      };
    }
    return {
      ...baseCounts,
      code: 'ordered',
      label: stOrder.ordered,
      detail: stDetail.noItems,
      isSettled: false,
    };
  }

  if (shippedUnits === 0 && deliveredUnits === 0) {
    return {
      ...baseCounts,
      code: 'ordered',
      label: stOrder.ordered,
      detail: fmt(stDetail.awaitingShip, { units: activeUnits }),
      isSettled: false,
    };
  }

  if (unshippedUnits > 0 || shippedUnits > 0) {
    if (deliveredUnits > 0) {
      const parts: string[] = [];
      if (shipmentCount > 0) {
        parts.push(
          fmt(stDetail.partialDelivered, {
            delivered: deliveredShipmentCount,
            total: shipmentCount,
          }),
        );
      }
      if (unshippedUnits > 0) {
        parts.push(fmt(stDetail.partialUnshippedSuffix, { units: unshippedUnits }));
      }
      return {
        ...baseCounts,
        code: 'partially_delivered',
        label: stOrder.partially_delivered,
        detail: parts.join(' · ') || fmt(stDetail.awaitingShip, { units: unshippedUnits }),
        isSettled: false,
      };
    }
    if (unshippedUnits > 0) {
      return {
        ...baseCounts,
        code: 'partially_shipped',
        label: stOrder.partially_shipped,
        detail: fmt(stDetail.partialShipped, {
          shipped: shippedUnits,
          active: activeUnits,
          unshipped: unshippedUnits,
        }),
        isSettled: false,
      };
    }
    return {
      ...baseCounts,
      code: 'in_transit',
      label: stOrder.in_transit,
      detail:
        shipmentCount > 1
          ? fmt(stDetail.multiInTransit, { count: shipmentCount })
          : stDetail.singleInTransit,
      isSettled: false,
    };
  }

  if (undecidedUnits > 0) {
    return {
      ...baseCounts,
      code: 'delivered_pending_decision',
      label: stOrder.delivered_pending_decision,
      detail: fmt(stDetail.pendingDecision, { undecided: undecidedUnits, active: activeUnits }),
      isSettled: false,
    };
  }

  if (unboundReturnUnits > 0 || unrefundedReturnCount > 0) {
    let detail = '';
    if (unboundReturnUnits > 0) {
      detail = fmt(stDetail.unboundReturns, { count: unboundReturnUnits });
    } else if (dropoffReturnCount > 0 && awaitingRefundReturnCount > 0) {
      detail = fmt(stDetail.returnMix, {
        dropoff: dropoffReturnCount,
        refund: awaitingRefundReturnCount,
      });
    } else if (dropoffReturnCount > 0) {
      detail = fmt(stDetail.returnDropoff, { count: dropoffReturnCount });
    } else {
      detail = fmt(stDetail.returnRefund, { count: awaitingRefundReturnCount });
    }

    return {
      ...baseCounts,
      code: 'return_in_progress',
      label:
        awaitingRefundReturnCount > 0 && dropoffReturnCount === 0 && unboundReturnUnits === 0
          ? stOrder.return_awaiting_refund
          : stOrder.return_in_progress,
      detail,
      isSettled: false,
    };
  }

  if (returnUnits === 0) {
    return {
      ...baseCounts,
      code: 'settled_kept',
      label: stOrder.settled_kept,
      detail: fmt(stDetail.allKept, { units: keepUnits }),
      isSettled: true,
    };
  }

  if (keepUnits > 0) {
    return {
      ...baseCounts,
      code: 'settled_partial_return_refunded',
      label: stOrder.settled_partial_return_refunded,
      detail: fmt(stDetail.partialRefunded, { keep: keepUnits, returned: returnUnits }),
      isSettled: true,
    };
  }

  return {
    ...baseCounts,
    code: 'settled_full_return_refunded',
    label: stOrder.settled_full_return_refunded,
    detail: fmt(stDetail.fullRefunded, { returned: returnUnits }),
    isSettled: true,
  };
}

// ============================================================================
// Group 3: Unit Breakdown Chips (`Label ×N`, NEVER `Kept`, uniform including ×1)
// ============================================================================

export interface UnitBreakdownChip {
  kind: UnitBreakdownKind;
  label: string;
  count: number;
  /** Strictly `Label ×N` with multiplication sign `×` after label */
  text: string;
  emphasis: 'accent' | 'quiet';
}

/**
 * Derives `Label ×N` unit breakdown chips (`Pending ×3`, `Keep ×1`, `Return ×1`,
 * `Refunded ×3`, `Unshipped ×2`, `In Transit ×1`).
 * Emits chips uniformly including `×1` so single-item and multi-item rows share the same visual rhythm.
 * Empty (0 active units) and cancelled orders emit `[]`.
 */
export function deriveUnitBreakdown(
  summary: Pick<
    ExtendedOrderSummary,
    | 'code'
    | 'activeUnits'
    | 'deliveredUndecidedUnits'
    | 'activeReturnUnits'
    | 'inTransitUnits'
    | 'unshippedUnits'
    | 'keptUnits'
    | 'refundedUnits'
  >,
  locale?: Locale,
): UnitBreakdownChip[] {
  if (summary.code === 'cancelled') return [];

  const labels = getDict(locale).status.unitChip;
  const raw: Array<{ kind: UnitBreakdownKind; count: number; emphasis: 'accent' | 'quiet' }> = [
    { kind: 'pending', count: summary.deliveredUndecidedUnits, emphasis: 'accent' },
    { kind: 'return', count: summary.activeReturnUnits, emphasis: 'accent' },
    { kind: 'in_transit', count: summary.inTransitUnits, emphasis: 'accent' },
    { kind: 'unshipped', count: summary.unshippedUnits, emphasis: 'accent' },
    { kind: 'keep', count: summary.keptUnits, emphasis: 'quiet' },
    { kind: 'refunded', count: summary.refundedUnits, emphasis: 'quiet' },
  ];

  const nonZero = raw.filter((entry) => entry.count > 0);
  if (nonZero.length === 0) {
    return [];
  }

  return nonZero.map(({ kind, count, emphasis }) => {
    const label = labels[kind];
    return {
      kind,
      label,
      count,
      text: `${label} ×${count}`,
      emphasis,
    };
  });
}

// ============================================================================
// Group 1 & 2: Orders 5-Section Classifier, 7-Day Archive & Completed Outcome
// ============================================================================

export type OrdersSectionKey =
  | 'deliveries'
  | 'keep_or_return'
  | 'return_dropoff'
  | 'return_processing'
  | 'completed';

export const ORDERS_SECTION_ORDER: readonly OrdersSectionKey[] = [
  'deliveries',
  'keep_or_return',
  'return_dropoff',
  'return_processing',
  'completed',
];

export const ARCHIVE_CUTOFF_DAYS = 7;

export type CompletedOutcome =
  | 'keep_all'
  | 'mail_return'
  | 'in_store_return'
  | 'mixed_return'
  | 'cancelled';

/**
 * Classifies an order into its primary `Orders` section using action-first priority
 * matching Inbox C3 (`keep_or_return > return_dropoff > deliveries > return_processing`)
 * so orders requiring user decisions or drop-offs are never hidden behind passive transit parcels.
 */
export function classifyOrderSection(summary: ExtendedOrderSummary): OrdersSectionKey {
  if (summary.isSettled) return 'completed';
  if (summary.deliveredUndecidedUnits > 0) {
    return 'keep_or_return';
  }
  if (summary.dropoffReturnCount > 0 || summary.unboundReturnUnits > 0) {
    return 'return_dropoff';
  }
  if (summary.unshippedUnits > 0 || summary.inTransitUnits > 0 || summary.activeUnits === 0) {
    return 'deliveries';
  }
  if (summary.awaitingRefundReturnCount > 0) {
    return 'return_processing';
  }
  return 'deliveries';
}

export function deriveCompletedOutcome(
  order: Pick<OrderRecord, 'status_override'>,
  orderReturns: readonly Pick<ReturnRecord, 'return_method' | 'status'>[],
  summary: Pick<DerivedOrderSummary, 'code' | 'isSettled' | 'returnUnits'> & {
    undecidedUnits?: number;
    keepUnits?: number;
  },
): CompletedOutcome | null {
  if (!summary.isSettled) return null;
  if (summary.code === 'cancelled' || order.status_override === 'cancelled') {
    return 'cancelled';
  }

  const hasMail = orderReturns.some((r) => r.return_method === 'mail');
  const hasInStore = orderReturns.some((r) => r.return_method === 'in_store');

  if (hasMail && hasInStore) return 'mixed_return';
  if (hasInStore) return 'in_store_return';
  if (hasMail) return 'mail_return';
  if (summary.returnUnits > 0) return 'mail_return';

  if (summary.code === 'settled_kept') {
    return 'keep_all';
  }
  if ((summary.undecidedUnits ?? 0) === 0 && (summary.keepUnits ?? 0) > 0) {
    return 'keep_all';
  }
  return null;
}

export function getCompletedOutcomeLabel(outcome: CompletedOutcome, locale?: Locale): string {
  return getDict(locale).status.completedOutcome[outcome];
}

function formatLocalIsoDate(dt: Date): string {
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function extractIsoDate(value: string | undefined): string {
  const trimmed = (value ?? '').trim();
  if (!trimmed) return '';
  // Pure calendar dates (YYYY-MM-DD) are already local dates; preserve verbatim.
  if (isValidIsoDate(trimmed)) {
    return trimmed;
  }
  // Full timestamps (e.g. `updated_at` from `nowIso()`) convert to local YYYY-MM-DD
  // so 7-day archive cutoffs and YYYY-MM month buckets match `diffDaysFromToday()`.
  const parsedMs = Date.parse(trimmed);
  if (!Number.isNaN(parsedMs)) {
    return formatLocalIsoDate(new Date(parsedMs));
  }
  const prefix = trimmed.slice(0, 10);
  return isValidIsoDate(prefix) ? prefix : '';
}

function latestIsoDate(candidates: readonly (string | undefined)[]): string {
  let best = '';
  for (const raw of candidates) {
    const d = extractIsoDate(raw);
    if (d && (!best || d > best)) {
      best = d;
    }
  }
  return best;
}

/**
 * Derives the canonical `YYYY-MM-DD` completion date for a settled order,
 * used by the 7-day archive cutoff and Archive `YYYY-MM` month grouping.
 */
export function getOrderCompletedDate(
  order: OrderRecord,
  orderItems: readonly ItemRecord[],
  orderShipments: readonly ShipmentRecord[],
  orderReturns: readonly ReturnRecord[],
  summary: Pick<DerivedOrderSummary, 'code' | 'isSettled'>,
): string {
  if (!summary.isSettled) return '';

  if (
    summary.code === 'settled_full_return_refunded' ||
    summary.code === 'settled_partial_return_refunded'
  ) {
    const explicitRefundDate = latestIsoDate(orderReturns.map((r) => r.refunded_date));
    if (explicitRefundDate) return explicitRefundDate;

    const returnMilestoneDate = latestIsoDate([
      ...orderReturns.map((r) => r.completed_date),
      ...orderReturns.map((r) => r.deliver_date),
    ]);
    if (returnMilestoneDate) return returnMilestoneDate;

    const updatedDate = latestIsoDate([
      ...orderReturns.map((r) => r.updated_at),
      ...orderItems.map((i) => i.updated_at),
      order.updated_at,
    ]);
    if (updatedDate) return updatedDate;

    return latestIsoDate([order.order_date, order.created_at]);
  }

  if (summary.code === 'settled_kept') {
    const keptUpdated = latestIsoDate([
      ...orderItems.filter((i) => i.decision === 'keep').map((i) => i.updated_at),
      order.updated_at,
    ]);
    if (keptUpdated) return keptUpdated;

    const deliverDate = latestIsoDate(orderShipments.map((s) => s.deliver_date));
    if (deliverDate) return deliverDate;

    return latestIsoDate([order.order_date, order.created_at]);
  }

  // Cancelled or manually archived
  const statusUpdated = latestIsoDate([
    ...orderReturns.map((r) => r.refunded_date),
    order.updated_at,
    ...orderItems.map((i) => i.updated_at),
  ]);
  if (statusUpdated) return statusUpdated;

  return latestIsoDate([order.order_date, order.created_at]);
}

/**
 * Returns true if a settled order should be hidden from the main `Orders -> Completed`
 * section and shown in the standalone `Archive` sub-view:
 * - Manually overridden as `archived`, OR
 * - Completed strictly more than `cutoffDays` (default 7) days ago (`ageDays > 7`).
 */
export function isCompletedOrderArchived(
  order: Pick<OrderRecord, 'status_override'>,
  completedDate: string,
  summary: Pick<DerivedOrderSummary, 'isSettled'>,
  nowMs: number = Date.now(),
  cutoffDays: number = ARCHIVE_CUTOFF_DAYS,
): boolean {
  if (!summary.isSettled) return false;
  if (order.status_override === 'archived') return true;
  if (!isValidIsoDate(completedDate)) return false;

  const daysDiff = diffDaysFromToday(completedDate, nowMs);
  if (daysDiff === null) return false;
  const ageDays = -daysDiff;
  return ageDays > cutoffDays;
}

export function getArchiveMonthKey(completedDate: string, fallbackOrderDate?: string): string {
  const primary = extractIsoDate(completedDate);
  if (primary) return primary.slice(0, 7);
  const fallback = extractIsoDate(fallbackOrderDate);
  if (fallback) return fallback.slice(0, 7);
  return 'undated';
}

export interface ArchiveMonthGroup<T> {
  /** `YYYY-MM` sorted descending, or `'undated'` at the end */
  monthKey: string;
  entries: T[];
}

export function groupArchivedByMonth<T>(
  entries: readonly T[],
  getDate: (entry: T) => string,
): ArchiveMonthGroup<T>[] {
  const byMonth = new Map<string, Array<{ entry: T; sortDate: string }>>();

  for (const entry of entries) {
    const rawDate = extractIsoDate(getDate(entry));
    const monthKey = rawDate ? rawDate.slice(0, 7) : 'undated';
    const bucket = byMonth.get(monthKey);
    if (bucket) {
      bucket.push({ entry, sortDate: rawDate });
    } else {
      byMonth.set(monthKey, [{ entry, sortDate: rawDate }]);
    }
  }

  const monthKeys = Array.from(byMonth.keys()).sort((a, b) => {
    if (a === 'undated' && b === 'undated') return 0;
    if (a === 'undated') return 1;
    if (b === 'undated') return -1;
    return b.localeCompare(a);
  });

  return monthKeys.map((monthKey) => {
    const list = byMonth.get(monthKey)!;
    list.sort((a, b) => b.sortDate.localeCompare(a.sortDate));
    return {
      monthKey,
      entries: list.map((item) => item.entry),
    };
  });
}

// ============================================================================
// Group 2 & 4: Per-Section Micro-Stepper Descriptors (`LD1 + S1`)
// ============================================================================

export type StepperChannel = 'delivery' | 'mail_return' | 'in_store_return';
export type StepperIconKind = 'truck' | 'parcel_box' | 'storefront';

export type StepperStepKey =
  | 'ordered'
  | 'in_transit'
  | 'pending_request'
  | 'requested'
  | 'packed'
  | 'pending_return'
  | 'delivered'
  | 'processed'
  | 'pending_refund';

export type StepperStepState = 'completed' | 'active' | 'future';

export interface MicroStepperStep {
  key: StepperStepKey;
  paletteKey: StepperPaletteKey;
  label: string;
  state: StepperStepState;
}

export interface MicroStepperDescriptor {
  channel: StepperChannel;
  icon: StepperIconKind;
  section: 'deliveries' | 'return_dropoff' | 'return_processing';
  steps: MicroStepperStep[];
  activeStepIndex: number;
  activeStepKey: StepperStepKey;
  activePaletteKey: StepperPaletteKey;
  activeLabel: string;
  /** True for 1-step In-Store S1 centered single-node rail (━━◉━━) */
  isSingleStep: boolean;
  /** Localized aria-label for `role="img"` (NEVER `role="status"`) */
  ariaLabel: string;
}

function buildSteps(
  defs: ReadonlyArray<{ key: StepperStepKey; paletteKey: StepperPaletteKey }>,
  activeIndex: number,
  locale?: Locale,
): MicroStepperStep[] {
  const labels = getDict(locale).status.stepper;
  return defs.map((def, idx) => ({
    key: def.key,
    paletteKey: def.paletteKey,
    label: labels[def.key],
    state: idx < activeIndex ? 'completed' : idx === activeIndex ? 'active' : 'future',
  }));
}

export function deriveDeliveryStepper(
  stage: 'ordered' | 'in_transit',
  locale?: Locale,
): MicroStepperDescriptor {
  const stepperDict = getDict(locale).status.stepper;
  const activeIndex = stage === 'in_transit' ? 1 : 0;
  const steps = buildSteps(
    [
      { key: 'ordered', paletteKey: 'delivery_ordered' },
      { key: 'in_transit', paletteKey: 'delivery_in_transit' },
    ],
    activeIndex,
    locale,
  );
  const activeStep = steps[activeIndex];
  return {
    channel: 'delivery',
    icon: 'truck',
    section: 'deliveries',
    steps,
    activeStepIndex: activeIndex,
    activeStepKey: activeStep.key,
    activePaletteKey: activeStep.paletteKey,
    activeLabel: activeStep.label,
    isSingleStep: false,
    ariaLabel: fmt(stepperDict.ariaDelivery, {
      step: activeIndex + 1,
      total: steps.length,
      label: activeStep.label,
    }),
  };
}

export function deriveReturnStepper(
  ret: Pick<ReturnRecord, 'return_method' | 'status'>,
  locale?: Locale,
): MicroStepperDescriptor | null {
  if (isReturnSettled(ret)) return null;
  const stepperDict = getDict(locale).status.stepper;

  if (ret.return_method === 'in_store') {
    if (isDropoffReturnStatus(ret.status)) {
      const steps = buildSteps(
        [{ key: 'pending_return', paletteKey: 'return_dropoff_pending_return' }],
        0,
        locale,
      );
      return {
        channel: 'in_store_return',
        icon: 'storefront',
        section: 'return_dropoff',
        steps,
        activeStepIndex: 0,
        activeStepKey: 'pending_return',
        activePaletteKey: 'return_dropoff_pending_return',
        activeLabel: steps[0].label,
        isSingleStep: true,
        ariaLabel: fmt(stepperDict.ariaInStoreReturn, { label: steps[0].label }),
      };
    }

    const steps = buildSteps(
      [{ key: 'pending_refund', paletteKey: 'return_processing_pending_refund' }],
      0,
      locale,
    );
    return {
      channel: 'in_store_return',
      icon: 'storefront',
      section: 'return_processing',
      steps,
      activeStepIndex: 0,
      activeStepKey: 'pending_refund',
      activePaletteKey: 'return_processing_pending_refund',
      activeLabel: steps[0].label,
      isSingleStep: true,
      ariaLabel: fmt(stepperDict.ariaInStoreReturn, { label: steps[0].label }),
    };
  }

  // Mail Return
  if (isDropoffReturnStatus(ret.status)) {
    const activeIndex = ret.status === 'packed' ? 2 : ret.status === 'requested' ? 1 : 0;
    const steps = buildSteps(
      [
        { key: 'pending_request', paletteKey: 'return_dropoff_pending_request' },
        { key: 'requested', paletteKey: 'return_dropoff_requested' },
        { key: 'packed', paletteKey: 'return_dropoff_packed' },
      ],
      activeIndex,
      locale,
    );
    const activeStep = steps[activeIndex];
    return {
      channel: 'mail_return',
      icon: 'parcel_box',
      section: 'return_dropoff',
      steps,
      activeStepIndex: activeIndex,
      activeStepKey: activeStep.key,
      activePaletteKey: activeStep.paletteKey,
      activeLabel: activeStep.label,
      isSingleStep: false,
      ariaLabel: fmt(stepperDict.ariaMailReturn, {
        step: activeIndex + 1,
        total: steps.length,
        label: activeStep.label,
      }),
    };
  }

  // Mail Return Processing: in_transit (shipped) -> delivered -> processed (return_completed)
  const activeIndex =
    ret.status === 'return_completed' ? 2 : ret.status === 'delivered' ? 1 : 0;
  const steps = buildSteps(
    [
      { key: 'in_transit', paletteKey: 'return_processing_in_transit' },
      { key: 'delivered', paletteKey: 'return_processing_delivered' },
      { key: 'processed', paletteKey: 'return_processing_processed' },
    ],
    activeIndex,
    locale,
  );
  const activeStep = steps[activeIndex];
  return {
    channel: 'mail_return',
    icon: 'parcel_box',
    section: 'return_processing',
    steps,
    activeStepIndex: activeIndex,
    activeStepKey: activeStep.key,
    activePaletteKey: activeStep.paletteKey,
    activeLabel: activeStep.label,
    isSingleStep: false,
    ariaLabel: fmt(stepperDict.ariaMailReturn, {
      step: activeIndex + 1,
      total: steps.length,
      label: activeStep.label,
    }),
  };
}

const MAIL_DROPOFF_RANK: Record<ReturnStatus, number> = {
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
    if (MAIL_DROPOFF_RANK[returns[i].status] < MAIL_DROPOFF_RANK[chosen.status]) {
      chosen = returns[i];
    }
  }
  return chosen;
}

/**
 * Derives per-section micro-stepper descriptors for an Order row in `OrdersView`.
 * - `Deliveries`: 2-step `ordered -> in_transit`
 * - `Keep or Return`: 0-step (`[]`)
 * - `Return Drop-off`: Mail 3-step &/or In-Store 1-step (strictly drop-off returns + unbound fallback; stacked Mail above Store)
 * - `Return Processing`: Mail 3-step &/or In-Store 1-step (strictly processing returns; stacked Mail above Store)
 * - `Completed`: 0-step (`[]` — flat terminal outcome tag only)
 */
export function deriveOrderSectionSteppers(
  section: OrdersSectionKey,
  summary: Pick<ExtendedOrderSummary, 'inTransitUnits' | 'unboundReturnUnits'>,
  orderReturns: readonly ReturnRecord[],
  locale?: Locale,
): MicroStepperDescriptor[] {
  if (section === 'keep_or_return' || section === 'completed') {
    return [];
  }

  if (section === 'deliveries') {
    return [deriveDeliveryStepper(summary.inTransitUnits > 0 ? 'in_transit' : 'ordered', locale)];
  }

  const activeReturns = orderReturns.filter((r) => !isReturnSettled(r));
  const mailReturns = activeReturns.filter((r) => r.return_method === 'mail');
  const inStoreReturns = activeReturns.filter((r) => r.return_method === 'in_store');

  if (section === 'return_dropoff') {
    const out: MicroStepperDescriptor[] = [];

    const mailDropoffs = mailReturns.filter((r) => isDropoffReturnStatus(r.status));
    const chosenMail = pickLeastProgressedReturn(mailDropoffs);
    if (chosenMail) {
      const desc = deriveReturnStepper(chosenMail, locale);
      if (desc) out.push(desc);
    } else if (summary.unboundReturnUnits > 0) {
      const fallback = deriveReturnStepper({ return_method: 'mail', status: 'pending' }, locale);
      if (fallback) out.push(fallback);
    }

    const storeDropoffs = inStoreReturns.filter((r) => isDropoffReturnStatus(r.status));
    const chosenStore = pickLeastProgressedReturn(storeDropoffs);
    if (chosenStore) {
      const desc = deriveReturnStepper(chosenStore, locale);
      if (desc) out.push(desc);
    }

    return out;
  }

  // section === 'return_processing'
  const out: MicroStepperDescriptor[] = [];
  const mailProcessing = mailReturns.filter((r) => isProcessingReturnStatus(r.status));
  const chosenMail = pickLeastProgressedReturn(mailProcessing);
  if (chosenMail) {
    const desc = deriveReturnStepper(chosenMail, locale);
    if (desc) out.push(desc);
  }

  const storeProcessing = inStoreReturns.filter((r) => isProcessingReturnStatus(r.status));
  const chosenStore = pickLeastProgressedReturn(storeProcessing);
  if (chosenStore) {
    const desc = deriveReturnStepper(chosenStore, locale);
    if (desc) out.push(desc);
  }

  return out;
}

export interface ClassifiedOrderEntry {
  order: OrderRecord;
  items: ItemRecord[];
  shipments: ShipmentRecord[];
  returns: ReturnRecord[];
  summary: ExtendedOrderSummary;
  windowInfo: ReturnWindowInfo;
  countdown: S5aCountdownDisplay;
  section: OrdersSectionKey;
  isArchived: boolean;
  completedDate: string;
  completedOutcome: CompletedOutcome | null;
  steppers: MicroStepperDescriptor[];
  unitBreakdown: UnitBreakdownChip[];
  merchantGroup: ResolvedEntityGroup;
  cardGroup: ResolvedEntityGroup;
}

export interface OrdersViewClassification {
  sections: Record<OrdersSectionKey, ClassifiedOrderEntry[]>;
  archived: ClassifiedOrderEntry[];
  archivedByMonth: ArchiveMonthGroup<ClassifiedOrderEntry>[];
  all: ClassifiedOrderEntry[];
}

export function classifyOrdersForView(
  orders: readonly OrderRecord[],
  items: readonly ItemRecord[],
  shipments: readonly ShipmentRecord[],
  returns: readonly ReturnRecord[],
  options?: {
    nowMs?: number;
    locale?: Locale;
    entities?: readonly EntityRecord[];
    archiveCutoffDays?: number;
  },
): OrdersViewClassification {
  const nowMs = options?.nowMs ?? Date.now();
  const locale = options?.locale;
  const cutoffDays = options?.archiveCutoffDays ?? ARCHIVE_CUTOFF_DAYS;
  const dict = getDict(locale);
  const entityMap = buildEntityMap(options?.entities ?? []);

  const itemsByOrder = new Map<string, ItemRecord[]>();
  for (const item of items) {
    const list = itemsByOrder.get(item.order_id);
    if (list) list.push(item);
    else itemsByOrder.set(item.order_id, [item]);
  }

  const shipmentsByOrder = new Map<string, ShipmentRecord[]>();
  for (const s of shipments) {
    const list = shipmentsByOrder.get(s.order_id);
    if (list) list.push(s);
    else shipmentsByOrder.set(s.order_id, [s]);
  }

  const returnsByOrder = new Map<string, ReturnRecord[]>();
  for (const r of returns) {
    const list = returnsByOrder.get(r.order_id);
    if (list) list.push(r);
    else returnsByOrder.set(r.order_id, [r]);
  }

  const sections: Record<OrdersSectionKey, ClassifiedOrderEntry[]> = {
    deliveries: [],
    keep_or_return: [],
    return_dropoff: [],
    return_processing: [],
    completed: [],
  };
  const archived: ClassifiedOrderEntry[] = [];
  const all: ClassifiedOrderEntry[] = [];

  for (const order of orders) {
    const orderItems = itemsByOrder.get(order.order_id) ?? [];
    const orderShipments = shipmentsByOrder.get(order.order_id) ?? [];
    const orderReturns = returnsByOrder.get(order.order_id) ?? [];
    const summary = deriveOrderSummary(order, orderItems, orderShipments, orderReturns, locale);
    const windowInfo = computeReturnWindow(order, orderShipments, nowMs, locale);
    const countdown = evaluateS5aCountdown(windowInfo, summary, locale);
    const section = classifyOrderSection(summary);
    const completedDate = getOrderCompletedDate(
      order,
      orderItems,
      orderShipments,
      orderReturns,
      summary,
    );
    const isArchived = isCompletedOrderArchived(order, completedDate, summary, nowMs, cutoffDays);
    const completedOutcome = deriveCompletedOutcome(order, orderReturns, summary);
    const steppers = deriveOrderSectionSteppers(section, summary, orderReturns, locale);
    const unitBreakdown = deriveUnitBreakdown(summary, locale);
    const merchantGroup = resolveOrderMerchant(order, entityMap, dict.app.unknownMerchant);
    const cardGroup = resolveOrderPaymentCard(order, entityMap, dict.app.unknownCard);

    const entry: ClassifiedOrderEntry = {
      order,
      items: orderItems,
      shipments: orderShipments,
      returns: orderReturns,
      summary,
      windowInfo,
      countdown,
      section,
      isArchived,
      completedDate,
      completedOutcome,
      steppers,
      unitBreakdown,
      merchantGroup,
      cardGroup,
    };
    all.push(entry);

    if (isArchived) {
      archived.push(entry);
    } else {
      sections[section].push(entry);
    }
  }

  const sortActiveDesc = (a: ClassifiedOrderEntry, b: ClassifiedOrderEntry) =>
    (b.order.order_date || '').localeCompare(a.order.order_date || '') ||
    (b.order.updated_at || '').localeCompare(a.order.updated_at || '');

  sections.deliveries.sort(sortActiveDesc);
  sections.keep_or_return.sort(sortActiveDesc);
  sections.return_dropoff.sort(sortActiveDesc);
  sections.return_processing.sort(sortActiveDesc);
  sections.completed.sort(
    (a, b) =>
      (b.completedDate || b.order.order_date || '').localeCompare(
        a.completedDate || a.order.order_date || '',
      ) || sortActiveDesc(a, b),
  );
  archived.sort(
    (a, b) =>
      (b.completedDate || b.order.order_date || '').localeCompare(
        a.completedDate || a.order.order_date || '',
      ) || sortActiveDesc(a, b),
  );

  const archivedByMonth = groupArchivedByMonth(
    archived,
    (entry) => entry.completedDate || entry.order.order_date,
  );

  return {
    sections,
    archived,
    archivedByMonth,
    all,
  };
}

// ============================================================================
// Group 1: Inbox 6-Section Derivation (`C3` order) + Fold + Deduplicated Badge
// ============================================================================

export type InboxSectionKey =
  | 'expiring_soon'
  | 'keep_or_return'
  | 'return_dropoff'
  | 'unshipped'
  | 'in_transit'
  | 'return_processing';

export const INBOX_SECTION_ORDER: readonly InboxSectionKey[] = [
  'expiring_soon',
  'keep_or_return',
  'return_dropoff',
  'unshipped',
  'in_transit',
  'return_processing',
];

export const IN_TRANSIT_FOLD_LIMIT = 5;

export interface FoldedListResult<T> {
  visible: T[];
  hiddenCount: number;
  totalCount: number;
  isFolded: boolean;
}

export function foldInboxInTransit<T>(
  entries: readonly T[],
  expanded = false,
  limit = IN_TRANSIT_FOLD_LIMIT,
): FoldedListResult<T> {
  const totalCount = entries.length;
  const shouldFold = !expanded && totalCount > limit;
  return {
    visible: shouldFold ? entries.slice(0, limit) : [...entries],
    hiddenCount: shouldFold ? totalCount - limit : 0,
    totalCount,
    isFolded: shouldFold,
  };
}

export interface InboxExpiringSoonEntry {
  order: OrderRecord;
  summary: ExtendedOrderSummary;
  windowInfo: ReturnWindowInfo;
  countdown: S5aCountdownDisplay;
  unitBreakdown: UnitBreakdownChip[];
  steppers: MicroStepperDescriptor[];
  deliveredUndecidedItemIds: string[];
}

export interface InboxKeepOrReturnEntry {
  order: OrderRecord;
  summary: ExtendedOrderSummary;
  windowInfo: ReturnWindowInfo;
  countdown: S5aCountdownDisplay;
  daysSinceOrder: number | null;
  deliveredUndecidedItemIds: string[];
  unitBreakdown: UnitBreakdownChip[];
}

export type InboxReturnDropoffEntry =
  | {
      kind: 'return';
      id: string;
      order: OrderRecord;
      ret: ReturnRecord;
      itemCount: number;
      summary: ExtendedOrderSummary;
      windowInfo: ReturnWindowInfo;
      countdown: S5aCountdownDisplay;
      stepper: MicroStepperDescriptor;
      unitBreakdown: UnitBreakdownChip[];
    }
  | {
      kind: 'unbound_return';
      id: string;
      order: OrderRecord;
      ret: null;
      itemCount: number;
      summary: ExtendedOrderSummary;
      windowInfo: ReturnWindowInfo;
      countdown: S5aCountdownDisplay;
      stepper: MicroStepperDescriptor;
      unitBreakdown: UnitBreakdownChip[];
    };

export type InboxUnshippedEntry =
  | {
      kind: 'pending_shipment';
      id: string;
      order: OrderRecord;
      shipment: ShipmentRecord;
      itemCount: number;
      summary: ExtendedOrderSummary;
      stepper: MicroStepperDescriptor;
      unitBreakdown: UnitBreakdownChip[];
    }
  | {
      kind: 'unassigned_order';
      id: string;
      order: OrderRecord;
      shipment: null;
      itemCount: number;
      summary: ExtendedOrderSummary;
      stepper: MicroStepperDescriptor;
      unitBreakdown: UnitBreakdownChip[];
    };

export interface InboxInTransitEntry {
  order: OrderRecord;
  shipment: ShipmentRecord;
  itemCount: number;
  summary: ExtendedOrderSummary;
  stepper: MicroStepperDescriptor;
  unitBreakdown: UnitBreakdownChip[];
}

export interface InboxReturnProcessingEntry {
  order: OrderRecord;
  ret: ReturnRecord;
  itemCount: number;
  summary: ExtendedOrderSummary;
  stepper: MicroStepperDescriptor;
  unitBreakdown: UnitBreakdownChip[];
  cardGroup: ResolvedEntityGroup;
}

export interface InboxReturnProcessingCardGroup {
  groupKey: string;
  entityId: string;
  cardName: string;
  isLinked: boolean;
  entries: InboxReturnProcessingEntry[];
}

export interface ActionInboxSections {
  expiring_soon: InboxExpiringSoonEntry[];
  keep_or_return: InboxKeepOrReturnEntry[];
  return_dropoff: InboxReturnDropoffEntry[];
  unshipped: InboxUnshippedEntry[];
  in_transit: InboxInTransitEntry[];
  return_processing: InboxReturnProcessingCardGroup[];
}

export interface ActionInboxBuckets {
  // Legacy fields preserved 100% for backward compatibility until Components 4–5 swap over
  returnWindowAlerts: Array<{
    order: OrderRecord;
    summary: ExtendedOrderSummary;
    windowInfo: ReturnWindowInfo;
  }>;
  inTransitShipments: Array<{ order: OrderRecord; shipment: ShipmentRecord; itemCount: number }>;
  pendingDecisionOrders: Array<{
    order: OrderRecord;
    summary: ExtendedOrderSummary;
    windowInfo: ReturnWindowInfo;
    daysSinceOrder: number | null;
  }>;
  pendingDropoffReturns: Array<{ order: OrderRecord; ret: ReturnRecord; itemCount: number }>;
  awaitingRefundReturns: Array<{ order: OrderRecord; ret: ReturnRecord; itemCount: number }>;

  // C3 6-section Inbox structure
  sections: ActionInboxSections;
  returnProcessingEntries: InboxReturnProcessingEntry[];
  /** Deduplicated Inbox nav badge count (overlapping expiring_soon orders are never double-counted) */
  badgeCount: number;
  /** Distinct order count across all Inbox sections */
  uniqueOrderCount: number;
  /** True when >= 1 order is in Expiring Soon */
  hasUrgent: boolean;
}

function isItemDecidedOrBoundInReturn(
  item: ItemRecord,
  returnById: ReadonlyMap<string, ReturnRecord>,
): boolean {
  if (item.decision !== 'undecided') return true;
  return Boolean(item.return_id && returnById.has(item.return_id));
}

/**
 * Returns true if a parcel has >= 1 bound item and ALL bound items already have
 * keep / return / cancelled decisions (or are bound in a ReturnRecord).
 */
export function isShipmentFullyDecided(
  boundItems: readonly ItemRecord[],
  returnById: ReadonlyMap<string, ReturnRecord>,
): boolean {
  return (
    boundItems.length > 0 &&
    boundItems.every((item) => isItemDecidedOrBoundInReturn(item, returnById))
  );
}

/**
 * Computes deduplicated Inbox nav badge count across all 6 C3 sections:
 * counts each actionable task row once without double-counting `expiring_soon`
 * orders that are already represented in `keep_or_return` or `return_dropoff`.
 */
export function computeInboxBadgeCount(
  sections: Pick<
    ActionInboxSections,
    | 'expiring_soon'
    | 'keep_or_return'
    | 'return_dropoff'
    | 'unshipped'
    | 'in_transit'
    | 'return_processing'
  >,
): number {
  const coveredReturnActionOrders = new Set<string>();
  for (const entry of sections.keep_or_return) {
    coveredReturnActionOrders.add(entry.order.order_id);
  }
  for (const entry of sections.return_dropoff) {
    coveredReturnActionOrders.add(entry.order.order_id);
  }

  let extraExpiring = 0;
  for (const entry of sections.expiring_soon) {
    if (!coveredReturnActionOrders.has(entry.order.order_id)) {
      extraExpiring += 1;
    }
  }

  let processingCount = 0;
  for (const group of sections.return_processing) {
    processingCount += group.entries.length;
  }

  return (
    extraExpiring +
    sections.keep_or_return.length +
    sections.return_dropoff.length +
    sections.unshipped.length +
    sections.in_transit.length +
    processingCount
  );
}

export function buildActionInbox(
  orders: OrderRecord[],
  items: ItemRecord[],
  shipments: ShipmentRecord[],
  returns: ReturnRecord[],
  nowMs: number = Date.now(),
  locale?: Locale,
  entities: readonly EntityRecord[] = [],
): ActionInboxBuckets {
  const dict = getDict(locale);
  const entityMap = buildEntityMap(entities);
  const orderMap = new Map(orders.map((o) => [o.order_id, o]));
  const shipmentById = new Map(shipments.map((s) => [s.shipment_id, s]));
  const returnById = new Map(returns.map((r) => [r.return_id, r]));

  const itemsByOrder = new Map<string, ItemRecord[]>();
  const itemsByShipmentList = new Map<string, ItemRecord[]>();
  const itemsByShipmentQty = new Map<string, number>();
  const itemsByReturnQty = new Map<string, number>();

  for (const item of items) {
    const qty = Math.max(1, Number(item.quantity) || 1);
    const oList = itemsByOrder.get(item.order_id) ?? [];
    oList.push(item);
    itemsByOrder.set(item.order_id, oList);

    if (item.shipment_id) {
      const sList = itemsByShipmentList.get(item.shipment_id) ?? [];
      sList.push(item);
      itemsByShipmentList.set(item.shipment_id, sList);
      itemsByShipmentQty.set(
        item.shipment_id,
        (itemsByShipmentQty.get(item.shipment_id) ?? 0) + qty,
      );
    }
    if (item.return_id) {
      itemsByReturnQty.set(item.return_id, (itemsByReturnQty.get(item.return_id) ?? 0) + qty);
    }
  }

  const shipmentsByOrder = new Map<string, ShipmentRecord[]>();
  for (const s of shipments) {
    const list = shipmentsByOrder.get(s.order_id) ?? [];
    list.push(s);
    shipmentsByOrder.set(s.order_id, list);
  }

  const returnsByOrder = new Map<string, ReturnRecord[]>();
  for (const r of returns) {
    const list = returnsByOrder.get(r.order_id) ?? [];
    list.push(r);
    returnsByOrder.set(r.order_id, list);
  }

  // Precompute per-order summary, return window, countdown, and unit chips once
  interface OrderMeta {
    order: OrderRecord;
    items: ItemRecord[];
    shipments: ShipmentRecord[];
    returns: ReturnRecord[];
    summary: ExtendedOrderSummary;
    windowInfo: ReturnWindowInfo;
    countdown: S5aCountdownDisplay;
    unitBreakdown: UnitBreakdownChip[];
    deliveredUndecidedItemIds: string[];
    unassignedUndecidedUnits: number;
  }

  const orderMetaMap = new Map<string, OrderMeta>();
  const expiringSoon: InboxExpiringSoonEntry[] = [];
  const keepOrReturn: InboxKeepOrReturnEntry[] = [];
  const returnDropoff: InboxReturnDropoffEntry[] = [];
  const unshipped: InboxUnshippedEntry[] = [];
  const inTransit: InboxInTransitEntry[] = [];
  const returnProcessingEntries: InboxReturnProcessingEntry[] = [];

  const returnWindowAlerts: ActionInboxBuckets['returnWindowAlerts'] = [];
  const pendingDecisionOrders: ActionInboxBuckets['pendingDecisionOrders'] = [];
  const inTransitShipments: ActionInboxBuckets['inTransitShipments'] = [];
  const pendingDropoffReturns: ActionInboxBuckets['pendingDropoffReturns'] = [];
  const awaitingRefundReturns: ActionInboxBuckets['awaitingRefundReturns'] = [];

  for (const order of orders) {
    if (order.status_override) continue;
    const orderItems = itemsByOrder.get(order.order_id) ?? [];
    const orderShipments = shipmentsByOrder.get(order.order_id) ?? [];
    const orderReturns = returnsByOrder.get(order.order_id) ?? [];
    const summary = deriveOrderSummary(order, orderItems, orderShipments, orderReturns, locale);
    const windowInfo = computeReturnWindow(order, orderShipments, nowMs, locale);
    const countdown = evaluateS5aCountdown(windowInfo, summary, locale);
    const unitBreakdown = deriveUnitBreakdown(summary, locale);

    const deliveredUndecidedItemIds: string[] = [];
    let unassignedUndecidedUnits = 0;

    for (const item of orderItems) {
      if (isItemDecidedOrBoundInReturn(item, returnById)) continue;
      const qty = Math.max(1, Number(item.quantity) || 1);
      const shp = item.shipment_id ? shipmentById.get(item.shipment_id) : undefined;
      if (shp?.status === 'delivered') {
        deliveredUndecidedItemIds.push(item.item_id);
      } else if (!shp) {
        unassignedUndecidedUnits += qty;
      }
    }

    const meta: OrderMeta = {
      order,
      items: orderItems,
      shipments: orderShipments,
      returns: orderReturns,
      summary,
      windowInfo,
      countdown,
      unitBreakdown,
      deliveredUndecidedItemIds,
      unassignedUndecidedUnits,
    };
    orderMetaMap.set(order.order_id, meta);

    // 1. Expiring Soon (needsReturnAction + <= 10d remaining / expired)
    if (
      needsReturnAction(summary) &&
      (windowInfo.s5aTier === 'urgent' || windowInfo.s5aTier === 'expired')
    ) {
      const section = classifyOrderSection(summary);
      const steppers = deriveOrderSectionSteppers(section, summary, orderReturns, locale);
      expiringSoon.push({
        order,
        summary,
        windowInfo,
        countdown,
        unitBreakdown,
        steppers,
        deliveredUndecidedItemIds,
      });
      returnWindowAlerts.push({ order, summary, windowInfo });
    }

    // 2. Keep or Return (strictly deliveredUndecidedUnits > 0)
    if (!summary.isSettled && summary.deliveredUndecidedUnits > 0) {
      let daysSinceOrder: number | null = null;
      if (order.order_date && isValidIsoDate(order.order_date)) {
        const diff = diffDaysFromToday(order.order_date, nowMs);
        if (diff !== null) {
          daysSinceOrder = Math.max(0, -diff);
        }
      }
      keepOrReturn.push({
        order,
        summary,
        windowInfo,
        countdown,
        daysSinceOrder,
        deliveredUndecidedItemIds,
        unitBreakdown,
      });
      pendingDecisionOrders.push({ order, summary, windowInfo, daysSinceOrder });
    }

    // 3b. Unbound return items (marked return without a ReturnRecord)
    if (!summary.isSettled && summary.unboundReturnUnits > 0) {
      returnDropoff.push({
        kind: 'unbound_return',
        id: `unbound:${order.order_id}`,
        order,
        ret: null,
        itemCount: summary.unboundReturnUnits,
        summary,
        windowInfo,
        countdown,
        stepper: deriveReturnStepper({ return_method: 'mail', status: 'pending' }, locale)!,
        unitBreakdown,
      });
    }

    // 4b. Unassigned unshipped items (undecided items with no ShipmentRecord)
    if (!summary.isSettled && unassignedUndecidedUnits > 0) {
      unshipped.push({
        kind: 'unassigned_order',
        id: `unshipped:${order.order_id}`,
        order,
        shipment: null,
        itemCount: unassignedUndecidedUnits,
        summary,
        stepper: deriveDeliveryStepper('ordered', locale),
        unitBreakdown,
      });
    }
  }

  // Sort Expiring Soon by daysRemaining ascending (most overdue/urgent first)
  expiringSoon.sort(
    (a, b) => (a.windowInfo.daysRemaining ?? 999) - (b.windowInfo.daysRemaining ?? 999),
  );
  returnWindowAlerts.sort(
    (a, b) => (a.windowInfo.daysRemaining ?? 999) - (b.windowInfo.daysRemaining ?? 999),
  );

  // 4a. Pending shipments & 5. In-Transit parcels (exclude parcels whose items ALL have decisions)
  for (const shipment of shipments) {
    const order = orderMap.get(shipment.order_id);
    if (!order || order.status_override) continue;
    const meta = orderMetaMap.get(order.order_id);
    if (!meta || meta.summary.isSettled) continue;

    const boundItems = itemsByShipmentList.get(shipment.shipment_id) ?? [];
    if (isShipmentFullyDecided(boundItems, returnById)) {
      continue;
    }

    const itemCount = itemsByShipmentQty.get(shipment.shipment_id) ?? 0;

    if (shipment.status === 'pending') {
      unshipped.push({
        kind: 'pending_shipment',
        id: shipment.shipment_id,
        order,
        shipment,
        itemCount,
        summary: meta.summary,
        stepper: deriveDeliveryStepper('ordered', locale),
        unitBreakdown: meta.unitBreakdown,
      });
    } else if (shipment.status === 'shipped') {
      inTransitShipments.push({ order, shipment, itemCount });
      inTransit.push({
        order,
        shipment,
        itemCount,
        summary: meta.summary,
        stepper: deriveDeliveryStepper('in_transit', locale),
        unitBreakdown: meta.unitBreakdown,
      });
    }
  }

  // 3a. Return Drop-off & 6. Return Processing (grouped by canonical Credit Card entity)
  const cardGroupMap = new Map<string, InboxReturnProcessingCardGroup>();

  for (const ret of returns) {
    const order = orderMap.get(ret.order_id);
    if (!order || order.status_override) continue;
    if (isReturnSettled(ret)) continue;
    const meta = orderMetaMap.get(order.order_id);
    if (!meta) continue;

    const itemCount = itemsByReturnQty.get(ret.return_id) ?? 0;
    const stepper = deriveReturnStepper(ret, locale);
    if (!stepper) continue;

    if (isDropoffReturnStatus(ret.status)) {
      pendingDropoffReturns.push({ order, ret, itemCount });
      returnDropoff.push({
        kind: 'return',
        id: ret.return_id,
        order,
        ret,
        itemCount,
        summary: meta.summary,
        windowInfo: meta.windowInfo,
        countdown: meta.countdown,
        stepper,
        unitBreakdown: meta.unitBreakdown,
      });
    } else {
      awaitingRefundReturns.push({ order, ret, itemCount });
      const cardGroup = resolveOrderPaymentCard(order, entityMap, dict.app.unknownCard);
      const entry: InboxReturnProcessingEntry = {
        order,
        ret,
        itemCount,
        summary: meta.summary,
        stepper,
        unitBreakdown: meta.unitBreakdown,
        cardGroup,
      };
      returnProcessingEntries.push(entry);

      const existingGroup = cardGroupMap.get(cardGroup.groupKey);
      if (existingGroup) {
        existingGroup.entries.push(entry);
      } else {
        cardGroupMap.set(cardGroup.groupKey, {
          groupKey: cardGroup.groupKey,
          entityId: cardGroup.entityId,
          cardName: cardGroup.displayName,
          isLinked: cardGroup.isLinked,
          entries: [entry],
        });
      }
    }
  }

  const returnProcessingGroups = Array.from(cardGroupMap.values()).sort((a, b) => {
    if (a.groupKey === 'unknown' && b.groupKey === 'unknown') return 0;
    if (a.groupKey === 'unknown') return 1;
    if (b.groupKey === 'unknown') return -1;
    return a.cardName.localeCompare(b.cardName);
  });

  const sections: ActionInboxSections = {
    expiring_soon: expiringSoon,
    keep_or_return: keepOrReturn,
    return_dropoff: returnDropoff,
    unshipped,
    in_transit: inTransit,
    return_processing: returnProcessingGroups,
  };

  const uniqueOrders = new Set<string>();
  for (const e of expiringSoon) uniqueOrders.add(e.order.order_id);
  for (const e of keepOrReturn) uniqueOrders.add(e.order.order_id);
  for (const e of returnDropoff) uniqueOrders.add(e.order.order_id);
  for (const e of unshipped) uniqueOrders.add(e.order.order_id);
  for (const e of inTransit) uniqueOrders.add(e.order.order_id);
  for (const e of returnProcessingEntries) uniqueOrders.add(e.order.order_id);

  return {
    returnWindowAlerts,
    inTransitShipments,
    pendingDecisionOrders,
    pendingDropoffReturns,
    awaitingRefundReturns,
    sections,
    returnProcessingEntries,
    badgeCount: computeInboxBadgeCount(sections),
    uniqueOrderCount: uniqueOrders.size,
    hasUrgent: expiringSoon.length > 0,
  };
}
