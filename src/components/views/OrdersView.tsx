import { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, ChevronLeft, CreditCard, FileDown, Plus, Search, X } from 'lucide-react';
import type {
  EntityRecord,
  ItemRecord,
  OrderRecord,
  ReturnRecord,
  ReturnStatus,
  ShipmentRecord,
} from '../../types/domain';
import { formatUsd } from '../../lib/id';
import { getOrderDisplayTitle } from '../../lib/orderTitle';
import {
  buildEntityMap,
  resolveReturnCarrier,
  resolveShipmentCarrier,
  type ResolvedEntityGroup,
} from '../../lib/google/schema';
import {
  classifyOrdersForView,
  groupArchivedByMonth,
  isProcessingReturnStatus,
  isReturnSettled,
  ORDERS_SECTION_ORDER,
  type ClassifiedOrderEntry,
  type OrdersSectionKey,
} from '../../lib/statusEngine';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { OrderTitleText } from '../ui/OrderTitleText';
import { SectionHeaderA3 } from '../ui/SectionHeaderA3';
import { CompletedOutcomeTag, MicroStepperStackLD1 } from '../ui/MicroStepperLD1';
import { UnitChipsC1 } from '../ui/UnitChipsC1';
import { TrackingLinkWithCopy } from '../ui/TrackingLinkWithCopy';
import { ReturnCountdownS5a } from '../ui/ReturnCountdownS5a';
import { InteractiveRow, RowChevronU2b } from '../ui/RowChevronU2b';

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

export interface OrdersViewProps {
  /** Optional initial sub-view (overrides persisted session state when explicitly provided). */
  initialSubView?: OrdersSubView;
  /** Optional initial search query for main Orders view. */
  initialQuery?: string;
  /** Optional initial search query for Archive sub-view. */
  initialArchiveQuery?: string;
  /** Optional initial collapsed map for main Orders sections. */
  initialCollapsedSections?: Partial<Record<OrdersSectionKey, boolean>>;
  /** Optional initial collapsed map for Archive month groups. */
  initialCollapsedArchiveMonths?: Record<string, boolean>;
  /** Optional reference timestamp in ms for deterministic 7-day archive cutoff & S5a countdown. */
  nowMs?: number;
}

export interface OrderRowTrackingInfo {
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

