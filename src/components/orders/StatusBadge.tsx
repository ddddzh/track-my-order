import { Clock } from 'lucide-react';
import type {
  DerivedOrderStatusCode,
  ItemDecision,
  ReturnStatus,
  ShipmentStatus,
} from '../../types/domain';
import type { ReturnWindowInfo } from '../../lib/returnWindow';
import {
  COMPLETED_OUTCOME_STYLES,
  RETURN_STAGE_THEMES,
  S5A_COUNTDOWN_STYLES,
  SECTION_HEADER_PILL_STYLES,
  STEPPER_STAGE_STYLES,
  UNIT_CHIP_STYLES,
  type FlatTagStyle,
} from '../../lib/stageStyles';
import { useI18n } from '../../i18n';

const ORDER_STATUS_STYLES: Record<DerivedOrderStatusCode, FlatTagStyle> = {
  ordered: {
    bg: STEPPER_STAGE_STYLES.delivery_ordered.tagBg,
    text: STEPPER_STAGE_STYLES.delivery_ordered.tagText,
  },
  partially_shipped: {
    bg: STEPPER_STAGE_STYLES.delivery_in_transit.tagBg,
    text: STEPPER_STAGE_STYLES.delivery_in_transit.tagText,
  },
  in_transit: {
    bg: STEPPER_STAGE_STYLES.delivery_in_transit.tagBg,
    text: STEPPER_STAGE_STYLES.delivery_in_transit.tagText,
  },
  partially_delivered: {
    bg: STEPPER_STAGE_STYLES.delivery_ordered.tagBg,
    text: STEPPER_STAGE_STYLES.delivery_ordered.tagText,
  },
  delivered_pending_decision: {
    bg: UNIT_CHIP_STYLES.pending.bg,
    text: UNIT_CHIP_STYLES.pending.labelColor,
  },
  return_in_progress: {
    bg: STEPPER_STAGE_STYLES.return_dropoff_pending_request.tagBg,
    text: STEPPER_STAGE_STYLES.return_dropoff_pending_request.tagText,
  },
  settled_kept: COMPLETED_OUTCOME_STYLES.keep_all,
  settled_partial_return_refunded: COMPLETED_OUTCOME_STYLES.mail_return,
  settled_full_return_refunded: COMPLETED_OUTCOME_STYLES.mail_return,
  cancelled: COMPLETED_OUTCOME_STYLES.cancelled,
  archived: {
    bg: SECTION_HEADER_PILL_STYLES.empty.bg,
    text: UNIT_CHIP_STYLES.keep.countColor,
  },
};

const SETTLED_PREFIX_STYLE: FlatTagStyle = {
  bg: SECTION_HEADER_PILL_STYLES.empty.bg,
  text: UNIT_CHIP_STYLES.keep.countColor,
};

const DELIVERED_PREFIX_STYLE: FlatTagStyle = COMPLETED_OUTCOME_STYLES.keep_all;

export interface OrderStatusTagDescriptor {
  label: string;
  style: FlatTagStyle;
}

/**
 * Splits any combined order status label (e.g. `Delivered · Decide`, `Settled · Refunded`,
 * `已送达 · 待决定`, `已完结 · 部分退款`) into independent tag descriptors so every status
 * renders as its own standalone badge with semantic styling.
 */
export function resolveOrderStatusTags(
  code: DerivedOrderStatusCode,
  label: string,
): OrderStatusTagDescriptor[] {
  const parts = label
    .split(/\s*·\s*/)
    .map((part) => part.trim())
    .filter(Boolean);

  const primaryStyle = ORDER_STATUS_STYLES[code];
  if (parts.length <= 1) {
    return [{ label: parts[0] ?? label, style: primaryStyle }];
  }

  return parts.map((part, idx) => {
    if (idx === 0 && code === 'delivered_pending_decision') {
      return { label: part, style: DELIVERED_PREFIX_STYLE };
    }
    if (
      idx === 0 &&
      (code === 'settled_kept' ||
        code === 'settled_partial_return_refunded' ||
        code === 'settled_full_return_refunded')
    ) {
      return { label: part, style: SETTLED_PREFIX_STYLE };
    }
    return { label: part, style: primaryStyle };
  });
}

export function OrderStatusBadge({
  code,
  label,
}: {
  code: DerivedOrderStatusCode;
  label: string;
}) {
  const tags = resolveOrderStatusTags(code, label);

  if (tags.length === 1) {
    const tag = tags[0];
    return (
      <span
        data-order-status-tag="true"
        style={{ backgroundColor: tag.style.bg, color: tag.style.text }}
        className="inline-flex items-center rounded-[5px] px-2 py-0.5 text-[11px] font-semibold tracking-tight shadow-none"
      >
        {tag.label}
      </span>
    );
  }

  return (
    <span
      data-order-status-badges="true"
      className="inline-flex flex-wrap items-center gap-1.5"
    >
      {tags.map((tag, idx) => (
        <span
          key={`${tag.label}-${idx}`}
          data-order-status-tag="true"
          style={{ backgroundColor: tag.style.bg, color: tag.style.text }}
          className="inline-flex items-center rounded-[5px] px-2 py-0.5 text-[11px] font-semibold tracking-tight shadow-none"
        >
          {tag.label}
        </span>
      ))}
    </span>
  );
}

