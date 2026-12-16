import { getDict, type Locale } from '../../i18n';
import type {
  DerivedOrderSummary,
  EntityRecord,
  ItemRecord,
  OrderRecord,
  ReturnRecord,
  ShipmentRecord,
} from '../../types/domain';
import {
  buildEntityMap,
  resolveOrderMerchant,
  resolveOrderPaymentCard,
  type ResolvedEntityGroup,
} from '../google/schema';
import {
  computeReturnWindow,
  diffDaysFromToday,
  evaluateS5aCountdown,
  isValidIsoDate,
  type ReturnWindowInfo,
  type S5aCountdownDisplay,
} from '../returnWindow';
import {
  deriveOrderSectionSteppers,
  type MicroStepperDescriptor,
  type OrdersSectionKey,
} from './microSteppers';
import {
  deriveOrderSummary,
  deriveUnitBreakdown,
  type ExtendedOrderSummary,
  type UnitBreakdownChip,
} from './orderSummary';

const ARCHIVE_CUTOFF_DAYS = 7;

type CompletedOutcome =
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
function getOrderCompletedDate(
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
    return updatedDate || latestIsoDate([order.order_date, order.created_at]);
  }

  if (summary.code === 'settled_kept') {
    const keptUpdated = latestIsoDate([
      ...orderItems.filter((i) => i.decision === 'keep').map((i) => i.updated_at),
      order.updated_at,
    ]);
    if (keptUpdated) return keptUpdated;

    const deliverDate = latestIsoDate(orderShipments.map((s) => s.deliver_date));
    return deliverDate || latestIsoDate([order.order_date, order.created_at]);
  }

  // Cancelled or manually archived
  const statusUpdated = latestIsoDate([
    ...orderReturns.map((r) => r.refunded_date),
    order.updated_at,
    ...orderItems.map((i) => i.updated_at),
  ]);
  return statusUpdated || latestIsoDate([order.order_date, order.created_at]);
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

interface ArchiveMonthGroup<T> {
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

interface OrdersViewClassification {
  sections: Record<OrdersSectionKey, ClassifiedOrderEntry[]>;
  archived: ClassifiedOrderEntry[];
  archivedByMonth: ArchiveMonthGroup<ClassifiedOrderEntry>[];
  all: ClassifiedOrderEntry[];
}

function groupByOrderId<T extends { order_id: string }>(rows: readonly T[]): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const list = map.get(row.order_id);
    if (list) list.push(row);
    else map.set(row.order_id, [row]);
  }
  return map;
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

  const itemsByOrder = groupByOrderId(items);
  const shipmentsByOrder = groupByOrderId(shipments);
  const returnsByOrder = groupByOrderId(returns);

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
      completedOutcome: deriveCompletedOutcome(order, orderReturns, summary),
      steppers: deriveOrderSectionSteppers(section, summary, orderReturns, locale),
      unitBreakdown: deriveUnitBreakdown(summary, locale),
      merchantGroup: resolveOrderMerchant(order, entityMap, dict.app.unknownMerchant),
      cardGroup: resolveOrderPaymentCard(order, entityMap, dict.app.unknownCard),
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

  const sortCompletedDesc = (a: ClassifiedOrderEntry, b: ClassifiedOrderEntry) =>
    (b.completedDate || b.order.order_date || '').localeCompare(
      a.completedDate || a.order.order_date || '',
    ) || sortActiveDesc(a, b);

  sections.deliveries.sort(sortActiveDesc);
  sections.keep_or_return.sort(sortActiveDesc);
  sections.return_dropoff.sort(sortActiveDesc);
  sections.return_processing.sort(sortActiveDesc);
  sections.completed.sort(sortCompletedDesc);
  archived.sort(sortCompletedDesc);

  return {
    sections,
    archived,
    archivedByMonth: groupArchivedByMonth(
      archived,
      (entry) => entry.completedDate || entry.order.order_date,
    ),
    all,
  };
}
