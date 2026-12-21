import {
  Check,
  Clock,
  Copy,
  CreditCard,
  Plus,
  RotateCcw,
  Trash2,
  Truck,
  Upload,
} from 'lucide-react';
import type { DerivedOrderSummary, ItemDecision, OrderRecord } from '../../../types/domain';
import type { ReturnWindowInfo } from '../../../lib/returnWindow';
import { formatUsd } from '../../../lib/id';
import { needsReturnAction } from '../../../lib/returnWindow';
import { useI18n } from '../../../i18n';
import { ReturnCountdownS5a } from '../../ui/ReturnCountdownS5a';
import { OrderStatusBadge } from '../StatusBadge';

interface OrderOverviewCardProps {
  order: OrderRecord;
  summary: DerivedOrderSummary;
  windowInfo: ReturnWindowInfo;
  cardDisplayName: string;
  copiedOrderNo: boolean;
  onCopyOrderNo: () => void;
}

export function OrderOverviewCard({
  order,
  summary,
  windowInfo,
  cardDisplayName,
  copiedOrderNo,
  onCopyOrderNo,
}: OrderOverviewCardProps) {
  const { dict, fmt } = useI18n();
  const d = dict.detail;
  const showWindowBanner =
    windowInfo.hasWindow &&
    (needsReturnAction(summary) ||
      (!summary.isSettled && windowInfo.urgency === 'pending_anchor'));

  return (
    <section className="ios-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <OrderStatusBadge code={summary.code} label={summary.label} />
          <ReturnCountdownS5a windowInfo={windowInfo} summary={summary} />
        </div>
        <span className="text-[20px] font-bold tabular-nums tracking-tight text-[#1C1C1E]">
          {formatUsd(order.total_amount)}
        </span>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-2 text-[13px] text-[#6E6E73] sm:grid-cols-2">
        <div className="flex items-center gap-1.5">
          <span className="text-[#8E8E93]">{d.orderNoLabel}</span>
          <span className="truncate font-mono text-[#1C1C1E]">{order.order_number || '—'}</span>
          {order.order_number && (
            <button
              type="button"
              onClick={onCopyOrderNo}
              className="rounded-md p-1 text-[#007AFF] hover:bg-[#007AFF]/10"
              title={d.copyOrderNo}
            >
              {copiedOrderNo ? (
                <Check className="h-3.5 w-3.5 text-[#1C1C1E]" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </button>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <CreditCard className="h-3.5 w-3.5 shrink-0 text-[#8E8E93]" />
          <span data-detail-payment-card="true" className="truncate text-[#1C1C1E]">
            {cardDisplayName}
          </span>
        </div>
      </div>

      {order.notes && (
        <p className="mt-3 rounded-xl bg-[#F2F2F7] px-3 py-2 text-[12px] leading-relaxed text-[#48484A]">
          {order.notes}
        </p>
      )}

      {showWindowBanner && (
        <div
          data-detail-window-banner="true"
          className={`mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl px-3 py-2 text-[12px] ${
            windowInfo.urgency === 'expired'
              ? 'bg-[#FF3B30]/10 text-[#D70015]'
              : windowInfo.urgency === 'urgent'
                ? 'bg-[#FF9500]/12 text-[#9E5200]'
                : 'bg-[#F2F2F7] text-[#48484A]'
          }`}
        >
          <span className="inline-flex items-center gap-1.5 font-medium">
            <Clock className="h-3.5 w-3.5 shrink-0" />
            {windowInfo.summaryText}
          </span>
          {windowInfo.reminderDate && (
            <span className="tabular-nums text-[11px] opacity-80">
              {fmt(dict.returnWindow.reminderPrefix, { date: windowInfo.reminderDate })}
            </span>
          )}
        </div>
      )}
    </section>
  );
}

interface OrderQuickActionsBarProps {
  unassignedUnshippedUnits: number;
  onAddItem: () => void;
  onAddShipment: () => void;
  onStartReturn: () => void;
  onUploadFile: () => void;
}

export function OrderQuickActionsBar({
  unassignedUnshippedUnits,
  onAddItem,
  onAddShipment,
  onStartReturn,
  onUploadFile,
}: OrderQuickActionsBarProps) {
  const { dict } = useI18n();
  const d = dict.detail;

  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <button
        type="button"
        onClick={onAddItem}
        className="ios-card flex items-center justify-center gap-1.5 px-3 py-2.5 text-[13px] font-semibold text-[#007AFF] active:scale-[0.98]"
      >
        <Plus className="h-4 w-4" />
        {d.addItem}
      </button>
      <button
        type="button"
        onClick={onAddShipment}
        className="ios-card flex items-center justify-center gap-1.5 px-3 py-2.5 text-[13px] font-semibold text-[#007AFF] active:scale-[0.98]"
      >
        <Truck className="h-4 w-4" />
        {d.addShipment}
        {unassignedUnshippedUnits > 0 && (
          <span
            data-detail-unshipped-badge="true"
            className="rounded-full bg-[#007AFF] px-1.5 text-[10px] text-white"
          >
            {unassignedUnshippedUnits}
          </span>
        )}
      </button>
      <button
        type="button"
        onClick={onStartReturn}
        className="ios-card flex items-center justify-center gap-1.5 px-3 py-2.5 text-[13px] font-semibold text-[#5B21B6] active:scale-[0.98]"
      >
        <RotateCcw className="h-4 w-4" />
        {d.startReturn}
      </button>
      <button
        type="button"
        onClick={onUploadFile}
        className="ios-card flex items-center justify-center gap-1.5 px-3 py-2.5 text-[13px] font-semibold text-[#3A3A3C] active:scale-[0.98]"
      >
        <Upload className="h-4 w-4" />
        {d.uploadFile}
      </button>
    </div>
  );
}

interface OrderViewModeBarProps {
  totalUnits: number;
  viewMode: 'grouped' | 'flat';
  onChangeViewMode: (mode: 'grouped' | 'flat') => void;
}

export function OrderViewModeBar({
  totalUnits,
  viewMode,
  onChangeViewMode,
}: OrderViewModeBarProps) {
  const { dict, fmt } = useI18n();
  const d = dict.detail;

  return (
    <div className="flex items-center justify-between gap-2">
      <h3 className="px-1 text-[13px] font-semibold text-[#6E6E73]">
        {fmt(d.lifecycleTitle, { units: totalUnits })}
      </h3>
      <div className="grid grid-cols-2 rounded-[9px] bg-[#E5E5EA]/70 p-0.5 text-[12px] font-medium">
        <button
          type="button"
          onClick={() => onChangeViewMode('grouped')}
          className={`rounded-[7px] px-2.5 py-1 transition ${
            viewMode === 'grouped'
              ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
              : 'text-[#6E6E73]'
          }`}
        >
          {d.viewGrouped}
        </button>
        <button
          type="button"
          onClick={() => onChangeViewMode('flat')}
          className={`rounded-[7px] px-2.5 py-1 transition ${
            viewMode === 'flat'
              ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
              : 'text-[#6E6E73]'
          }`}
        >
          {d.viewFlat}
        </button>
      </div>
    </div>
  );
}

interface OrderSelectionFooterProps {
  selectedItemIds: string[];
  viewMode: 'grouped' | 'flat';
  busy: boolean;
  onSetItemsDecision: (itemIds: string[], decision: ItemDecision) => Promise<void>;
  onDeleteItems: (itemIds: string[]) => Promise<void>;
  onOpenReturnWithPreselected: (itemIds: string[]) => void;
  onOpenShipmentWithPreselected: (itemIds: string[]) => void;
  onClearSelection: () => void;
}

export function OrderSelectionFooter({
  selectedItemIds,
  viewMode,
  busy,
  onSetItemsDecision,
  onDeleteItems,
  onOpenReturnWithPreselected,
  onOpenShipmentWithPreselected,
  onClearSelection,
}: OrderSelectionFooterProps) {
  const { dict, fmt } = useI18n();
  const d = dict.detail;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[13px] font-semibold text-[#1C1C1E]">
        {fmt(d.selectedBarCount, { count: selectedItemIds.length })}
      </span>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          await onSetItemsDecision(selectedItemIds, 'keep');
          onClearSelection();
        }}
        className="rounded-full bg-white px-3 py-1.5 text-[12px] font-semibold text-[#B45309] shadow-sm ring-1 ring-black/[0.08] hover:bg-black/[0.03]"
      >
        {d.keepSelected}
      </button>
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          onOpenReturnWithPreselected([...selectedItemIds]);
          onClearSelection();
        }}
        className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 text-[12px] font-semibold text-[#5B21B6] shadow-sm ring-1 ring-black/[0.08] hover:bg-black/[0.03]"
      >
        <RotateCcw className="h-3.5 w-3.5" />
        {fmt(d.returnSelected, { count: selectedItemIds.length })}
      </button>
      {viewMode === 'flat' && (
        <>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              onOpenShipmentWithPreselected([...selectedItemIds]);
              onClearSelection();
            }}
            className="rounded-full bg-white px-3 py-1.5 text-[12px] font-semibold text-[#1D4ED8] shadow-sm ring-1 ring-black/[0.08] disabled:opacity-45"
          >
            {d.bulkAssignParcel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              await onDeleteItems(selectedItemIds);
              onClearSelection();
            }}
            className="rounded-full bg-[#FF3B30]/12 px-3 py-1.5 text-[12px] font-semibold text-[#D70015] disabled:opacity-45"
          >
            {dict.app.delete}
          </button>
        </>
      )}
      <button
        type="button"
        onClick={onClearSelection}
        className="ml-auto text-[12px] font-medium text-[#8E8E93] hover:text-[#1C1C1E]"
      >
        {d.clearSelection}
      </button>
    </div>
  );
}

