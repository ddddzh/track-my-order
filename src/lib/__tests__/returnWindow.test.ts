import { describe, expect, it } from 'vitest';
import { addDaysToIsoDate, computeReturnWindow } from '../returnWindow';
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
