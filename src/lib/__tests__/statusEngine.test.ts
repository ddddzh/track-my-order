import { describe, expect, it } from 'vitest';
import type { EntityRecord, ItemRecord, OrderRecord, ReturnRecord, ShipmentRecord } from '../../types/domain';
import {
  buildActionInbox,
  classifyOrderSection,
  classifyOrdersForView,
  deriveCompletedOutcome,
  deriveDeliveryStepper,
  deriveOrderSectionSteppers,
  deriveOrderSummary,
  deriveReturnStepper,
  deriveUnitBreakdown,
  foldInboxInTransit,
  getCompletedOutcomeLabel,
  groupArchivedByMonth,
  INBOX_SECTION_ORDER,
  isCompletedOrderArchived,
  needsReturnAction,
  ORDERS_SECTION_ORDER,
} from '../statusEngine';
import { createSeedDemoDatabase } from '../demoData';

function makeOrder(overrides: Partial<OrderRecord> = {}): OrderRecord {
  return {
    order_id: 'ord_1',
    merchant: 'nike.com',
    merchant_id: '',
    title: '',
    order_number: 'ORD-1',
    order_date: '2026-12-01',
    total_amount: 100,
    card: 'Chase Sapphire',
    payment_card_id: '',
    status_override: '',
    return_window_days: 30,
    return_window_anchor: 'order',
    return_deadline: '',
    attachments_folder_id: '',
    notes: '',
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
    ...overrides,
  };
}

function makeItem(overrides: Partial<ItemRecord> = {}): ItemRecord {
  return {
    item_id: 'itm_1',
    order_id: 'ord_1',
    category: 'Top',
    name: 'Test Tee',
    variant: 'Black',
    sku: '',
    size: 'L',
    quantity: 1,
    unit_price: 50,
    image_url: '',
    shipment_id: '',
    decision: 'undecided',
    return_id: '',
    notes: '',
    updated_at: '2026-12-01T10:00:00Z',
    ...overrides,
  };
}

function makeShipment(overrides: Partial<ShipmentRecord> = {}): ShipmentRecord {
  return {
    shipment_id: 'shp_1',
    order_id: 'ord_1',
    label: 'Shipment 1',
    carrier: 'UPS',
    tracking_number: '1Z999AA10123456784',
    tracking_url: '',
    status: 'shipped',
    ship_date: '2026-12-02',
    deliver_date: '',
    notes: '',
    updated_at: '2026-12-02T10:00:00Z',
    ...overrides,
  };
}

function makeReturn(overrides: Partial<ReturnRecord> = {}): ReturnRecord {
  return {
    return_id: 'ret_1',
    order_id: 'ord_1',
    return_method: 'mail',
    rma_number: '',
    carrier: 'UPS',
    tracking_number: '1Z888AA10123456784',
    tracking_url: '',
    status: 'pending',
    requested_date: '',
    packed_date: '',
    ship_date: '',
    deliver_date: '',
    completed_date: '',
    refunded_date: '',
    refund_amount: null,
    notes: '',
    updated_at: '2026-12-03T10:00:00Z',
    ...overrides,
  };
}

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
    expect(nikeSummary.deliveredUndecidedUnits).toBe(1);
    expect(nikeSummary.unshippedUnits).toBe(3);
    expect(nikeSummary.shippedUnits).toBe(11);
    expect(nikeSummary.inTransitUnits).toBe(11);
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
    expect(sc1Summary.awaitingRefundReturnCount).toBe(1);
    expect(sc1Summary.dropoffReturnCount).toBe(0);
    expect(needsReturnAction(sc1Summary)).toBe(false);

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
    expect(sc2Summary.deliveredUndecidedUnits).toBe(3);
    expect(needsReturnAction(sc2Summary)).toBe(true);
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
    expect(summary.refundedUnits).toBe(2);
    expect(summary.activeReturnUnits).toBe(0);
  });

  it('populates Action Inbox buckets including N-10 return window alerts and awaiting refunds', () => {
    const db = createSeedDemoDatabase();
    const inbox = buildActionInbox(
      db.orders,
      db.items,
      db.shipments,
      db.returns,
      Date.parse('2026-12-03T12:00:00Z'),
      'en',
      db.entities,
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

    // New C3 6-section fields & deduplicated badge count
    expect(INBOX_SECTION_ORDER).toEqual([
      'expiring_soon',
      'keep_or_return',
      'return_dropoff',
      'unshipped',
      'in_transit',
      'return_processing',
    ]);
    expect(inbox.sections.expiring_soon).toHaveLength(1);
    expect(inbox.sections.keep_or_return).toHaveLength(2);
    expect(inbox.sections.return_dropoff).toHaveLength(0);
    // Nike has 3 unassigned unshipped items -> 1 unassigned_order row
    expect(inbox.sections.unshipped).toHaveLength(1);
    expect(inbox.sections.unshipped[0].kind).toBe('unassigned_order');
    expect(inbox.sections.in_transit).toHaveLength(9);
    expect(inbox.sections.return_processing).toHaveLength(1);
    expect(inbox.sections.return_processing[0].cardName).toBe('Amex Platinum Charles Schwab');
    // Badge count deduplicates Sokito overlap between expiring_soon and keep_or_return:
    // 2 (keep_or_return) + 0 (dropoff) + 1 (unshipped) + 9 (in_transit) + 1 (processing) = 13 (NOT 14!)
    expect(inbox.badgeCount).toBe(13);
    expect(inbox.hasUrgent).toBe(true);
  });
});