const SHIPMENT_STYLES: Record<ShipmentStatus, FlatTagStyle> = {
  pending: {
    bg: UNIT_CHIP_STYLES.unshipped.bg,
    text: UNIT_CHIP_STYLES.unshipped.labelColor,
  },
  shipped: {
    bg: STEPPER_STAGE_STYLES.delivery_in_transit.tagBg,
    text: STEPPER_STAGE_STYLES.delivery_in_transit.tagText,
  },
  delivered: COMPLETED_OUTCOME_STYLES.keep_all,
};

export function ShipmentStatusBadge({ status }: { status: ShipmentStatus }) {
  const { dict } = useI18n();
  const style = SHIPMENT_STYLES[status];
  return (
    <span
      style={{ backgroundColor: style.bg, color: style.text }}
      className="inline-flex items-center rounded-[5px] px-2 py-0.5 text-[11px] font-semibold shadow-none"
    >
      {dict.status.shipment[status]}
    </span>
  );
}

const DECISION_STYLES: Record<ItemDecision, FlatTagStyle> = {
  undecided: {
    bg: UNIT_CHIP_STYLES.pending.bg,
    text: UNIT_CHIP_STYLES.pending.labelColor,
  },
  keep: COMPLETED_OUTCOME_STYLES.keep_all,
  return: {
    bg: UNIT_CHIP_STYLES.return.bg,
    text: UNIT_CHIP_STYLES.return.labelColor,
  },
  cancelled: COMPLETED_OUTCOME_STYLES.cancelled,
};

export function ItemDecisionBadge({ decision }: { decision: ItemDecision }) {
  const { dict } = useI18n();
  const style = DECISION_STYLES[decision];
  return (
    <span
      style={{ backgroundColor: style.bg, color: style.text }}
      className="inline-flex items-center rounded-[5px] px-2 py-0.5 text-[11px] font-semibold shadow-none"
    >
      {dict.status.decision[decision]}
    </span>
  );
}

export function ReturnStatusBadge({ status }: { status: ReturnStatus }) {
  const { dict } = useI18n();
  const theme = RETURN_STAGE_THEMES[status];
  return (
    <span
      style={{ backgroundColor: theme.pillBg, color: theme.pillText }}
      className="inline-flex items-center rounded-[5px] px-2 py-0.5 text-[11px] font-semibold shadow-none"
    >
      {dict.status.returnStatus[status]}
    </span>
  );
}

/**
 * Legacy return-window badge preserved for detail views and pre-migration callers.
 * Aligned with locked `S5a` styling (`>10d` green plain text + thin SVG clock with NO capsule;
 * `1-10d` amber capsule; `<=0d` red capsule).
 *
 * @deprecated For list views (`OrdersView`, `InboxView`), use `ReturnCountdownS5a` directly so
 * `needsReturnAction()` gating is enforced automatically.
 */
export function ReturnWindowBadge({ info }: { info: ReturnWindowInfo }) {
  const { dict, fmt } = useI18n();
  if (!info.hasWindow || info.urgency === 'none') return null;

  const rw = dict.returnWindow;
  const shortText =
    info.urgency === 'pending_anchor'
      ? fmt(rw.badgePending, { days: info.windowDays ?? 0 })
      : info.daysRemaining !== null && info.daysRemaining < 0
        ? fmt(rw.badgeExpired, { days: Math.abs(info.daysRemaining) })
        : info.daysRemaining === 0
          ? rw.badgeToday
          : fmt(rw.badgeLeft, { days: info.daysRemaining ?? 0 });

  if (info.urgency === 'pending_anchor') {
    return (
      <span
        title={info.summaryText}
        style={{
          backgroundColor: SECTION_HEADER_PILL_STYLES.empty.bg,
          color: UNIT_CHIP_STYLES.keep.labelColor,
        }}
        className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums shadow-none"
      >
        {shortText}
      </span>
    );
  }

  const s5aStyle =
    info.urgency === 'expired'
      ? S5A_COUNTDOWN_STYLES.expired
      : info.urgency === 'urgent'
        ? S5A_COUNTDOWN_STYLES.urgent
        : S5A_COUNTDOWN_STYLES.plenty;

  if (!s5aStyle.hasCapsule) {
    return (
      <span
        title={info.summaryText}
        style={{ color: s5aStyle.text }}
        className="inline-flex items-center gap-1 whitespace-nowrap text-[11.5px] font-medium tabular-nums leading-none"
      >
        <Clock
          className="h-3 w-3 shrink-0"
          strokeWidth={1.75}
          style={{ color: s5aStyle.iconColor }}
          aria-hidden="true"
        />
        <span>{shortText}</span>
      </span>
    );
  }

  return (
    <span
      title={info.summaryText}
      style={{ backgroundColor: s5aStyle.bg, color: s5aStyle.text }}
      className="inline-flex h-[21px] items-center gap-1 whitespace-nowrap rounded-full px-2 text-[11px] font-semibold tabular-nums leading-none shadow-none"
    >
      <Clock
        className="h-3 w-3 shrink-0"
        strokeWidth={1.9}
        style={{ color: s5aStyle.iconColor }}
        aria-hidden="true"
      />
      <span>{shortText}</span>
    </span>
  );
}
