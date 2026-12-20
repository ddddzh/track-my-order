import { describe, expect, it } from 'vitest';
import {
  ALL_SHEET_TABS,
  colIndexToLetter,
  CORE_HEADER_PREFIXES,
  CORE_SHEET_TABS,
  countEntityReferences,
  formatPaymentCardDisplayName,
  getEntityCandidates,
  isValidCardLastDigits,
  LEGACY_SIX_CORE_TABS,
  normalizeEntityName,
  normalizeEntityRecord,
  orderRecordToMap,
  parseFullDatabaseRanges,
  PLAIN_TEXT_COLUMNS,
  planEntityRowDeduplication,
  resolveOrderMerchant,
  resolveOrderPaymentCard,
  resolveReturnCarrier,
  resolveShipmentCarrier,
  sanitizeCardLastDigitsInput,
  SCHEMA_VERSION,
  serializeAttachmentRow,
  serializeEntityRow,
  serializeItemRow,
  serializeMetaToRows,
  serializeOrderRow,
  serializeRecordForHeaders,
  serializeReturnRow,
  serializeShipmentRow,
  SHEET_HEADERS,
  validateCoreSheetHeaderPrefixes,
} from '../google/schema';
import { createId } from '../id';
import {
  APP_DEFAULT_RETURN_POLICY,
  normalizeMerchantReturnPolicy,
  resolveEffectiveOrderReturnDefault,
} from '../returnWindow';
import { createSeedDemoDatabase } from '../demoData';

