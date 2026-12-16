import type {
  EntityRecord,
  ItemRecord,
  OrderRecord,
  ReturnRecord,
  ReturnStatus,
  ShipmentRecord,
} from '../../../types/domain';
import { getOrderDisplayTitle } from '../../../lib/orderTitle';
import {
  resolveReturnCarrier,
  resolveShipmentCarrier,
  type ResolvedEntityGroup,
} from '../../../lib/google/schema';
import {
  isProcessingReturnStatus,
  isReturnSettled,
  type ClassifiedOrderEntry,
  type OrdersSectionKey,
} from '../../../lib/statusEngine';

export type OrdersSubView = 'main' | 'archive';

export interface OrdersViewSessionState {
  subView: OrdersSubView;
  query: string;
  archiveQuery: string;
  collapsedSections: Partial<Record<OrdersSectionKey, boolean>>;
  searchCollapsedSections: Partial<Record<OrdersSectionKey, boolean>>;
  collapsedArchiveMonths: Record<string, boolean>;
  archiveSearchCollapsed: Record<string, boolean>;
}

function createDefaultSessionState(): OrdersViewSessionState {
  return {
    subView: 'main',
    query: '',
    archiveQuery: '',
    collapsedSections: {},
    searchCollapsedSections: {},
    collapsedArchiveMonths: {},
    archiveSearchCollapsed: {},
  };
}

const ordersViewSessionByWorkspace = new Map<string, OrdersViewSessionState>();

/** Reads persisted OrdersView UI state (sub-view, queries, collapsed sections) for a workspace across tab switches. */
export function getOrdersViewSessionState(
  workspaceId: string,
): OrdersViewSessionState | undefined {
  return ordersViewSessionByWorkspace.get(workspaceId);
}

/** Merges a partial patch into a workspace's persisted OrdersView session state. */
export function setOrdersViewSessionState(
  workspaceId: string,
  patch: Partial<OrdersViewSessionState>,
): OrdersViewSessionState {
  const prev = ordersViewSessionByWorkspace.get(workspaceId) ?? createDefaultSessionState();
  const next: OrdersViewSessionState = { ...prev, ...patch };
  ordersViewSessionByWorkspace.set(workspaceId, next);
  return next;
}

/** Clears persisted OrdersView session state for one workspace (or all workspaces when omitted). */
export function resetOrdersViewSessionState(workspaceId?: string): void {
  if (workspaceId) {
    ordersViewSessionByWorkspace.delete(workspaceId);
  } else {
    ordersViewSessionByWorkspace.clear();
  }
}

interface OrderRowTrackingInfo {
  carrier: string;
  trackingNumber: string;
  trackingUrl: string;
  extraCount: number;
}

const PROCESSING_STATUS_RANK: Partial<Record<ReturnStatus, number>> = {
  shipped: 0,
  delivered: 1,
  return_completed: 2,
};

/**
 * Returns true only when an order has a positive finite total amount to display.
 * Hides 0, null, undefined, and NaN so `Amount TBD` / `$0.00` / `—` never appear on list rows (`R3d`).
 */
export function hasDisplayableOrderAmount(amount: number | null | undefined): amount is number {
  return amount !== null && amount !== undefined && Number.isFinite(amount) && amount > 0;
}

/**
 * Builds the canonical display title for an order:
 * - Preserves any non-empty custom `order.title` verbatim (consistent with `getOrderDisplayTitle`
 *   in Inbox / ShipmentDetailSheet / ReturnDetailSheet and never doubles merchants after a rename).
 * - When `order.title` is empty, auto-generates using the resolved canonical merchant name
 *   (`resolveOrderMerchant`) so entity renames propagate cleanly.
 */
export function buildCanonicalOrderTitle(
  order: Pick<OrderRecord, 'merchant' | 'title'>,
  items: readonly ItemRecord[],
  merchantGroup: ResolvedEntityGroup,
): string {
  const custom = (order.title ?? '').trim();
  if (custom) {
    return custom;
  }
  const canonicalMerchant =
    merchantGroup.groupKey !== 'unknown' ? merchantGroup.displayName.trim() : '';
  return getOrderDisplayTitle(
    { merchant: canonicalMerchant || order.merchant, title: '' },
    [...items],
  );
}

/**
 * Matches an order entry against the `J1` search query using canonical merchant/card/carrier names
 * (resolved via `Entities`), order title, item names/variants/SKUs/sizes, tracking/RMA/order numbers,
 * and notes.
 */
