import { describe, expect, it } from 'vitest';
import { buildActionInbox, deriveOrderSummary } from '../statusEngine';
import { createSeedDemoDatabase } from '../demoData';

describe('4-layer order status derivation & Action Inbox', () => {
  it('derives accurate statuses for all 4 real user examples in demo seed', () => {
    const db = createSeedDemoDatabase();

    // Example 4: Nike (15 units total across 14 rows; 1 delivered, 3 UPS in-transit, 3 unshipped Tech tops)
    const nikeOrder = db.orders.find((o) => o.order_id === 'ord_demo_nike')!;
    const nikeSummary = deriveOrderSummary(
      nikeOrder,
      db.items.filter((i) => i.order_id === nikeOrder.order_id),
      db.shipments.filter((s) => s.order_id === nikeOrder.order_id),
      db.returns.filter((r) => r.order_id === nikeOrder.order_id),
    );
    expect(nikeSummary.code).toBe('partially_delivered');
    expect(nikeSummary.totalUnits).toBe(15);
    expect(nikeSummary.deliveredUnits).toBe(1);
    expect(nikeSummary.unshippedUnits).toBe(3);
    expect(nikeSummary.shippedUnits).toBe(11);
    expect(nikeSummary.isSettled).toBe(false);

    // Example 1: Marine Layer (18 items across 6 shipped packages) -> in_transit
    const mlOrder = db.orders.find((o) => o.order_id === 'ord_demo_marinelayer')!;
    const mlSummary = deriveOrderSummary(
      mlOrder,
      db.items.filter((i) => i.order_id === mlOrder.order_id),
      db.shipments.filter((s) => s.order_id === mlOrder.order_id),
      db.returns.filter((r) => r.order_id === mlOrder.order_id),
    );
    expect(mlSummary.code).toBe('in_transit');
    expect(mlSummary.totalUnits).toBe(18);
    expect(mlSummary.shipmentCount).toBe(6);

    // Example 2: soccer.com (return_completed, NOT yet refunded!) -> return_in_progress
    const sc1Order = db.orders.find((o) => o.order_id === 'ord_demo_soccer_return')!;
    const sc1Summary = deriveOrderSummary(
      sc1Order,
      db.items.filter((i) => i.order_id === sc1Order.order_id),
      db.shipments.filter((s) => s.order_id === sc1Order.order_id),
      db.returns.filter((r) => r.order_id === sc1Order.order_id),
    );
    expect(sc1Summary.code).toBe('return_in_progress');
    expect(sc1Summary.isSettled).toBe(false);

    // Example 3: soccer.com Sokito (delivered, 3 sizes undecided) -> delivered_pending_decision
    const sc2Order = db.orders.find((o) => o.order_id === 'ord_demo_soccer_sokito')!;
    const sc2Summary = deriveOrderSummary(
      sc2Order,
      db.items.filter((i) => i.order_id === sc2Order.order_id),
      db.shipments.filter((s) => s.order_id === sc2Order.order_id),
      db.returns.filter((r) => r.order_id === sc2Order.order_id),
    );
    expect(sc2Summary.code).toBe('delivered_pending_decision');
    expect(sc2Summary.undecidedUnits).toBe(3);
  });

  it('settles Example 2 cleanly when jumping straight to refunded without deliver_date', () => {
    const db = createSeedDemoDatabase();
    const sc1Order = db.orders.find((o) => o.order_id === 'ord_demo_soccer_return')!;
    const returns = db.returns
      .filter((r) => r.order_id === sc1Order.order_id)
      .map((r) => ({ ...r, status: 'refunded' as const, deliver_date: '' }));

    const summary = deriveOrderSummary(
      sc1Order,
      db.items.filter((i) => i.order_id === sc1Order.order_id),
      db.shipments.filter((s) => s.order_id === sc1Order.order_id),
      returns,
    );
    expect(summary.code).toBe('settled_full_return_refunded');
    expect(summary.isSettled).toBe(true);
  });

  it('populates Action Inbox buckets including N-10 return window alerts and awaiting refunds', () => {
    const db = createSeedDemoDatabase();
    const inbox = buildActionInbox(
      db.orders,
      db.items,
      db.shipments,
      db.returns,
      Date.parse('2026-12-03T12:00:00Z'),
    );
    // Sokito order enters N-10 urgent alert (7 days left)
    expect(inbox.returnWindowAlerts.map((a) => a.order.order_id)).toContain(
      'ord_demo_soccer_sokito',
    );
    // 6 Marine Layer + 3 Nike in-transit shipments = 9
    expect(inbox.inTransitShipments).toHaveLength(9);
    // Nike (1 delivered) + Sokito (3 delivered) have undecided items
    expect(inbox.pendingDecisionOrders).toHaveLength(2);
    // Soccer return_completed awaits card refund
    expect(inbox.awaitingRefundReturns).toHaveLength(1);
    expect(inbox.awaitingRefundReturns[0].ret.return_id).toBe('ret_sc1_1');
  });
});