describe('Decided / return-bound items treated as delivered & accurate unit counts', () => {
  it('treats keep items without a forward shipment as delivered and settled (never stuck in ordered)', () => {
    const order = makeOrder();
    const items = [makeItem({ decision: 'keep', shipment_id: '', quantity: 2 })];
    const summary = deriveOrderSummary(order, items, [], []);

    expect(summary.code).toBe('settled_kept');
    expect(summary.isSettled).toBe(true);
    expect(summary.unshippedUnits).toBe(0);
    expect(summary.inTransitUnits).toBe(0);
    expect(summary.deliveredUnits).toBe(2);
    expect(summary.keptUnits).toBe(2);
    expect(summary.deliveredUndecidedUnits).toBe(0);
    expect(classifyOrderSection(summary)).toBe('completed');
  });

  it('treats return items (even with shipped/missing shipment) and ReturnItems-bound items as delivered', () => {
    const order = makeOrder();
    const shp = makeShipment({ shipment_id: 'shp_still_shipped', status: 'shipped' });
    const ret = makeReturn({ return_id: 'ret_packed', status: 'packed', return_method: 'mail' });
    const items = [
      // Marked return on a shipment still marked shipped
      makeItem({ item_id: 'i1', shipment_id: 'shp_still_shipped', decision: 'return', return_id: 'ret_packed' }),
      // Decision still undecided in sheet, but bound in ReturnItems -> treated as delivered return item
      makeItem({ item_id: 'i2', shipment_id: '', decision: 'undecided', return_id: 'ret_packed' }),
    ];

    const summary = deriveOrderSummary(order, items, [shp], [ret]);
    expect(summary.code).toBe('return_in_progress');
    expect(summary.unshippedUnits).toBe(0);
    expect(summary.inTransitUnits).toBe(0);
    expect(summary.deliveredUnits).toBe(2);
    expect(summary.returnUnits).toBe(2);
    expect(summary.activeReturnUnits).toBe(2);
    expect(summary.dropoffReturnCount).toBe(1);
    expect(summary.unboundReturnUnits).toBe(0);
    expect(classifyOrderSection(summary)).toBe('return_dropoff');
  });

  it('maintains exact mutually exclusive unit accounting across mixed item states', () => {
    const order = makeOrder();
    const shpShipped = makeShipment({ shipment_id: 's1', status: 'shipped' });
    const shpDelivered = makeShipment({ shipment_id: 's2', status: 'delivered', deliver_date: '2026-12-03' });
    const retDropoff = makeReturn({ return_id: 'r1', status: 'requested' });
    const retRefunded = makeReturn({ return_id: 'r2', status: 'refunded', refunded_date: '2026-12-05' });

    const items = [
      makeItem({ item_id: 'i_unship', shipment_id: '', decision: 'undecided', quantity: 2 }),
      makeItem({ item_id: 'i_transit', shipment_id: 's1', decision: 'undecided', quantity: 3 }),
      makeItem({ item_id: 'i_deliv_pend', shipment_id: 's2', decision: 'undecided', quantity: 1 }),
      makeItem({ item_id: 'i_keep', shipment_id: 's2', decision: 'keep', quantity: 2 }),
      makeItem({ item_id: 'i_unbound_ret', shipment_id: 's2', decision: 'return', return_id: '', quantity: 1 }),
      makeItem({ item_id: 'i_ret_active', shipment_id: 's2', decision: 'return', return_id: 'r1', quantity: 2 }),
      makeItem({ item_id: 'i_ret_refund', shipment_id: 's2', decision: 'return', return_id: 'r2', quantity: 3 }),
      makeItem({ item_id: 'i_cancel', shipment_id: '', decision: 'cancelled', quantity: 1 }),
    ];

    const summary = deriveOrderSummary(order, items, [shpShipped, shpDelivered], [retDropoff, retRefunded]);
    expect(summary.totalUnits).toBe(15);
    expect(summary.activeUnits).toBe(14);
    expect(summary.cancelledUnits).toBe(1);
    expect(summary.unshippedUnits).toBe(2);
    expect(summary.inTransitUnits).toBe(3);
    expect(summary.deliveredUndecidedUnits).toBe(1);
    expect(summary.keptUnits).toBe(2);
    expect(summary.unboundReturnUnits).toBe(1);
    expect(summary.activeReturnUnits).toBe(3);
    expect(summary.refundedUnits).toBe(3);
    expect(summary.dropoffReturnCount).toBe(1);
    expect(summary.awaitingRefundReturnCount).toBe(0);
    expect(
      summary.unshippedUnits +
        summary.inTransitUnits +
        summary.deliveredUndecidedUnits +
        summary.keptUnits +
        summary.activeReturnUnits +
        summary.refundedUnits,
    ).toBe(summary.activeUnits);
  });
});