export function matchesOrderSearch(
  entry: ClassifiedOrderEntry,
  rawQuery: string,
  entityMap: ReadonlyMap<string, EntityRecord>,
): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;

  const displayTitle = buildCanonicalOrderTitle(entry.order, entry.items, entry.merchantGroup);
  const parts: string[] = [
    entry.merchantGroup.groupKey !== 'unknown' ? entry.merchantGroup.displayName : '',
    entry.order.merchant,
    entry.cardGroup.groupKey !== 'unknown' ? entry.cardGroup.displayName : '',
    entry.order.card,
    entry.order.title,
    displayTitle,
    entry.order.order_number,
    entry.order.notes,
  ];

  for (const item of entry.items) {
    parts.push(item.name, item.variant, item.sku, item.size, item.category);
  }

  for (const shipment of entry.shipments) {
    const resolvedCarrier = resolveShipmentCarrier(shipment, entityMap);
    parts.push(
      resolvedCarrier.groupKey !== 'unknown' ? resolvedCarrier.displayName : '',
      shipment.carrier,
      shipment.tracking_number,
      shipment.label,
    );
  }

  for (const ret of entry.returns) {
    const resolvedCarrier = resolveReturnCarrier(ret, entityMap);
    parts.push(
      resolvedCarrier.groupKey !== 'unknown' ? resolvedCarrier.displayName : '',
      ret.carrier,
      ret.tracking_number,
      ret.rma_number,
    );
  }

  return parts.join(' ').toLowerCase().includes(q);
}

/**
 * Selects the tracking pill descriptor for an Orders list row (`R3d`):
 * - Shown ONLY in `deliveries` (active non-delivered forward parcels) and `return_processing`
 *   (active processing mail returns) when tracking actually exists.
 * - NEVER shown in `keep_or_return`, `return_dropoff`, `completed`, or `archive`.
 */
export function selectOrderRowTracking(
  section: OrdersSectionKey,
  shipments: readonly ShipmentRecord[],
  returns: readonly ReturnRecord[],
  entityMap: ReadonlyMap<string, EntityRecord>,
  query = '',
): OrderRowTrackingInfo | null {
  if (section !== 'deliveries' && section !== 'return_processing') {
    return null;
  }

  const q = query.trim().toLowerCase();

  if (section === 'deliveries') {
    const activeTracked = shipments.filter(
      (s) => s.status !== 'delivered' && Boolean(s.tracking_number.trim() || s.tracking_url.trim()),
    );
    if (activeTracked.length === 0) return null;

    const sorted = [...activeTracked].sort((a, b) => {
      if (q) {
        const aCarrier = resolveShipmentCarrier(a, entityMap).displayName.toLowerCase();
        const bCarrier = resolveShipmentCarrier(b, entityMap).displayName.toLowerCase();
        const aMatch =
          a.tracking_number.toLowerCase().includes(q) || aCarrier.includes(q) ? 0 : 1;
        const bMatch =
          b.tracking_number.toLowerCase().includes(q) || bCarrier.includes(q) ? 0 : 1;
        if (aMatch !== bMatch) return aMatch - bMatch;
      }
      const aRank = a.status === 'shipped' ? 0 : 1;
      const bRank = b.status === 'shipped' ? 0 : 1;
      return aRank - bRank;
    });

    const primary = sorted[0];
    const resolvedCarrier = resolveShipmentCarrier(primary, entityMap);
    return {
      carrier: resolvedCarrier.groupKey !== 'unknown' ? resolvedCarrier.displayName : '',
      trackingNumber: primary.tracking_number.trim(),
      trackingUrl: primary.tracking_url.trim(),
      extraCount: sorted.length - 1,
    };
  }

  const processingTracked = returns.filter(
    (r) =>
      !isReturnSettled(r) &&
      isProcessingReturnStatus(r.status) &&
      r.return_method === 'mail' &&
      Boolean(r.tracking_number.trim() || r.tracking_url.trim()),
  );
  if (processingTracked.length === 0) return null;

  const sorted = [...processingTracked].sort((a, b) => {
    if (q) {
      const aCarrier = resolveReturnCarrier(a, entityMap).displayName.toLowerCase();
      const bCarrier = resolveReturnCarrier(b, entityMap).displayName.toLowerCase();
      const aMatch =
        a.tracking_number.toLowerCase().includes(q) || aCarrier.includes(q) ? 0 : 1;
      const bMatch =
        b.tracking_number.toLowerCase().includes(q) || bCarrier.includes(q) ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
    }
    const aRank = PROCESSING_STATUS_RANK[a.status] ?? 9;
    const bRank = PROCESSING_STATUS_RANK[b.status] ?? 9;
    return aRank - bRank;
  });

  const primary = sorted[0];
  const resolvedCarrier = resolveReturnCarrier(primary, entityMap);
  return {
    carrier: resolvedCarrier.groupKey !== 'unknown' ? resolvedCarrier.displayName : '',
    trackingNumber: primary.tracking_number.trim(),
    trackingUrl: primary.tracking_url.trim(),
    extraCount: sorted.length - 1,
  };
}

/**
 * Resolves `F1` collapse state for a section:
 * - In default view (`!isSearching`), respects the user's `collapsedMap`.
 * - During active search (`isSearching`), sections with matches auto-expand unless
 *   explicitly collapsed again for the current query (`searchCollapsedMap`).
 */
export function resolveSectionCollapsed(
  sectionKey: string,
  isSearching: boolean,
  collapsedMap: Readonly<Record<string, boolean | undefined>>,
  searchCollapsedMap: Readonly<Record<string, boolean | undefined>>,
): boolean {
  return isSearching ? Boolean(searchCollapsedMap[sectionKey]) : Boolean(collapsedMap[sectionKey]);
}
