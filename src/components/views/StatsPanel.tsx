import { useMemo, useState } from 'react';
import { AlertTriangle, CreditCard, Store } from 'lucide-react';
import { formatUsd } from '../../lib/id';
import {
  computeWorkspaceStats,
  formatLocalIsoDate,
  resolveDefaultStatsPeriod,
  type CardStatBucket,
  type MerchantStatBucket,
  type StatsTimePeriod,
  type WorkspaceStatsSummary,
} from '../../lib/workspaceStats';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';

export {
  computeWorkspaceStats,
  type CardStatBucket,
  type MerchantStatBucket,
  type StatsTimePeriod,
  type WorkspaceStatsSummary,
};

export interface StatsPanelProps {
  initialPeriod?: StatsTimePeriod;
  /** Optional `YYYY-MM-DD` override for deterministic testing */
  referenceDate?: string;
}

function StatsOverviewClosedLoopCard({ stats }: { stats: WorkspaceStatsSummary }) {
  const { dict, fmt } = useI18n();
  const sDict = dict.stats;

  return (
    <div data-testid="stats-closed-loop-card" className="ios-card space-y-3.5 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <div className="text-[12px] font-medium text-[#6E6E73]">
            {sDict.netSpendFormulaLabel}
          </div>
          <div
            data-stats-net-spend="true"
            className="mt-1 text-[28px] font-bold leading-none tracking-tight tabular-nums text-[#007AFF]"
          >
            {formatUsd(stats.netSpend)}
          </div>
        </div>
        <span className="rounded-full bg-[#F2F3F6] px-2.5 py-1 text-[12px] font-medium tabular-nums text-[#52525B]">
          {fmt(sDict.ordersAndItemsSummary, {
            orders: stats.orderCount,
            units: stats.totalUnits,
          })}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-3 border-t border-black/[0.06] pt-3">
        <div>
          <div className="text-[11.5px] text-[#8E8E93]">{sDict.grossSpend}</div>
          <div
            data-stats-gross-spend="true"
            className="mt-0.5 text-[16px] font-bold tabular-nums text-[#1C1C1E]"
          >
            {formatUsd(stats.grossSpend)}
          </div>
        </div>
        <div>
          <div className="text-[11.5px] text-[#8E8E93]">{sDict.refundedShort}</div>
          <div
            data-stats-refunded-total="true"
            className="mt-0.5 text-[16px] font-bold tabular-nums text-[#34C759]"
          >
            {stats.refundedTotal > 0 ? `−${formatUsd(stats.refundedTotal)}` : formatUsd(0)}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        <div className="rounded-xl bg-[#F7F8FA] p-3">
          <div className="text-[11.5px] font-semibold text-[#52525B]">{sDict.finalSpendLabel}</div>
          <div
            data-stats-final-spend="true"
            className="mt-1 text-[17px] font-bold tabular-nums text-[#1C1C1E]"
          >
            {formatUsd(stats.finalSpend)}
          </div>
          <div className="mt-0.5 text-[11px] text-[#8E8E93]">
            {fmt(sDict.settledOrdersCount, { count: stats.settledOrderCount })}
          </div>
        </div>

        <div className="rounded-xl bg-[#007AFF]/[0.07] p-3">
          <div className="text-[11.5px] font-semibold text-[#0055B3]">
            {sDict.pendingSpendLabel}
          </div>
          <div
            data-stats-pending-spend="true"
            className="mt-1 text-[17px] font-bold tabular-nums text-[#007AFF]"
          >
            {formatUsd(stats.pendingSpend)}
          </div>
          <div className="mt-0.5 text-[11px] text-[#6E6E73]">
            {fmt(sDict.unsettledOrdersCount, { count: stats.activeOrderCount })}
          </div>
        </div>
      </div>

      {stats.blankSettledRefundCount > 0 && (
        <div
          data-stats-blank-refund-notice="true"
          className="flex items-start gap-2 rounded-xl bg-[#FEF3C7] px-3 py-2 text-[11.5px] leading-snug text-[#92400E]"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#D97706]" aria-hidden="true" />
          <span>
            {fmt(sDict.blankSettledRefundNotice, { count: stats.blankSettledRefundCount })}
          </span>
        </div>
      )}
    </div>
  );
}

function StatsBreakdownSections({ stats }: { stats: WorkspaceStatsSummary }) {
  const { dict, fmt } = useI18n();
  const sDict = dict.stats;

  return (
    <>
      <section data-testid="stats-by-card">
        <h3 className="mb-1.5 flex items-center gap-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
          <CreditCard className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
          <span>{sDict.byCardSorted}</span>
        </h3>
        <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
          {stats.cards.map((c) => (
            <div
              key={c.groupKey}
              data-stats-card-key={c.groupKey}
              className="flex items-center justify-between gap-3 px-4 py-3.5"
            >
              <div className="min-w-0">
                <div className="truncate text-[14px] font-semibold text-[#1C1C1E]">{c.card}</div>
                <div className="mt-0.5 text-[12px] text-[#8E8E93]">
                  {fmt(sDict.cardGrossAndRefunded, {
                    orders: c.orders,
                    gross: formatUsd(c.spend),
                    refunded: formatUsd(c.refunded),
                  })}
                  {c.pendingReturns > 0
                    ? fmt(sDict.cardActiveReturnsSuffix, { count: c.pendingReturns })
                    : ''}
                </div>
              </div>
              <div className="shrink-0 text-right">
                <div className="text-[15px] font-bold tabular-nums text-[#1C1C1E]">
                  {formatUsd(c.netSpend)}
                </div>
                <div className="mt-0.5 text-[11px] tabular-nums text-[#8E8E93]">
                  {fmt(sDict.finalAndPendingSub, {
                    final: formatUsd(c.finalSpend),
                    pending: formatUsd(c.pendingSpend),
                  })}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section data-testid="stats-by-merchant">
        <h3 className="mb-1.5 flex items-center gap-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
          <Store className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
          <span>{sDict.byMerchantReturnRate}</span>
        </h3>
        <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
          {stats.merchants.map((m) => (
            <div
              key={m.groupKey}
              data-stats-merchant-key={m.groupKey}
              className="flex items-center justify-between gap-3 px-4 py-3.5"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate text-[14px] font-semibold text-[#1C1C1E]">
                    {m.merchant}
                  </span>
                  {m.units > 0 && m.returnedUnits > 0 && (
                    <span
                      data-stats-return-rate-badge="true"
                      className="inline-flex shrink-0 items-center rounded-full bg-[#FF9500]/15 px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-[#B25E00]"
                    >
                      {fmt(sDict.returnRateBadge, { rate: m.returnRatePct })}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-[12px] text-[#8E8E93]">
                  {fmt(sDict.merchantUnitsBreakdown, { orders: m.orders, units: m.units })}
                  {m.returnedUnits > 0
                    ? fmt(sDict.merchantReturnedSuffix, { returned: m.returnedUnits })
                    : ''}
                </div>
              </div>
              <div className="shrink-0 text-right">
                <div className="text-[15px] font-bold tabular-nums text-[#1C1C1E]">
                  {formatUsd(m.netSpend)}
                </div>
                <div className="mt-0.5 text-[11px] tabular-nums text-[#8E8E93]">
                  {fmt(sDict.finalAndPendingSub, {
                    final: formatUsd(m.finalSpend),
                    pending: formatUsd(m.pendingSpend),
                  })}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

export function StatsPanel({ initialPeriod, referenceDate }: StatsPanelProps) {
  const { dict, fmt } = useI18n();
  const { snapshot } = useAppStore();
  const sDict = dict.stats;

  const effectiveRefDate = useMemo(
    () => (referenceDate ?? '').trim() || formatLocalIsoDate(),
    [referenceDate],
  );
  const [period, setPeriod] = useState<StatsTimePeriod>(
    () => initialPeriod ?? resolveDefaultStatsPeriod(snapshot, effectiveRefDate),
  );

  const stats = useMemo(
    () =>
      snapshot
        ? computeWorkspaceStats(snapshot, {
            unknownCard: dict.app.unknownCard,
            unknownMerchant: dict.app.unknownMerchant,
            period,
            referenceDate: effectiveRefDate,
          })
        : null,
    [snapshot, dict.app.unknownCard, dict.app.unknownMerchant, period, effectiveRefDate],
  );

  if (!stats) return null;

  const periodOptions: ReadonlyArray<{ id: StatsTimePeriod; label: string }> = [
    { id: 'month', label: sDict.periodMonth },
    { id: 'year', label: fmt(sDict.periodYear, { year: stats.referenceYear }) },
    { id: 'all', label: sDict.periodAll },
  ];

  return (
    <div data-testid="stats-panel" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[20px] font-bold tracking-tight text-[#1C1C1E]">{sDict.title}</h2>
      </div>

      <div
        role="tablist"
        aria-label={sDict.title}
        data-stats-period-tabs="true"
        className="grid grid-cols-3 rounded-[11px] bg-[#E5E5EA]/75 p-0.5 text-[12.5px] font-medium"
      >
        {periodOptions.map((opt) => {
          const active = period === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-stats-period={opt.id}
              onClick={() => setPeriod(opt.id)}
              className={`min-h-[34px] rounded-[9px] px-2.5 py-1.5 transition ${
                active
                  ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
                  : 'text-[#6E6E73] hover:text-[#1C1C1E]'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      <StatsOverviewClosedLoopCard stats={stats} />

      {stats.orderCount === 0 ? (
        <div data-stats-empty-period="true" className="ios-card space-y-1.5 px-4 py-8 text-center">
          <p className="text-[14px] font-semibold text-[#1C1C1E]">{sDict.emptyPeriodTitle}</p>
          {period !== 'all' && (
            <p className="text-[12.5px] text-[#8E8E93]">{sDict.emptyPeriodSub}</p>
          )}
        </div>
      ) : (
        <StatsBreakdownSections stats={stats} />
      )}
    </div>
  );
}