describe('Group 3: deriveUnitBreakdown (Label ×N, Keep not Kept, uniform ×1)', () => {
  it('emits ×1 chips for single-item orders and empty array only for empty or cancelled orders', () => {
    const order = makeOrder();
    const singleKeep = deriveOrderSummary(order, [makeItem({ decision: 'keep', quantity: 1 })], [], []);
    expect(deriveUnitBreakdown(singleKeep, 'en')).toEqual([
      { kind: 'keep', label: 'Keep', count: 1, text: 'Keep ×1', emphasis: 'quiet' },
    ]);

    const singlePending = deriveOrderSummary(
      order,
      [makeItem({ decision: 'undecided', shipment_id: 's1', quantity: 1 })],
      [makeShipment({ shipment_id: 's1', status: 'delivered' })],
      [],
    );
    expect(deriveUnitBreakdown(singlePending, 'en')).toEqual([
      { kind: 'pending', label: 'Pending', count: 1, text: 'Pending ×1', emphasis: 'accent' },
    ]);

    const singleReturn = deriveOrderSummary(
      order,
      [makeItem({ decision: 'return', return_id: 'r1', quantity: 1 })],
      [],
      [makeReturn({ return_id: 'r1', status: 'requested' })],
    );
    expect(deriveUnitBreakdown(singleReturn, 'en')).toEqual([
      { kind: 'return', label: 'Return', count: 1, text: 'Return ×1', emphasis: 'accent' },
    ]);

    const emptyOrder = deriveOrderSummary(order, [], [], []);
    expect(deriveUnitBreakdown(emptyOrder, 'en')).toEqual([]);

    const cancelledOrder = deriveOrderSummary(
      makeOrder({ status_override: 'cancelled' }),
      [makeItem({ quantity: 3 })],
      [],
      [],
    );
    expect(deriveUnitBreakdown(cancelledOrder, 'en')).toEqual([]);
  });

  it('formats multi-unit breakdown strictly as "Label ×N" using Keep (never Kept)', () => {
    const order = makeOrder();
    const ret = makeReturn({ return_id: 'r1', status: 'refunded', refunded_date: '2026-12-05' });
    const items = [
      makeItem({ item_id: 'i1', decision: 'keep', quantity: 1 }),
      makeItem({ item_id: 'i2', decision: 'return', return_id: 'r1', quantity: 3 }),
    ];
    const summary = deriveOrderSummary(order, items, [], [ret]);

    const enChips = deriveUnitBreakdown(summary, 'en');
    expect(enChips.map((c) => c.text)).toEqual(['Keep ×1', 'Refunded ×3']);
    expect(enChips.every((c) => !c.text.includes('Kept'))).toBe(true);
    expect(enChips.every((c) => c.emphasis === 'quiet')).toBe(true);

    const zhChips = deriveUnitBreakdown(summary, 'zh-CN');
    expect(zhChips.map((c) => c.text)).toEqual(['留用 ×1', '已退款 ×3']);
  });
});

