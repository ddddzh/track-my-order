import { describe, expect, it } from 'vitest';
import {
  createDemoWorkspaceDescriptor,
  persistCreateReturnWithBinding,
  persistCreateShipmentWithBinding,
  persistNewOrder,
  persistUpdateShipment,
} from '../../services/workspaceService';
import { createSeedDemoDatabase } from '../demoData';

describe('workspaceService Split-on-Demand & metadata persistence', () => {
  it('splits a multi-quantity item row atomically when shipping only part of its quantity', async () => {
    const ws = createDemoWorkspaceDescriptor();
    const db = createSeedDemoDatabase();

    const { order, items, nextMeta } = await persistNewOrder(ws, db, {
      merchant: 'uniqlo.com',
      order_number: '0091827364',
      order_date: '2026-12-03',
      total_amount: 89.7,
      card: 'Chase Sapphire Reserve',
      items: [{ name: 'Supima Cotton Tee', variant: 'White', size: 'L', quantity: 3 }],
    });

    expect(order.order_number).toBe('0091827364');
    expect(items).toHaveLength(1);
    expect(items[0].quantity).toBe(3);
    expect(nextMeta.saved_merchants).toContain('uniqlo.com');
    expect(nextMeta.saved_cards).toContain('Chase Sapphire Reserve');

    // Ship 2 of 3 units in Shipment 1
    const { shipment, updatedItems, splitNewItems } = await persistCreateShipmentWithBinding(
      ws,
      order.order_id,
      {
        label: 'Shipment 1',
        tracking_number: '1Z999AA10123456784',
        status: 'shipped',
        ship_date: '2026-12-04',
      },
      [{ item: items[0], bindQty: 2 }],
    );

    expect(shipment.carrier).toBe('UPS');
    expect(updatedItems).toHaveLength(1);
    expect(updatedItems[0].quantity).toBe(2);
    expect(updatedItems[0].shipment_id).toBe(shipment.shipment_id);

    expect(splitNewItems).toHaveLength(1);
    expect(splitNewItems[0].quantity).toBe(1);
    expect(splitNewItems[0].shipment_id).toBe('');
    expect(splitNewItems[0].item_id).not.toBe(updatedItems[0].item_id);
  });

  it('splits a multi-quantity item row when returning only part of a delivered batch', async () => {
    const ws = createDemoWorkspaceDescriptor();
    const db = createSeedDemoDatabase();

    const { order, items } = await persistNewOrder(ws, db, {
      merchant: 'nike.com',
      order_number: 'NK-5511',
      order_date: '2026-12-01',
      total_amount: 200,
      card: 'Amex Platinum CS 1002',
      items: [{ name: 'Dri-FIT Socks Pack', size: 'L', quantity: 4 }],
    });

    const { ret, updatedItems, splitNewItems } = await persistCreateReturnWithBinding(
      ws,
      order.order_id,
      {
        return_method: 'in_store',
        status: 'return_completed',
        refund_amount: 50,
      },
      [{ item: items[0], bindQty: 1 }],
    );

    expect(ret.return_method).toBe('in_store');
    expect(ret.status).toBe('return_completed');
    expect(updatedItems[0].quantity).toBe(1);
    expect(updatedItems[0].decision).toBe('return');
    expect(updatedItems[0].return_id).toBe(ret.return_id);

    expect(splitNewItems).toHaveLength(1);
    expect(splitNewItems[0].quantity).toBe(3);
    expect(splitNewItems[0].return_id).toBe('');
  });

  it('supports removing bound items, adding eligible unshipped items, and splitting quantities when editing a shipment', async () => {
    const ws = createDemoWorkspaceDescriptor();
    const db = createSeedDemoDatabase();

    const { order, items } = await persistNewOrder(ws, db, {
      merchant: 'nike.com',
      order_number: 'NK-8899',
      order_date: '2026-12-01',
      total_amount: 300,
      card: 'Amex Platinum CS 1002',
      items: [
        { name: 'Running Top', size: 'L', quantity: 2 },
        { name: 'Running Shorts', size: 'M', quantity: 2 },
      ],
    });

    const created = await persistCreateShipmentWithBinding(
      ws,
      order.order_id,
      { label: 'Shipment 1', status: 'shipped', ship_date: '2026-12-02' },
      [{ item: items[0], bindQty: 2 }],
    );

    const boundTop = created.updatedItems[0];
    const unshippedShorts = items[1];

    // Edit Shipment 1: reduce Running Top from 2 -> 1 (splits 1 back to unshipped),
    // and add 1 of 2 Running Shorts (splits 1 remaining unshipped).
    const edited = await persistUpdateShipment(
      ws,
      created.shipment,
      { label: 'Shipment 1 Updated' },
      [
        { item: boundTop, bindQty: 1 },
        { item: unshippedShorts, bindQty: 1 },
      ],
    );

    expect(edited.shipment.label).toBe('Shipment 1 Updated');
    expect(edited.updatedItems).toHaveLength(2);
    expect(edited.updatedItems.find((i) => i.item_id === boundTop.item_id)).toMatchObject({
      quantity: 1,
      shipment_id: created.shipment.shipment_id,
    });
    expect(edited.updatedItems.find((i) => i.item_id === unshippedShorts.item_id)).toMatchObject({
      quantity: 1,
      shipment_id: created.shipment.shipment_id,
    });
    expect(edited.splitNewItems).toHaveLength(2);
    expect(edited.splitNewItems.every((i) => i.shipment_id === '' && i.quantity === 1)).toBe(true);
  });
});
