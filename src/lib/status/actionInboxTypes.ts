import type {
  ItemRecord,
  OrderRecord,
  ReturnRecord,
  ShipmentRecord,
} from '../../types/domain';
import type { ResolvedEntityGroup } from '../google/schema';
import type { ReturnWindowInfo, S5aCountdownDisplay } from '../returnWindow';
import type { MicroStepperDescriptor } from './microSteppers';
import type { ExtendedOrderSummary, UnitBreakdownChip } from './orderSummary';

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

interface FoldedListResult<T> {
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
  // Legacy fields preserved 100% for backward compatibility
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

export interface IndexedInboxRecords {
  orderMap: Map<string, OrderRecord>;
  shipmentById: Map<string, ShipmentRecord>;
  returnById: Map<string, ReturnRecord>;
  itemsByOrder: Map<string, ItemRecord[]>;
  itemsByShipmentList: Map<string, ItemRecord[]>;
  itemsByShipmentQty: Map<string, number>;
  itemsByReturnQty: Map<string, number>;
  shipmentsByOrder: Map<string, ShipmentRecord[]>;
  returnsByOrder: Map<string, ReturnRecord[]>;
}

export interface OrderInboxMeta {
  order: OrderRecord;
  summary: ExtendedOrderSummary;
  windowInfo: ReturnWindowInfo;
  countdown: S5aCountdownDisplay;
  unitBreakdown: UnitBreakdownChip[];
  deliveredUndecidedItemIds: string[];
  unassignedUndecidedUnits: number;
}

/**
 * Computes deduplicated Inbox nav badge count across all 6 C3 sections:
 * counts each actionable task row once without double-counting `expiring_soon`
 * orders that are already represented in `keep_or_return` or `return_dropoff`.
 */
export function computeInboxBadgeCount(sections: ActionInboxSections): number {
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

export function countUniqueInboxOrders(
  entryLists: ReadonlyArray<ReadonlyArray<{ order: OrderRecord }>>,
): number {
  const uniqueOrders = new Set<string>();
  for (const list of entryLists) {
    for (const entry of list) {
      uniqueOrders.add(entry.order.order_id);
    }
  }
  return uniqueOrders.size;
}
