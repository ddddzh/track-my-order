import { describe, expect, it } from 'vitest';
import {
  addDaysToIsoDate,
  classifyS5aTier,
  computeReturnWindow,
  evaluateS5aCountdown,
  formatS5aCountdownLabel,
  getReturnCountdownTier,
  needsReturnAction,
} from '../returnWindow';
import { parseSizeTokens, splitVariantAndSku } from '../itemParser';
import { createSeedDemoDatabase } from '../demoData';

describe('returnWindow calculator (N days & N-10 reminder)', () => {
  it('adds days accurately across month & year boundaries', () => {
    expect(addDaysToIsoDate('2026-12-03', 60)).toBe('2027-02-01');
    expect(addDaysToIsoDate('2026-12-03', 50)).toBe('2027-01-22');
  });

  it('computes 60-day delivery-anchored window for Nike Example 4', () => {
    const db = createSeedDemoDatabase();
    const nike = db.orders.find((o) => o.order_id === 'ord_demo_nike')!;
    const shipments = db.shipments.filter((s) => s.order_id === nike.order_id);
    const info = computeReturnWindow(nike, shipments, Date.parse('2026-12-03T12:00:00Z'));

    expect(info.hasWindow).toBe(true);
    expect(info.anchorDate).toBe('2026-12-03');
    expect(info.reminderDate).toBe('2027-01-22');
    expect(info.deadlineDate).toBe('2027-02-01');
    expect(info.daysRemaining).toBe(60);
    expect(info.urgency).toBe('normal');
    expect(info.s5aTier).toBe('plenty');
  });

  it('flags Soccer.com Sokito Example 3 as urgent when entering N-10 warning window', () => {
    const db = createSeedDemoDatabase();
    const sokito = db.orders.find((o) => o.order_id === 'ord_demo_soccer_sokito')!;
    const shipments = db.shipments.filter((s) => s.order_id === sokito.order_id);
    // Order date 2026-11-15 + 25 days = 2026-12-10; on 2026-12-03 -> 7 days remaining (<= 10 -> urgent!)
    const info = computeReturnWindow(sokito, shipments, Date.parse('2026-12-03T12:00:00Z'));

    expect(info.deadlineDate).toBe('2026-12-10');
    expect(info.reminderDate).toBe('2026-11-30');
    expect(info.daysRemaining).toBe(7);
    expect(info.urgency).toBe('urgent');
    expect(info.s5aTier).toBe('urgent');
  });

  it('classifies S5a tiers accurately across >10d, 1-10d, and <=0d boundaries', () => {
    expect(classifyS5aTier(46)).toBe('plenty');
    expect(classifyS5aTier(11)).toBe('plenty');
    expect(classifyS5aTier(10)).toBe('urgent');
    expect(classifyS5aTier(1)).toBe('urgent');
    expect(classifyS5aTier(0)).toBe('expired');
    expect(classifyS5aTier(-1)).toBe('expired');
    expect(classifyS5aTier(-5)).toBe('expired');
    expect(classifyS5aTier(null)).toBeNull();

    expect(
      getReturnCountdownTier({ hasWindow: false, urgency: 'none', daysRemaining: null }),
    ).toBe('none');
    expect(
      getReturnCountdownTier({ hasWindow: true, urgency: 'pending_anchor', daysRemaining: null }),
    ).toBe('pending_anchor');
    expect(getReturnCountdownTier({ hasWindow: true, urgency: 'normal', daysRemaining: 15 })).toBe(
      'plenty',
    );
    expect(getReturnCountdownTier({ hasWindow: true, urgency: 'urgent', daysRemaining: 3 })).toBe(
      'urgent',
    );
    expect(getReturnCountdownTier({ hasWindow: true, urgency: 'expired', daysRemaining: 0 })).toBe(
      'expired',
    );
  });

  it('formats S5a countdown labels cleanly in English and Chinese', () => {
    expect(formatS5aCountdownLabel(46, 'en')).toBe('46d left');
    expect(formatS5aCountdownLabel(3, 'en')).toBe('3d left');
    expect(formatS5aCountdownLabel(0, 'en')).toBe('0d left');
    expect(formatS5aCountdownLabel(-2, 'en')).toBe('2d over');
    expect(formatS5aCountdownLabel(null, 'en')).toBe('');

    expect(formatS5aCountdownLabel(46, 'zh-CN')).toBe('剩 46 天');
    expect(formatS5aCountdownLabel(3, 'zh-CN')).toBe('剩 3 天');
    expect(formatS5aCountdownLabel(0, 'zh-CN')).toBe('今日截止');
    expect(formatS5aCountdownLabel(-2, 'zh-CN')).toBe('超期 2 天');
  });

  it('gates S5a countdown visibility strictly through needsReturnAction()', () => {
    const db = createSeedDemoDatabase();
    const sokito = db.orders.find((o) => o.order_id === 'ord_demo_soccer_sokito')!;
    const shipments = db.shipments.filter((s) => s.order_id === sokito.order_id);
    const windowInfo = computeReturnWindow(sokito, shipments, Date.parse('2026-12-03T12:00:00Z'));

    // Delivered undecided -> needs return action -> visible
    expect(
      needsReturnAction({
        isSettled: false,
        deliveredUndecidedUnits: 3,
        unboundReturnUnits: 0,
        dropoffReturnCount: 0,
      }),
    ).toBe(true);
    const visible = evaluateS5aCountdown(
      windowInfo,
      {
        isSettled: false,
        deliveredUndecidedUnits: 3,
        unboundReturnUnits: 0,
        dropoffReturnCount: 0,
      },
      'en',
    );
    expect(visible.visible).toBe(true);
    expect(visible.tier).toBe('urgent');
    expect(visible.label).toBe('7d left');

    // Unbound return or drop-off return -> needs return action -> visible
    expect(
      needsReturnAction({
        isSettled: false,
        deliveredUndecidedUnits: 0,
        unboundReturnUnits: 1,
        dropoffReturnCount: 0,
      }),
    ).toBe(true);
    expect(
      needsReturnAction({
        isSettled: false,
        deliveredUndecidedUnits: 0,
        unboundReturnUnits: 0,
        dropoffReturnCount: 1,
      }),
    ).toBe(true);

    // Already mailed / awaiting refund OR still in transit with nothing delivered -> hidden!
    expect(
      needsReturnAction({
        isSettled: false,
        deliveredUndecidedUnits: 0,
        unboundReturnUnits: 0,
        dropoffReturnCount: 0,
      }),
    ).toBe(false);
    const hidden = evaluateS5aCountdown(
      windowInfo,
      {
        isSettled: false,
        deliveredUndecidedUnits: 0,
        unboundReturnUnits: 0,
        dropoffReturnCount: 0,
      },
      'en',
    );
    expect(hidden.visible).toBe(false);
    expect(hidden.tier).toBeNull();
    expect(hidden.label).toBe('');

    // Settled order -> always hidden even if counts were non-zero
    expect(
      needsReturnAction({
        isSettled: true,
        deliveredUndecidedUnits: 2,
        unboundReturnUnits: 1,
        dropoffReturnCount: 1,
      }),
    ).toBe(false);

    // Due today (0d) -> expired tier (red soft capsule)
    const dueTodayInfo = computeReturnWindow(
      sokito,
      shipments,
      Date.parse('2026-12-10T12:00:00Z'),
    );
    expect(dueTodayInfo.daysRemaining).toBe(0);
    expect(dueTodayInfo.s5aTier).toBe('expired');
    expect(dueTodayInfo.urgency).toBe('expired');
  });
});

