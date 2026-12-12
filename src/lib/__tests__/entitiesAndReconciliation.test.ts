import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  DatabaseSnapshot,
  MismatchReconciliationIssue,
  UnlinkedReconciliationIssue,
  WorkspaceDescriptor,
} from '../../types/domain';
import {
  CORE_HEADER_PREFIXES,
  countReconciliationIssuesByType,
  createDeterministicEntityId,
  detectReconciliationIssues,
  getEntityCandidates,
  isEntitiesInitialized,
  parseFullDatabaseRanges,
  planEntityRowDeduplication,
  SCHEMA_VERSION,
  serializeMetaToRows,
  SHEET_HEADERS,
} from '../google/schema';
import {
  appendRecordsRaw,
  deleteRowsById,
  deleteVerifiedDuplicateEntityRows,
  ensureEntitiesTab,
  ensureTrailingSchemaColumns,
  fetchFullDatabase,
  updateCellsByIdRaw,
} from '../google/sheetsClient';
import {
  createMemoryWorkspaceDescriptor,
  deduplicateEntitiesInSheet,
  openGoogleWorkspace,
  persistArchiveEntity,
  persistCreateEntity,
  persistDismissUnlinkedIssue,
  persistImportedMarkdownOrders,
  persistMergeEntities,
  persistNewOrder,
  persistRenameEntity,
  persistResolveMismatchAdopt,
  persistResolveMismatchRevert,
  persistResolveUnlinkedCreate,
  persistResolveUnlinkedMerge,
  persistRestoreEntity,
  persistReturnStatusChangeWithEntities,
  persistShipmentStatusChangeWithEntities,
  persistUnlinkAndRemoveEntity,
  persistUpdateOrder,
  persistUpdateReturn,
  persistUpdateReturnWithEntities,
} from '../../services/workspaceService';
import { createSeedDemoDatabase } from '../demoData';
import type { ParsedMarkdownOrder } from '../markdownImporter';

vi.mock('../google/auth', () => ({
  getValidAccessToken: vi.fn(async () => 'mock-access-token'),
  invalidateCachedToken: vi.fn(),
}));

interface MockSheetState {
  sheetId: number;
  title: string;
  columnCount: number;
  rows: unknown[][];
}

interface RecordedCall {
  method: string;
  url: string;
  body?: unknown;
}

function letterToColIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

/**
 * Stateful in-memory Google Sheets + Drive REST API simulator for deterministic end-to-end testing.
 */
function createMockGoogleApi(options: {
  spreadsheetId?: string;
  canEdit: boolean;
  sheets: Array<{ title: string; rows: unknown[][]; columnCount?: number }>;
  failOnValuesBatchUpdate?: boolean;
  failOnAllWrites?: boolean;
}) {
  const spreadsheetId = options.spreadsheetId ?? 'sheet_test_1';
  const calls: RecordedCall[] = [];
  let nextSheetId = 100;
  const sheetMap = new Map<string, MockSheetState>();

  for (const s of options.sheets) {
    const maxCols = Math.max(
      s.columnCount ?? 0,
      ...s.rows.map((r) => r.length),
      4,
    );
    sheetMap.set(s.title, {
      sheetId: nextSheetId++,
      title: s.title,
      columnCount: maxCols,
      rows: s.rows.map((r) => [...r]),
    });
  }

  const readRange = (range: string): unknown[][] => {
    const bangIdx = range.indexOf('!');
    const tab = bangIdx >= 0 ? range.slice(0, bangIdx) : range;
    const a1 = bangIdx >= 0 ? range.slice(bangIdx + 1) : '';
    const sheet = sheetMap.get(tab);
    if (!sheet) {
      throw new Error(`Unable to parse range: ${range}`);
    }
    if (!a1) {
      return sheet.rows.map((r) => [...r]);
    }
    if (a1 === '1:1') {
      return sheet.rows.length > 0 ? [[...sheet.rows[0]]] : [];
    }
    const colOnly = /^([A-Z]+):([A-Z]+)$/.exec(a1);
    if (colOnly) {
      const c1 = letterToColIndex(colOnly[1]);
      const c2 = letterToColIndex(colOnly[2]);
      return sheet.rows.map((r) => {
        const slice: unknown[] = [];
        for (let c = c1; c <= c2; c++) {
          slice.push(r[c] ?? '');
        }
        return slice;
      });
    }
    return sheet.rows.map((r) => [...r]);
  };

  const writeRange = (range: string, values: unknown[][]) => {
    const bangIdx = range.indexOf('!');
    const tab = range.slice(0, bangIdx);
    const a1 = range.slice(bangIdx + 1);
    const sheet = sheetMap.get(tab);
    if (!sheet) throw new Error(`Missing sheet ${tab}`);
    const match = /^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(a1);
    if (!match) throw new Error(`Unsupported A1 range in mock: ${range}`);
    const startCol = letterToColIndex(match[1]);
    const startRow = Number.parseInt(match[2], 10) - 1;

    for (let rOff = 0; rOff < values.length; rOff++) {
      const rIdx = startRow + rOff;
      while (sheet.rows.length <= rIdx) {
        sheet.rows.push([]);
      }
      const rowValues = values[rOff];
      for (let cOff = 0; cOff < rowValues.length; cOff++) {
        const cIdx = startCol + cOff;
        while (sheet.rows[rIdx].length <= cIdx) {
          sheet.rows[rIdx].push('');
        }
        sheet.rows[rIdx][cIdx] = rowValues[cOff];
      }
    }
  };

  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });

  const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    const parsedBody = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, url, body: parsedBody });

    if (options.failOnAllWrites && method !== 'GET') {
      return jsonResponse({ error: { message: 'Protected range or quota write failure' } }, 403);
    }

    // Drive file metadata
    if (url.startsWith('https://www.googleapis.com/drive/v3/files/')) {
      return jsonResponse({
        id: spreadsheetId,
        name: 'My Orders (DB)',
        mimeType: 'application/vnd.google-apps.spreadsheet',
        parents: ['fld_root_1'],
        capabilities: { canEdit: options.canEdit },
      });
    }

    // Sheets values:batchGet
    if (url.includes('/values:batchGet')) {
      const parsedUrl = new URL(url);
      const ranges = parsedUrl.searchParams.getAll('ranges');
      try {
        const valueRanges = ranges.map((r) => ({ range: r, values: readRange(r) }));
        return jsonResponse({ spreadsheetId, valueRanges });
      } catch (err) {
        return jsonResponse(
          { error: { message: err instanceof Error ? err.message : String(err) } },
          400,
        );
      }
    }

    // Sheets values:batchUpdate
    if (url.includes('/values:batchUpdate')) {
      if (options.failOnValuesBatchUpdate) {
        return jsonResponse({ error: { message: 'Simulated write failure' } }, 500);
      }
      const body = parsedBody as { data: Array<{ range: string; values: unknown[][] }> };
      for (const item of body.data ?? []) {
        writeRange(item.range, item.values);
      }
      return jsonResponse({ spreadsheetId });
    }

    // Sheets values/:append
    if (url.includes(':append')) {
      const m = /\/values\/([^:?]+):append/.exec(url);
      const decodedRange = decodeURIComponent(m?.[1] ?? '');
      const tab = decodedRange.split('!')[0];
      const sheet = sheetMap.get(tab);
      if (!sheet) {
        return jsonResponse({ error: { message: `Missing sheet ${tab}` } }, 400);
      }
      const body = parsedBody as { values: unknown[][] };
      for (const row of body.values ?? []) {
        sheet.rows.push([...row]);
      }
      return jsonResponse({ spreadsheetId });
    }

    // Sheets single values GET
    if (url.includes('/values/')) {
      const m = /\/values\/([^?]+)/.exec(url);
      const decodedRange = decodeURIComponent(m?.[1] ?? '');
      try {
        return jsonResponse({ range: decodedRange, values: readRange(decodedRange) });
      } catch (err) {
        return jsonResponse(
          { error: { message: err instanceof Error ? err.message : String(err) } },
          400,
        );
      }
    }

    // Sheets spreadsheets:batchUpdate
    if (url.includes(':batchUpdate')) {
      const body = parsedBody as { requests: Array<Record<string, any>> };
      for (const req of body.requests ?? []) {
        if (req.addSheet) {
          const title = req.addSheet.properties.title as string;
          if (sheetMap.has(title)) {
            return jsonResponse(
              { error: { message: `A sheet with the name "${title}" already exists.` } },
              400,
            );
          }
          sheetMap.set(title, {
            sheetId: nextSheetId++,
            title,
            columnCount: req.addSheet.properties.gridProperties?.columnCount ?? 8,
            rows: [],
          });
        } else if (req.updateSheetProperties) {
          const sid = req.updateSheetProperties.properties.sheetId;
          const nextCols = req.updateSheetProperties.properties.gridProperties?.columnCount;
          if (typeof nextCols === 'number') {
            for (const s of sheetMap.values()) {
              if (s.sheetId === sid) s.columnCount = nextCols;
            }
          }
        } else if (req.deleteDimension) {
          const { sheetId, startIndex, endIndex } = req.deleteDimension.range;
          for (const s of sheetMap.values()) {
            if (s.sheetId === sheetId) {
              s.rows.splice(startIndex, endIndex - startIndex);
            }
          }
        }
      }
      return jsonResponse({ spreadsheetId });
    }

    // Sheets GET structure
    if (url.startsWith('https://sheets.googleapis.com/v4/spreadsheets/')) {
      return jsonResponse({
        spreadsheetId,
        properties: { title: 'My Orders (DB)' },
        sheets: Array.from(sheetMap.values()).map((s) => ({
          properties: {
            sheetId: s.sheetId,
            title: s.title,
            gridProperties: { rowCount: Math.max(100, s.rows.length), columnCount: s.columnCount },
          },
        })),
      });
    }

    throw new Error(`Unhandled fetch URL in test mock: ${method} ${url}`);
  });

  return { mockFetch, sheetMap, calls, spreadsheetId };
}