describe('Group 1 & 2: Orders 5 sections, 7-day archive cutoff, YYYY-MM grouping & Completed outcomes', () => {
  it('classifies Orders into all 5 sections and enforces exact >7-day archive cutoff', () => {
    expect(ORDERS_SECTION_ORDER).toEqual([
      'deliveries',
      'keep_or_return',
      'return_dropoff',
      'return_processing',
      'completed',
    ]);

    const nowMs = Date.parse('2026-12-11T12:00:00Z');

    // Completed 7 days ago (2026-12-04) -> stays in Completed!
    const keptDay7 = makeOrder({ order_id: 'o_day7', order_date: '2026-11-20', updated_at: '2026-12-04T10:00:00Z' });
    const keptDay7Item = makeItem({ item_id: 'i_d7', order_id: 'o_day7', decision: 'keep', updated_at: '2026-12-04T10:00:00Z' });

    // Completed 8 days ago (2026-12-03) -> Archived under 2026-12!
    const keptDay8 = makeOrder({ order_id: 'o_day8', order_date: '2026-11-18', updated_at: '2026-12-03T10:00:00Z' });
    const keptDay8Item = makeItem({ item_id: 'i_d8', order_id: 'o_day8', decision: 'keep', updated_at: '2026-12-03T10:00:00Z' });

    // Refunded in October 2026 -> Archived under 2026-10!
    const oldRefund = makeOrder({ order_id: 'o_oct', order_date: '2026-10-01', updated_at: '2026-12-10T10:00:00Z' });
    const oldRefundItem = makeItem({ item_id: 'i_oct', order_id: 'o_oct', decision: 'return', return_id: 'r_oct' });
    const oldRefundRet = makeReturn({ return_id: 'r_oct', order_id: 'o_oct', status: 'refunded', refunded_date: '2026-10-20' });

    // Manually archived today -> immediately archived!
    const manualArch = makeOrder({ order_id: 'o_manual', status_override: 'archived', order_date: '2026-11-05', updated_at: '2026-11-08T10:00:00Z' });

    const classified = classifyOrdersForView(
      [keptDay7, keptDay8, oldRefund, manualArch],
      [keptDay7Item, keptDay8Item, oldRefundItem],
      [],
      [oldRefundRet],
      { nowMs, locale: 'en' },
    );

    expect(classified.sections.completed.map((e) => e.order.order_id)).toEqual(['o_day7']);
    expect(classified.archived.map((e) => e.order.order_id)).toEqual([
      'o_day8',
      'o_manual',
      'o_oct',
    ]);
    expect(classified.archivedByMonth.map((g) => g.monthKey)).toEqual([
      '2026-12',
      '2026-11',
      '2026-10',
    ]);

    expect(
      isCompletedOrderArchived(keptDay7, '2026-12-04', { isSettled: true }, nowMs),
    ).toBe(false);
    expect(
      isCompletedOrderArchived(keptDay8, '2026-12-03', { isSettled: true }, nowMs),
    ).toBe(true);

    // Month grouping puts 'undated' last
    const grouped = groupArchivedByMonth(
      [
        { id: 'a', d: '2026-08-15' },
        { id: 'b', d: '' },
        { id: 'c', d: '2026-11-02' },
        { id: 'd', d: '2026-11-19' },
      ],
      (x) => x.d,
    );
    expect(grouped.map((g) => g.monthKey)).toEqual(['2026-11', '2026-08', 'undated']);
    expect(grouped[0].entries.map((e) => e.id)).toEqual(['d', 'c']);
  });

  it('derives all 5 Completed terminal outcomes accurately', () => {
    const base = makeOrder();
    expect(
      deriveCompletedOutcome(base, [], { code: 'settled_kept', isSettled: true, returnUnits: 0 }),
    ).toBe('keep_all');
    expect(
      deriveCompletedOutcome(
        base,
        [makeReturn({ return_method: 'mail', status: 'refunded' })],
        { code: 'settled_partial_return_refunded', isSettled: true, returnUnits: 2 },
      ),
    ).toBe('mail_return');
    expect(
      deriveCompletedOutcome(
        base,
        [makeReturn({ return_method: 'in_store', status: 'refunded' })],
        { code: 'settled_full_return_refunded', isSettled: true, returnUnits: 1 },
      ),
    ).toBe('in_store_return');
    expect(
      deriveCompletedOutcome(
        base,
        [
          makeReturn({ return_id: 'r1', return_method: 'mail', status: 'refunded' }),
          makeReturn({ return_id: 'r2', return_method: 'in_store', status: 'refunded' }),
        ],
        { code: 'settled_full_return_refunded', isSettled: true, returnUnits: 2 },
      ),
    ).toBe('mixed_return');
    expect(
      deriveCompletedOutcome(
        makeOrder({ status_override: 'cancelled' }),
        [],
        { code: 'cancelled', isSettled: true, returnUnits: 0 },
      ),
    ).toBe('cancelled');
    expect(
      deriveCompletedOutcome(base, [], { code: 'in_transit', isSettled: false, returnUnits: 0 }),
    ).toBeNull();

    expect(getCompletedOutcomeLabel('keep_all', 'en')).toBe('Keep All');
    expect(getCompletedOutcomeLabel('mixed_return', 'zh-CN')).toBe('混合退货');
  });
});

