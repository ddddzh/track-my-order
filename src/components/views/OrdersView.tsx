import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Search, X } from 'lucide-react';
import { buildEntityMap } from '../../lib/google/schema';
import {
  classifyOrdersForView,
  groupArchivedByMonth,
  ORDERS_SECTION_ORDER,
  type OrdersSectionKey,
} from '../../lib/statusEngine';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { SectionHeaderA3 } from '../ui/SectionHeaderA3';
import { OrderListRow } from './orders/OrderListRow';
import { OrdersArchiveSubView } from './orders/OrdersArchiveSubView';
import {
  buildCanonicalOrderTitle,
  getOrdersViewSessionState,
  hasDisplayableOrderAmount,
  matchesOrderSearch,
  resetOrdersViewSessionState,
  resolveSectionCollapsed,
  selectOrderRowTracking,
  setOrdersViewSessionState,
  type OrdersSubView,
  type OrdersViewSessionState,
} from './orders/ordersViewHelpers';

export {
  buildCanonicalOrderTitle,
  getOrdersViewSessionState,
  hasDisplayableOrderAmount,
  matchesOrderSearch,
  resetOrdersViewSessionState,
  resolveSectionCollapsed,
  selectOrderRowTracking,
  setOrdersViewSessionState,
};

interface OrdersViewProps {
  initialSubView?: OrdersSubView;
  initialQuery?: string;
  initialArchiveQuery?: string;
  initialCollapsedSections?: Partial<Record<OrdersSectionKey, boolean>>;
  initialCollapsedArchiveMonths?: Record<string, boolean>;
  nowMs?: number;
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
  const { activeWorkspace, snapshot, openOrderDetail, setNewOrderSheetOpen } = useAppStore();

  const workspaceId = activeWorkspace?.id ?? '';
  const savedSession = workspaceId ? getOrdersViewSessionState(workspaceId) : undefined;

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

  const prevWorkspaceIdRef = useRef(workspaceId);
  useEffect(() => {
    if (prevWorkspaceIdRef.current === workspaceId) return;
    prevWorkspaceIdRef.current = workspaceId;
    const next = workspaceId ? getOrdersViewSessionState(workspaceId) : undefined;
    setSubView(next?.subView ?? 'main');
    setQuery(next?.query ?? '');
    setArchiveQuery(next?.archiveQuery ?? '');
    setCollapsedSections(next?.collapsedSections ?? {});
    setSearchCollapsedSections(next?.searchCollapsedSections ?? {});
    setCollapsedArchiveMonths(next?.collapsedArchiveMonths ?? {});
    setArchiveSearchCollapsed(next?.archiveSearchCollapsed ?? {});
  }, [workspaceId]);

  const entityMap = useMemo(() => buildEntityMap(snapshot?.entities ?? []), [snapshot?.entities]);

  const classification = useMemo(() => {
    if (!snapshot) return null;
    return classifyOrdersForView(
      snapshot.orders,
      snapshot.items,
      snapshot.shipments,
      snapshot.returns,
      { nowMs, locale, entities: snapshot.entities },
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

  if (subView === 'archive') {
    return (
      <OrdersArchiveSubView
        archiveQuery={archiveQuery}
        isArchiveSearching={isArchiveSearching}
        archiveMonthGroups={archiveMonthGroups}
        collapsedArchiveMonths={collapsedArchiveMonths}
        archiveSearchCollapsed={archiveSearchCollapsed}
        entityMap={entityMap}
        onCloseArchive={() => {
          setSubView('main');
          persistSessionPatch({ subView: 'main' });
        }}
        onArchiveQueryChange={handleArchiveQueryChange}
        onToggleArchiveMonth={toggleArchiveMonth}
        onOpenOrder={openOrderDetail}
      />
    );
  }

  const totalMainMatches = ORDERS_SECTION_ORDER.reduce(
    (sum, key) => sum + filteredSections[key].length,
    0,
  );
  const archivedLinkCount = isSearching
    ? matchingArchivedForMainSearch.length
    : classification.archived.length;

  return (
    <div data-orders-subview="main" className="space-y-4">
      <div className="hidden lg:flex lg:items-center lg:justify-between">
        <h1 className="text-[28px] font-bold tracking-tight text-[#1C1C1E]">{dict.nav.orders}</h1>
        {activeWorkspace.canEdit && (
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