function makeGoogleWorkspace(id = 'sheet_test_1', canEdit = true): WorkspaceDescriptor {
  return {
    id,
    name: 'Test Sheet',
    mode: 'google',
    rootFolderId: 'fld_root_1',
    attachmentsFolderId: 'fld_att_1',
    imagesFolderId: 'fld_img_1',
    canEdit,
    lastOpenedAt: '2026-12-01T00:00:00.000Z',
  };
}

function makeLegacyV14Sheets(withCustomColumns = false) {
  const orderHeaders = withCustomColumns
    ? [...CORE_HEADER_PREFIXES.Orders, 'title', 'CustomNote']
    : [...CORE_HEADER_PREFIXES.Orders, 'title'];
  const orderRow1 = [
    'ord_1',
    'nike.com',
    '00123',
    '2026-11-01',
    120.5,
    'Amex Platinum 1003',
    '',
    30,
    'delivery',
    '',
    '',
    '',
    '2026-11-01T00:00:00.000Z',
    '2026-11-01T00:00:00.000Z',
    '',
    ...(withCustomColumns ? ['Keep this custom note!'] : []),
  ];

  const shipmentHeaders = withCustomColumns
    ? [...CORE_HEADER_PREFIXES.Shipments, 'BoxWeight']
    : [...CORE_HEADER_PREFIXES.Shipments];
  const shipmentRow1 = [
    'shp_1',
    'ord_1',
    'Box 1',
    'UPS',
    '1Z999AA10123456784',
    '',
    'shipped',
    '2026-11-02',
    '',
    '',
    '2026-11-02T00:00:00.000Z',
    ...(withCustomColumns ? ['2.4 lbs'] : []),
  ];

  const returnHeaders = [...CORE_HEADER_PREFIXES.Returns];
  const returnRow1 = [
    'ret_1',
    'ord_1',
    'mail',
    '',
    'USPS',
    '9400136208310336120491',
    '',
    'shipped',
    '',
    '',
    '2026-11-10',
    '',
    '',
    '',
    50,
    '',
    '2026-11-10T00:00:00.000Z',
  ];

  const metaRows = serializeMetaToRows({
    schema_version: '1.4',
    root_folder_id: 'fld_root_legacy',
    attachments_folder_id: 'fld_att_legacy',
    images_folder_id: 'fld_img_legacy',
    saved_cards: ['Amex Platinum 1003', 'Old Saved Card'],
    saved_merchants: ['nike.com', 'Legacy Only Shop'],
    saved_carriers: ['FedEx'],
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-11-10T00:00:00.000Z',
  });

  return [
    { title: '_Meta', rows: metaRows },
    { title: 'Orders', rows: [orderHeaders, orderRow1] },
    { title: 'Items', rows: [[...CORE_HEADER_PREFIXES.Items]] },
    { title: 'Shipments', rows: [shipmentHeaders, shipmentRow1] },
    { title: 'Returns', rows: [returnHeaders, returnRow1] },
    { title: 'Attachments', rows: [[...CORE_HEADER_PREFIXES.Attachments]] },
  ];
}