describe('Group 2 & 4: Per-section micro-stepper descriptors & Mail + Store stacking', () => {
  it('builds exact step counts, icons, and step states for Deliveries, Mail Return & In-Store Return', () => {
    const delOrdered = deriveDeliveryStepper('ordered', 'en');
    expect(delOrdered.icon).toBe('truck');
    expect(delOrdered.steps.map((s) => [s.key, s.state])).toEqual([
      ['ordered', 'active'],
      ['in_transit', 'future'],
    ]);

    const delTransit = deriveDeliveryStepper('in_transit', 'en');
    expect(delTransit.steps.map((s) => [s.key, s.state])).toEqual([
      ['ordered', 'completed'],
      ['in_transit', 'active'],
    ]);

    const mailPacked = deriveReturnStepper({ return_method: 'mail', status: 'packed' }, 'en')!;
    expect(mailPacked.icon).toBe('parcel_box');
    expect(mailPacked.section).toBe('return_dropoff');
    expect(mailPacked.isSingleStep).toBe(false);
    expect(mailPacked.steps.map((s) => [s.key, s.state])).toEqual([
      ['pending_request', 'completed'],
      ['requested', 'completed'],
      ['packed', 'active'],
    ]);

    const storeDrop = deriveReturnStepper({ return_method: 'in_store', status: 'pending' }, 'en')!;
    expect(storeDrop.icon).toBe('storefront');
    expect(storeDrop.section).toBe('return_dropoff');
    expect(storeDrop.isSingleStep).toBe(true);
    expect(storeDrop.steps.map((s) => [s.key, s.state])).toEqual([['pending_return', 'active']]);

    const mailProc = deriveReturnStepper({ return_method: 'mail', status: 'delivered' }, 'en')!;
    expect(mailProc.section).toBe('return_processing');
    expect(mailProc.steps.map((s) => [s.key, s.state])).toEqual([
      ['in_transit', 'completed'],
      ['delivered', 'active'],
      ['processed', 'future'],
    ]);

    const storeProc = deriveReturnStepper(
      { return_method: 'in_store', status: 'return_completed' },
      'en',
    )!;
    expect(storeProc.section).toBe('return_processing');
    expect(storeProc.isSingleStep).toBe(true);
    expect(storeProc.steps.map((s) => [s.key, s.state])).toEqual([['pending_refund', 'active']]);

    expect(deriveReturnStepper({ return_method: 'mail', status: 'refunded' })).toBeNull();
  });

  it('emits 0 steppers for Keep or Return & Completed, and stacks Mail above Store when both active', () => {
    expect(
      deriveOrderSectionSteppers('keep_or_return', { inTransitUnits: 0, unboundReturnUnits: 0 }, []),
    ).toEqual([]);
    expect(
      deriveOrderSectionSteppers('completed', { inTransitUnits: 0, unboundReturnUnits: 0 }, []),
    ).toEqual([]);

    const stackedDropoff = deriveOrderSectionSteppers(
      'return_dropoff',
      { inTransitUnits: 0, unboundReturnUnits: 0 },
      [
        makeReturn({ return_id: 'r_store', return_method: 'in_store', status: 'pending' }),
        makeReturn({ return_id: 'r_mail', return_method: 'mail', status: 'requested' }),
      ],
      'en',
    );
    expect(stackedDropoff).toHaveLength(2);
    expect(stackedDropoff[0].channel).toBe('mail_return');
    expect(stackedDropoff[0].activeStepKey).toBe('requested');
    expect(stackedDropoff[1].channel).toBe('in_store_return');
    expect(stackedDropoff[1].activeStepKey).toBe('pending_return');

    const stackedProcessing = deriveOrderSectionSteppers(
      'return_processing',
      { inTransitUnits: 0, unboundReturnUnits: 0 },
      [
        makeReturn({ return_id: 'r_store', return_method: 'in_store', status: 'return_completed' }),
        makeReturn({ return_id: 'r_mail', return_method: 'mail', status: 'shipped' }),
      ],
      'en',
    );
    expect(stackedProcessing).toHaveLength(2);
    expect(stackedProcessing[0].channel).toBe('mail_return');
    expect(stackedProcessing[0].activeStepKey).toBe('in_transit');
    expect(stackedProcessing[1].channel).toBe('in_store_return');
    expect(stackedProcessing[1].activeStepKey).toBe('pending_refund');
  });
});

