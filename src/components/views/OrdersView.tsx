import { useMemo, useState } from 'react';
import { ChevronRight, FileDown, Plus, Search, X } from 'lucide-react';
import { formatUsd } from '../../lib/id';
import { computeReturnWindow } from '../../lib/returnWindow';
import { getOrderDisplayTitle } from '../../lib/orderTitle';
import { deriveOrderSummary } from '../../lib/statusEngine';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { OrderTitleText } from '../ui/OrderTitleText';
import { OrderStatusBadge, ReturnWindowBadge } from '../orders/StatusBadge';

type FilterMode = 'all' | 'active' | 'pending_decision' | 'returning' | 'settled';

export function OrdersView() {
  const { locale, dict, fmt } = useI18n();
  const { activeWorkspace, snapshot, openOrderDetail, setNewOrderSheetOpen, setImportSheetOpen } =
    useAppStore();

  const [query, setQuery] = useState('');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [cardFilter, setCardFilter] = useState('');

  const enrichedOrders = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.orders
      .map((order) => {
        const items = snapshot.items.filter((i) => i.order_id === order.order_id);
        const shipments = snapshot.shipments.filter((s) => s.order_id === order.order_id);
        const returns = snapshot.returns.filter((r) => r.order_id === order.order_id);
        const summary = deriveOrderSummary(order, items, shipments, returns, locale);
        const windowInfo = computeReturnWindow(order, shipments, undefined, locale);
        const displayTitle = getOrderDisplayTitle(order, items);
        return { order, items, shipments, returns, summary, windowInfo, displayTitle };
      })
      .sort((a, b) => (b.order.order_date || '').localeCompare(a.order.order_date || ''));
  }, [snapshot, locale]);

  const uniqueCards = useMemo(() => {
    const set = new Set<string>();
    for (const e of enrichedOrders) {
      if (e.order.card) set.add(e.order.card);
    }
    return Array.from(set);
  }, [enrichedOrders]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return enrichedOrders.filter(({ order, items, shipments, returns, summary, displayTitle }) => {
      if (filterMode === 'active' && summary.isSettled) return false;
      if (filterMode === 'pending_decision' && summary.undecidedUnits === 0) return false;
      if (filterMode === 'returning' && summary.code !== 'return_in_progress') return false;
      if (filterMode === 'settled' && !summary.isSettled) return false;
      if (cardFilter && order.card !== cardFilter) return false;

      if (!q) return true;
      const haystack = [
        order.merchant,
        order.title,
        displayTitle,
        order.order_number,
        order.card,
        order.notes,
        ...items.map((i) => `${i.name} ${i.variant} ${i.sku} ${i.size}`),
        ...shipments.map((s) => `${s.carrier} ${s.tracking_number}`),
        ...returns.map((r) => `${r.carrier} ${r.tracking_number} ${r.rma_number}`),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [enrichedOrders, filterMode, cardFilter, query]);

  if (!activeWorkspace || !snapshot) return null;

  return (
    <div className="space-y-4">
      <div className="hidden lg:flex lg:items-end lg:justify-between">
        <div>
          <h1 className="text-[28px] font-bold tracking-tight text-[#1C1C1E]">{dict.nav.orders}</h1>
          <p className="mt-0.5 text-[14px] text-[#8E8E93]">
            {fmt(dict.orders.subtitle, { count: enrichedOrders.length })}
          </p>
        </div>
        {activeWorkspace.canEdit && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setImportSheetOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-white px-3.5 py-2 text-[13px] font-semibold text-[#3A3A3C] shadow-sm ring-1 ring-black/[0.06] hover:bg-[#F2F2F7]"
            >
              <FileDown className="h-4 w-4 text-[#007AFF]" />
              {dict.orders.importNoteBtn}
            </button>
            <button
              type="button"
              onClick={() => setNewOrderSheetOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#007AFF] px-4 py-2 text-[14px] font-semibold text-white shadow-sm hover:bg-[#0066D6]"
            >
              <Plus className="h-4 w-4 stroke-[2.5]" />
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
            <FileDown className="h-3.5 w-3.5" />
            {dict.orders.importNoteMobile}
          </button>
        </div>
      )}

      {/* iOS Search Bar */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8E8E93]" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={dict.orders.searchPlaceholder}
          className="w-full rounded-[12px] bg-black/[0.06] py-2.5 pl-10 pr-9 text-[#1C1C1E] placeholder:text-[#8E8E93] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full bg-black/[0.12] p-0.5 text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* iOS Filter Capsules */}
      <div className="scrollbar-none flex items-center gap-2 overflow-x-auto pb-0.5">
        {(
          [
            { id: 'all', label: dict.orders.filterAll },
            { id: 'active', label: dict.orders.filterActive },
            { id: 'pending_decision', label: dict.orders.filterDecide },
            { id: 'returning', label: dict.orders.filterReturning },
            { id: 'settled', label: dict.orders.filterSettled },
          ] as Array<{ id: FilterMode; label: string }>
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setFilterMode(tab.id)}
            className={`shrink-0 rounded-full px-3.5 py-1.5 text-[13px] font-semibold transition ${
              filterMode === tab.id
                ? 'bg-[#1C1C1E] text-white'
                : 'bg-white text-[#48484A] shadow-sm ring-1 ring-black/[0.06]'
            }`}
          >
            {tab.label}
          </button>
        ))}

        {uniqueCards.length > 1 && (
          <select
            value={cardFilter}
            onChange={(e) => setCardFilter(e.target.value)}
            className="ml-auto shrink-0 rounded-full bg-white px-3 py-1.5 text-[12px] font-medium text-[#48484A] shadow-sm ring-1 ring-black/[0.06] focus:outline-none"
          >
            <option value="">{dict.orders.allCards}</option>
            {uniqueCards.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Grouped Order List */}
      {filtered.length === 0 ? (
        <div className="ios-card px-6 py-12 text-center text-[14px] text-[#8E8E93]">
          {dict.orders.empty}
        </div>
      ) : (
        <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
          {filtered.map(({ order, summary, windowInfo, displayTitle }) => (
            <button
              key={order.order_id}
              type="button"
              onClick={() => openOrderDetail(order.order_id)}
              className="flex w-full items-center justify-between gap-3 px-4 py-4 text-left transition hover:bg-black/[0.02] active:bg-black/[0.04]"
            >
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <OrderTitleText
                    title={displayTitle}
                    className="text-[15px] leading-snug tracking-tight text-[#1C1C1E]"
                  />
                  <OrderStatusBadge code={summary.code} label={summary.label} />
                  {!summary.isSettled && <ReturnWindowBadge info={windowInfo} />}
                </div>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12px] text-[#8E8E93]">
                  <span className="tabular-nums">{order.order_date || dict.app.noDate}</span>
                  {order.order_number && (
                    <span className="truncate font-mono text-[#6E6E73]">{order.order_number}</span>
                  )}
                  {order.card && <span className="truncate">{order.card}</span>}
                </div>
                <p className="text-[13px] text-[#48484A]">{summary.detail}</p>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <div className="text-right">
                  <div className="text-[15px] font-bold tabular-nums text-[#1C1C1E]">
                    {formatUsd(order.total_amount)}
                  </div>
                  <div className="text-[11px] tabular-nums text-[#8E8E93]">
                    {fmt(dict.orders.unitsAndShipments, {
                      units: summary.totalUnits,
                      shipments:
                        summary.shipmentCount > 0
                          ? fmt(dict.orders.shipmentsSuffix, { count: summary.shipmentCount })
                          : '',
                    })}
                  </div>
                </div>
                <ChevronRight className="h-4 w-4 text-[#C7C7CC]" />
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