describe('itemParser (multi-size & Nike SKU extraction)', () => {
  it('parses comma-separated sizes and *N multipliers like Example 4 "S *2"', () => {
    expect(parseSizeTokens('L Tall, XL, XL Tall')).toEqual([
      { size: 'L Tall', quantity: 1 },
      { size: 'XL', quantity: 1 },
      { size: 'XL Tall', quantity: 1 },
    ]);
    expect(parseSizeTokens('S *2')).toEqual([{ size: 'S', quantity: 2 }]);
    expect(parseSizeTokens('9.5, 10, 10.5')).toEqual([
      { size: '9.5', quantity: 1 },
      { size: '10', quantity: 1 },
      { size: '10.5', quantity: 1 },
    ]);
  });

  it('splits Nike color + style code combos cleanly', () => {
    expect(splitVariantAndSku('White HQ8683-100')).toEqual({
      variant: 'White',
      sku: 'HQ8683-100',
    });
    expect(splitVariantAndSku('Black/White FB7919-010')).toEqual({
      variant: 'Black/White',
      sku: 'FB7919-010',
    });
    expect(splitVariantAndSku('Thunder Blue/Black/White/Linen')).toEqual({
      variant: 'Thunder Blue/Black/White/Linen',
      sku: '',
    });
  });
});
