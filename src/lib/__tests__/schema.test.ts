import { describe, expect, it } from 'vitest';
import {
  colIndexToLetter,
  parseFullDatabaseRanges,
  serializeAttachmentRow,
  serializeItemRow,
  serializeMetaToRows,
  serializeOrderRow,
  serializeReturnRow,
  serializeShipmentRow,
  SHEET_HEADERS,
} from '../google/schema';
import { createSeedDemoDatabase } from '../demoData';

describe('Google Sheets 6-tab schema & RAW serialization', () => {
  it('converts column indexes to A1 letters accurately', () => {
    expect(colIndexToLetter(0)).toBe('A');
    expect(colIndexToLetter(11)).toBe('L');
    expect(colIndexToLetter(25)).toBe('Z');
    expect(colIndexToLetter(26)).toBe('AA');
  });

  it('round-trips all 6 tabs while preserving leading-zero order numbers, 22-digit tracking, and return window policy', () => {
    const seed = createSeedDemoDatabase();

    const rawTables = {
      _Meta: serializeMetaToRows(seed.meta),
      Orders: [[...SHEET_HEADERS.Orders], ...seed.orders.map(serializeOrderRow)],
      Items: [[...SHEET_HEADERS.Items], ...seed.items.map(serializeItemRow)],
      Shipments: [[...SHEET_HEADERS.Shipments], ...seed.shipments.map(serializeShipmentRow)],
      Returns: [[...SHEET_HEADERS.Returns], ...seed.returns.map(serializeReturnRow)],
      Attachments: [[...SHEET_HEADERS.Attachments], ...seed.attachments.map(serializeAttachmentRow)],
    };

    const { snapshot, rowIndexMap } = parseFullDatabaseRanges(rawTables);

    // Leading-zero order number from Example 2 stays exact string
    const soccerOrder = snapshot.orders.find((o) => o.order_id === 'ord_demo_soccer_return');
    expect(soccerOrder?.order_number).toBe('0438256363');
    expect(soccerOrder?.total_amount).toBe(375.32);

    // Example 4 Nike return window policy & S *2 item quantity round-trip cleanly
    const nikeOrder = snapshot.orders.find((o) => o.order_id === 'ord_demo_nike');
    expect(nikeOrder?.return_window_days).toBe(60);
    expect(nikeOrder?.return_window_anchor).toBe('delivery');
    const shortsItem = snapshot.items.find((i) => i.item_id === 'itm_nk_14');
    expect(shortsItem?.quantity).toBe(2);

    // 22-digit & 30-digit tracking numbers from Example 1 stay exact strings
    const shp1 = snapshot.shipments.find((s) => s.shipment_id === 'shp_ml_1');
    const shp2 = snapshot.shipments.find((s) => s.shipment_id === 'shp_ml_2');
    expect(shp1?.tracking_number).toBe('420940859261290316837839241121');
    expect(shp2?.tracking_number).toBe('9434636208310291051726');

    // Row index map accurately maps IDs to 1-based sheet row numbers (header is row 1)
    expect(rowIndexMap.Orders.ord_demo_nike).toBe(2);
    expect(rowIndexMap.Orders.ord_demo_marinelayer).toBe(3);

    // Meta preserves folder IDs and autocomplete dictionaries
    expect(snapshot.meta.root_folder_id).toBe('demo_folder_root');
    expect(snapshot.meta.attachments_folder_id).toBe('demo_folder_attachments');
    expect(snapshot.meta.images_folder_id).toBe('demo_folder_images');
    expect(snapshot.meta.saved_cards).toContain('PPG Amex Platinum 1003');
  });

  it('parses columns dynamically by header name even if columns are reordered in Google Sheets', () => {
    const reorderedOrders = [
      ['merchant', 'order_id', 'total_amount', 'order_number', 'card', 'return_window_days', 'return_window_anchor'],
      ['soccer.com', 'ord_reordered', '$703.74', '0438256363', 'Amex Platinum CS 1002', 30, 'delivery'],
    ];

    const { snapshot } = parseFullDatabaseRanges({ Orders: reorderedOrders });
    expect(snapshot.orders).toHaveLength(1);
    expect(snapshot.orders[0].order_id).toBe('ord_reordered');
    expect(snapshot.orders[0].order_number).toBe('0438256363');
    expect(snapshot.orders[0].total_amount).toBe(703.74);
    expect(snapshot.orders[0].return_window_days).toBe(30);
    expect(snapshot.orders[0].return_window_anchor).toBe('delivery');
    expect(snapshot.orders[0].title).toBe('');
  });

  it('round-trips custom order title in trailing column without shifting legacy columns', () => {
    const seed = createSeedDemoDatabase();
    const customOrders = seed.orders.map((o, idx) =>
      idx === 0 ? { ...o, title: 'nike.com | Fall Running Tops' } : o,
    );
    const { snapshot } = parseFullDatabaseRanges({
      Orders: [[...SHEET_HEADERS.Orders], ...customOrders.map(serializeOrderRow)],
    });
    expect(SHEET_HEADERS.Orders[SHEET_HEADERS.Orders.length - 1]).toBe('title');
    expect(snapshot.orders[0].title).toBe('nike.com | Fall Running Tops');
    expect(snapshot.orders[1].title).toBe('');
  });
});
