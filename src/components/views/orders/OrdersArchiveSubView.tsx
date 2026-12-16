import { Calendar, ChevronLeft, Search, X } from 'lucide-react';
import type { EntityRecord } from '../../../types/domain';
import type { ClassifiedOrderEntry } from '../../../lib/statusEngine';
import { useI18n } from '../../../i18n';
import { SectionHeaderA3 } from '../../ui/SectionHeaderA3';
import { OrderListRow } from './OrderListRow';
import { resolveSectionCollapsed } from './ordersViewHelpers';

interface OrdersArchiveSubViewProps {
  archiveQuery: string;
  isArchiveSearching: boolean;
  archiveMonthGroups: ReadonlyArray<{ monthKey: string; entries: ClassifiedOrderEntry[] }>;
  collapsedArchiveMonths: Readonly<Record<string, boolean>>;
  archiveSearchCollapsed: Readonly<Record<string, boolean>>;
  entityMap: ReadonlyMap<string, EntityRecord>;
  onCloseArchive: () => void;
  onArchiveQueryChange: (next: string) => void;
  onToggleArchiveMonth: (monthKey: string) => void;
  onOpenOrder: (orderId: string) => void;
}

export function OrdersArchiveSubView({
  archiveQuery,
  isArchiveSearching,
  archiveMonthGroups,
  collapsedArchiveMonths,
  archiveSearchCollapsed,
  entityMap,
  onCloseArchive,
  onArchiveQueryChange,
  onToggleArchiveMonth,
  onOpenOrder,
}: OrdersArchiveSubViewProps) {
  const { dict } = useI18n();

  return (
    <div data-orders-subview="archive" className="space-y-4">
      <div className="space-y-1.5">
        <button
          type="button"
          data-archive-back="true"
          onClick={onCloseArchive}
          className="inline-flex min-h-[36px] items-center gap-0.5 rounded-lg pr-2 text-[15px] font-semibold text-[#007AFF] transition hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007AFF]/40"
        >
          <ChevronLeft className="-ml-1 h-5 w-5" strokeWidth={2.2} aria-hidden="true" />
          <span>{dict.orders.archive.backToOrders}</span>
        </button>
        <h1 className="text-[24px] font-bold tracking-tight text-[#1C1C1E] lg:text-[28px]">
          {dict.orders.archive.title}
        </h1>
      </div>

      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8E8E93]"
          aria-hidden="true"
        />
        <input
          type="search"
          value={archiveQuery}
          onChange={(e) => onArchiveQueryChange(e.target.value)}
          placeholder={dict.orders.archive.searchPlaceholder}
          aria-label={dict.orders.archive.searchPlaceholder}
          className="w-full rounded-[12px] bg-black/[0.06] py-2.5 pl-10 pr-9 text-[#1C1C1E] placeholder:text-[#8E8E93] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
        />
        {archiveQuery && (
          <button
            type="button"
            onClick={() => onArchiveQueryChange('')}
            aria-label={dict.app.cancel}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full bg-black/[0.12] p-0.5 text-white hover:bg-black/[0.2]"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {archiveMonthGroups.length === 0 ? (
        <div className="ios-card px-6 py-12 text-center text-[14px] text-[#8E8E93]">
          {isArchiveSearching ? dict.orders.archive.emptySearch : dict.orders.archive.empty}
        </div>
      ) : (
        <div className="space-y-5">
          {archiveMonthGroups.map(({ monthKey, entries }) => {
            const title = monthKey === 'undated' ? dict.orders.archive.undatedMonth : monthKey;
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
                  onToggleCollapse={() => onToggleArchiveMonth(monthKey)}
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
                        onOpenOrder={onOpenOrder}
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