  // section === 'return_processing'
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

interface OrderListRowProps {
  entry: ClassifiedOrderEntry;
  section: OrdersSectionKey;
  entityMap: ReadonlyMap<string, EntityRecord>;
  query: string;
  onOpenOrder: (orderId: string) => void;
}

function OrderListRow({ entry, section, entityMap, query, onOpenOrder }: OrderListRowProps) {
  const displayTitle = buildCanonicalOrderTitle(entry.order, entry.items, entry.merchantGroup);
  const trackingInfo = selectOrderRowTracking(
    section,
    entry.shipments,
    entry.returns,
    entityMap,
    query,
  );
  const showCard = section === 'return_processing' && entry.cardGroup.groupKey !== 'unknown';
  const showAmount = hasDisplayableOrderAmount(entry.order.total_amount);
  const hasChips = entry.unitBreakdown.length > 0;
  const hasMeta = hasChips || Boolean(trackingInfo) || showCard;
  const hasStatusVisual =
    section === 'completed' ? Boolean(entry.completedOutcome) : entry.steppers.length > 0;
  const hasStatusMobile = section !== 'keep_or_return' && hasStatusVisual;

  return (
    <InteractiveRow
      onActivate={() => onOpenOrder(entry.order.order_id)}
      ariaLabel={displayTitle}
      data-testid={`order-row-${entry.order.order_id}`}
      className="grid grid-cols-[minmax(0,1fr)_auto_16px] md:grid-cols-[minmax(0,1fr)_196px_104px_16px] items-center gap-x-2 md:gap-x-4 gap-y-1.5 px-3.5 py-3 md:px-4 md:py-3.5 text-left transition-colors hover:bg-black/[0.02] active:bg-black/[0.035]"
    >
      {/* Left Main Title (Canonical Merchant | Product) */}
      <div
        className={`col-start-1 row-start-1 min-w-0 ${hasMeta ? 'md:self-end' : 'md:self-center'}`}
      >
        <OrderTitleText
          title={displayTitle}
          className="block truncate text-[14.5px] leading-snug tracking-tight text-[#1C1C1E]"
        />
      </div>

      {/* Fixed Right-of-Center Status Column (`w-[196px]` on desktop, empty 0-step slot for Keep or Return) */}
      <div
        data-orders-status-col="true"
        data-orders-section={section}
        data-status-empty={hasStatusVisual ? 'false' : 'true'}
        className={`col-start-1 row-start-2 min-w-0 md:col-start-2 md:row-start-1 ${
          hasMeta ? 'md:row-span-2' : 'md:row-span-1'
        } md:w-[196px] md:shrink-0 md:self-center ${
          hasStatusMobile
            ? 'flex items-center md:justify-end'
            : 'hidden md:flex md:items-center md:justify-end'
        }`}
      >
        {section === 'completed' ? (
          entry.completedOutcome ? (
            <CompletedOutcomeTag
              outcome={entry.completedOutcome}
              className="w-[106px] md:w-[114px]"
            />
          ) : null
        ) : entry.steppers.length > 0 ? (
          <MicroStepperStackLD1 steppers={entry.steppers} size="responsive" />
        ) : null}
      </div>

      {/* Pruned Row Meta: C1 Unit Chips + Tracking (Deliveries & Return Processing only) + Card (Return Processing only) */}
      {hasMeta && (
        <div
          data-orders-meta="true"
          className={`col-span-3 flex min-w-0 flex-wrap items-center gap-1.5 ${
            hasStatusMobile ? 'row-start-3' : 'row-start-2'
          } md:col-span-1 md:col-start-1 md:row-start-2 md:self-start`}
        >
          <UnitChipsC1 chips={entry.unitBreakdown} />

          {trackingInfo && (
            <div className="inline-flex max-w-full min-w-0 items-center gap-1">
              <TrackingLinkWithCopy
                carrier={trackingInfo.carrier}
                trackingNumber={trackingInfo.trackingNumber}
                trackingUrl={trackingInfo.trackingUrl}
                compact
                truncate
              />
              {trackingInfo.extraCount > 0 && (
                <span
                  data-tracking-extra-count={trackingInfo.extraCount}
                  className="inline-flex h-[21px] shrink-0 items-center rounded-[5px] bg-[#F2F3F6] px-1.5 text-[11px] font-medium tabular-nums text-[#71717A]"
                >
                  +{trackingInfo.extraCount}
                </span>
              )}
            </div>
          )}

          {showCard && (
            <span
              data-order-card="true"
              title={entry.cardGroup.displayName}
              className="inline-flex h-[21px] max-w-full min-w-0 items-center gap-1 rounded-[5px] bg-[#F2F3F6] px-2 text-[11px] font-medium text-[#52525B]"
            >
              <CreditCard
                className="h-3 w-3 shrink-0 text-[#71717A]"
                strokeWidth={1.85}
                aria-hidden="true"
              />
              <span className="min-w-0 truncate leading-[1.3]">
                {entry.cardGroup.displayName}
              </span>
            </span>
          )}
        </div>
      )}

      {/* Right Column: Formatted Amount (hidden if <= 0 / null) + S5a Countdown below amount */}
      <div
        data-orders-right-col="true"
        className={`col-start-2 row-start-1 ${
          hasStatusMobile ? 'row-span-2' : 'row-span-1'
        } md:col-start-3 md:row-start-1 ${
          hasMeta ? 'md:row-span-2' : 'md:row-span-1'
        } flex flex-col items-end justify-center gap-1 md:w-[104px] md:shrink-0`}
      >
        {showAmount && (
          <span
            data-order-amount="true"
            className="whitespace-nowrap text-[14px] font-semibold tabular-nums tracking-tight text-[#1C1C1E]"
          >
            {formatUsd(entry.order.total_amount)}
          </span>
        )}
        <ReturnCountdownS5a countdown={entry.countdown} />
      </div>

      {/* Trailing Expand Chevron (`U2b`) */}
      <div
        className={`col-start-3 row-start-1 ${
          hasStatusMobile ? 'row-span-2' : 'row-span-1'
        } md:col-start-4 md:row-start-1 ${
          hasMeta ? 'md:row-span-2' : 'md:row-span-1'
        } flex items-center justify-end`}
      >
        <RowChevronU2b size="md" />
      </div>
    </InteractiveRow>
  );
}

export function OrdersView({
  initialSubView,
  initialQuery,
  initialArchiveQuery,
  initialCollapsedSections,
  initialCollapsedArchiveMonths,
  nowMs,
}: OrdersViewProps) {
  const { locale, dict, fmt } = useI18n();
  const { activeWorkspace, snapshot, openOrderDetail, setNewOrderSheetOpen, setImportSheetOpen } =
    useAppStore();

  const workspaceId = activeWorkspace?.id ?? '';
  const savedSession = workspaceId ? ordersViewSessionByWorkspace.get(workspaceId) : undefined;

  const [subView, setSubView] = useState<OrdersSubView>(
    () => initialSubView ?? savedSession?.subView ?? 'main',
  );
  const [query, setQuery] = useState<string>(() => initialQuery ?? savedSession?.query ?? '');
  const [archiveQuery, setArchiveQuery] = useState<string>(
    () => initialArchiveQuery ?? savedSession?.archiveQuery ?? '',
  );
  const [collapsedSections, setCollapsedSections] = useState<
    Partial<Record<OrdersSectionKey, boolean>>
  >(() => initialCollapsedSections ?? savedSession?.collapsedSections ?? {});
  const [searchCollapsedSections, setSearchCollapsedSections] = useState<
    Partial<Record<OrdersSectionKey, boolean>>
  >(() => savedSession?.searchCollapsedSections ?? {});
  const [collapsedArchiveMonths, setCollapsedArchiveMonths] = useState<Record<string, boolean>>(
    () => initialCollapsedArchiveMonths ?? savedSession?.collapsedArchiveMonths ?? {},
  );
  const [archiveSearchCollapsed, setArchiveSearchCollapsed] = useState<Record<string, boolean>>(
    () => savedSession?.archiveSearchCollapsed ?? {},
  );

  // When switching workspaces while OrdersView remains mounted, load the new workspace's session state
  const prevWorkspaceIdRef = useRef(workspaceId);
  useEffect(() => {
    if (prevWorkspaceIdRef.current === workspaceId) return;
    prevWorkspaceIdRef.current = workspaceId;
    const next = workspaceId ? ordersViewSessionByWorkspace.get(workspaceId) : undefined;
    setSubView(next?.subView ?? 'main');
    setQuery(next?.query ?? '');
    setArchiveQuery(next?.archiveQuery ?? '');
    setCollapsedSections(next?.collapsedSections ?? {});
    setSearchCollapsedSections(next?.searchCollapsedSections ?? {});
    setCollapsedArchiveMonths(next?.collapsedArchiveMonths ?? {});
    setArchiveSearchCollapsed(next?.archiveSearchCollapsed ?? {});
  }, [workspaceId]);

  const entityMap = useMemo(
    () => buildEntityMap(snapshot?.entities ?? []),
    [snapshot?.entities],
  );

  const classification = useMemo(() => {
    if (!snapshot) return null;
    return classifyOrdersForView(
      snapshot.orders,
      snapshot.items,
      snapshot.shipments,
      snapshot.returns,
      {
        nowMs,
        locale,
        entities: snapshot.entities,
      },
    );
  }, [snapshot, locale, nowMs]);

  const isSearching = query.trim().length > 0;
  const isArchiveSearching = archiveQuery.trim().length > 0;

  const filteredSections = useMemo(() => {
    if (!classification) return null;
    if (!isSearching) return classification.sections;

    return {
      deliveries: classification.sections.deliveries.filter((e) =>
        matchesOrderSearch(e, query, entityMap),
      ),
      keep_or_return: classification.sections.keep_or_return.filter((e) =>
        matchesOrderSearch(e, query, entityMap),
      ),
      return_dropoff: classification.sections.return_dropoff.filter((e) =>
        matchesOrderSearch(e, query, entityMap),
      ),
      return_processing: classification.sections.return_processing.filter((e) =>
        matchesOrderSearch(e, query, entityMap),
      ),
      completed: classification.sections.completed.filter((e) =>
        matchesOrderSearch(e, query, entityMap),
      ),
    };
  }, [classification, isSearching, query, entityMap]);

  const matchingArchivedForMainSearch = useMemo(() => {
    if (!classification) return [];
    if (!isSearching) return classification.archived;
    return classification.archived.filter((e) => matchesOrderSearch(e, query, entityMap));
  }, [classification, isSearching, query, entityMap]);

  const archiveMonthGroups = useMemo(() => {
    if (!classification) return [];
    if (!isArchiveSearching) return classification.archivedByMonth;
    const filtered = classification.archived.filter((e) =>
      matchesOrderSearch(e, archiveQuery, entityMap),
    );
    return groupArchivedByMonth(filtered, (entry) => entry.completedDate || entry.order.order_date);
  }, [classification, isArchiveSearching, archiveQuery, entityMap]);

  if (!activeWorkspace || !snapshot || !classification || !filteredSections) return null;

  const persistSessionPatch = (patch: Partial<OrdersViewSessionState>) => {
    if (workspaceId) {
      setOrdersViewSessionState(workspaceId, patch);
    }
  };

  const handleMainQueryChange = (next: string) => {
    setQuery(next);
    setSearchCollapsedSections({});
    persistSessionPatch({ query: next, searchCollapsedSections: {} });
  };

  const handleArchiveQueryChange = (next: string) => {
    setArchiveQuery(next);
    setArchiveSearchCollapsed({});
    persistSessionPatch({ archiveQuery: next, archiveSearchCollapsed: {} });
  };

  const toggleMainSection = (key: OrdersSectionKey) => {
    if (isSearching) {
      const next = { ...searchCollapsedSections, [key]: !searchCollapsedSections[key] };
      setSearchCollapsedSections(next);
      persistSessionPatch({ searchCollapsedSections: next });
    } else {
      const next = { ...collapsedSections, [key]: !collapsedSections[key] };
      setCollapsedSections(next);
      persistSessionPatch({ collapsedSections: next });
    }
  };

  const toggleArchiveMonth = (monthKey: string) => {
    if (isArchiveSearching) {
      const next = { ...archiveSearchCollapsed, [monthKey]: !archiveSearchCollapsed[monthKey] };
      setArchiveSearchCollapsed(next);
      persistSessionPatch({ archiveSearchCollapsed: next });
    } else {
      const next = { ...collapsedArchiveMonths, [monthKey]: !collapsedArchiveMonths[monthKey] };
      setCollapsedArchiveMonths(next);
      persistSessionPatch({ collapsedArchiveMonths: next });
    }
  };

  const handleOpenArchive = () => {
    const nextArchiveQuery = isSearching ? query : '';
    setArchiveQuery(nextArchiveQuery);
    setArchiveSearchCollapsed({});
    setSubView('archive');
    persistSessionPatch({
      subView: 'archive',
      archiveQuery: nextArchiveQuery,
      archiveSearchCollapsed: {},
    });
  };

  const handleCloseArchive = () => {
    setSubView('main');
    persistSessionPatch({ subView: 'main' });
  };

  // ============================================================================
  // Standalone Archive Sub-View (`E5b` destination)
  // ============================================================================
  if (subView === 'archive') {
    return (
      <div data-orders-subview="archive" className="space-y-4">
        {/* Top bar: ‹ Orders back button + Archive title (no redundant count subtitle) */}
        <div className="space-y-1.5">
          <button
            type="button"
            data-archive-back="true"
            onClick={handleCloseArchive}
            className="inline-flex min-h-[36px] items-center gap-0.5 rounded-lg pr-2 text-[15px] font-semibold text-[#007AFF] transition hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007AFF]/40"
          >
            <ChevronLeft className="-ml-1 h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
            <span>{dict.orders.archive.backToOrders}</span>
          </button>
          <h1 className="text-[24px] font-bold tracking-tight text-[#1C1C1E] lg:text-[28px]">
            {dict.orders.archive.title}
          </h1>
        </div>

        {/* J1 Search Box ONLY */}
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8E8E93]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={archiveQuery}
            onChange={(e) => handleArchiveQueryChange(e.target.value)}
            placeholder={dict.orders.archive.searchPlaceholder}
            aria-label={dict.orders.archive.searchPlaceholder}
            className="w-full rounded-[12px] bg-black/[0.06] py-2.5 pl-10 pr-9 text-[#1C1C1E] placeholder:text-[#8E8E93] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
          />
          {archiveQuery && (
            <button
              type="button"
              onClick={() => handleArchiveQueryChange('')}
              aria-label={dict.app.cancel}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full bg-black/[0.12] p-0.5 text-white hover:bg-black/[0.2]"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* YYYY-MM Descending Month Sections */}
        {archiveMonthGroups.length === 0 ? (
          <div className="ios-card px-6 py-12 text-center text-[14px] text-[#8E8E93]">
            {isArchiveSearching ? dict.orders.archive.emptySearch : dict.orders.archive.empty}
          </div>
        ) : (
          <div className="space-y-5">
            {archiveMonthGroups.map(({ monthKey, entries }) => {
              const title =
                monthKey === 'undated' ? dict.orders.archive.undatedMonth : monthKey;
              const controlsId = `archive-month-${monthKey}`;
              const collapsed = resolveSectionCollapsed(
                monthKey,
                isArchiveSearching,
                collapsedArchiveMonths,
                archiveSearchCollapsed,
              );

              return (
                <section key={monthKey} data-archive-month={monthKey} className="space-y-2">
                  <SectionHeaderA3
                    title={title}
                    count={entries.length}
                    tone="completed"
                    icon={<Calendar className="h-3.5 w-3.5" strokeWidth={2} />}
                    collapsible
                    collapsed={collapsed}
                    controlsId={controlsId}
                    onToggleCollapse={() => toggleArchiveMonth(monthKey)}
                  />
                  {!collapsed && (
                    <div
                      id={controlsId}
                      className="ios-card divide-y divide-black/[0.06] overflow-hidden"
                    >
                      {entries.map((entry) => (
                        <OrderListRow
                          key={entry.order.order_id}
                          entry={entry}
                          section="completed"
                          entityMap={entityMap}
                          query={archiveQuery}
                          onOpenOrder={openOrderDetail}
                        />
                      ))}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // ============================================================================
  // Main 5-Section Orders View
  // ============================================================================
  const totalMainMatches = ORDERS_SECTION_ORDER.reduce(
    (sum, key) => sum + filteredSections[key].length,
    0,
  );
  const archivedLinkCount = isSearching
    ? matchingArchivedForMainSearch.length
    : classification.archived.length;

  return (
    <div data-orders-subview="main" className="space-y-4">
      {/* Desktop Top Bar: Title ONLY (no redundant count subtitle) + normal-sized actions */}
      <div className="hidden lg:flex lg:items-center lg:justify-between">
        <h1 className="text-[28px] font-bold tracking-tight text-[#1C1C1E]">{dict.nav.orders}</h1>
        {activeWorkspace.canEdit && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setImportSheetOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-2 text-[13px] font-semibold text-[#3A3A3C] shadow-sm ring-1 ring-black/[0.06] hover:bg-[#F2F2F7]"
            >
              <FileDown className="h-4 w-4 text-[#007AFF]" aria-hidden="true" />
              {dict.orders.importNoteBtn}
            </button>
            <button
              type="button"
              onClick={() => setNewOrderSheetOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#007AFF] px-4 py-2 text-[14px] font-semibold text-white shadow-sm hover:bg-[#0066D6]"
            >
              <Plus className="h-4 w-4 stroke-[2.5]" aria-hidden="true" />
              {dict.nav.newOrder}
            </button>
          </div>
        )}
      </div>

      {/* Mobile quick import trigger */}
      {activeWorkspace.canEdit && (
        <div className="flex items-center justify-end lg:hidden">
          <button
            type="button"
            onClick={() => setImportSheetOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-[12px] font-semibold text-[#007AFF] shadow-sm ring-1 ring-black/[0.06]"
          >
            <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
            {dict.orders.importNoteMobile}
          </button>
        </div>
      )}

      {/* J1 Search Box ONLY (NO status filter pills, NO Merchant/Card dropdowns) */}
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8E8E93]"
          aria-hidden="true"
        />
        <input
          type="search"
          value={query}
          onChange={(e) => handleMainQueryChange(e.target.value)}
          placeholder={dict.orders.searchPlaceholder}
          aria-label={dict.orders.searchPlaceholder}
          className="w-full rounded-[12px] bg-black/[0.06] py-2.5 pl-10 pr-9 text-[#1C1C1E] placeholder:text-[#8E8E93] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
        />
        {query && (
          <button
            type="button"
            onClick={() => handleMainQueryChange('')}
            aria-label={dict.app.cancel}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full bg-black/[0.12] p-0.5 text-white hover:bg-black/[0.2]"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {/* 5 Collapsible Workflow Sections (`F1` via `SectionHeaderA3`) */}
      {isSearching && totalMainMatches === 0 ? (
        <div className="ios-card px-6 py-12 text-center text-[14px] text-[#8E8E93]">
          {dict.orders.empty}
        </div>
      ) : (
        <div className="space-y-5">
          {ORDERS_SECTION_ORDER.map((sectionKey) => {
            const entries = filteredSections[sectionKey];
            if (isSearching && entries.length === 0) {
              return null;
            }

            const controlsId = `orders-section-${sectionKey}`;
            const collapsed = resolveSectionCollapsed(
              sectionKey,
              isSearching,
              collapsedSections,
              searchCollapsedSections,
            );

            return (
              <section key={sectionKey} data-orders-section-block={sectionKey} className="space-y-2">
                <SectionHeaderA3
                  title={dict.orders.sections[sectionKey]}
                  count={entries.length}
                  tone={sectionKey}
                  collapsible
                  collapsed={collapsed}
                  controlsId={controlsId}
                  onToggleCollapse={() => toggleMainSection(sectionKey)}
                />

                {entries.length > 0 && !collapsed && (
                  <div
                    id={controlsId}
                    className="ios-card divide-y divide-black/[0.06] overflow-hidden"
                  >
                    {entries.map((entry) => (
                      <OrderListRow
                        key={entry.order.order_id}
                        entry={entry}
                        section={sectionKey}
                        entityMap={entityMap}
                        query={query}
                        onOpenOrder={openOrderDetail}
                      />
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* E5b Footer Link -> Standalone Archive Sub-View */}
      {archivedLinkCount > 0 && (
        <div className="flex justify-center pb-4 pt-2">
          <button
            type="button"
            data-orders-archive-link="true"
            onClick={handleOpenArchive}
            className="rounded text-[13px] font-medium text-[#8E8E93] underline decoration-[#C7C7CC] underline-offset-4 transition-colors hover:text-[#007AFF] hover:decoration-[#007AFF] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007AFF]/40"
          >
            {fmt(dict.orders.archive.viewArchivedLink, { count: archivedLinkCount })}
          </button>
        </div>
      )}
    </div>
  );
}