describe('Group 1 & 5: Inbox parcel hiding, >5 fold helper & canonical card entity grouping', () => {
  it('hides in-transit parcels whose bound items ALL have decisions, and folds >5 parcels cleanly', () => {
    const order = makeOrder({ order_id: 'o1' });
    const shpDecided = makeShipment({ shipment_id: 's_decided', order_id: 'o1', status: 'shipped' });
    const shpMixed = makeShipment({ shipment_id: 's_mixed', order_id: 'o1', status: 'shipped' });
    const shpEmpty = makeShipment({ shipment_id: 's_empty', order_id: 'o1', status: 'shipped' });

    const items = [
      makeItem({ item_id: 'i1', order_id: 'o1', shipment_id: 's_decided', decision: 'keep' }),
      makeItem({ item_id: 'i2', order_id: 'o1', shipment_id: 's_decided', decision: 'return' }),
      makeItem({ item_id: 'i3', order_id: 'o1', shipment_id: 's_mixed', decision: 'keep' }),
      makeItem({ item_id: 'i4', order_id: 'o1', shipment_id: 's_mixed', decision: 'undecided' }),
    ];

    const inbox = buildActionInbox(
      [order],
      items,
      [shpDecided, shpMixed, shpEmpty],
      [],
      Date.parse('2026-12-03T12:00:00Z'),
    );
    expect(inbox.sections.in_transit.map((e) => e.shipment.shipment_id)).toEqual([
      's_mixed',
      's_empty',
    ]);
    expect(inbox.inTransitShipments.map((e) => e.shipment.shipment_id)).toEqual([
      's_mixed',
      's_empty',
    ]);

    // >5 fold helper
    const five = foldInboxInTransit([1, 2, 3, 4, 5], false);
    expect(five.isFolded).toBe(false);
    expect(five.visible).toEqual([1, 2, 3, 4, 5]);
    expect(five.hiddenCount).toBe(0);

    const sevenFolded = foldInboxInTransit([1, 2, 3, 4, 5, 6, 7], false);
    expect(sevenFolded.isFolded).toBe(true);
    expect(sevenFolded.visible).toEqual([1, 2, 3, 4, 5]);
    expect(sevenFolded.hiddenCount).toBe(2);
    expect(sevenFolded.totalCount).toBe(7);

    const sevenExpanded = foldInboxInTransit([1, 2, 3, 4, 5, 6, 7], true);
    expect(sevenExpanded.isFolded).toBe(false);
    expect(sevenExpanded.visible).toHaveLength(7);
    expect(sevenExpanded.hiddenCount).toBe(0);
  });

  it('groups Return Processing returns by canonical Credit Card entity ID via resolveOrderPaymentCard', () => {
    const entities: EntityRecord[] = [
      {
        entity_id: 'ent_card_amex',
        entity_type: 'payment_card',
        name: 'Amex Platinum 1003',
        normalized_name: 'amex platinum 1003',
        status: 'active',
        notes: '',
        default_return_window_days: null,
        default_return_window_anchor: '',
        card_issuer: 'Amex',
        card_product: 'Platinum',
        card_last_digits: '1003',
        card_holder: '',
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      },
    ];

    // Two orders with different raw card labels that both reference the same canonical entity_id
    const o1 = makeOrder({
      order_id: 'o1',
      card: 'Old Amex Label',
      payment_card_id: 'ent_card_amex',
    });
    const o2 = makeOrder({
      order_id: 'o2',
      card: 'Amex Platinum 1003',
      payment_card_id: 'ent_card_amex',
    });
    const o3 = makeOrder({
      order_id: 'o3',
      card: '',
      payment_card_id: '',
    });

    const items = [
      makeItem({ item_id: 'i1', order_id: 'o1', decision: 'return', return_id: 'r1' }),
      makeItem({ item_id: 'i2', order_id: 'o2', decision: 'return', return_id: 'r2' }),
      makeItem({ item_id: 'i3', order_id: 'o3', decision: 'return', return_id: 'r3' }),
    ];
    const returns = [
      makeReturn({ return_id: 'r1', order_id: 'o1', status: 'shipped' }),
      makeReturn({ return_id: 'r2', order_id: 'o2', status: 'return_completed', return_method: 'in_store' }),
      makeReturn({ return_id: 'r3', order_id: 'o3', status: 'delivered' }),
    ];

    const inbox = buildActionInbox(
      [o1, o2, o3],
      items,
      [],
      returns,
      Date.parse('2026-12-05T12:00:00Z'),
      'en',
      entities,
    );

    expect(inbox.sections.return_processing).toHaveLength(2);
    expect(inbox.sections.return_processing[0].groupKey).toBe('entity:ent_card_amex');
    expect(inbox.sections.return_processing[0].cardName).toBe('Amex Platinum 1003');
    expect(inbox.sections.return_processing[0].isLinked).toBe(true);
    expect(inbox.sections.return_processing[0].entries).toHaveLength(2);
    // Unknown card group placed last
    expect(inbox.sections.return_processing[1].groupKey).toBe('unknown');
    expect(inbox.sections.return_processing[1].entries).toHaveLength(1);
  });
});