describe('Schema v1.5 Google Sheets migration, custom column safety & deduplication', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('opens legacy v1.4 spreadsheets for read-only users with ZERO writes and legacy fallback candidates (Constraint 1 & 8)', async () => {
    const api = createMockGoogleApi({
      canEdit: false,
      sheets: makeLegacyV14Sheets(true),
    });
    globalThis.fetch = api.mockFetch as unknown as typeof fetch;

    const { workspace, snapshot } = await openGoogleWorkspace(api.spreadsheetId);

    expect(workspace.canEdit).toBe(false);
    expect(snapshot.hasEntitiesTab).toBe(false);
    expect(snapshot.entities).toEqual([]);
    expect(snapshot.meta.schema_version).toBe('1.4');
    expect(snapshot.meta.root_folder_id).toBe('fld_root_legacy');
    expect(snapshot.orders[0].merchant).toBe('nike.com');

    // Strictly ZERO write calls (POST/PUT/PATCH/DELETE) for read-only users
    const writeCalls = api.calls.filter((c) => c.method !== 'GET');
    expect(writeCalls).toHaveLength(0);

    // Must never request non-existent Entities tab in batchGet
    const batchGetUrls = api.calls
      .filter((c) => c.url.includes('/values:batchGet'))
      .map((c) => c.url);
    expect(batchGetUrls.every((u) => !u.includes('Entities'))).toBe(true);

    // Legacy read-only fallback surfaces saved_merchants / saved_cards / saved_carriers
    const merchants = getEntityCandidates(snapshot, 'merchant');
    expect(merchants.map((m) => m.name)).toEqual(
      expect.arrayContaining(['nike.com', 'Legacy Only Shop']),
    );
    expect(merchants.every((m) => m.isLegacyFallback)).toBe(true);
    expect(detectReconciliationIssues(snapshot)).toEqual([]);
  });

  it('migrates legacy v1.4 spreadsheets non-destructively for editors while preserving custom trailing columns and _Meta (Constraints 1-4, 8)', async () => {
    const api = createMockGoogleApi({
      canEdit: true,
      sheets: makeLegacyV14Sheets(true),
    });
    globalThis.fetch = api.mockFetch as unknown as typeof fetch;

    const { snapshot } = await openGoogleWorkspace(api.spreadsheetId);

    // Entities tab was created and populated deterministically from records + legacy saved_*
    expect(snapshot.hasEntitiesTab).toBe(true);
    expect(snapshot.meta.schema_version).toBe(SCHEMA_VERSION);
    expect(api.sheetMap.has('Entities')).toBe(true);

    // Existing _Meta fields and frozen saved_* arrays were NEVER overwritten/reset
    const metaRows = api.sheetMap.get('_Meta')!.rows;
    const metaKv = new Map(metaRows.slice(1).map((r) => [String(r[0]), String(r[1])]));
    expect(metaKv.get('root_folder_id')).toBe('fld_root_legacy');
    expect(metaKv.get('attachments_folder_id')).toBe('fld_att_legacy');
    expect(metaKv.get('images_folder_id')).toBe('fld_img_legacy');
    expect(metaKv.get('created_at')).toBe('2026-01-01T00:00:00.000Z');
    expect(JSON.parse(metaKv.get('saved_merchants')!)).toEqual(['nike.com', 'Legacy Only Shop']);
    expect(JSON.parse(metaKv.get('saved_cards')!)).toEqual([
      'Amex Platinum 1003',
      'Old Saved Card',
    ]);
    expect(metaKv.get('schema_version')).toBe('1.5');

    // Orders custom trailing column `CustomNote` stayed at index 15, FK columns appended AFTER it!
    const ordersSheet = api.sheetMap.get('Orders')!;
    expect(ordersSheet.rows[0][15]).toBe('CustomNote');
    expect(ordersSheet.rows[0][16]).toBe('merchant_id');
    expect(ordersSheet.rows[0][17]).toBe('payment_card_id');
    // Custom cell value untouched after FK backfill!
    expect(ordersSheet.rows[1][15]).toBe('Keep this custom note!');
    expect(ordersSheet.rows[1][16]).toBe(createDeterministicEntityId('merchant', 'nike.com'));
    expect(ordersSheet.rows[1][17]).toBe(
      createDeterministicEntityId('payment_card', 'Amex Platinum 1003'),
    );

    // Shipments custom trailing column `BoxWeight` stayed at index 11, carrier_id appended at 12!
    const shipmentsSheet = api.sheetMap.get('Shipments')!;
    expect(shipmentsSheet.rows[0][11]).toBe('BoxWeight');
    expect(shipmentsSheet.rows[0][12]).toBe('carrier_id');
    expect(shipmentsSheet.rows[1][11]).toBe('2.4 lbs');
    expect(shipmentsSheet.rows[1][12]).toBe(createDeterministicEntityId('carrier', 'UPS'));

    // Returns carrier_id backfilled
    const returnsSheet = api.sheetMap.get('Returns')!;
    expect(returnsSheet.rows[0][17]).toBe('carrier_id');
    expect(returnsSheet.rows[1][17]).toBe(createDeterministicEntityId('carrier', 'USPS'));

    // Plain-text formatting on newly appended Orders FK columns targeted actual indices 16 & 17 (NOT 15 & 16!)
    const batchFormatCalls = api.calls.filter(
      (c) => c.method === 'POST' && c.url.includes(':batchUpdate') && !c.url.includes('/values:'),
    );
    const ordersSheetId = ordersSheet.sheetId;
    const textFormatCols = batchFormatCalls
      .flatMap((c) => ((c.body as { requests: any[] })?.requests ?? []))
      .filter(
        (req) =>
          req.repeatCell?.range?.sheetId === ordersSheetId &&
          req.repeatCell?.cell?.userEnteredFormat?.numberFormat?.type === 'TEXT',
      )
      .map((req) => req.repeatCell.range.startColumnIndex);
    expect(textFormatCols).toEqual([16, 17]);

    // Zero reconciliation issues immediately after clean migration
    expect(detectReconciliationIssues(snapshot)).toEqual([]);
  });

  it('refuses creating Entities or appending FK columns when ANY of the 6 core tab header prefixes fails validation (Constraint 2)', async () => {
    const sheets = makeLegacyV14Sheets(false);
    // Corrupt _Meta header prefix
    sheets[0].rows[0] = ['wrong_key', 'wrong_value'];

    const api = createMockGoogleApi({ canEdit: true, sheets });
    globalThis.fetch = api.mockFetch as unknown as typeof fetch;

    const structure = {
      spreadsheetId: api.spreadsheetId,
      sheets: Array.from(api.sheetMap.values()).map((s) => ({
        properties: { sheetId: s.sheetId, title: s.title, gridProperties: { columnCount: s.columnCount } },
      })),
    };

    const colResult = await ensureTrailingSchemaColumns(api.spreadsheetId, structure);
    expect(colResult.ok).toBe(false);
    expect(colResult.validation.mismatches[0].tab).toBe('_Meta');

    const entResult = await ensureEntitiesTab(api.spreadsheetId, structure);
    expect(entResult.ok).toBe(false);
    expect(entResult.created).toBe(false);

    // Strictly ZERO writes occurred and Entities tab was NOT created
    expect(api.calls.filter((c) => c.method !== 'GET')).toHaveLength(0);
    expect(api.sheetMap.has('Entities')).toBe(false);
  });

  it('preserves interleaved & trailing custom columns on updateCellsByIdRaw and appendRecordsRaw even with reordered PK column (Constraint 3)', async () => {
    const customHeaders = [
      'merchant',
      'order_id', // Reordered PK in column B!
      'CustomLeft',
      'card',
      'title',
      'CustomMid',
      'merchant_id',
      'payment_card_id',
      'updated_at',
      'CustomTrailing',
    ];
    const api = createMockGoogleApi({
      canEdit: true,
      sheets: [
        {
          title: 'Orders',
          rows: [
            customHeaders,
            [
              'nike.com',
              'ord_custom_1',
              'LEFT_VAL',
              'Amex 1003',
              'Old Title',
              'MID_VAL',
              'ent_mer_1',
              'ent_crd_1',
              '2026-11-01',
              'TRAILING_VAL',
            ],
          ],
        },
      ],
    });
    globalThis.fetch = api.mockFetch as unknown as typeof fetch;

    // Targeted update on title + merchant_id + updated_at must split around CustomMid and never touch CustomLeft/CustomMid/CustomTrailing
    await updateCellsByIdRaw(api.spreadsheetId, [
      {
        tab: 'Orders',
        id: 'ord_custom_1',
        cells: {
          title: 'New Title',
          merchant_id: 'ent_mer_2',
          updated_at: '2026-12-01',
        },
      },
    ]);

    const batchUpdateCall = api.calls.find(
      (c) => c.method === 'POST' && c.url.includes('/values:batchUpdate'),
    );
    const writtenRanges = ((batchUpdateCall?.body as { data: Array<{ range: string }> })?.data ?? []).map(
      (d) => d.range,
    );
    // E2 (title), G2 (merchant_id), I2 (updated_at) — F2 (CustomMid), C2 (CustomLeft), J2 (CustomTrailing) untouched!
    expect(writtenRanges).toEqual(['Orders!E2:E2', 'Orders!G2:G2', 'Orders!I2:I2']);

    const row = api.sheetMap.get('Orders')!.rows[1];
    expect(row[2]).toBe('LEFT_VAL');
    expect(row[4]).toBe('New Title');
    expect(row[5]).toBe('MID_VAL');
    expect(row[6]).toBe('ent_mer_2');
    expect(row[9]).toBe('TRAILING_VAL');

    // Header-mapped append emits '' for custom columns and places values at exact live header positions
    await appendRecordsRaw(api.spreadsheetId, 'Orders', [
      {
        order_id: 'ord_custom_2',
        merchant: 'adidas.com',
        merchant_id: 'ent_mer_3',
        card: 'Chase',
        payment_card_id: 'ent_crd_2',
        title: 'Shoes',
        updated_at: '2026-12-02',
      },
    ]);

    const appended = api.sheetMap.get('Orders')!.rows[2];
    expect(appended).toEqual([
      'adidas.com',
      'ord_custom_2',
      '', // CustomLeft
      'Chase',
      'Shoes',
      '', // CustomMid
      'ent_mer_3',
      'ent_crd_2',
      '2026-12-02',
      '', // CustomTrailing
    ]);
  });

  it('physically deletes concurrent duplicate entity rows and remaps losing entity IDs (Constraint 4)', async () => {
    const detNike = createDeterministicEntityId('merchant', 'nike.com');
    const api = createMockGoogleApi({
      canEdit: true,
      sheets: [
        { title: '_Meta', rows: serializeMetaToRows(createSeedDemoDatabase().meta) },
        {
          title: 'Orders',
          rows: [
            [...SHEET_HEADERS.Orders],
            [
              'ord_dup_ref',
              'NIKE.COM',
              '999',
              '2026-12-01',
              100,
              '',
              '',
              '',
              '',
              '',
              '',
              '',
              '2026-12-01',
              '2026-12-01',
              '',
              'ent_mer_losing_dup',
              '',
            ],
          ],
        },
        { title: 'Items', rows: [[...SHEET_HEADERS.Items]] },
        { title: 'Shipments', rows: [[...SHEET_HEADERS.Shipments]] },
        { title: 'Returns', rows: [[...SHEET_HEADERS.Returns]] },
        { title: 'Attachments', rows: [[...SHEET_HEADERS.Attachments]] },
        {
          title: 'Entities',
          rows: [
            [...SHEET_HEADERS.Entities],
            // Row 2: canonical survivor
            [detNike, 'merchant', 'nike.com', 'nike.com', 'active', '', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z'],
            // Row 3: concurrent identical-ID duplicate
            [detNike, 'merchant', 'nike.com', 'nike.com', 'active', '', '2026-12-01T00:00:01Z', '2026-12-01T00:00:01Z'],
            // Row 4: distinct-ID same-name duplicate referenced by ord_dup_ref
            ['ent_mer_losing_dup', 'merchant', 'NIKE.COM', 'nike.com', 'active', '', '2026-12-01T00:00:02Z', '2026-12-01T00:00:02Z'],
          ],
        },
      ],
    });
    globalThis.fetch = api.mockFetch as unknown as typeof fetch;

    const fetched = await fetchFullDatabase(api.spreadsheetId, { hasEntitiesTab: true });
    const deduped = await deduplicateEntitiesInSheet(
      api.spreadsheetId,
      fetched.rawEntitiesRows,
      fetched.snapshot,
    );

    expect(deduped.entities).toHaveLength(1);
    expect(deduped.entities[0].entity_id).toBe(detNike);
    expect(deduped.orders[0].merchant_id).toBe(detNike);
    expect(deduped.orders[0].merchant).toBe('nike.com');

    // Physical Entities tab now has only header + 1 surviving row
    expect(api.sheetMap.get('Entities')!.rows).toHaveLength(2);
    expect(api.sheetMap.get('Entities')!.rows[1][0]).toBe(detNike);
    // Order row in sheet was remapped to detNike
    expect(api.sheetMap.get('Orders')!.rows[1][15]).toBe(detNike);
  });

  it('freezes _Meta.saved_* on persistNewOrder, persistUpdateOrder, and persistImportedMarkdownOrders in Google v1.5 mode (Constraint 8)', async () => {
    const seed = createSeedDemoDatabase();
    const api = createMockGoogleApi({
      canEdit: true,
      sheets: [
        { title: '_Meta', rows: serializeMetaToRows(seed.meta) },
        { title: 'Orders', rows: [[...SHEET_HEADERS.Orders]] },
        { title: 'Items', rows: [[...SHEET_HEADERS.Items]] },
        { title: 'Shipments', rows: [[...SHEET_HEADERS.Shipments]] },
        { title: 'Returns', rows: [[...SHEET_HEADERS.Returns]] },
        { title: 'Attachments', rows: [[...SHEET_HEADERS.Attachments]] },
        { title: 'Entities', rows: [[...SHEET_HEADERS.Entities]] },
      ],
    });
    globalThis.fetch = api.mockFetch as unknown as typeof fetch;

    const ws = makeGoogleWorkspace(api.spreadsheetId, true);
    const snapshot: DatabaseSnapshot = {
      ...seed,
      orders: [],
      items: [],
      shipments: [],
      returns: [],
      attachments: [],
      entities: [],
      hasEntitiesTab: true,
    };

    const created = await persistNewOrder(ws, snapshot, {
      merchant: 'Patagonia',
      order_number: 'PT-101',
      order_date: '2026-12-01',
      total_amount: 199,
      card: 'Venture X',
      items: [{ name: 'Fleece Jacket', quantity: 1 }],
    });

    expect(created.createdEntities).toHaveLength(2);
    expect(created.nextMeta.saved_merchants).toEqual(seed.meta.saved_merchants);
    expect(created.nextMeta.saved_cards).toEqual(seed.meta.saved_cards);

    const midSnapshot: DatabaseSnapshot = {
      ...snapshot,
      orders: [created.order],
      items: created.items,
      entities: created.createdEntities,
    };

    const updated = await persistUpdateOrder(ws, midSnapshot, created.order, {
      merchant: 'REI',
    });
    expect(updated.createdEntities).toHaveLength(1);
    expect(updated.createdEntities[0].name).toBe('REI');
    expect(updated.nextMeta.saved_merchants).toEqual(seed.meta.saved_merchants);

    const parsedMd: ParsedMarkdownOrder[] = [
      {
        merchant: 'ArcTeryx',
        title: '',
        order_number: 'ARC-1',
        order_date: '2026-12-02',
        total_amount: 450,
        card: 'Sapphire Preferred',
        return_window_days: 30,
        return_window_anchor: 'delivery',
        return_deadline: '',
        notes: '',
        notices: [],
        items: [
          {
            tempId: 'i1',
            category: 'Outerwear',
            name: 'Beta Jacket',
            variant: 'Black',
            sku: '',
            size: 'M',
            quantity: 1,
            decision: 'undecided',
            shipmentTempId: 's1',
            returnTempId: '',
          },
        ],
        shipments: [
          {
            tempId: 's1',
            label: 'S1',
            carrier: 'OnTrac',
            tracking_number: 'C12345678901234',
            tracking_url: '',
            status: 'shipped',
            ship_date: '2026-12-03',
            deliver_date: '',
            notes: '',
          },
        ],
        returns: [],
      },
    ];

    const imported = await persistImportedMarkdownOrders(ws, midSnapshot, parsedMd);
    expect(imported.createdEntities.map((e) => e.name)).toEqual([
      'ArcTeryx',
      'Sapphire Preferred',
      'OnTrac',
    ]);
    expect(imported.orders[0].merchant_id).toBe(imported.createdEntities[0].entity_id);
    expect(imported.shipments[0].carrier_id).toBe(imported.createdEntities[2].entity_id);
    expect(imported.nextMeta.saved_merchants).toEqual(seed.meta.saved_merchants);
    expect(imported.nextMeta.saved_cards).toEqual(seed.meta.saved_cards);

    // Zero writes touched _Meta tab
    const metaWriteCalls = api.calls.filter(
      (c) => c.method === 'POST' && JSON.stringify(c.body ?? '').includes('_Meta!'),
    );
    expect(metaWriteCalls).toHaveLength(0);
  });
});