interface OrderDeleteSectionProps {
  confirmDeleteOrder: boolean;
  busy?: boolean;
  onRequestConfirm: () => void;
  onCancelConfirm: () => void;
  onConfirmDelete: () => void;
}

export function OrderDeleteSection({
  confirmDeleteOrder,
  busy = false,
  onRequestConfirm,
  onCancelConfirm,
  onConfirmDelete,
}: OrderDeleteSectionProps) {
  const { dict } = useI18n();
  const d = dict.detail;

  return (
    <div className="pt-2">
      {!confirmDeleteOrder ? (
        <button
          type="button"
          disabled={busy}
          onClick={onRequestConfirm}
          className="flex w-full items-center justify-center gap-1.5 rounded-2xl bg-white py-3 text-[14px] font-semibold text-[#FF3B30] shadow-sm ring-1 ring-black/[0.06] hover:bg-[#FF3B30]/[0.04] disabled:opacity-45"
        >
          <Trash2 className="h-4 w-4" />
          {d.deleteOrder}
        </button>
      ) : (
        <div className="flex items-center justify-between gap-3 rounded-2xl bg-[#FF3B30]/10 p-3.5 text-[13px] text-[#D70015]">
          <span className="font-medium">{d.deleteOrderWarn}</span>
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={onCancelConfirm}
              className="rounded-lg bg-white px-3 py-1.5 text-[12px] font-medium text-[#3A3A3C] disabled:opacity-45"
            >
              {dict.app.cancel}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={onConfirmDelete}
              className="rounded-lg bg-[#FF3B30] px-3 py-1.5 text-[12px] font-semibold text-white disabled:opacity-45"
            >
              {dict.app.confirmDelete}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
