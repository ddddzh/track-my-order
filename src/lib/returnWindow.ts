import type {
  EntityRecord,
  EntityType,
  OrderRecord,
  ReturnWindowAnchor,
  ShipmentRecord,
} from '../types/domain';
import { fmt, getDict, type Locale } from '../i18n';

export const APP_DEFAULT_RETURN_POLICY = {
  days: 30,
  anchor: 'delivery',
} as const satisfies { days: number; anchor: ReturnWindowAnchor };

export interface NormalizedMerchantReturnPolicy {
  days: number | null;
  anchor: ReturnWindowAnchor;
}

export interface EffectiveOrderReturnDefault {
  daysInput: string;
  anchor: ReturnWindowAnchor;
  source: 'merchant_custom' | 'merchant_none' | 'app_default';
}

export function normalizeMerchantReturnPolicy(
  entityType: EntityType,
  days: unknown,
  anchor: unknown,
): NormalizedMerchantReturnPolicy {
  if (entityType !== 'merchant' || days === null || days === undefined || days === '') {
    return { days: null, anchor: '' };
  }
  const num = typeof days === 'number' ? days : Number(String(days).trim());
  if (!Number.isInteger(num) || num < 0 || num > 365) {
    return { days: null, anchor: '' };
  }
  if (num === 0) {
    return { days: 0, anchor: '' };
  }
  const rawAnchor = typeof anchor === 'string' ? anchor.trim() : '';
  const validAnchor: ReturnWindowAnchor =
    rawAnchor === 'order' || rawAnchor === 'shipment' || rawAnchor === 'delivery'
      ? rawAnchor
      : APP_DEFAULT_RETURN_POLICY.anchor;
  return { days: num, anchor: validAnchor };
}

export function resolveEffectiveOrderReturnDefault(
  merchantEntity:
    | Pick<EntityRecord, 'entity_type' | 'default_return_window_days' | 'default_return_window_anchor'>
    | null
    | undefined,
): EffectiveOrderReturnDefault {
  if (merchantEntity && merchantEntity.entity_type === 'merchant') {
    const norm = normalizeMerchantReturnPolicy(
      'merchant',
      merchantEntity.default_return_window_days,
      merchantEntity.default_return_window_anchor,
    );
    if (norm.days === 0) {
      return { daysInput: '', anchor: '', source: 'merchant_none' };
    }
    if (norm.days !== null && norm.days > 0) {
      return {
        daysInput: String(norm.days),
        anchor: norm.anchor,
        source: 'merchant_custom',
      };
    }
  }
  return {
    daysInput: String(APP_DEFAULT_RETURN_POLICY.days),
    anchor: APP_DEFAULT_RETURN_POLICY.anchor,
    source: 'app_default',
  };
}

export type ReturnWindowUrgency = 'none' | 'pending_anchor' | 'normal' | 'urgent' | 'expired';

/**
 * S5a Return Countdown visual tiers:
 * - `plenty`: > 10 days left (soft green plain text, no background capsule)
 * - `urgent`: 1–10 days left (amber soft capsule)
 * - `expired`: <= 0 days left (due today or overdue; red soft capsule)
 */
export type S5aTier = 'plenty' | 'urgent' | 'expired';

type ReturnCountdownTier = 'none' | 'pending_anchor' | S5aTier;

export interface ReturnWindowInfo {
  hasWindow: boolean;
  windowDays: number | null;
  anchorType: ReturnWindowAnchor | 'manual';
  anchorLabel: string;
  anchorDate: string; // YYYY-MM-DD or ''
  reminderDate: string; // N - 10 days (YYYY-MM-DD or '')
  deadlineDate: string; // N days (YYYY-MM-DD or '')
  daysRemaining: number | null;
  urgency: ReturnWindowUrgency;
  s5aTier: S5aTier | null;
  summaryText: string;
}

export interface ReturnActionSummaryLike {
  isSettled: boolean;
  deliveredUndecidedUnits?: number;
  unboundReturnUnits?: number;
  dropoffReturnCount?: number;
  deliveredUnits?: number;
  undecidedUnits?: number;
}

export interface S5aCountdownDisplay {
  visible: boolean;
  tier: S5aTier | null;
  daysRemaining: number | null;
  label: string;
  deadlineDate: string;
  summaryText: string;
}

