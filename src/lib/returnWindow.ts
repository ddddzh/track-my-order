import type { OrderRecord, ReturnWindowAnchor, ShipmentRecord } from '../types/domain';
import { fmt, getDict, type Locale } from '../i18n';

export type ReturnWindowUrgency = 'none' | 'pending_anchor' | 'normal' | 'urgent' | 'expired';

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
  summaryText: string;
}

export function getReturnAnchorLabel(anchor: ReturnWindowAnchor, locale?: Locale): string {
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
        summaryText: fmt(rw.pendingAnchor, { days }),
      };
    }

    const deadlineDate = addDaysToIsoDate(anchorDate, days);
    const reminderDate = addDaysToIsoDate(anchorDate, Math.max(0, days - 10));
    const daysRemaining = diffDaysFromToday(deadlineDate, nowMs);
    const urgency = classifyUrgency(daysRemaining);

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
    summaryText: '',
  };
}

function classifyUrgency(daysRemaining: number | null): ReturnWindowUrgency {
  if (daysRemaining === null) return 'none';
  if (daysRemaining < 0) return 'expired';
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
