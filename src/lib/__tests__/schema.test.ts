import { describe, expect, it } from 'vitest';
import {
  ALL_SHEET_TABS,
  allocateDeterministicEntityId,
  colIndexToLetter,
  CORE_HEADER_PREFIXES,
  CORE_SHEET_TABS,
  countEntityReferences,
  createDeterministicEntityId,
  getEntityCandidates,
  isEntitiesInitialized,
  normalizeEntityName,
  OPTIONAL_SHEET_TABS,
  orderRecordToMap,
  parseFullDatabaseRanges,
  planEntityRowDeduplication,
  resolveOrderMerchant,
  resolveOrderPaymentCard,
  resolveReturnCarrier,
  resolveShipmentCarrier,
  SCHEMA_VERSION,
  serializeAttachmentRow,
  serializeEntityRow,
  serializeItemRow,
  serializeMetaToRows,
  serializeOrderRow,
  serializeRecordForHeaders,
  serializeReturnRow,
  serializeShipmentRow,
  sha256Hex,
  SHEET_HEADERS,
  validateCoreSheetHeaderPrefixes,
} from '../google/schema';
import type { EntityRecord } from '../../types/domain';
import { createSeedDemoDatabase } from '../demoData';

describe('Google Sheets Schema v1.5 & RAW serialization', () => {
  it('converts column indexes to A1 letters accurately', () => {
    expect(colIndexToLetter(0)).toBe('A');
    expect(colIndexToLetter(11)).toBe('L');
    expect(colIndexToLetter(25)).toBe('Z');
    expect(colIndexToLetter(26)).toBe('AA');
  });

  it('separates CORE_SHEET_TABS (6) from OPTIONAL_SHEET_TABS (Entities) at Schema v1.5', () => {
    expect(SCHEMA_VERSION).toBe('1.5');
    expect(CORE_SHEET_TABS).toEqual([
      '_Meta',
      'Orders',
      'Items',
      'Shipments',
      'Returns',
      'Attachments',
    ]);
    expect(OPTIONAL_SHEET_TABS).toEqual(['Entities']);
    expect(ALL_SHEET_TABS).toEqual([...CORE_SHEET_TABS, 'Entities']);
    expect(SHEET_HEADERS.Orders.slice(14)).toEqual(['title', 'merchant_id', 'payment_card_id']);
    expect(SHEET_HEADERS.Shipments[SHEET_HEADERS.Shipments.length - 1]).toBe('carrier_id');
    expect(SHEET_HEADERS.Returns[SHEET_HEADERS.Returns.length - 1]).toBe('carrier_id');
  });

  it('round-trips all 7 tabs while preserving leading-zero order numbers, 22-digit tracking, FK IDs, and Entities', () => {
    const seed = createSeedDemoDatabase();

    const rawTables = {
      _Meta: serializeMetaToRows(seed.meta),
      Orders: [[...SHEET_HEADERS.Orders], ...seed.orders.map(serializeOrderRow)],
      Items: [[...SHEET_HEADERS.Items], ...seed.items.map(serializeItemRow)],
      Shipments: [[...SHEET_HEADERS.Shipments], ...seed.shipments.map(serializeShipmentRow)],
      Returns: [[...SHEET_HEADERS.Returns], ...seed.returns.map(serializeReturnRow)],
      Attachments: [[...SHEET_HEADERS.Attachments], ...seed.attachments.map(serializeAttachmentRow)],
      Entities: [[...SHEET_HEADERS.Entities], ...seed.entities.map(serializeEntityRow)],
    };

    const { snapshot, rowIndexMap } = parseFullDatabaseRanges(rawTables);

    // Leading-zero order number from Example 2 stays exact string
    const soccerOrder = snapshot.orders.find((o) => o.order_id === 'ord_demo_soccer_return');
    expect(soccerOrder?.order_number).toBe('0438256363');
    expect(soccerOrder?.total_amount).toBe(375.32);
    expect(soccerOrder?.merchant_id).toBe(createDeterministicEntityId('merchant', 'soccer.com'));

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
    expect(shp1?.carrier_id).toBe(createDeterministicEntityId('carrier', 'DHL'));

    // Row index map accurately maps IDs to 1-based sheet row numbers (header is row 1)
    expect(rowIndexMap.Orders.ord_demo_nike).toBe(2);
    expect(rowIndexMap.Orders.ord_demo_marinelayer).toBe(3);
    expect(rowIndexMap.Entities[createDeterministicEntityId('merchant', 'nike.com')]).toBe(2);

    // Entities & Meta preserved
    expect(snapshot.hasEntitiesTab).toBe(true);
    expect(isEntitiesInitialized(snapshot)).toBe(true);
    expect(snapshot.entities).toHaveLength(seed.entities.length);
    expect(snapshot.meta.root_folder_id).toBe('demo_folder_root');
    expect(snapshot.meta.attachments_folder_id).toBe('demo_folder_attachments');
    expect(snapshot.meta.images_folder_id).toBe('demo_folder_images');
    expect(snapshot.meta.saved_cards).toContain('PPG Amex Platinum 1003');
    expect(snapshot.meta.saved_carriers).toContain('UPS');
  });

  it('parses legacy 6-tab spreadsheets without Entities tab in read-only fallback mode', () => {
    const legacyMeta = serializeMetaToRows({
      schema_version: '1.4',
      root_folder_id: 'root_14',
      attachments_folder_id: 'att_14',
      images_folder_id: 'img_14',
      saved_cards: ['Chase Sapphire'],
      saved_merchants: ['Target'],
      saved_carriers: ['FedEx'],
      created_at: '2026-01-01T00:00:00.000Z',
      updated_at: '2026-01-02T00:00:00.000Z',
    });

    const { snapshot } = parseFullDatabaseRanges({
      _Meta: legacyMeta,
      Orders: [
        [...CORE_HEADER_PREFIXES.Orders, 'title'],
        [
          'ord_legacy_1',
          'Target',
          '1001',
          '2026-01-02',
          49.99,
          'Chase Sapphire',
          '',
          30,
          'delivery',
          '',
          '',
          '',
          '2026-01-02T00:00:00.000Z',
          '2026-01-02T00:00:00.000Z',
          '',
        ],
      ],
    });

    expect(snapshot.hasEntitiesTab).toBe(false);
    expect(isEntitiesInitialized(snapshot)).toBe(false);
    expect(snapshot.entities).toEqual([]);
    expect(snapshot.orders[0].merchant).toBe('Target');
    expect(snapshot.orders[0].merchant_id).toBe('');

    // Legacy read-only fallback exposes saved_* + record values as candidates
    const merchantCandidates = getEntityCandidates(snapshot, 'merchant');
    expect(merchantCandidates).toHaveLength(1);
    expect(merchantCandidates[0]).toMatchObject({
      name: 'Target',
      usageCount: 1,
      isLegacyFallback: true,
    });
    const carrierCandidates = getEntityCandidates(snapshot, 'carrier');
    expect(carrierCandidates.map((c) => c.name)).toContain('FedEx');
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

  it('round-trips custom order title and trailing v1.5 FK columns without shifting legacy columns', () => {
    const seed = createSeedDemoDatabase();
    const customOrders = seed.orders.map((o, idx) =>
      idx === 0 ? { ...o, title: 'nike.com | Fall Running Tops' } : o,
    );
    const { snapshot } = parseFullDatabaseRanges({
      Orders: [[...SHEET_HEADERS.Orders], ...customOrders.map(serializeOrderRow)],
      Entities: [[...SHEET_HEADERS.Entities], ...seed.entities.map(serializeEntityRow)],
    });
    expect(SHEET_HEADERS.Orders[14]).toBe('title');
    expect(SHEET_HEADERS.Orders[15]).toBe('merchant_id');
    expect(SHEET_HEADERS.Orders[16]).toBe('payment_card_id');
    expect(snapshot.orders[0].title).toBe('nike.com | Fall Running Tops');
    expect(snapshot.orders[1].title).toBe('');
  });

  it('maps records by custom header layout while preserving interleaved and trailing user columns', () => {
    const seed = createSeedDemoDatabase();
    const order = seed.orders[0];
    const customHeaders = [
      ...CORE_HEADER_PREFIXES.Orders,
      'title',
      'UserBudgetTag',
      'merchant_id',
      'payment_card_id',
      'UserFormulaCol',
    ];
    const row = serializeRecordForHeaders(orderRecordToMap(order), customHeaders);
    expect(row[14]).toBe('');
    expect(row[15]).toBe(''); // UserBudgetTag left empty for new rows, never receives merchant_id
    expect(row[16]).toBe(order.merchant_id);
    expect(row[17]).toBe(order.payment_card_id);
    expect(row[18]).toBe(''); // UserFormulaCol left empty
  });

  it('validates all 6 core tab header prefixes before schema mutation', () => {
    const validV12 = {
      _Meta: [...CORE_HEADER_PREFIXES._Meta],
      Orders: [...CORE_HEADER_PREFIXES.Orders, 'UserCustomCol'],
      Items: [...CORE_HEADER_PREFIXES.Items],
      Shipments: [...CORE_HEADER_PREFIXES.Shipments],
      Returns: [...CORE_HEADER_PREFIXES.Returns],
      Attachments: [...CORE_HEADER_PREFIXES.Attachments],
    };
    expect(validateCoreSheetHeaderPrefixes(validV12).ok).toBe(true);

    // Bad _Meta prefix fails validation
    const badMeta = { ...validV12, _Meta: ['k', 'v'] };
    const metaRes = validateCoreSheetHeaderPrefixes(badMeta);
    expect(metaRes.ok).toBe(false);
    expect(metaRes.mismatches[0].tab).toBe('_Meta');

    // Reordered Orders columns fail validation
    const badOrders = { ...validV12, Orders: ['merchant', 'order_id', ...CORE_HEADER_PREFIXES.Orders.slice(2)] };
    const ordersRes = validateCoreSheetHeaderPrefixes(badOrders);
    expect(ordersRes.ok).toBe(false);
    expect(ordersRes.mismatches[0].tab).toBe('Orders');
  });

  it('generates deterministic SHA-256 hash IDs incorporating entity_type + normalized name with collision guard', () => {
    // Standard FIPS 180-4 SHA-256 test vector
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );

    // Same name across different entity_type yields distinct IDs
    const merchantUps = createDeterministicEntityId('merchant', 'UPS');
    const carrierUps = createDeterministicEntityId('carrier', 'UPS');
    expect(merchantUps).not.toBe(carrierUps);
    expect(merchantUps.startsWith('ent_mer_')).toBe(true);
    expect(carrierUps.startsWith('ent_car_')).toBe(true);

    // Whitespace/casing normalization yields identical deterministic ID
    expect(createDeterministicEntityId('merchant', '  Nike   Store  ')).toBe(
      createDeterministicEntityId('merchant', 'nike store'),
    );

    // Collision guard: if base deterministic ID is occupied by a different entity (e.g., renamed earlier),
    // allocateDeterministicEntityId deterministically advances to _1, _2, ...
    const baseId = createDeterministicEntityId('merchant', 'nike.com');
    const existing: EntityRecord[] = [
      {
        entity_id: baseId,
        entity_type: 'merchant',
        name: 'Nike Official',
        normalized_name: normalizeEntityName('Nike Official'),
        status: 'active',
        notes: '',
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
      {
        entity_id: `${baseId}_1`,
        entity_type: 'merchant',
        name: 'Nike Outlet',
        normalized_name: normalizeEntityName('Nike Outlet'),
        status: 'active',
        notes: '',
        created_at: '2026-01-02T00:00:00.000Z',
        updated_at: '2026-01-02T00:00:00.000Z',
      },
    ];
    expect(allocateDeterministicEntityId('merchant', 'nike.com', existing)).toBe(`${baseId}_2`);
    // Exact existing normalized match reuses existing ID idempotently
    expect(allocateDeterministicEntityId('merchant', 'NIKE OFFICIAL', existing)).toBe(baseId);
  });

  it('prefers canonical Entities[id].name on reads while preserving raw sheet text for mismatch detection', () => {
    const merId = createDeterministicEntityId('merchant', 'nike.com');
    const cardId = createDeterministicEntityId('payment_card', 'Amex Platinum');
    const carId = createDeterministicEntityId('carrier', 'UPS');

    const { snapshot } = parseFullDatabaseRanges({
      Entities: [
        [...SHEET_HEADERS.Entities],
        [merId, 'merchant', 'Nike Official', 'nike official', 'active', '', '2026-01-01', '2026-01-01'],
        [cardId, 'payment_card', 'Amex Platinum 1003', 'amex platinum 1003', 'active', '', '2026-01-01', '2026-01-01'],
        [carId, 'carrier', 'UPS Ground', 'ups ground', 'active', '', '2026-01-01', '2026-01-01'],
      ],
      Orders: [
        [...SHEET_HEADERS.Orders],
        [
          'ord_1',
          'Old Nike Text',
          '123',
          '2026-01-01',
          100,
          'Old Card Text',
          '',
          '',
          '',
          '',
          '',
          '',
          '2026-01-01',
          '2026-01-01',
          '',
          merId,
          cardId,
        ],
      ],
      Shipments: [
        [...SHEET_HEADERS.Shipments],
        ['shp_1', 'ord_1', 'P1', 'Old UPS', '1Z123', '', 'shipped', '', '', '', '2026-01-01', carId],
      ],
      Returns: [
        [...SHEET_HEADERS.Returns],
        ['ret_1', 'ord_1', 'mail', '', 'Old UPS', '1Z999', '', 'shipped', '', '', '', '', '', '', '', '', '2026-01-01', carId],
      ],
    });

    expect(snapshot.orders[0].merchant).toBe('Nike Official');
    expect(snapshot.orders[0].merchant_raw).toBe('Old Nike Text');
    expect(snapshot.orders[0].card).toBe('Amex Platinum 1003');
    expect(snapshot.orders[0].card_raw).toBe('Old Card Text');
    expect(snapshot.shipments[0].carrier).toBe('UPS Ground');
    expect(snapshot.shipments[0].carrier_raw).toBe('Old UPS');
    expect(snapshot.returns[0].carrier).toBe('UPS Ground');
    expect(snapshot.returns[0].carrier_raw).toBe('Old UPS');

    // Canonical aggregation keys (Constraint 9)
    expect(resolveOrderMerchant(snapshot.orders[0], snapshot.entities)).toEqual({
      groupKey: `entity:${merId}`,
      entityId: merId,
      displayName: 'Nike Official',
      isLinked: true,
    });
    expect(resolveOrderPaymentCard(snapshot.orders[0], snapshot.entities)).toEqual({
      groupKey: `entity:${cardId}`,
      entityId: cardId,
      displayName: 'Amex Platinum 1003',
      isLinked: true,
    });
    expect(resolveShipmentCarrier(snapshot.shipments[0], snapshot.entities).groupKey).toBe(
      `entity:${carId}`,
    );
    expect(resolveReturnCarrier(snapshot.returns[0], snapshot.entities).groupKey).toBe(
      `entity:${carId}`,
    );

    // Unlinked fallback aggregates by normalized raw text
    const unlinked1 = resolveOrderPaymentCard(
      { card: '  Chase Freedom ', payment_card_id: '' },
      snapshot.entities,
    );
    const unlinked2 = resolveOrderPaymentCard(
      { card: 'chase freedom', payment_card_id: '' },
      snapshot.entities,
    );
    expect(unlinked1.isLinked).toBe(false);
    expect(unlinked1.groupKey).toBe('text:chase freedom');
    expect(unlinked1.groupKey).toBe(unlinked2.groupKey);
  });

  it('plans deterministic deduplication for concurrent identical-ID and same-name Entity rows', () => {
    const detNike = createDeterministicEntityId('merchant', 'nike.com');
    const rawEntities = [
      [...SHEET_HEADERS.Entities],
      // Row 2: canonical deterministic active row
      [detNike, 'merchant', 'nike.com', 'nike.com', 'active', '', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'],
      // Row 3: unrelated entity
      [createDeterministicEntityId('merchant', 'adidas.com'), 'merchant', 'adidas.com', 'adidas.com', 'active', '', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'],
      // Row 4: concurrent duplicate with exact same entity_id
      [detNike, 'merchant', 'nike.com', 'nike.com', 'active', '', '2026-01-01T00:00:01Z', '2026-01-01T00:00:01Z'],
      // Row 5: duplicate with different ID but same (entity_type, normalized_name)
      ['ent_mer_legacy_dup', 'merchant', 'NIKE.COM', 'nike.com', 'active', '', '2026-01-02T00:00:00Z', '2026-01-02T00:00:00Z'],
    ];

    const plan = planEntityRowDeduplication(rawEntities);
    expect(plan.keepEntities).toHaveLength(2);
    expect(plan.duplicateRowNumbers).toEqual([5, 4]); // descending order for safe deleteDimension
    expect(plan.remapEntityIds).toEqual({ ent_mer_legacy_dup: detNike });
  });

  it('counts entity references across both *_id matches and empty-*_id normalized text matches', () => {
    const seed = createSeedDemoDatabase();
    const nikeEntity = seed.entities.find(
      (e) => e.entity_type === 'merchant' && e.normalized_name === 'nike.com',
    )!;
    const uspsEntity = seed.entities.find(
      (e) => e.entity_type === 'carrier' && e.normalized_name === 'usps',
    )!;

    // Add an order with empty merchant_id but matching normalized text, plus a shipment with empty carrier_id
    seed.orders.push({
      ...seed.orders[0],
      order_id: 'ord_unlinked_nike',
      merchant: '  NIKE.COM ',
      merchant_id: '',
      merchant_raw: '  NIKE.COM ',
    });
    seed.shipments.push({
      ...seed.shipments[0],
      shipment_id: 'shp_unlinked_usps',
      carrier: 'usps',
      carrier_id: '',
      carrier_raw: 'usps',
    });

    const nikeCounts = countEntityReferences(seed, nikeEntity);
    expect(nikeCounts.orders).toBe(2); // 1 linked + 1 empty-ID text match
    expect(nikeCounts.total).toBe(2);

    const uspsCounts = countEntityReferences(seed, uspsEntity);
    // 5 linked demo USPS shipments + 1 unlinked USPS shipment + 1 linked demo USPS return
    expect(uspsCounts.shipments).toBe(6);
    expect(uspsCounts.returns).toBe(1);
    expect(uspsCounts.total).toBe(7);
  });
});