describe('Round 2 adversarial regressions (F1–F5)', () => {
  it('F1: prioritizes keep_or_return > return_dropoff > deliveries > return_processing for multi-state orders', () => {
    // 1 parcel delivered undecided + 1 parcel still in transit -> keep_or_return (action-first)
    const oDecideAndTransit = makeOrder({ order_id: 'o_mix_1' });
    const sDeliv = makeShipment({ shipment_id: 's_deliv', order_id: 'o_mix_1', status: 'delivered', deliver_date: '2026-12-02' });
    const sShip = makeShipment({ shipment_id: 's_ship', order_id: 'o_mix_1', status: 'shipped' });
    const sum1 = deriveOrderSummary(
      oDecideAndTransit,
      [
        makeItem({ item_id: 'i1', order_id: 'o_mix_1', shipment_id: 's_deliv', decision: 'undecided' }),
        makeItem({ item_id: 'i2', order_id: 'o_mix_1', shipment_id: 's_ship', decision: 'undecided' }),
      ],
      [sDeliv, sShip],
      [],
    );
    expect(classifyOrderSection(sum1)).toBe('keep_or_return');

    // Unbound return item + 1 parcel still in transit -> return_dropoff (action-first)
    const oDropAndTransit = makeOrder({ order_id: 'o_mix_2' });
    const sum2 = deriveOrderSummary(
      oDropAndTransit,
      [
        makeItem({ item_id: 'i3', order_id: 'o_mix_2', decision: 'return', return_id: '' }),
        makeItem({ item_id: 'i4', order_id: 'o_mix_2', shipment_id: 's_ship2', decision: 'undecided' }),
      ],
      [makeShipment({ shipment_id: 's_ship2', order_id: 'o_mix_2', status: 'shipped' })],
      [],
    );
    expect(classifyOrderSection(sum2)).toBe('return_dropoff');

    // Delivered undecided + drop-off return -> keep_or_return (matches C3 order)
    const sum3 = deriveOrderSummary(
      makeOrder({ order_id: 'o_mix_3' }),
      [
        makeItem({ item_id: 'i5', order_id: 'o_mix_3', shipment_id: 's_deliv3', decision: 'undecided' }),
        makeItem({ item_id: 'i6', order_id: 'o_mix_3', decision: 'return', return_id: 'r_drop3' }),
      ],
      [makeShipment({ shipment_id: 's_deliv3', order_id: 'o_mix_3', status: 'delivered' })],
      [makeReturn({ return_id: 'r_drop3', order_id: 'o_mix_3', status: 'packed' })],
    );
    expect(classifyOrderSection(sum3)).toBe('keep_or_return');

    // In-transit parcel + return already in processing -> deliveries
    const sum4 = deriveOrderSummary(
      makeOrder({ order_id: 'o_mix_4' }),
      [
        makeItem({ item_id: 'i7', order_id: 'o_mix_4', shipment_id: 's_ship4', decision: 'undecided' }),
        makeItem({ item_id: 'i8', order_id: 'o_mix_4', decision: 'return', return_id: 'r_proc4' }),
      ],
      [makeShipment({ shipment_id: 's_ship4', order_id: 'o_mix_4', status: 'shipped' })],
      [makeReturn({ return_id: 'r_proc4', order_id: 'o_mix_4', status: 'shipped' })],
    );
    expect(classifyOrderSection(sum4)).toBe('deliveries');
  });

  it('F2: never pulls processing returns into return_dropoff steppers and shows unbound Pending Request even with in-store returns', () => {
    // Mail return already in processing + In-Store return in drop-off -> ONLY In-Store drop-off stepper
    const steppers1 = deriveOrderSectionSteppers(
      'return_dropoff',
      { inTransitUnits: 0, unboundReturnUnits: 0 },
      [
        makeReturn({ return_id: 'r_mail_proc', return_method: 'mail', status: 'shipped' }),
        makeReturn({ return_id: 'r_store_drop', return_method: 'in_store', status: 'pending' }),
      ],
      'en',
    );
    expect(steppers1).toHaveLength(1);
    expect(steppers1[0].channel).toBe('in_store_return');
    expect(steppers1[0].section).toBe('return_dropoff');
    expect(steppers1[0].activeStepKey).toBe('pending_return');

    // Mail return in drop-off + In-Store return already in processing -> ONLY Mail drop-off stepper
    const steppers2 = deriveOrderSectionSteppers(
      'return_dropoff',
      { inTransitUnits: 0, unboundReturnUnits: 0 },
      [
        makeReturn({ return_id: 'r_mail_drop', return_method: 'mail', status: 'requested' }),
        makeReturn({ return_id: 'r_store_proc', return_method: 'in_store', status: 'return_completed' }),
      ],
      'en',
    );
    expect(steppers2).toHaveLength(1);
    expect(steppers2[0].channel).toBe('mail_return');
    expect(steppers2[0].section).toBe('return_dropoff');
    expect(steppers2[0].activeStepKey).toBe('requested');

    // Unbound return items + In-Store drop-off return + Mail processing return ->
    // stacks unbound Mail Pending Request above In-Store Pending Return (and excludes Mail processing)
    const steppers3 = deriveOrderSectionSteppers(
      'return_dropoff',
      { inTransitUnits: 0, unboundReturnUnits: 1 },
      [
        makeReturn({ return_id: 'r_mail_proc', return_method: 'mail', status: 'shipped' }),
        makeReturn({ return_id: 'r_store_drop', return_method: 'in_store', status: 'pending' }),
      ],
      'en',
    );
    expect(steppers3).toHaveLength(2);
    expect(steppers3[0].channel).toBe('mail_return');
    expect(steppers3[0].section).toBe('return_dropoff');
    expect(steppers3[0].activeStepKey).toBe('pending_request');
    expect(steppers3[1].channel).toBe('in_store_return');
    expect(steppers3[1].section).toBe('return_dropoff');
    expect(steppers3[1].activeStepKey).toBe('pending_return');
  });

  it('F3: converts full ISO updated_at timestamps to local calendar dates for 7-day archive cutoff & YYYY-MM month grouping', () => {
    // Construct local-timezone timestamps late in the evening (23:30 local) so UTC crosses midnight in negative-offset TZs
    const keptLocalDec3Late = new Date(2026, 11, 3, 23, 30, 0).toISOString();
    const keptLocalNov30Late = new Date(2026, 10, 30, 23, 30, 0).toISOString();
    const nowLocalDec11Noon = new Date(2026, 11, 11, 12, 0, 0).getTime();

    const oDec3 = makeOrder({
      order_id: 'o_tz_dec3',
      order_date: '2026-11-28',
      updated_at: keptLocalDec3Late,
    });
    const iDec3 = makeItem({
      item_id: 'i_tz_dec3',
      order_id: 'o_tz_dec3',
      decision: 'keep',
      updated_at: keptLocalDec3Late,
    });

    const oNov30 = makeOrder({
      order_id: 'o_tz_nov30',
      order_date: '2026-11-20',
      updated_at: keptLocalNov30Late,
    });
    const iNov30 = makeItem({
      item_id: 'i_tz_nov30',
      order_id: 'o_tz_nov30',
      decision: 'keep',
      updated_at: keptLocalNov30Late,
    });

    const classified = classifyOrdersForView(
      [oDec3, oNov30],
      [iDec3, iNov30],
      [],
      [],
      { nowMs: nowLocalDec11Noon, locale: 'en' },
    );

    // Local Dec 3 vs Local Dec 11 = 8 days (> 7) -> archived in 2026-12!
    const dec3Entry = classified.archived.find((e) => e.order.order_id === 'o_tz_dec3');
    expect(dec3Entry).toBeDefined();
    expect(dec3Entry!.completedDate).toBe('2026-12-03');

    // Local Nov 30 late evening -> archived in 2026-11 (never shifted into 2026-12 by UTC)!
    const nov30Entry = classified.archived.find((e) => e.order.order_id === 'o_tz_nov30');
    expect(nov30Entry).toBeDefined();
    expect(nov30Entry!.completedDate).toBe('2026-11-30');
    expect(classified.archivedByMonth.map((g) => g.monthKey)).toEqual(['2026-12', '2026-11']);
  });

  it('F4: does not assign false keep_all outcome to manually archived orders with undecided or empty items', () => {
    const archivedUndecided = makeOrder({ order_id: 'o_arch_undec', status_override: 'archived' });
    const summaryUndec = deriveOrderSummary(
      archivedUndecided,
      [makeItem({ order_id: 'o_arch_undec', decision: 'undecided' })],
      [],
      [],
    );
    expect(deriveCompletedOutcome(archivedUndecided, [], summaryUndec)).toBeNull();

    // Manually archived with all items explicitly kept -> keep_all is accurate
    const summaryAllKept = deriveOrderSummary(
      archivedUndecided,
      [makeItem({ order_id: 'o_arch_undec', decision: 'keep' })],
      [],
      [],
    );
    expect(deriveCompletedOutcome(archivedUndecided, [], summaryAllKept)).toBe('keep_all');

    // Manually archived with a mail return -> mail_return
    const ret = makeReturn({ order_id: 'o_arch_undec', return_method: 'mail', status: 'shipped' });
    const summaryWithRet = deriveOrderSummary(
      archivedUndecided,
      [makeItem({ order_id: 'o_arch_undec', decision: 'return', return_id: ret.return_id })],
      [],
      [ret],
    );
    expect(deriveCompletedOutcome(archivedUndecided, [ret], summaryWithRet)).toBe('mail_return');
  });

  it('F5: excludes cancelled units from active breakdown while showing active ×1 chip', () => {
    const order = makeOrder({ order_id: 'o_one_active' });
    const shp = makeShipment({ shipment_id: 's_one', order_id: 'o_one_active', status: 'delivered' });
    const summary = deriveOrderSummary(
      order,
      [
        makeItem({ item_id: 'i_act', order_id: 'o_one_active', shipment_id: 's_one', decision: 'undecided', quantity: 1 }),
        makeItem({ item_id: 'i_can', order_id: 'o_one_active', decision: 'cancelled', quantity: 1 }),
      ],
      [shp],
      [],
    );
    expect(summary.totalUnits).toBe(2);
    expect(summary.activeUnits).toBe(1);
    expect(deriveUnitBreakdown(summary, 'en')).toEqual([
      { kind: 'pending', label: 'Pending', count: 1, text: 'Pending ×1', emphasis: 'accent' },
    ]);
  });
});