function getReturnAnchorLabel(anchor: ReturnWindowAnchor, locale?: Locale): string {
  const rw = getDict(locale).returnWindow;
  if (anchor === 'order') return rw.anchorOrder;
  if (anchor === 'shipment') return rw.anchorShipment;
  if (anchor === 'delivery') return rw.anchorDelivery;
  return rw.anchorNone;
}

const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function isValidIsoDate(value: string | null | undefined): boolean {
  if (!value) return false;
  const match = ISO_DATE_RE.exec(value.trim());
  if (!match) return false;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  if (!isValidIsoDate(isoDate)) return '';
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function diffDaysFromToday(targetIsoDate: string, nowMs: number = Date.now()): number | null {
  if (!isValidIsoDate(targetIsoDate)) return null;
  const now = new Date(nowMs);
  const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const [y, m, d] = targetIsoDate.split('-').map(Number);
  const targetUtc = Date.UTC(y, m - 1, d);
  return Math.round((targetUtc - todayUtc) / 86_400_000);
}

/**
 * Classifies concrete `daysRemaining` into S5a countdown tiers:
 * - `> 10` -> `'plenty'`
 * - `1..10` -> `'urgent'`
 * - `<= 0` -> `'expired'` (includes due today `0` and overdue `< 0`)
 */
export function classifyS5aTier(daysRemaining: number | null): S5aTier | null {
  if (daysRemaining === null || !Number.isFinite(daysRemaining)) return null;
  if (daysRemaining <= 0) return 'expired';
  if (daysRemaining <= 10) return 'urgent';
  return 'plenty';
}

export function getReturnCountdownTier(
  info: Pick<ReturnWindowInfo, 'hasWindow' | 'urgency' | 'daysRemaining'>,
): ReturnCountdownTier {
  if (!info.hasWindow || info.urgency === 'none') return 'none';
  if (info.urgency === 'pending_anchor' || info.daysRemaining === null) return 'pending_anchor';
  return classifyS5aTier(info.daysRemaining) ?? 'none';
}

/**
 * S5a Return Countdown gating helper:
 * Returns true ONLY when the order still requires user return action:
 * - not settled, AND
 * - has undecided delivered items, unbound return items, OR an active return not yet dropped off.
 */
export function needsReturnAction(summary: ReturnActionSummaryLike | null | undefined): boolean {
  if (!summary || summary.isSettled) return false;
  if (
    summary.deliveredUndecidedUnits !== undefined ||
    summary.unboundReturnUnits !== undefined ||
    summary.dropoffReturnCount !== undefined
  ) {
    return (
      (summary.deliveredUndecidedUnits ?? 0) > 0 ||
      (summary.unboundReturnUnits ?? 0) > 0 ||
      (summary.dropoffReturnCount ?? 0) > 0
    );
  }
  return (summary.deliveredUnits ?? 0) > 0 && (summary.undecidedUnits ?? 0) > 0;
}

export function formatS5aCountdownLabel(
  daysRemaining: number | null,
  locale?: Locale,
): string {
  if (daysRemaining === null || !Number.isFinite(daysRemaining)) return '';
  const rw = getDict(locale).returnWindow;
  if (daysRemaining < 0) {
    return fmt(rw.s5aOver, { days: Math.abs(daysRemaining) });
  }
  if (daysRemaining === 0) {
    return rw.s5aToday;
  }
  return fmt(rw.s5aLeft, { days: daysRemaining });
}

export function evaluateS5aCountdown(
  windowInfo: ReturnWindowInfo,
  summary: ReturnActionSummaryLike | null | undefined,
  locale?: Locale,
): S5aCountdownDisplay {
  const tier = windowInfo.hasWindow ? classifyS5aTier(windowInfo.daysRemaining) : null;
  const visible = Boolean(needsReturnAction(summary) && tier !== null);
  return {
    visible,
    tier: visible ? tier : null,
    daysRemaining: windowInfo.daysRemaining,
    label: visible ? formatS5aCountdownLabel(windowInfo.daysRemaining, locale) : '',
    deadlineDate: windowInfo.deadlineDate,
    summaryText: windowInfo.summaryText,
  };
}

function earliestValidDate(dates: string[]): string {
  const valid = dates.filter(isValidIsoDate).sort();
  return valid[0] ?? '';
}

export function computeReturnWindow(
  order: OrderRecord,
  orderShipments: ShipmentRecord[],
  nowMs: number = Date.now(),
  locale?: Locale,
): ReturnWindowInfo {
  const rw = getDict(locale).returnWindow;
  const days = order.return_window_days;
  const anchor = order.return_window_anchor;

  if (isValidIsoDate(order.return_deadline)) {
    const deadlineDate = order.return_deadline.trim();
    const reminderDate = addDaysToIsoDate(deadlineDate, -10);
    const daysRemaining = diffDaysFromToday(deadlineDate, nowMs);
    const urgency = classifyUrgency(daysRemaining);
    const s5aTier = classifyS5aTier(daysRemaining);
    return {
      hasWindow: true,
      windowDays: days,
      anchorType: 'manual',
      anchorLabel: rw.manualDeadline,
      anchorDate: '',
      reminderDate,
      deadlineDate,
      daysRemaining,
      urgency,
      s5aTier,
      summaryText: formatUrgencySummary(daysRemaining, deadlineDate, locale),
    };
  }

  if (days && days > 0 && anchor) {
    let anchorDate = '';
    if (anchor === 'order') {
      anchorDate = isValidIsoDate(order.order_date) ? order.order_date : '';
    } else if (anchor === 'shipment') {
      anchorDate = earliestValidDate(orderShipments.map((s) => s.ship_date));
    } else if (anchor === 'delivery') {
      anchorDate = earliestValidDate(orderShipments.map((s) => s.deliver_date));
    }

    const anchorText = getReturnAnchorLabel(anchor, locale);

    if (!anchorDate) {
      return {
        hasWindow: true,
        windowDays: days,
        anchorType: anchor,
        anchorLabel: fmt(rw.policyLabel, { anchor: anchorText, days }),
        anchorDate: '',
        reminderDate: '',
        deadlineDate: '',
        daysRemaining: null,
        urgency: 'pending_anchor',
        s5aTier: null,
        summaryText: fmt(rw.pendingAnchor, { days }),
      };
    }

    const deadlineDate = addDaysToIsoDate(anchorDate, days);
    const reminderDate = addDaysToIsoDate(anchorDate, Math.max(0, days - 10));
    const daysRemaining = diffDaysFromToday(deadlineDate, nowMs);
    const urgency = classifyUrgency(daysRemaining);
    const s5aTier = classifyS5aTier(daysRemaining);

    return {
      hasWindow: true,
      windowDays: days,
      anchorType: anchor,
      anchorLabel: fmt(rw.policyLabel, { anchor: anchorText, days }),
      anchorDate,
      reminderDate,
      deadlineDate,
      daysRemaining,
      urgency,
      s5aTier,
      summaryText: formatUrgencySummary(daysRemaining, deadlineDate, locale),
    };
  }

  return {
    hasWindow: false,
    windowDays: null,
    anchorType: '',
    anchorLabel: '',
    anchorDate: '',
    reminderDate: '',
    deadlineDate: '',
    daysRemaining: null,
    urgency: 'none',
    s5aTier: null,
    summaryText: '',
  };
}

function classifyUrgency(daysRemaining: number | null): ReturnWindowUrgency {
  if (daysRemaining === null) return 'none';
  if (daysRemaining <= 0) return 'expired';
  if (daysRemaining <= 10) return 'urgent';
  return 'normal';
}

function formatUrgencySummary(
  daysRemaining: number | null,
  deadlineDate: string,
  locale?: Locale,
): string {
  if (daysRemaining === null) return '';
  const rw = getDict(locale).returnWindow;
  if (daysRemaining < 0) {
    return fmt(rw.expiredLong, { days: Math.abs(daysRemaining), date: deadlineDate });
  }
  if (daysRemaining === 0) {
    return fmt(rw.todayLong, { date: deadlineDate });
  }
  if (daysRemaining <= 10) {
    return fmt(rw.urgentLong, { days: daysRemaining, date: deadlineDate });
  }
  return fmt(rw.normalLong, { days: daysRemaining, date: deadlineDate });
}
