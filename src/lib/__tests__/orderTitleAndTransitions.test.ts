import { describe, expect, it } from 'vitest';
import {
  generateOrderTitle,
  getOrderDisplayTitle,
  inferItemCategory,
  summarizeScopedItems,
} from '../orderTitle';
import { getReturnNextAction, getShipmentNextAction } from '../statusTransitions';
import {
  formatShipmentDisplayTitle,
  getCustomShipmentLabel,
  isGenericShipmentLabel,
} from '../stageStyles';
import { createSeedDemoDatabase } from '../demoData';

describe('Static order title generator & display helpers', () => {
  it('formats single-product orders as "merchant | product | attribute"', () => {
    const title = generateOrderTitle(
      { merchant: 'soccer.com' },
      [
        { name: 'Sokito Devista Pearl Elite FG/AG', size: '9.5', quantity: 1 },
        { name: 'Sokito Devista Pearl Elite FG/AG', size: '10', quantity: 1 },
        { name: 'Sokito Devista Pearl Elite FG/AG', size: '10.5', quantity: 1 },
      ],
    );
    expect(title).toBe('soccer.com | Sokito Devista Pearl Elite FG/AG | 9.5 / 10 / 10.5');
  });

  it('formats multi-product orders by category quantities with merchant first', () => {
    const db = createSeedDemoDatabase();
    const mlOrder = db.orders.find((o) => o.order_id === 'ord_demo_marinelayer')!;
    const mlItems = db.items.filter((i) => i.order_id === mlOrder.order_id);
    const title = generateOrderTitle(mlOrder, mlItems);
    expect(title).toBe('marine layer | Tee x10 | Polo x4 | Pants x3 | +1');
  });

  it('infers categories statically from product names when category is blank', () => {
    expect(inferItemCategory({ category: '', name: 'Adidas Predator 94 FG' })).toBe('Shoes');
    expect(inferItemCategory({ category: '', name: 'Flex Terry Chino Pant' })).toBe('Pants');
    expect(inferItemCategory({ category: '', name: 'Dri-FIT Running Shorts' })).toBe('Shorts');
    expect(inferItemCategory({ category: '', name: 'Cotton Crew Tee' })).toBe('Tops');
  });

  it('prefers user custom title when set and falls back to auto-generated when blank', () => {
    const items = [{ name: 'Supima Tee', variant: 'Navy', size: 'L', quantity: 2 }];
    expect(getOrderDisplayTitle({ merchant: 'uniqlo.com', title: '' }, items)).toBe(
      'uniqlo.com | Supima Tee | Navy · L · x2',
    );
    expect(
      getOrderDisplayTitle({ merchant: 'uniqlo.com', title: 'uniqlo.com | Summer Basics' }, items),
    ).toBe('uniqlo.com | Summer Basics');
  });

  it('summarizes parcel items concisely for Inbox/Refunds distinction', () => {
    expect(
      summarizeScopedItems([
        { name: 'Air Crew Tee', size: 'L', quantity: 1 },
        { name: 'Flex Terry Pant', size: '34-32', quantity: 2 },
      ]),
    ).toBe('Air Crew Tee +2');
  });
});

describe('Action-driven status transition engine', () => {
  it('enforces linear forward transitions for shipments with confirmation dialogs', () => {
    expect(getShipmentNextAction('pending')).toEqual({
      nextStatus: 'shipped',
      labelKey: 'markShipped',
      requiresDialog: true,
    });
    expect(getShipmentNextAction('shipped')).toEqual({
      nextStatus: 'delivered',
      labelKey: 'markDelivered',
      requiresDialog: true,
    });
    expect(getShipmentNextAction('delivered')).toBeNull();
  });

  it('enforces linear forward transitions for mail returns (no dates on packed/completed, no jumps)', () => {
    expect(getReturnNextAction({ return_method: 'mail', status: 'pending' })).toEqual({
      nextStatus: 'requested',
      labelKey: 'markRequested',
      dialog: 'requested',
      recordDate: false,
    });
    expect(getReturnNextAction({ return_method: 'mail', status: 'requested' })).toEqual({
      nextStatus: 'packed',
      labelKey: 'markPacked',
      dialog: 'none',
      recordDate: false,
    });
    expect(getReturnNextAction({ return_method: 'mail', status: 'packed' })).toEqual({
      nextStatus: 'shipped',
      labelKey: 'markShipped',
      dialog: 'shipped',
      recordDate: true,
    });
    expect(getReturnNextAction({ return_method: 'mail', status: 'shipped' })).toEqual({
      nextStatus: 'delivered',
      labelKey: 'markDelivered',
      dialog: 'delivered',
      recordDate: true,
    });
    expect(getReturnNextAction({ return_method: 'mail', status: 'delivered' })).toEqual({
      nextStatus: 'return_completed',
      labelKey: 'markCompleted',
      dialog: 'return_completed',
      recordDate: false,
    });
    expect(getReturnNextAction({ return_method: 'mail', status: 'return_completed' })).toEqual({
      nextStatus: 'refunded',
      labelKey: 'markRefunded',
      dialog: 'refunded',
      recordDate: true,
    });
    expect(getReturnNextAction({ return_method: 'mail', status: 'refunded' })).toBeNull();
  });

  it('enforces linear forward transitions for in-store returns', () => {
    expect(getReturnNextAction({ return_method: 'in_store', status: 'pending' })).toEqual({
      nextStatus: 'return_completed',
      labelKey: 'markInStoreCompleted',
      dialog: 'in_store_completed',
      recordDate: true,
    });
    expect(getReturnNextAction({ return_method: 'in_store', status: 'return_completed' })).toEqual({
      nextStatus: 'refunded',
      labelKey: 'markRefunded',
      dialog: 'refunded',
      recordDate: true,
    });
    expect(getReturnNextAction({ return_method: 'in_store', status: 'refunded' })).toBeNull();
  });
});

describe('Shipment auto-naming & custom alias helpers', () => {
  it('treats blank and generic Shipment/Parcel labels as auto-named', () => {
    expect(isGenericShipmentLabel('')).toBe(true);
    expect(isGenericShipmentLabel('Shipment 1')).toBe(true);
    expect(isGenericShipmentLabel('Parcel #2')).toBe(true);
    expect(isGenericShipmentLabel('包裹 3')).toBe(true);
    expect(isGenericShipmentLabel('Shoe Box')).toBe(false);
  });

  it('returns custom label only when meaningful', () => {
    expect(getCustomShipmentLabel({ label: 'Shipment 2' })).toBe('');
    expect(getCustomShipmentLabel({ label: '  Main Box  ' })).toBe('Main Box');
  });

  it('formats shipment display title with #seq + carrier/tracking or custom alias', () => {
    expect(
      formatShipmentDisplayTitle(
        { label: 'Shipment 1', carrier: 'UPS', tracking_number: '1Z25Y0500334437241' },
        1,
      ),
    ).toBe('#1 · UPS 1Z25Y0500334437241');
    expect(
      formatShipmentDisplayTitle(
        { label: 'Second Box', carrier: 'UPS', tracking_number: '1Z999' },
        2,
      ),
    ).toBe('#2 Second Box');
    expect(formatShipmentDisplayTitle({ label: '', carrier: '', tracking_number: '' }, 3)).toBe(
      '#3',
    );
  });
});