describe('Google Sheets Schema v2.0 & RAW serialization', () => {
  it('converts column indexes to A1 letters accurately', () => {
    expect(colIndexToLetter(0)).toBe('A');
    expect(colIndexToLetter(11)).toBe('L');
    expect(colIndexToLetter(25)).toBe('Z');
    expect(colIndexToLetter(26)).toBe('AA');
  });

  it('promotes Entities into CORE_SHEET_TABS (7 core tabs, 14 typed Entities columns) at Schema v2.0', () => {
    expect(SCHEMA_VERSION).toBe('2.0');
    expect(LEGACY_SIX_CORE_TABS).toEqual([
      '_Meta',
      'Orders',
      'Items',
      'Shipments',
      'Returns',
      'Attachments',
    ]);
    expect(CORE_SHEET_TABS).toEqual([
      '_Meta',
      'Orders',
      'Items',
      'Shipments',
      'Returns',
      'Attachments',
      'Entities',
    ]);
    expect(ALL_SHEET_TABS).toEqual(CORE_SHEET_TABS);
    expect(SHEET_HEADERS.Entities).toEqual([
      'entity_id',
      'entity_type',
      'name',
      'normalized_name',
      'status',
      'notes',
      'created_at',
      'updated_at',
      'default_return_window_days',
      'default_return_window_anchor',
      'card_issuer',
      'card_product',
      'card_last_digits',
      'card_holder',
    ]);
    expect(PLAIN_TEXT_COLUMNS.Entities).toEqual(['entity_id', 'card_last_digits']);
    expect(SHEET_HEADERS.Orders.slice(14)).toEqual(['title', 'merchant_id', 'payment_card_id']);
    expect(SHEET_HEADERS.Shipments[SHEET_HEADERS.Shipments.length - 1]).toBe('carrier_id');
    expect(SHEET_HEADERS.Returns[SHEET_HEADERS.Returns.length - 1]).toBe('carrier_id');
  });

  it('serializes _Meta strictly to the 6 clean Schema 2.0 keys (zero saved_* or ignored_unlinked arrays)', () => {
    const seed = createSeedDemoDatabase();
    const metaRows = serializeMetaToRows(seed.meta);
    expect(metaRows.map(([k]) => k)).toEqual([
      'key',
      'schema_version',
      'root_folder_id',
      'attachments_folder_id',
      'images_folder_id',
      'created_at',
      'updated_at',
    ]);
  });

  it('round-trips all 7 tabs including structured merchant policies and leading-zero card_last_digits', () => {
    const seed = createSeedDemoDatabase();
    // Include a card with leading-zero 5-digit suffix ("01003") and a merchant with 0-day no-return policy
    const zeroCard = normalizeEntityRecord({
      entity_id: 'ent_crd_leading_zero',
      entity_type: 'payment_card',
      name: 'PPG Citi Custom Cash 01003',
      card_holder: 'PPG',
      card_issuer: 'Citi',
      card_product: 'Custom Cash',
      card_last_digits: '01003',
      notes: '5% dining',
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    });
    const finalSaleMerchant = normalizeEntityRecord({
      entity_id: 'ent_mer_final_sale',
      entity_type: 'merchant',
      name: 'Archive Sample Sale',
      default_return_window_days: 0,
      default_return_window_anchor: 'order',
      created_at: '2026-12-01T00:00:00.000Z',
      updated_at: '2026-12-01T00:00:00.000Z',
    });
    const entitiesToSerialize = [...seed.entities, zeroCard, finalSaleMerchant];

    const rawTables = {
      _Meta: serializeMetaToRows(seed.meta),
      Orders: [[...SHEET_HEADERS.Orders], ...seed.orders.map(serializeOrderRow)],
      Items: [[...SHEET_HEADERS.Items], ...seed.items.map(serializeItemRow)],
      Shipments: [[...SHEET_HEADERS.Shipments], ...seed.shipments.map(serializeShipmentRow)],
      Returns: [[...SHEET_HEADERS.Returns], ...seed.returns.map(serializeReturnRow)],
      Attachments: [[...SHEET_HEADERS.Attachments], ...seed.attachments.map(serializeAttachmentRow)],
      Entities: [[...SHEET_HEADERS.Entities], ...entitiesToSerialize.map(serializeEntityRow)],
    };

    const { snapshot, rowIndexMap } = parseFullDatabaseRanges(rawTables);

    const soccerOrder = snapshot.orders.find((o) => o.order_id === 'ord_demo_soccer_return');
    expect(soccerOrder?.order_number).toBe('0438256363');
    expect(soccerOrder?.total_amount).toBe(375.32);
    expect(soccerOrder?.merchant_id).toBe('ent_mer_demo_soccer');

    const nikeEntity = snapshot.entities.find((e) => e.entity_id === 'ent_mer_demo_nike')!;
    expect(nikeEntity.default_return_window_days).toBe(60);
    expect(nikeEntity.default_return_window_anchor).toBe('delivery');

    const parsedZeroCard = snapshot.entities.find((e) => e.entity_id === 'ent_crd_leading_zero')!;
    expect(parsedZeroCard.card_last_digits).toBe('01003');
    expect(parsedZeroCard.card_issuer).toBe('Citi');
    expect(parsedZeroCard.card_product).toBe('Custom Cash');
    expect(parsedZeroCard.card_holder).toBe('PPG');
    expect(parsedZeroCard.notes).toBe('5% dining');

    const parsedFinalSale = snapshot.entities.find((e) => e.entity_id === 'ent_mer_final_sale')!;
    expect(parsedFinalSale.default_return_window_days).toBe(0);
    expect(parsedFinalSale.default_return_window_anchor).toBe('');

    const shp1 = snapshot.shipments.find((s) => s.shipment_id === 'shp_ml_1');
    expect(shp1?.tracking_number).toBe('420940859261290316837839241121');
    expect(shp1?.carrier_id).toBe('ent_car_demo_dhl');

    expect(rowIndexMap.Orders.ord_demo_nike).toBe(2);
    expect(rowIndexMap.Entities.ent_mer_demo_nike).toBe(2);
    expect(snapshot.entities).toHaveLength(entitiesToSerialize.length);
  });

  it('validates card last digits (/^\\d{0,5}$/), synthesizes card display names, and resolves merchant return policies', () => {
    expect(isValidCardLastDigits('')).toBe(true);
    expect(isValidCardLastDigits('0')).toBe(true);
    expect(isValidCardLastDigits('01003')).toBe(true);
    expect(isValidCardLastDigits('12345')).toBe(true);
    expect(isValidCardLastDigits('123456')).toBe(false);
    expect(isValidCardLastDigits('12a4')).toBe(false);
    expect(sanitizeCardLastDigitsInput('ab01-00399')).toBe('01003');

    expect(
      formatPaymentCardDisplayName({
        card_holder: 'PPG',
        card_issuer: 'Amex',
        card_product: 'Platinum',
        card_last_digits: '1003',
      }),
    ).toBe('PPG Amex Platinum 1003');
    expect(
      formatPaymentCardDisplayName({
        card_issuer: 'Amex',
        card_product: 'Platinum Charles Schwab',
      }),
    ).toBe('Amex Platinum Charles Schwab');

    expect(createId('ent_mer').startsWith('ent_mer_')).toBe(true);
    expect(createId('ent_car').startsWith('ent_car_')).toBe(true);
    expect(createId('ent_crd').startsWith('ent_crd_')).toBe(true);

    expect(normalizeMerchantReturnPolicy('merchant', null, 'order')).toEqual({
      days: null,
      anchor: '',
    });
    expect(normalizeMerchantReturnPolicy('merchant', 0, 'delivery')).toEqual({
      days: 0,
      anchor: '',
    });
    expect(normalizeMerchantReturnPolicy('merchant', 45, '')).toEqual({
      days: 45,
      anchor: APP_DEFAULT_RETURN_POLICY.anchor,
    });
    expect(resolveEffectiveOrderReturnDefault(null)).toEqual({
      daysInput: '30',
      anchor: 'delivery',
      source: 'app_default',
    });
    expect(
      resolveEffectiveOrderReturnDefault({
        entity_type: 'merchant',
        default_return_window_days: 0,
        default_return_window_anchor: '',
      }),
    ).toEqual({
      daysInput: '',
      anchor: '',
      source: 'merchant_none',
    });
    expect(
      resolveEffectiveOrderReturnDefault({
        entity_type: 'merchant',
        default_return_window_days: 60,
        default_return_window_anchor: 'order',
      }),
    ).toEqual({
      daysInput: '60',
      anchor: 'order',
      source: 'merchant_custom',
    });
  });

  it('parses columns dynamically by header name and maps custom header layouts cleanly', () => {
    const reorderedOrders = [
      ['merchant', 'order_id', 'total_amount', 'order_number', 'card', 'return_window_days', 'return_window_anchor'],
      ['soccer.com', 'ord_reordered', '$703.74', '0438256363', 'Amex Platinum CS 1002', 30, 'delivery'],
    ];

    const { snapshot } = parseFullDatabaseRanges({ Orders: reorderedOrders });
    expect(snapshot.orders).toHaveLength(1);
    expect(snapshot.orders[0].order_id).toBe('ord_reordered');
    expect(snapshot.orders[0].order_number).toBe('0438256363');
    expect(snapshot.orders[0].total_amount).toBe(703.74);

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
    expect(row[15]).toBe('');
    expect(row[16]).toBe(order.merchant_id);
    expect(row[17]).toBe(order.payment_card_id);
    expect(row[18]).toBe('');
  });

  it('validates all 7 core tab header prefixes (including Entities base 8 columns)', () => {
    const validV2 = {
      _Meta: [...CORE_HEADER_PREFIXES._Meta],
      Orders: [...CORE_HEADER_PREFIXES.Orders, 'UserCustomCol'],
      Items: [...CORE_HEADER_PREFIXES.Items],
      Shipments: [...CORE_HEADER_PREFIXES.Shipments],
      Returns: [...CORE_HEADER_PREFIXES.Returns],
      Attachments: [...CORE_HEADER_PREFIXES.Attachments],
      Entities: [...CORE_HEADER_PREFIXES.Entities],
    };
    expect(validateCoreSheetHeaderPrefixes(validV2).ok).toBe(true);

    const badEntities = { ...validV2, Entities: ['name', 'entity_id'] };
    const entRes = validateCoreSheetHeaderPrefixes(badEntities);
    expect(entRes.ok).toBe(false);
    expect(entRes.mismatches[0].tab).toBe('Entities');
  });

  it('resolves strictly by primary key ID: linked entity:<id>, dangling missing:<id>, unlinked:<norm>, and unknown', () => {
    const merId = 'ent_mer_1';
    const cardId = 'ent_crd_1';
    const carId = 'ent_car_1';

    const { snapshot } = parseFullDatabaseRanges({
      Entities: [
        [...SHEET_HEADERS.Entities],
        [merId, 'merchant', 'Nike Official', 'nike official', 'active', '', '2026-01-01', '2026-01-01', 60, 'delivery', '', '', '', ''],
        [cardId, 'payment_card', 'PPG Amex Platinum 1003', 'ppg amex platinum 1003', 'active', '', '2026-01-01', '2026-01-01', '', '', 'Amex', 'Platinum', '1003', 'PPG'],
        [carId, 'carrier', 'UPS Ground', 'ups ground', 'active', '', '2026-01-01', '2026-01-01', '', '', '', '', '', ''],
      ],
      Orders: [
        [...SHEET_HEADERS.Orders],
        ['ord_1', 'Old Nike Text', '123', '2026-01-01', 100, 'Old Card Text', '', '', '', '', '', '', '2026-01-01', '2026-01-01', '', merId, cardId],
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
    expect(snapshot.orders[0].card).toBe('PPG Amex Platinum 1003');
    expect(snapshot.shipments[0].carrier).toBe('UPS Ground');
    expect(snapshot.returns[0].carrier).toBe('UPS Ground');

    expect(resolveOrderMerchant(snapshot.orders[0], snapshot.entities)).toEqual({
      groupKey: `entity:${merId}`,
      entityId: merId,
      displayName: 'Nike Official',
      isLinked: true,
      isDangling: false,
    });
    expect(resolveOrderPaymentCard(snapshot.orders[0], snapshot.entities)).toEqual({
      groupKey: `entity:${cardId}`,
      entityId: cardId,
      displayName: 'PPG Amex Platinum 1003',
      isLinked: true,
      isDangling: false,
    });
    expect(resolveShipmentCarrier(snapshot.shipments[0], snapshot.entities).groupKey).toBe(
      `entity:${carId}`,
    );
    expect(resolveReturnCarrier(snapshot.returns[0], snapshot.entities).groupKey).toBe(
      `entity:${carId}`,
    );

    // Dangling non-blank ID -> missing:<id> with isDangling: true
    const dangling = resolveOrderPaymentCard(
      { card: 'Deleted Card 9999', payment_card_id: 'ent_crd_deleted' },
      snapshot.entities,
    );
    expect(dangling).toEqual({
      groupKey: 'missing:ent_crd_deleted',
      entityId: 'ent_crd_deleted',
      displayName: 'Deleted Card 9999',
      isLinked: false,
      isDangling: true,
    });

    // Blank ID with raw text -> unlinked:<norm> (never coalesces with linked entity!)
    const unlinked = resolveOrderMerchant(
      { merchant: 'Nike Official', merchant_id: '' },
      snapshot.entities,
    );
    expect(unlinked).toEqual({
      groupKey: 'unlinked:nike official',
      entityId: '',
      displayName: 'Nike Official',
      isLinked: false,
      isDangling: false,
    });
  });

  it('runs Pass-1-only physical duplicate entity_id deduplication without collapsing distinct IDs sharing a name', () => {
    const rawEntities = [
      [...SHEET_HEADERS.Entities],
      ['ent_crd_1', 'payment_card', 'Chase Freedom', 'chase freedom', 'active', '', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'],
      // Exact duplicate entity_id row (concurrent retry artifact) -> deleted in Pass 1
      ['ent_crd_1', 'payment_card', 'Chase Freedom', 'chase freedom', 'active', '', '2026-01-01T00:00:01Z', '2026-01-01T00:00:01Z'],
      // Distinct entity_id sharing the same normalized_name -> NEVER collapsed!
      ['ent_crd_2', 'payment_card', 'CHASE FREEDOM', 'chase freedom', 'active', '', '2026-01-02T00:00:00Z', '2026-01-02T00:00:00Z'],
    ];

    const plan = planEntityRowDeduplication(rawEntities);
    expect(plan.keepEntities.map((e) => e.entity_id)).toEqual(['ent_crd_1', 'ent_crd_2']);
    expect(plan.duplicateRowNumbers).toEqual([3]);
    expect(plan.plannedDeletes).toEqual([
      { rowNumber: 3, entityId: 'ent_crd_1', survivorEntityId: 'ent_crd_1' },
    ]);
  });

  it('counts entity references strictly by *_id foreign key (ignoring unlinked raw text)', () => {
    const seed = createSeedDemoDatabase();
    const nikeEntity = seed.entities.find((e) => e.entity_id === 'ent_mer_demo_nike')!;

    // Add an unlinked order with matching raw merchant text but blank merchant_id
    seed.orders.push({
      ...seed.orders[0],
      order_id: 'ord_unlinked_nike',
      merchant: normalizeEntityName('NIKE.COM'),
      merchant_id: '',
    });

    const nikeCounts = countEntityReferences(seed, nikeEntity);
    expect(nikeCounts.orders).toBe(1);
    expect(nikeCounts.total).toBe(1);

    const candidates = getEntityCandidates(seed, 'merchant');
    expect(candidates.find((c) => c.entity_id === 'ent_mer_demo_nike')?.usageCount).toBe(1);
  });

  it('strips malicious javascript: and data: tracking_url values from Shipments and Returns tabs', () => {
    const seed = createSeedDemoDatabase();
    const evilShipment = {
      ...seed.shipments[0],
      shipment_id: 'shp_xss_1',
      tracking_url: 'javascript:alert(document.domain)',
    };
    const evilReturn = {
      ...seed.returns[0],
      return_id: 'ret_xss_1',
      tracking_url: 'data:text/html,<script>alert(1)</script>',
    };
    const { snapshot } = parseFullDatabaseRanges({
      _Meta: serializeMetaToRows(seed.meta),
      Shipments: [[...SHEET_HEADERS.Shipments], serializeShipmentRow(evilShipment)],
      Returns: [[...SHEET_HEADERS.Returns], serializeReturnRow(evilReturn)],
    });
    expect(snapshot.shipments[0].tracking_url).toBe('');
    expect(snapshot.returns[0].tracking_url).toBe('');
  });

  it('deduplicates duplicate primary-key rows keeping the first physical row across domain tabs', () => {
    const seed = createSeedDemoDatabase();
    const ordFirst = { ...seed.orders[0], notes: 'first-row' };
    const ordDup = { ...seed.orders[0], notes: 'duplicate-row' };
    const { snapshot, rowIndexMap } = parseFullDatabaseRanges({
      _Meta: serializeMetaToRows(seed.meta),
      Orders: [
        [...SHEET_HEADERS.Orders],
        serializeOrderRow(ordFirst),
        serializeOrderRow(ordDup),
      ],
    });
    expect(snapshot.orders).toHaveLength(1);
    expect(snapshot.orders[0].notes).toBe('first-row');
    expect(rowIndexMap.Orders[ordFirst.order_id]).toBe(2);
  });
});