describe('Entity CRUD lifecycle (Create, Rename, Merge, Archive/Restore, Unlink & Remove)', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('creates entities deterministically, rejects duplicates/empty/read-only workspaces', async () => {
    const ws = createMemoryWorkspaceDescriptor();
    const db = createSeedDemoDatabase();

    const { entity, nextSnapshot } = await persistCreateEntity(ws, db, {
      entity_type: 'merchant',
      name: '  Uniqlo US  ',
      notes: 'Basics',
    });
    expect(entity.name).toBe('Uniqlo US');
    expect(entity.normalized_name).toBe('uniqlo us');
    expect(entity.entity_id).toBe(createDeterministicEntityId('merchant', 'uniqlo us'));
    expect(nextSnapshot.entities).toContainEqual(entity);

    await expect(
      persistCreateEntity(ws, nextSnapshot, { entity_type: 'merchant', name: 'UNIQLO   us' }),
    ).rejects.toThrow(/ENTITY_ALREADY_EXISTS/);

    await expect(
      persistCreateEntity(ws, nextSnapshot, { entity_type: 'merchant', name: '   ' }),
    ).rejects.toThrow(/ENTITY_NAME_EMPTY/);

    const roWs: WorkspaceDescriptor = { ...ws, canEdit: false };
    await expect(
      persistCreateEntity(roWs, nextSnapshot, { entity_type: 'merchant', name: 'Zara' }),
    ).rejects.toThrow(/READ_ONLY_WORKSPACE/);
  });

  it('renames an entity across BOTH *_id matches and empty-*_id normalized text matches while backfilling *_id (Constraint 5)', async () => {
    const ws = createMemoryWorkspaceDescriptor();
    const db = createSeedDemoDatabase();

    // Add an unlinked order whose merchant text matches 'nike.com' (different casing) with empty merchant_id
    const unlinkedNikeOrder = {
      ...db.orders[0],
      order_id: 'ord_unlinked_nike_text',
      merchant: 'NIKE.COM',
      merchant_id: '',
      merchant_raw: 'NIKE.COM',
    };
    const dbWithUnlinked: DatabaseSnapshot = {
      ...db,
      orders: [...db.orders, unlinkedNikeOrder],
    };

    const nikeEntity = db.entities.find(
      (e) => e.entity_type === 'merchant' && e.normalized_name === 'nike.com',
    )!;

    const res = await persistRenameEntity(ws, dbWithUnlinked, nikeEntity.entity_id, 'Nike Official');

    expect(res.entity.name).toBe('Nike Official');
    expect(res.entity.normalized_name).toBe('nike official');
    // Both the ID-linked order AND the empty-ID normalized text order were updated and backfilled!
    expect(res.updatedOrders.map((o) => o.order_id)).toEqual([
      'ord_demo_nike',
      'ord_unlinked_nike_text',
    ]);
    for (const updatedOrder of res.updatedOrders) {
      expect(updatedOrder.merchant).toBe('Nike Official');
      expect(updatedOrder.merchant_id).toBe(nikeEntity.entity_id);
      expect(updatedOrder.merchant_raw).toBe('Nike Official');
    }

    // Also verify carrier rename updates both Shipments and Returns (including empty-ID matches)
    const uspsEntity = db.entities.find(
      (e) => e.entity_type === 'carrier' && e.normalized_name === 'usps',
    )!;
    const dbWithUnlinkedReturn: DatabaseSnapshot = {
      ...res.nextSnapshot,
      returns: [
        ...res.nextSnapshot.returns,
        {
          ...res.nextSnapshot.returns[0],
          return_id: 'ret_unlinked_usps',
          carrier: 'usps',
          carrier_id: '',
          carrier_raw: 'usps',
        },
      ],
    };
    const carrierRename = await persistRenameEntity(
      ws,
      dbWithUnlinkedReturn,
      uspsEntity.entity_id,
      'USPS Priority',
    );
    expect(carrierRename.updatedShipments).toHaveLength(5);
    expect(carrierRename.updatedReturns).toHaveLength(2);
    expect(
      carrierRename.updatedReturns.find((r) => r.return_id === 'ret_unlinked_usps')?.carrier_id,
    ).toBe(uspsEntity.entity_id);

    // Reject renaming into an existing sibling entity's name
    await expect(
      persistRenameEntity(ws, res.nextSnapshot, nikeEntity.entity_id, 'SOCCER.COM'),
    ).rejects.toThrow(/ENTITY_NAME_CONFLICT/);
  });

  it('merges source into target: FIRST migrates all refs (ID + empty-ID text matches), THEN deletes source row, and aborts delete on write failure (Constraints 5 & 6)', async () => {
    const sourceId = createDeterministicEntityId('merchant', 'Nike Store');
    const targetId = createDeterministicEntityId('merchant', 'nike.com');

    const buildMockSheets = () => [
      {
        title: 'Orders',
        rows: [
          [...SHEET_HEADERS.Orders, 'UserCustom'],
          [
            'ord_src_id',
            'Nike Store',
            '1',
            '2026-12-01',
            50,
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '2026-12-01',
            '2026-12-01',
            '',
            sourceId,
            '',
            'KEEP_CUSTOM_1',
          ],
          [
            'ord_src_text',
            '  nike   store ',
            '2',
            '2026-12-02',
            60,
            '',
            '',
            '',
            '',
            '',
            '',
            '',
            '2026-12-02',
            '2026-12-02',
            '',
            '', // empty merchant_id text match!
            '',
            'KEEP_CUSTOM_2',
          ],
        ],
      },
      { title: 'Items', rows: [[...SHEET_HEADERS.Items]] },
      { title: 'Shipments', rows: [[...SHEET_HEADERS.Shipments]] },
      { title: 'Returns', rows: [[...SHEET_HEADERS.Returns]] },
      { title: 'Attachments', rows: [[...SHEET_HEADERS.Attachments]] },
      {
        title: 'Entities',
        rows: [
          [...SHEET_HEADERS.Entities],
          [sourceId, 'merchant', 'Nike Store', 'nike store', 'active', '', '2026-12-01', '2026-12-01'],
          [targetId, 'merchant', 'nike.com', 'nike.com', 'active', '', '2026-12-01', '2026-12-01'],
        ],
      },
    ];

    // 1. Happy path: verify strict ordering (values:batchUpdate BEFORE deleteDimension on Entities)
    const api = createMockGoogleApi({ canEdit: true, sheets: buildMockSheets() });
    globalThis.fetch = api.mockFetch as unknown as typeof fetch;

    const { snapshot } = parseFullDatabaseRanges({
      Orders: api.sheetMap.get('Orders')!.rows,
      Entities: api.sheetMap.get('Entities')!.rows,
    });

    const ws = makeGoogleWorkspace(api.spreadsheetId, true);
    const merged = await persistMergeEntities(ws, snapshot, sourceId, targetId);

    expect(merged.migratedCount).toBe(2);
    expect(merged.updatedOrders.map((o) => o.order_id)).toEqual(['ord_src_id', 'ord_src_text']);
    expect(merged.updatedOrders.every((o) => o.merchant_id === targetId && o.merchant === 'nike.com')).toBe(true);
    expect(merged.nextSnapshot.entities.map((e) => e.entity_id)).toEqual([targetId]);

    // Verify API call ordering: reference migration happened strictly BEFORE Entities deleteDimension
    const migrateCallIdx = api.calls.findIndex(
      (c) => c.method === 'POST' && c.url.includes('/values:batchUpdate'),
    );
    const deleteCallIdx = api.calls.findIndex(
      (c) =>
        c.method === 'POST' &&
        c.url.includes(':batchUpdate') &&
        !c.url.includes('/values:') &&
        JSON.stringify(c.body).includes('deleteDimension'),
    );
    expect(migrateCallIdx).toBeGreaterThan(-1);
    expect(deleteCallIdx).toBeGreaterThan(migrateCallIdx);

    // Custom trailing columns survived untouched
    expect(api.sheetMap.get('Orders')!.rows[1][17]).toBe('KEEP_CUSTOM_1');
    expect(api.sheetMap.get('Orders')!.rows[2][17]).toBe('KEEP_CUSTOM_2');
    // Source entity physically deleted from Entities sheet
    expect(api.sheetMap.get('Entities')!.rows).toHaveLength(2);
    expect(api.sheetMap.get('Entities')!.rows[1][0]).toBe(targetId);

    // 2. Crash safety: if reference migration fails, source entity row is NEVER deleted!
    const failingApi = createMockGoogleApi({
      canEdit: true,
      sheets: buildMockSheets(),
      failOnValuesBatchUpdate: true,
    });
    globalThis.fetch = failingApi.mockFetch as unknown as typeof fetch;

    await expect(
      persistMergeEntities(makeGoogleWorkspace(failingApi.spreadsheetId, true), snapshot, sourceId, targetId),
    ).rejects.toThrow(/Simulated write failure/);

    const deleteCallsOnFailure = failingApi.calls.filter(
      (c) => c.method === 'POST' && JSON.stringify(c.body ?? '').includes('deleteDimension'),
    );
    expect(deleteCallsOnFailure).toHaveLength(0);
    expect(failingApi.sheetMap.get('Entities')!.rows).toHaveLength(3); // source row preserved!
  });

  it('archives and restores entities without mutating referencing rows', async () => {
    const ws = createMemoryWorkspaceDescriptor();
    const db = createSeedDemoDatabase();
    const nike = db.entities.find(
      (e) => e.entity_type === 'merchant' && e.normalized_name === 'nike.com',
    )!;

    const archived = await persistArchiveEntity(ws, db, nike.entity_id);
    expect(archived.entity.status).toBe('archived');
    expect(archived.nextSnapshot.orders[0].merchant_id).toBe(nike.entity_id);

    const restored = await persistRestoreEntity(ws, archived.nextSnapshot, nike.entity_id);
    expect(restored.entity.status).toBe('active');
  });

  it('unlink & remove clears *_id while strictly preserving historical cell text before deleting entity row and suppressing RC2 re-prompting (Constraint 7, F5)', async () => {
    const merId = createDeterministicEntityId('merchant', 'Vintage Shop');
    const seedMeta = createSeedDemoDatabase().meta;
    const api = createMockGoogleApi({
      canEdit: true,
      sheets: [
        { title: '_Meta', rows: serializeMetaToRows(seedMeta) },
        {
          title: 'Orders',
          rows: [
            [...SHEET_HEADERS.Orders, 'CustomCol'],
            // Row 2: has populated text 'Vintage Shop'
            [
              'ord_hist_1',
              'Vintage Shop',
              '10',
              '2026-06-01',
              99,
              '',
              '',
              '',
              '',
              '',
              '',
              '',
              '2026-06-01',
              '2026-06-01',
              '',
              merId,
              '',
              'KEEP_ME',
            ],
            // Row 3: had blank text cell in sheet while linked by merId -> should backfill 'Vintage Shop' so text is never lost
            [
              'ord_hist_blank_text',
              '',
              '11',
              '2026-06-02',
              45,
              '',
              '',
              '',
              '',
              '',
              '',
              '',
              '2026-06-02',
              '2026-06-02',
              '',
              merId,
              '',
              'KEEP_ME_2',
            ],
          ],
        },
        {
          title: 'Entities',
          rows: [
            [...SHEET_HEADERS.Entities],
            [merId, 'merchant', 'Vintage Shop', 'vintage shop', 'active', '', '2026-06-01', '2026-06-01'],
          ],
        },
      ],
    });
    globalThis.fetch = api.mockFetch as unknown as typeof fetch;

    const { snapshot } = parseFullDatabaseRanges({
      _Meta: api.sheetMap.get('_Meta')!.rows,
      Orders: api.sheetMap.get('Orders')!.rows,
      Entities: api.sheetMap.get('Entities')!.rows,
    });

    const ws = makeGoogleWorkspace(api.spreadsheetId, true);
    const res = await persistUnlinkAndRemoveEntity(ws, snapshot, merId);

    expect(res.unlinkedCount).toBe(2);
    expect(res.deletedEntityId).toBe(merId);
    expect(res.nextSnapshot.entities).toEqual([]);

    // Both orders have merchant_id cleared, historical text strictly preserved, custom cols untouched
    const ordersRows = api.sheetMap.get('Orders')!.rows;
    expect(ordersRows[1][1]).toBe('Vintage Shop');
    expect(ordersRows[1][15]).toBe('');
    expect(ordersRows[1][17]).toBe('KEEP_ME');

    expect(ordersRows[2][1]).toBe('Vintage Shop'); // rescued from blank text cell!
    expect(ordersRows[2][15]).toBe('');
    expect(ordersRows[2][17]).toBe('KEEP_ME_2');

    // Entity row physically deleted
    expect(api.sheetMap.get('Entities')!.rows).toHaveLength(1);

    // F5: Intentionally unlinked text does NOT immediately refill NEEDS REVIEW
    expect(res.nextSnapshot.meta.ignored_unlinked).toContain('merchant:vintage shop');
    expect(detectReconciliationIssues(res.nextSnapshot)).toEqual([]);
    // Explicitly requesting includeIgnored still lets callers inspect historical unlinked entries
    expect(
      detectReconciliationIssues(res.nextSnapshot, 'merchant', { includeIgnored: true }),
    ).toHaveLength(1);
    // Legacy _Meta.saved_merchants stayed frozen!
    expect(res.nextSnapshot.meta.saved_merchants).toEqual(seedMeta.saved_merchants);

    // Re-creating 'Vintage Shop' later removes it from ignored_unlinked so future edits reconcile normally
    const recreated = await persistCreateEntity(ws, res.nextSnapshot, {
      entity_type: 'merchant',
      name: 'Vintage Shop',
    });
    expect(recreated.nextSnapshot.meta.ignored_unlinked).not.toContain('merchant:vintage shop');
  });
});

