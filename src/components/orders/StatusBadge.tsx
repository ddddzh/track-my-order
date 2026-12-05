import type {
  DerivedOrderStatusCode,
  ItemDecision,
  ReturnStatus,
  ShipmentStatus,
} from '../../types/domain';
import type { ReturnWindowInfo } from '../../lib/returnWindow';
import { RETURN_STATUS_LABELS, SHIPMENT_STATUS_LABELS } from '../../lib/statusEngine';

const ORDER_STATUS_STYLES: Record<DerivedOrderStatusCode, string> = {
  ordered: 'bg-[#E5E5EA] text-[#48484A]',
  partially_shipped: 'bg-[#007AFF]/10 text-[#007AFF]',
  in_transit: 'bg-[#007AFF]/10 text-[#007AFF]',
  partially_delivered: 'bg-[#32ADE6]/15 text-[#0071A4]',
  delivered_pending_decision: 'bg-[#FF9500]/15 text-[#B25E00]',
  return_in_progress: 'bg-[#5856D6]/12 text-[#5856D6]',
  settled_kept: 'bg-[#34C759]/14 text-[#1E8739]',
  settled_partial_return_refunded: 'bg-[#34C759]/14 text-[#1E8739]',
  settled_full_return_refunded: 'bg-[#34C759]/14 text-[#1E8739]',
  cancelled: 'bg-[#FF3B30]/12 text-[#D70015]',
  archived: 'bg-[#E5E5EA] text-[#6E6E73]',
};

export function OrderStatusBadge({
  code,
  label,
}: {
  code: DerivedOrderStatusCode;
  label: string;
}) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold tracking-tight ${ORDER_STATUS_STYLES[code]}`}
    >
      {label}
    </span>
  );
}

const SHIPMENT_STYLES: Record<ShipmentStatus, string> = {
  pending: 'bg-[#E5E5EA] text-[#6E6E73]',
  shipped: 'bg-[#007AFF]/10 text-[#007AFF]',
  delivered: 'bg-[#34C759]/14 text-[#1E8739]',
};

export function ShipmentStatusBadge({ status }: { status: ShipmentStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${SHIPMENT_STYLES[status]}`}
    >
      {SHIPMENT_STATUS_LABELS[status]}
    </span>
  );
}

const DECISION_CONFIG: Record<ItemDecision, { label: string; style: string }> = {
  undecided: { label: '待决定', style: 'bg-[#FF9500]/14 text-[#B25E00]' },
  keep: { label: '留下', style: 'bg-[#34C759]/14 text-[#1E8739]' },
  return: { label: '退货', style: 'bg-[#5856D6]/12 text-[#5856D6]' },
  cancelled: { label: '已取消', style: 'bg-[#FF3B30]/12 text-[#D70015]' },
};

export function ItemDecisionBadge({ decision }: { decision: ItemDecision }) {
  const cfg = DECISION_CONFIG[decision];
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${cfg.style}`}
    >
      {cfg.label}
    </span>
  );
}

const RETURN_STYLES: Record<ReturnStatus, string> = {
  pending: 'bg-[#E5E5EA] text-[#48484A]',
  requested: 'bg-[#FF9500]/14 text-[#B25E00]',
  packed: 'bg-[#FF9500]/18 text-[#9E5200]',
  shipped: 'bg-[#007AFF]/10 text-[#007AFF]',
  delivered: 'bg-[#5856D6]/12 text-[#5856D6]',
  return_completed: 'bg-[#AF52DE]/14 text-[#8944AB]',
  refunded: 'bg-[#34C759]/14 text-[#1E8739]',
};

export function ReturnStatusBadge({ status }: { status: ReturnStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${RETURN_STYLES[status]}`}
    >
      {RETURN_STATUS_LABELS[status]}
    </span>
  );
}

export function ReturnWindowBadge({ info }: { info: ReturnWindowInfo }) {
  if (!info.hasWindow || info.urgency === 'none') return null;

  const styles =
    info.urgency === 'expired'
      ? 'bg-[#FF3B30]/12 text-[#D70015]'
      : info.urgency === 'urgent'
        ? 'bg-[#FF9500]/16 text-[#B25E00]'
        : info.urgency === 'pending_anchor'
          ? 'bg-[#E5E5EA]/80 text-[#6E6E73]'
          : 'bg-[#34C759]/12 text-[#1E8739]';

  const shortText =
    info.urgency === 'pending_anchor'
      ? `${info.windowDays}天退货期`
      : info.daysRemaining !== null && info.daysRemaining < 0
        ? `退货过期 ${Math.abs(info.daysRemaining)} 天`
        : info.daysRemaining === 0
          ? '今天退货截止'
          : `退货余 ${info.daysRemaining} 天`;

  return (
    <span
      title={info.summaryText}
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${styles}`}
    >
      {shortText}
    </span>
  );
}