describe('External Google Sheet Manual-Edit Reconciliation (RC2: unlinked & mismatch)', () => {
  it('detects and resolves unlinked text (Merge into Match & Create New) and snapshot mismatch (Adopt New Text & Revert)', async () => {
    const ws = createMemoryWorkspaceDescriptor();
    const base = createSeedDemoDatabase();

    // Clean demo snapshot has ZERO reconciliation issues
    expect(detectReconciliationIssues(base)).toEqual([]);

    const nikeEntity = base.entities.find(
      (e) => e.entity_type === 'merchant' && e.normalized_name === 'nike.com',
    )!;
    const soccerEntity = base.entities.find(
      (e) => e.entity_type === 'merchant' && e.normalized_name === 'soccer.com',
    )!;
    const fedexEntity = base.entities.find(
      (e) => e.entity_type === 'carrier' && e.normalized_name === 'fedex',
    )!;

    // Simulate external manual Google Sheet edits:
    // 1. Two orders typed directly in Sheets with 'nike' and empty merchant_id (fuzzy match -> nike.com)
    // 2. One order with a brand-new unlinked merchant 'Lululemon' (no match -> Create New)
    // 3. One order with dangling/deleted payment_card_id and raw text 'Apple Card'
    // 4. One linked Nike order whose cell text was externally edited to 'Nike Official' (mismatch -> Adopt / Revert)
    // 5. One linked Soccer order whose cell text was externally edited to 'nike.com' (mismatch colliding with existing entity!)
    // 6. One shipment typed in Sheets with 'Fedexx' and empty carrier_id (typo fuzzy match -> FedEx)
    const dirtySnapshot: DatabaseSnapshot = {
      ...base,
      orders: [
        // Mismatch on linked Nike order
        {
          ...base.orders[0],
          merchant_raw: 'Nike Official',
        },
        base.orders[1],
        // Mismatch on linked Soccer order edited to existing 'nike.com'
        {
          ...base.orders[2],
          merchant_raw: 'nike.com',
        },
        base.orders[3],
        // Unlinked fuzzy match (2 rows grouped into 1 card)
        {
          ...base.orders[0],
          order_id: 'ord_ext_nike_1',
          merchant: 'nike',
          merchant_id: '',
          merchant_raw: 'nike',
        },
        {
          ...base.orders[0],
          order_id: 'ord_ext_nike_2',
          merchant: 'Nike',
          merchant_id: '',
          merchant_raw: 'Nike',
        },
        // Unlinked brand-new merchant + dangling card_id
        {
          ...base.orders[0],
          order_id: 'ord_ext_lulu',
          merchant: 'Lululemon',
          merchant_id: '',
          merchant_raw: 'Lululemon',
          card: 'Apple Card',
          payment_card_id: 'ent_crd_deleted_manually',
          card_raw: 'Apple Card',
        },
      ],
      shipments: [
        ...base.shipments,
        {
          ...base.shipments[0],
          shipment_id: 'shp_ext_fedexx',
          carrier: 'Fedexx',
          carrier_id: '',
          carrier_raw: 'Fedexx',
        },
      ],
    };

    const byType = countReconciliationIssuesByType(dirtySnapshot);
    expect(byType.merchant).toBe(4); // 2 mismatches + 2 unlinked groups ('nike' x2, 'Lululemon' x1)
    expect(byType.carrier).toBe(1); // 'Fedexx'
    expect(byType.payment_card).toBe(1); // dangling 'Apple Card'

    const merchantIssues = detectReconciliationIssues(dirtySnapshot, 'merchant');
    const unlinkedNike = merchantIssues.find(
      (i): i is UnlinkedReconciliationIssue => i.kind === 'unlinked' && i.normalizedText === 'nike',
    )!;
    expect(unlinkedNike.count).toBe(2);
    expect(unlinkedNike.suggestedMatch?.entity_id).toBe(nikeEntity.entity_id);

    const unlinkedLulu = merchantIssues.find(
      (i): i is UnlinkedReconciliationIssue =>
        i.kind === 'unlinked' && i.normalizedText === 'lululemon',
    )!;
    expect(unlinkedLulu.suggestedMatch).toBeNull();

    const carrierIssues = detectReconciliationIssues(dirtySnapshot, 'carrier');
    const unlinkedFedexx = carrierIssues[0] as UnlinkedReconciliationIssue;
    expect(unlinkedFedexx.suggestedMatch?.entity_id).toBe(fedexEntity.entity_id);

    // Action 1: Unlinked -> Merge into <Match> ('nike' x2 -> nike.com)
    const afterMerge = await persistResolveUnlinkedMerge(
      ws,
      dirtySnapshot,
      unlinkedNike,
      nikeEntity.entity_id,
    );
    expect(afterMerge.updatedOrders.map((o) => o.order_id)).toEqual([
      'ord_ext_nike_1',
      'ord_ext_nike_2',
    ]);
    expect(
      detectReconciliationIssues(afterMerge.nextSnapshot, 'merchant').some(
        (i) => i.kind === 'unlinked' && i.normalizedText === 'nike',
      ),
    ).toBe(false);

    // Action 2: Unlinked -> Create New ('Lululemon')
    const afterCreate = await persistResolveUnlinkedCreate(
      ws,
      afterMerge.nextSnapshot,
      unlinkedLulu,
    );
    expect(afterCreate.created).toBe(true);
    expect(afterCreate.entity.name).toBe('Lululemon');
    expect(
      afterCreate.nextSnapshot.orders.find((o) => o.order_id === 'ord_ext_lulu')?.merchant_id,
    ).toBe(afterCreate.entity.entity_id);

    // Action 3: Mismatch -> Revert to <EntityName> (ord_demo_nike 'Nike Official' -> 'nike.com')
    const nikeMismatch = detectReconciliationIssues(afterCreate.nextSnapshot, 'merchant').find(
      (i): i is MismatchReconciliationIssue =>
        i.kind === 'mismatch' && i.entityId === nikeEntity.entity_id,
    )!;
    const afterRevert = await persistResolveMismatchRevert(
      ws,
      afterCreate.nextSnapshot,
      nikeMismatch,
    );
    expect(
      afterRevert.nextSnapshot.orders.find((o) => o.order_id === 'ord_demo_nike')?.merchant_raw,
    ).toBe('nike.com');

    // Action 4a: Mismatch -> Adopt New Text when new text collides with ANOTHER existing entity ('nike.com' on soccer order)
    // Should re-link ONLY that mismatched order to nike.com without renaming soccer.com!
    const soccerCollisionMismatch = detectReconciliationIssues(
      afterRevert.nextSnapshot,
      'merchant',
    ).find(
      (i): i is MismatchReconciliationIssue =>
        i.kind === 'mismatch' && i.entityId === soccerEntity.entity_id,
    )!;
    const afterAdoptRelink = await persistResolveMismatchAdopt(
      ws,
      afterRevert.nextSnapshot,
      soccerCollisionMismatch,
    );
    expect(afterAdoptRelink.mode).toBe('relinked_existing');
    expect(afterAdoptRelink.entity.entity_id).toBe(nikeEntity.entity_id);
    // Original soccer.com entity and its other order (ord_demo_soccer_return) remain untouched!
    expect(
      afterAdoptRelink.nextSnapshot.entities.find((e) => e.entity_id === soccerEntity.entity_id)
        ?.name,
    ).toBe('soccer.com');
    expect(
      afterAdoptRelink.nextSnapshot.orders.find((o) => o.order_id === 'ord_demo_soccer_return')
        ?.merchant_id,
    ).toBe(soccerEntity.entity_id);
    // Mismatched order was re-linked to nike.com
    expect(
      afterAdoptRelink.nextSnapshot.orders.find((o) => o.order_id === 'ord_demo_soccer_sokito')
        ?.merchant_id,
    ).toBe(nikeEntity.entity_id);

    // Merchant reconciliation queue is now 0!
    expect(detectReconciliationIssues(afterAdoptRelink.nextSnapshot, 'merchant')).toEqual([]);

    // Action 4b: Mismatch -> Adopt New Text when new text is unique -> renames canonical entity & syncs all rows!
    const snapForRenameAdopt: DatabaseSnapshot = {
      ...afterAdoptRelink.nextSnapshot,
      orders: afterAdoptRelink.nextSnapshot.orders.map((o) =>
        o.order_id === 'ord_demo_nike' ? { ...o, merchant_raw: 'Nike Direct' } : o,
      ),
    };
    const uniqueMismatch = detectReconciliationIssues(snapForRenameAdopt, 'merchant')[0] as MismatchReconciliationIssue;
    const afterAdoptRename = await persistResolveMismatchAdopt(
      ws,
      snapForRenameAdopt,
      uniqueMismatch,
    );
    expect(afterAdoptRename.mode).toBe('renamed_entity');
    expect(afterAdoptRename.entity.name).toBe('Nike Direct');
    expect(detectReconciliationIssues(afterAdoptRename.nextSnapshot, 'merchant')).toEqual([]);
    // All orders linked to nikeEntity were updated to 'Nike Direct'
    const allNikeOrders = afterAdoptRename.nextSnapshot.orders.filter(
      (o) => o.merchant_id === nikeEntity.entity_id,
    );
    expect(allNikeOrders.length).toBeGreaterThanOrEqual(4);
    expect(allNikeOrders.every((o) => o.merchant === 'Nike Direct' && o.merchant_raw === 'Nike Direct')).toBe(true);
  });

  it('restores an archived entity instead of creating a duplicate on Unlinked -> Create New', async () => {
    const ws = createMemoryWorkspaceDescriptor();
    const base = createSeedDemoDatabase();
    const mlEntity = base.entities.find(
      (e) => e.entity_type === 'merchant' && e.normalized_name === 'marine layer',
    )!;
    const archived = await persistArchiveEntity(ws, base, mlEntity.entity_id);

    const withUnlinked: DatabaseSnapshot = {
      ...archived.nextSnapshot,
      orders: [
        ...archived.nextSnapshot.orders,
        {
          ...archived.nextSnapshot.orders[0],
          order_id: 'ord_unlinked_ml',
          merchant: 'Marine Layer',
          merchant_id: '',
          merchant_raw: 'Marine Layer',
        },
      ],
    };

    const issues = detectReconciliationIssues(withUnlinked, 'merchant');
    expect(issues).toHaveLength(1);
    const issue = issues[0] as UnlinkedReconciliationIssue;
    expect(issue.suggestedMatch?.entity_id).toBe(mlEntity.entity_id);

    const resolved = await persistResolveUnlinkedCreate(ws, withUnlinked, issue);
    expect(resolved.created).toBe(false);
    expect(resolved.entity.entity_id).toBe(mlEntity.entity_id);
    expect(resolved.entity.status).toBe('active');
    expect(resolved.nextSnapshot.entities.filter((e) => e.normalized_name === 'marine layer')).toHaveLength(1);
    expect(detectReconciliationIssues(resolved.nextSnapshot, 'merchant')).toEqual([]);
  });

  it('F1: applying the exact same stale dedupe plan twice deletes nothing on the second pass even when unrelated rows shifted up', async () => {
    const detNike = createDeterministicEntityId('merchant', 'nike.com');
    const detAdidas = createDeterministicEntityId('merchant', 'adidas.com');
    const detUniqlo = createDeterministicEntityId('merchant', 'uniqlo.com');
    const detZara = createDeterministicEntityId('merchant', 'zara.com');

    const initialEntitiesRows = [
      [...SHEET_HEADERS.Entities],
      // Row 2: canonical Nike
      [detNike, 'merchant', 'nike.com', 'nike.com', 'active', '', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'],
      // Row 3: duplicate Nike (same ID)
      [detNike, 'merchant', 'nike.com', 'nike.com', 'active', '', '2026-01-01T00:00:01Z', '2026-01-01T00:00:01Z'],
      // Row 4: duplicate Nike (different ID, same normalized_name)
      ['ent_mer_dup_nike', 'merchant', 'NIKE.COM', 'nike.com', 'active', '', '2026-01-01T00:00:02Z', '2026-01-01T00:00:02Z'],
      // Rows 5, 6, 7: unrelated entities that will shift up into rows 3, 4, 5 after Client A deletes rows 4 & 3!
      [detAdidas, 'merchant', 'adidas.com', 'adidas.com', 'active', '', '2026-01-02T00:00:00Z', '2026-01-02T00:00:00Z'],
      [detUniqlo, 'merchant', 'uniqlo.com', 'uniqlo.com', 'active', '', '2026-01-03T00:00:00Z', '2026-01-03T00:00:00Z'],
      [detZara, 'merchant', 'zara.com', 'zara.com', 'active', '', '2026-01-04T00:00:00Z', '2026-01-04T00:00:00Z'],
    ];

    const api = createMockGoogleApi({
      canEdit: true,
      sheets: [{ title: 'Entities', rows: initialEntitiesRows }],
    });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = api.mockFetch as unknown as typeof fetch;

    try {
      // Both Client A and Client B compute the exact same plan from the initial pre-delete read
      const stalePlan = planEntityRowDeduplication(initialEntitiesRows);
      expect(stalePlan.duplicateRowNumbers).toEqual([4, 3]);

      // Client A runs first -> deletes rows 4 & 3; Adidas/Uniqlo/Zara shift up to rows 3, 4, 5
      const firstPass = await deleteVerifiedDuplicateEntityRows(
        api.spreadsheetId,
        stalePlan.plannedDeletes,
      );
      expect(firstPass.deletedRowNumbers).toEqual([4, 3]);
      expect(api.sheetMap.get('Entities')!.rows.slice(1).map((r) => r[0])).toEqual([
        detNike,
        detAdidas,
        detUniqlo,
        detZara,
      ]);

      const callsBeforeSecondPass = api.calls.length;

      // Client B runs the EXACT same stale plan -> must re-read live rows, detect shift, delete NOTHING!
      const secondPass = await deleteVerifiedDuplicateEntityRows(
        api.spreadsheetId,
        stalePlan.plannedDeletes,
      );
      expect(secondPass.deletedRowNumbers).toEqual([]);

      const secondPassWrites = api.calls
        .slice(callsBeforeSecondPass)
        .filter((c) => c.method !== 'GET');
      expect(secondPassWrites).toHaveLength(0);

      // All 4 distinct entities remain completely intact!
      expect(api.sheetMap.get('Entities')!.rows.slice(1).map((r) => r[0])).toEqual([
        detNike,
        detAdidas,
        detUniqlo,
        detZara,
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('F2: openGoogleWorkspace aborts ALL migration/dedupe/backfill writes when Entities exists on a v1.4 sheet with corrupt Orders headers, and strictColumns rejects missing FK columns', async () => {
    const sheets = makeLegacyV14Sheets(false);
    // Corrupt Orders header prefix while Entities tab ALREADY exists (the exact F2 race/case)
    sheets[1].rows[0] = ['merchant', 'order_id', ...CORE_HEADER_PREFIXES.Orders.slice(2), 'title'];
    sheets[1].rows[1] = [sheets[1].rows[1][1], sheets[1].rows[1][0], ...sheets[1].rows[1].slice(2)];
    sheets.push({
      title: 'Entities',
      rows: [[...SHEET_HEADERS.Entities]],
    });

    const api = createMockGoogleApi({ canEdit: true, sheets });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = api.mockFetch as unknown as typeof fetch;

    try {
      const { snapshot } = await openGoogleWorkspace(api.spreadsheetId);

      // Strictly ZERO non-GET calls (no append, no backfill, no _Meta patch, no deleteDimension)
      const writeCalls = api.calls.filter((c) => c.method !== 'GET');
      expect(writeCalls).toHaveLength(0);

      // Validation failure is exposed on snapshot and locks entity initialization
      expect(snapshot.schemaMigrationStatus?.status).toBe('header_validation_failed');
      expect(snapshot.schemaMigrationStatus?.mismatches?.[0].tab).toBe('Orders');
      expect(snapshot.hasEntitiesTab).toBe(false);
      expect(isEntitiesInitialized(snapshot)).toBe(false);

      // strictColumns rejects updates referencing missing FK columns instead of silently dropping them
      await expect(
        updateCellsByIdRaw(
          api.spreadsheetId,
          [{ tab: 'Orders', id: 'ord_1', cells: { merchant_id: 'ent_mer_x' } }],
          { strictColumns: true },
        ),
      ).rejects.toThrow(/SCHEMA_COLUMN_MISSING/);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('F3: openGoogleWorkspace falls back gracefully to a readable read-only snapshot when migration writes fail (protected range / quota)', async () => {
    const api = createMockGoogleApi({
      canEdit: true,
      sheets: makeLegacyV14Sheets(false),
      failOnAllWrites: true,
    });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = api.mockFetch as unknown as typeof fetch;

    try {
      const { workspace, snapshot } = await openGoogleWorkspace(api.spreadsheetId);

      // Editor is NOT locked out: orders are readable in safe read-only fallback mode
      expect(workspace.canEdit).toBe(false);
      expect(snapshot.hasEntitiesTab).toBe(false);
      expect(snapshot.schemaMigrationStatus?.status).toBe('migration_failed');
      expect(snapshot.schemaMigrationStatus?.reason).toContain('Protected range');
      expect(snapshot.orders).toHaveLength(1);
      expect(snapshot.orders[0].merchant).toBe('nike.com');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('F4: *WithEntities shipment/return persistence returns createdEntities with bound carrier_id and zero RC2 noise, while legacy wrapper never drops entities', async () => {
    const seed = createSeedDemoDatabase();
    const api = createMockGoogleApi({
      canEdit: true,
      sheets: [
        { title: '_Meta', rows: serializeMetaToRows(seed.meta) },
        {
          title: 'Shipments',
          rows: [
            [...SHEET_HEADERS.Shipments],
            [
              seed.shipments[0].shipment_id,
              seed.shipments[0].order_id,
              seed.shipments[0].label,
              seed.shipments[0].carrier,
              seed.shipments[0].tracking_number,
              seed.shipments[0].tracking_url,
              seed.shipments[0].status,
              seed.shipments[0].ship_date,
              seed.shipments[0].deliver_date,
              seed.shipments[0].notes,
              seed.shipments[0].updated_at,
              seed.shipments[0].carrier_id ?? '',
            ],
          ],
        },
        {
          title: 'Returns',
          rows: [
            [...SHEET_HEADERS.Returns],
            [
              seed.returns[0].return_id,
              seed.returns[0].order_id,
              seed.returns[0].return_method,
              seed.returns[0].rma_number,
              seed.returns[0].carrier,
              seed.returns[0].tracking_number,
              seed.returns[0].tracking_url,
              seed.returns[0].status,
              seed.returns[0].requested_date,
              seed.returns[0].packed_date,
              seed.returns[0].ship_date,
              seed.returns[0].deliver_date,
              seed.returns[0].completed_date,
              seed.returns[0].refunded_date,
              seed.returns[0].refund_amount ?? '',
              seed.returns[0].notes,
              seed.returns[0].updated_at,
              seed.returns[0].carrier_id ?? '',
            ],
          ],
        },
        { title: 'Entities', rows: [[...SHEET_HEADERS.Entities]] },
      ],
    });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = api.mockFetch as unknown as typeof fetch;

    try {
      const ws = makeGoogleWorkspace(api.spreadsheetId, true);

      // 1. Shipment status transition creating a brand-new carrier entity returns it
      const shpRes = await persistShipmentStatusChangeWithEntities(
        ws,
        seed,
        seed.shipments[0],
        'shipped',
        { carrier: 'OnTrac', date: '2026-12-05' },
      );
      expect(shpRes.createdEntities).toHaveLength(1);
      expect(shpRes.createdEntities[0].name).toBe('OnTrac');
      expect(shpRes.shipment.carrier_id).toBe(shpRes.createdEntities[0].entity_id);

      const snapAfterShp: DatabaseSnapshot = {
        ...seed,
        shipments: seed.shipments.map((s) =>
          s.shipment_id === shpRes.shipment.shipment_id ? shpRes.shipment : s,
        ),
        entities: [...seed.entities, ...shpRes.createdEntities],
      };
      expect(detectReconciliationIssues(snapAfterShp)).toEqual([]);

      // 2. Return status transition creating a brand-new carrier entity returns it
      const retStatusRes = await persistReturnStatusChangeWithEntities(
        ws,
        snapAfterShp,
        snapAfterShp.returns[0],
        'shipped',
        { carrier: 'LaserShip', date: '2026-12-06' },
      );
      expect(retStatusRes.createdEntities).toHaveLength(1);
      expect(retStatusRes.createdEntities[0].name).toBe('LaserShip');
      expect(retStatusRes.ret.carrier_id).toBe(retStatusRes.createdEntities[0].entity_id);

      const snapAfterRetStatus: DatabaseSnapshot = {
        ...snapAfterShp,
        returns: [retStatusRes.ret],
        entities: [...snapAfterShp.entities, ...retStatusRes.createdEntities],
      };

      // 3. Return edit creating a brand-new carrier entity returns it
      const retEditRes = await persistUpdateReturnWithEntities(
        ws,
        snapAfterRetStatus,
        snapAfterRetStatus.returns[0],
        { carrier: 'Purolator' },
      );
      expect(retEditRes.createdEntities).toHaveLength(1);
      expect(retEditRes.createdEntities[0].name).toBe('Purolator');
      expect(retEditRes.ret.carrier_id).toBe(retEditRes.createdEntities[0].entity_id);

      const snapAfterRetEdit: DatabaseSnapshot = {
        ...snapAfterRetStatus,
        returns: [retEditRes.ret],
        entities: [...snapAfterRetStatus.entities, ...retEditRes.createdEntities],
      };
      expect(detectReconciliationIssues(snapAfterRetEdit)).toEqual([]);

      // 4. Backward-compatible persistUpdateReturn without snapshot NEVER silently appends to Entities
      const entitiesRowCountBefore = api.sheetMap.get('Entities')!.rows.length;
      const legacyUpdated = await persistUpdateReturn(ws, retEditRes.ret, { notes: 'checked' });
      expect(legacyUpdated.carrier_id).toBe(retEditRes.ret.carrier_id);
      expect(api.sheetMap.get('Entities')!.rows.length).toBe(entitiesRowCountBefore);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('F5: persistDismissUnlinkedIssue silences external unlinked rows in NEEDS REVIEW without adding to Entities', async () => {
    const ws = createMemoryWorkspaceDescriptor();
    const base = createSeedDemoDatabase();
    const dirty: DatabaseSnapshot = {
      ...base,
      orders: [
        ...base.orders,
        {
          ...base.orders[0],
          order_id: 'ord_one_off_shop',
          merchant: 'Local Flea Market',
          merchant_id: '',
          merchant_raw: 'Local Flea Market',
        },
      ],
    };

    const issues = detectReconciliationIssues(dirty, 'merchant');
    expect(issues).toHaveLength(1);
    const dismissed = await persistDismissUnlinkedIssue(
      ws,
      dirty,
      issues[0] as UnlinkedReconciliationIssue,
    );

    expect(dismissed.nextSnapshot.entities).toHaveLength(base.entities.length);
    expect(dismissed.nextSnapshot.meta.ignored_unlinked).toContain('merchant:local flea market');
    expect(detectReconciliationIssues(dismissed.nextSnapshot, 'merchant')).toEqual([]);
  });

  it('F6: persistResolveMismatchAdopt preserves OTHER unresolved mismatch groups on the same entity without overwriting their sheet cells', async () => {
    const amznId = createDeterministicEntityId('merchant', 'Amazon');
    const api = createMockGoogleApi({
      canEdit: true,
      sheets: [
        {
          title: 'Orders',
          rows: [
            [...SHEET_HEADERS.Orders],
            // Row 2: unchanged canonical 'Amazon' -> should sync to 'AMZN'
            ['ord_a1', 'Amazon', '1', '2026-12-01', 20, '', '', '', '', '', '', '', '2026-12-01', '2026-12-01', '', amznId, ''],
            // Row 3: Mismatch Group A ('AMZN') -> adopted
            ['ord_a2', 'AMZN', '2', '2026-12-02', 30, '', '', '', '', '', '', '', '2026-12-02', '2026-12-02', '', amznId, ''],
            // Row 4: Mismatch Group B ('Amazon.com') -> MUST NOT be overwritten when adopting 'AMZN'!
            ['ord_a3', 'Amazon.com', '3', '2026-12-03', 40, '', '', '', '', '', '', '', '2026-12-03', '2026-12-03', '', amznId, ''],
          ],
        },
        {
          title: 'Entities',
          rows: [
            [...SHEET_HEADERS.Entities],
            [amznId, 'merchant', 'Amazon', 'amazon', 'active', '', '2026-12-01', '2026-12-01'],
          ],
        },
      ],
    });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = api.mockFetch as unknown as typeof fetch;

    try {
      const { snapshot } = parseFullDatabaseRanges({
        Orders: api.sheetMap.get('Orders')!.rows,
        Entities: api.sheetMap.get('Entities')!.rows,
      });

      const issues = detectReconciliationIssues(snapshot, 'merchant');
      expect(issues).toHaveLength(2);
      const amznIssue = issues.find(
        (i): i is MismatchReconciliationIssue => i.kind === 'mismatch' && i.rawText === 'AMZN',
      )!;

      const adopted = await persistResolveMismatchAdopt(
        makeGoogleWorkspace(api.spreadsheetId, true),
        snapshot,
        amznIssue,
      );
      expect(adopted.mode).toBe('renamed_entity');
      expect(adopted.entity.name).toBe('AMZN');

      // Sheet rows: ord_a1 & ord_a2 are 'AMZN', while ord_a3's 'Amazon.com' was NOT overwritten!
      const ordersSheet = api.sheetMap.get('Orders')!.rows;
      expect(ordersSheet[1][1]).toBe('AMZN');
      expect(ordersSheet[2][1]).toBe('AMZN');
      expect(ordersSheet[3][1]).toBe('Amazon.com');

      // Mismatch Group B ('Amazon.com' vs new canonical 'AMZN') remains in NEEDS REVIEW for explicit review
      const remainingIssues = detectReconciliationIssues(adopted.nextSnapshot, 'merchant');
      expect(remainingIssues).toHaveLength(1);
      expect(remainingIssues[0]).toMatchObject({
        kind: 'mismatch',
        entityId: amznId,
        entityName: 'AMZN',
        rawText: 'Amazon.com',
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('F7: legacy (!entitiesReady) writes patch _Meta keys in place via patchMetaKeysRaw without clobbering reordered or extra _Meta keys', async () => {
    const customMetaRows = [
      ['key', 'value'],
      ['custom_top_key', 'preserve_top'],
      ['saved_merchants', JSON.stringify(['Target'])],
      ['schema_version', '1.4'],
      ['saved_cards', JSON.stringify(['Amex'])],
      ['root_folder_id', 'root_custom'],
      ['extra_bottom_key', 'preserve_bottom'],
    ];

    const api = createMockGoogleApi({
      canEdit: true,
      sheets: [
        { title: '_Meta', rows: customMetaRows },
        { title: 'Orders', rows: [[...CORE_HEADER_PREFIXES.Orders, 'title']] },
        { title: 'Items', rows: [[...CORE_HEADER_PREFIXES.Items]] },
      ],
    });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = api.mockFetch as unknown as typeof fetch;

    try {
      const { snapshot } = parseFullDatabaseRanges({
        _Meta: api.sheetMap.get('_Meta')!.rows,
        Orders: api.sheetMap.get('Orders')!.rows,
        Items: api.sheetMap.get('Items')!.rows,
      });
      expect(snapshot.hasEntitiesTab).toBe(false);

      const ws = makeGoogleWorkspace(api.spreadsheetId, true);
      await persistNewOrder(ws, snapshot, {
        merchant: 'Costco',
        order_number: 'C-1',
        order_date: '2026-12-01',
        total_amount: 55,
        card: 'Visa',
        items: [{ name: 'Item', quantity: 1 }],
      });

      const metaRows = api.sheetMap.get('_Meta')!.rows;
      // Custom key order and extra keys completely preserved!
      expect(metaRows[1]).toEqual(['custom_top_key', 'preserve_top']);
      expect(metaRows[2][0]).toBe('saved_merchants');
      expect(JSON.parse(String(metaRows[2][1]))).toEqual(['Target', 'Costco']);
      expect(metaRows[4][0]).toBe('saved_cards');
      expect(JSON.parse(String(metaRows[4][1]))).toEqual(['Amex', 'Visa']);
      expect(metaRows[6]).toEqual(['extra_bottom_key', 'preserve_bottom']);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('F8: deleteRowsById deletes ALL physical rows sharing a duplicate entity_id so merged/unlinked entities cannot resurrect', async () => {
    const dupId = createDeterministicEntityId('merchant', 'OldShop');
    const keepId = createDeterministicEntityId('merchant', 'KeepShop');
    const api = createMockGoogleApi({
      canEdit: true,
      sheets: [
        {
          title: 'Entities',
          rows: [
            [...SHEET_HEADERS.Entities],
            // Row 2: first physical row of dupId
            [dupId, 'merchant', 'OldShop', 'oldshop', 'active', '', '2026-01-01', '2026-01-01'],
            // Row 3: unrelated KeepShop
            [keepId, 'merchant', 'KeepShop', 'keepshop', 'active', '', '2026-01-01', '2026-01-01'],
            // Row 4: second physical duplicate row of dupId
            [dupId, 'merchant', 'OldShop', 'oldshop', 'active', '', '2026-01-02', '2026-01-02'],
          ],
        },
      ],
    });
    const originalFetch = globalThis.fetch;
    globalThis.fetch = api.mockFetch as unknown as typeof fetch;

    try {
      await deleteRowsById(api.spreadsheetId, 'Entities', [dupId]);

      // BOTH physical rows (row 4 and row 2) were deleted; only header + KeepShop remain!
      const remaining = api.sheetMap.get('Entities')!.rows;
      expect(remaining).toHaveLength(2);
      expect(remaining[1][0]).toBe(keepId);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
