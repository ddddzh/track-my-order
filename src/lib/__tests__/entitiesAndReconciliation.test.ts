import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSnapshot, WorkspaceDescriptor } from '../../types/domain';
import {
  CORE_HEADER_PREFIXES,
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
  ensureTrailingSchemaColumns,
  fetchCoreTabHeaders,
  fetchFullDatabase,
  updateCellsByIdRaw,
} from '../google/sheetsClient';
import {
  createMemoryWorkspaceDescriptor,
  deduplicatePhysicalEntityIdRowsInSheet,
  openGoogleWorkspace,
  persistArchiveEntity,
  persistCreateEntity,
  persistCreateShipmentWithBinding,
  persistDeleteEntity,
  persistMergeEntities,
  persistNewOrder,
  persistRestoreEntity,
  persistReturnStatusChangeWithEntities,
  persistShipmentStatusChangeWithEntities,
  persistUpdateEntity,
  persistUpdateReturn,
  persistUpdateReturnWithEntities,
} from '../../services/workspaceService';
import { createSeedDemoDatabase } from '../demoData';
import { cloneSnapshot, createEmptySyncMeta } from '../snapshotCache';
import { useAppStore } from '../../store/useAppStore';

vi.mock('../google/auth', async () => {
  const actual = await vi.importActual<typeof import('../google/auth')>('../google/auth');
  return {
    ...actual,
    getValidAccessToken: vi.fn(async () => 'mock-access-token'),
    getCachedSession: vi.fn(() => ({
      accessToken: 'mock-access-token',
      expiresAt: Date.now() + 3600_000,
    })),
    invalidateCachedToken: vi.fn(),
  };
});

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

interface MockSheetsBatchRequest {
  addSheet?: {
    properties?: {
      title?: string;
      gridProperties?: { columnCount?: number; frozenRowCount?: number };
    };
  };
  updateSheetProperties?: {
    properties?: {
      sheetId?: number;
      title?: string;
      gridProperties?: { columnCount?: number; frozenRowCount?: number };
    };
  };
  deleteDimension?: {
    range?: {
      sheetId?: number;
      startIndex?: number;
      endIndex?: number;
    };
  };
  repeatCell?: {
    range?: {
      sheetId?: number;
      startRowIndex?: number;
      startColumnIndex?: number;
    };
    cell?: {
      userEnteredFormat?: {
        numberFormat?: { type?: string };
        backgroundColor?: unknown;
        textFormat?: unknown;
      };
    };
  };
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
    const maxCols = Math.max(s.columnCount ?? 0, ...s.rows.map((r) => r.length), 4);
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

    if (url.startsWith('https://www.googleapis.com/drive/v3/files/')) {
      return jsonResponse({
        id: spreadsheetId,
        name: 'My Orders (DB)',
        mimeType: 'application/vnd.google-apps.spreadsheet',
        parents: ['fld_root_1'],
        capabilities: { canEdit: options.canEdit },
      });
    }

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

    if (url.includes(':batchUpdate')) {
      const body = parsedBody as { requests: MockSheetsBatchRequest[] };
      for (const req of body.requests ?? []) {
        if (req.addSheet?.properties) {
          const title = req.addSheet.properties.title ?? '';
          if (sheetMap.has(title)) {
            return jsonResponse(
              { error: { message: `A sheet with the name "${title}" already exists.` } },
              400,
            );
          }
          sheetMap.set(title, {
            sheetId: nextSheetId++,
            title,
            columnCount: req.addSheet.properties.gridProperties?.columnCount ?? 14,
            rows: [],
          });
        } else if (req.updateSheetProperties?.properties) {
          const sid = req.updateSheetProperties.properties.sheetId;
          const nextTitle = req.updateSheetProperties.properties.title;
          const nextCols = req.updateSheetProperties.properties.gridProperties?.columnCount;
          for (const [oldTitle, s] of Array.from(sheetMap.entries())) {
            if (s.sheetId === sid) {
              if (typeof nextCols === 'number') s.columnCount = nextCols;
              if (typeof nextTitle === 'string' && nextTitle !== oldTitle) {
                sheetMap.delete(oldTitle);
                s.title = nextTitle;
                sheetMap.set(nextTitle, s);
              }
            }
          }
        } else if (req.deleteDimension?.range) {
          const { sheetId, startIndex = 0, endIndex = 0 } = req.deleteDimension.range;
          for (const s of sheetMap.values()) {
            if (s.sheetId === sheetId) {
              s.rows.splice(startIndex, endIndex - startIndex);
            }
          }
        }
      }
      return jsonResponse({ spreadsheetId });
    }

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

function makeLegacySixTabSheets() {
  return [
    {
      title: '_Meta',
      rows: [
        ['key', 'value'],
        ['schema_version', '1.4'],
        ['root_folder_id', 'fld_root_legacy'],
        ['saved_merchants', JSON.stringify(['nike.com'])],
        ['saved_cards', JSON.stringify(['Amex Platinum 1003'])],
      ],
    },
    {
      title: 'Orders',
      rows: [
        [...CORE_HEADER_PREFIXES.Orders, 'title'],
        [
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
        ],
      ],
    },
    { title: 'Items', rows: [[...CORE_HEADER_PREFIXES.Items]] },
    { title: 'Shipments', rows: [[...CORE_HEADER_PREFIXES.Shipments]] },
    { title: 'Returns', rows: [[...CORE_HEADER_PREFIXES.Returns]] },
    { title: 'Attachments', rows: [[...CORE_HEADER_PREFIXES.Attachments]] },
  ];
}

function makeV15SevenTabSheets(options?: { unlinkedCard?: boolean }) {
  return [
    {
      title: '_Meta',
      rows: [
        ['key', 'value'],
        ['schema_version', '1.5'],
        ['root_folder_id', 'fld_root_v15'],
        ['attachments_folder_id', 'fld_att_v15'],
        ['images_folder_id', 'fld_img_v15'],
        ['saved_cards', JSON.stringify(['Amex Platinum 1003'])],
        ['saved_merchants', JSON.stringify(['nike.com'])],
        ['ignored_unlinked', JSON.stringify(['merchant:old'])],
        ['created_at', '2026-01-01T00:00:00.000Z'],
        ['updated_at', '2026-11-10T00:00:00.000Z'],
      ],
    },
    {
      title: 'Orders',
      rows: [
        [...SHEET_HEADERS.Orders],
        [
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
          'ent_mer_nike',
          options?.unlinkedCard ? '' : 'ent_crd_amex',
        ],
      ],
    },
    { title: 'Items', rows: [[...SHEET_HEADERS.Items]] },
    { title: 'Shipments', rows: [[...SHEET_HEADERS.Shipments]] },
    { title: 'Returns', rows: [[...SHEET_HEADERS.Returns]] },
    { title: 'Attachments', rows: [[...SHEET_HEADERS.Attachments]] },
    {
      title: 'Entities',
      // 8-column v1.5 Entities tab (missing trailing I:N structured columns)
      rows: [
        SHEET_HEADERS.Entities.slice(0, 8),
        ['ent_mer_nike', 'merchant', 'nike.com', 'nike.com', 'active', '', '2026-11-01', '2026-11-01'],
        ['ent_crd_amex', 'payment_card', 'Amex Platinum 1003', 'amex platinum 1003', 'active', '', '2026-11-01', '2026-11-01'],
      ],
    },
  ];
}

describe('Schema v2.0 Google Sheets initialization, open safety, custom columns & deduplication', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('initializes a fresh blank spreadsheet with all 7 core tabs (14-col Entities + Plain Text card_last_digits + clean 6-key _Meta)', async () => {
    const api = createMockGoogleApi({
      canEdit: true,
      sheets: [{ title: 'Sheet1', rows: [] }],
    });
    globalThis.fetch = api.mockFetch as unknown as typeof fetch;

    const { workspace, snapshot } = await openGoogleWorkspace(api.spreadsheetId);

    expect(workspace.canEdit).toBe(true);
    expect(snapshot.meta.schema_version).toBe(SCHEMA_VERSION);
    expect(api.sheetMap.has('Entities')).toBe(true);
    expect(api.sheetMap.get('Entities')!.rows[0]).toEqual([...SHEET_HEADERS.Entities]);
    expect(api.sheetMap.get('Entities')!.rows[0]).toHaveLength(14);

    // _Meta contains strictly the 6 clean metadata keys (no saved_* or ignored_unlinked arrays)
    const metaKeys = api.sheetMap
      .get('_Meta')!
      .rows.slice(1)
      .map((r) => String(r[0]));
    expect(metaKeys).toEqual([
      'schema_version',
      'root_folder_id',
      'attachments_folder_id',
      'images_folder_id',
      'created_at',
      'updated_at',
    ]);

    // Entities Plain Text ('@') formatting applied across full columns (startRowIndex: 0)
    // with strictly zero visual styling (backgroundColor/textFormat) or frozenRowCount overrides
    const entitiesSheetId = api.sheetMap.get('Entities')!.sheetId;
    const allBatchRequests = api.calls
      .filter((c) => c.method === 'POST' && c.url.includes(':batchUpdate') && !c.url.includes('/values:'))
      .flatMap((c) => (c.body as { requests?: MockSheetsBatchRequest[] })?.requests ?? []);
    const textFormatCols = allBatchRequests
      .filter(
        (req) =>
          req.repeatCell?.range?.sheetId === entitiesSheetId &&
          req.repeatCell?.range?.startRowIndex === 0 &&
          req.repeatCell?.cell?.userEnteredFormat?.numberFormat?.type === 'TEXT',
      )
      .map((req) => req.repeatCell?.range?.startColumnIndex);
    expect(textFormatCols).toEqual([0, 12]);
    expect(
      allBatchRequests.some(
        (req) =>
          req.repeatCell?.cell?.userEnteredFormat?.backgroundColor !== undefined ||
          req.repeatCell?.cell?.userEnteredFormat?.textFormat !== undefined ||
          req.addSheet?.properties?.gridProperties?.frozenRowCount !== undefined ||
          req.updateSheetProperties?.properties?.gridProperties?.frozenRowCount !== undefined,
      ),
    ).toBe(false);
  });

  it('B2: opens legacy 6-tab spreadsheets (missing Entities tab) in safe read-only mode with ZERO writes and no HTTP 400', async () => {
    const api = createMockGoogleApi({
      canEdit: true,
      sheets: makeLegacySixTabSheets(),
    });
    globalThis.fetch = api.mockFetch as unknown as typeof fetch;

    const { workspace, snapshot } = await openGoogleWorkspace(api.spreadsheetId);

    expect(workspace.canEdit).toBe(false);
    expect(snapshot.schemaMigrationStatus?.status).toBe('read_only_legacy');
    expect(snapshot.orders).toHaveLength(1);
    expect(snapshot.orders[0].merchant).toBe('nike.com');
    expect(snapshot.meta.root_folder_id).toBe('fld_root_legacy');

    // Strictly ZERO write calls (never calls initializeDatabaseSpreadsheet or overwrites _Meta!)
    const writeCalls = api.calls.filter((c) => c.method !== 'GET');
    expect(writeCalls).toHaveLength(0);
    expect(api.sheetMap.has('Entities')).toBe(false);

    // Never requested non-existent Entities range in values:batchGet
    const batchGetUrls = api.calls
      .filter((c) => c.url.includes('/values:batchGet'))
      .map((c) => c.url);
    expect(batchGetUrls.every((u) => !u.includes('Entities'))).toBe(true);
  });

  it('upgrades a clean v1.5 7-tab spreadsheet to Schema 2.0: appends Entities I:N headers, formats card_last_digits as TEXT, bumps _Meta, and deletes legacy saved_* rows', async () => {
    const api = createMockGoogleApi({
      canEdit: true,
      sheets: makeV15SevenTabSheets({ unlinkedCard: false }),
    });
    globalThis.fetch = api.mockFetch as unknown as typeof fetch;

    const { workspace, snapshot } = await openGoogleWorkspace(api.spreadsheetId);

    expect(workspace.canEdit).toBe(true);
    expect(snapshot.schemaMigrationStatus?.status).toBe('ok');
    expect(snapshot.meta.schema_version).toBe('2.0');

    // Entities header expanded from 8 cols to 14 cols with zero visual formatting requests
    expect(api.sheetMap.get('Entities')!.rows[0]).toEqual([...SHEET_HEADERS.Entities]);
    const migrationRequests = api.calls
      .filter((c) => c.method === 'POST' && c.url.includes(':batchUpdate') && !c.url.includes('/values:'))
      .flatMap((c) => (c.body as { requests?: MockSheetsBatchRequest[] })?.requests ?? []);
    expect(
      migrationRequests.some(
        (req) =>
          req.repeatCell?.cell?.userEnteredFormat?.backgroundColor !== undefined ||
          req.repeatCell?.cell?.userEnteredFormat?.textFormat !== undefined ||
          req.updateSheetProperties?.properties?.gridProperties?.frozenRowCount !== undefined,
      ),
    ).toBe(false);

    // Legacy array rows physically deleted from _Meta while preserving folder IDs
    const metaKv = new Map(
      api.sheetMap
        .get('_Meta')!
        .rows.slice(1)
        .map((r) => [String(r[0]), String(r[1])]),
    );
    expect(metaKv.get('schema_version')).toBe('2.0');
    expect(metaKv.get('root_folder_id')).toBe('fld_root_v15');
    expect(metaKv.has('saved_cards')).toBe(false);
    expect(metaKv.has('saved_merchants')).toBe(false);
    expect(metaKv.has('ignored_unlinked')).toBe(false);
  });

  it('fails closed to read-only (migration_failed) without deleting _Meta keys if a pre-2.0 spreadsheet still has unlinked non-blank merchant/card/carrier rows', async () => {
    const api = createMockGoogleApi({
      canEdit: true,
      sheets: makeV15SevenTabSheets({ unlinkedCard: true }),
    });
    globalThis.fetch = api.mockFetch as unknown as typeof fetch;

    const { workspace, snapshot } = await openGoogleWorkspace(api.spreadsheetId);

    expect(workspace.canEdit).toBe(false);
    expect(snapshot.schemaMigrationStatus?.status).toBe('migration_failed');
    expect(snapshot.schemaMigrationStatus?.reason).toMatch(/unlinked legacy/i);

    // _Meta schema_version and legacy keys remain untouched so no data is destroyed
    const metaKv = new Map(
      api.sheetMap
        .get('_Meta')!
        .rows.slice(1)
        .map((r) => [String(r[0]), String(r[1])]),
    );
    expect(metaKv.get('schema_version')).toBe('1.5');
    expect(metaKv.has('saved_cards')).toBe(true);
  });

  it('aborts all schema writes and opens read-only when any of the 7 core tab header prefixes fails validation', async () => {
    const sheets = makeV15SevenTabSheets();
    // Corrupt Orders header prefix (swap cols A & B)
    sheets[1].rows[0] = ['merchant', 'order_id', ...SHEET_HEADERS.Orders.slice(2)];

    const api = createMockGoogleApi({ canEdit: true, sheets });
    globalThis.fetch = api.mockFetch as unknown as typeof fetch;

    const { workspace, snapshot } = await openGoogleWorkspace(api.spreadsheetId);

    expect(workspace.canEdit).toBe(false);
    expect(snapshot.schemaMigrationStatus?.status).toBe('header_validation_failed');
    expect(snapshot.schemaMigrationStatus?.mismatches?.[0].tab).toBe('Orders');
    expect(api.calls.filter((c) => c.method !== 'GET')).toHaveLength(0);

    // Direct ensureTrailingSchemaColumns check also reports mismatch with 0 writes
    const coreHeaders = await fetchCoreTabHeaders(api.spreadsheetId);
    const structure = {
      spreadsheetId: api.spreadsheetId,
      sheets: Array.from(api.sheetMap.values()).map((s) => ({
        properties: {
          sheetId: s.sheetId,
          title: s.title,
          gridProperties: { columnCount: s.columnCount },
        },
      })),
    };
    const colRes = await ensureTrailingSchemaColumns(api.spreadsheetId, structure, coreHeaders);
    expect(colRes.ok).toBe(false);
  });

  it('preserves interleaved & trailing custom columns on updateCellsByIdRaw and appendRecordsRaw even with reordered PK column', async () => {
    const customHeaders = [
      'merchant',
      'order_id',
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
    const writtenRanges = (
      (batchUpdateCall?.body as { data: Array<{ range: string }> })?.data ?? []
    ).map((d) => d.range);
    expect(writtenRanges).toEqual(['Orders!E2:E2', 'Orders!G2:G2', 'Orders!I2:I2']);

    const row = api.sheetMap.get('Orders')!.rows[1];
    expect(row[2]).toBe('LEFT_VAL');
    expect(row[4]).toBe('New Title');
    expect(row[5]).toBe('MID_VAL');
    expect(row[6]).toBe('ent_mer_2');
    expect(row[9]).toBe('TRAILING_VAL');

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

    expect(api.sheetMap.get('Orders')!.rows[2]).toEqual([
      'adidas.com',
      'ord_custom_2',
      '',
      'Chase',
      'Shoes',
      '',
      'ent_mer_3',
      'ent_crd_2',
      '2026-12-02',
      '',
    ]);
  });

  it('Pass-1-only deduplication deletes exact duplicate entity_id rows while preserving distinct entity_ids sharing the same display name, and stale second pass deletes nothing', async () => {
    const initialEntitiesRows = [
      [...SHEET_HEADERS.Entities],
      // Row 2: canonical card 1 ("Chase Freedom")
      ['ent_crd_1', 'payment_card', 'Chase Freedom', 'chase freedom', 'active', '', '2026-01-01', '2026-01-01', '', '', 'Chase', 'Freedom', '', ''],
      // Row 3: exact duplicate entity_id of ent_crd_1 (e.g. concurrent retry) -> MUST delete
      ['ent_crd_1', 'payment_card', 'Chase Freedom', 'chase freedom', 'active', '', '2026-01-01', '2026-01-02', '', '', 'Chase', 'Freedom', '', ''],
      // Row 4: DISTINCT entity_id sharing identical display name "Chase Freedom" -> MUST NEVER be auto-merged/deleted!
      ['ent_crd_2', 'payment_card', 'Chase Freedom', 'chase freedom', 'active', '', '2026-01-03', '2026-01-03', '', '', 'Chase', 'Freedom', '', ''],
      // Row 5: unrelated entity that shifts up after Row 3 is deleted
      ['ent_mer_zara', 'merchant', 'zara.com', 'zara.com', 'active', '', '2026-01-04', '2026-01-04', '', '', '', '', '', ''],
    ];

    const api = createMockGoogleApi({
      canEdit: true,
      sheets: [
        { title: '_Meta', rows: serializeMetaToRows(createSeedDemoDatabase().meta) },
        { title: 'Orders', rows: [[...SHEET_HEADERS.Orders]] },
        { title: 'Items', rows: [[...SHEET_HEADERS.Items]] },
        { title: 'Shipments', rows: [[...SHEET_HEADERS.Shipments]] },
        { title: 'Returns', rows: [[...SHEET_HEADERS.Returns]] },
        { title: 'Attachments', rows: [[...SHEET_HEADERS.Attachments]] },
        { title: 'Entities', rows: initialEntitiesRows },
      ],
    });
    globalThis.fetch = api.mockFetch as unknown as typeof fetch;

    const stalePlan = planEntityRowDeduplication(initialEntitiesRows);
    expect(stalePlan.duplicateRowNumbers).toEqual([3]);

    const fetched = await fetchFullDatabase(api.spreadsheetId);
    const deduped = await deduplicatePhysicalEntityIdRowsInSheet(
      api.spreadsheetId,
      fetched.rawEntitiesRows,
      fetched.snapshot,
    );

    expect(deduped.entities.map((e) => e.entity_id)).toEqual([
      'ent_crd_1',
      'ent_crd_2',
      'ent_mer_zara',
    ]);
    expect(api.sheetMap.get('Entities')!.rows.slice(1).map((r) => r[0])).toEqual([
      'ent_crd_1',
      'ent_crd_2',
      'ent_mer_zara',
    ]);

    // Client B running the exact same stale plan after row shift deletes NOTHING!
    const callsBeforeSecond = api.calls.length;
    const secondPass = await deleteVerifiedDuplicateEntityRows(
      api.spreadsheetId,
      stalePlan.plannedDeletes,
    );
    expect(secondPass.deletedRowNumbers).toEqual([]);
    expect(api.calls.slice(callsBeforeSecond).filter((c) => c.method !== 'GET')).toHaveLength(0);
  });

  it('deleteRowsById deletes ALL physical rows sharing a duplicate entity_id so merged/deleted entities cannot resurrect', async () => {
    const api = createMockGoogleApi({
      canEdit: true,
      sheets: [
        {
          title: 'Entities',
          rows: [
            [...SHEET_HEADERS.Entities],
            ['ent_mer_dup', 'merchant', 'OldShop', 'oldshop', 'active', '', '2026-01-01', '2026-01-01'],
            ['ent_mer_keep', 'merchant', 'KeepShop', 'keepshop', 'active', '', '2026-01-01', '2026-01-01'],
            ['ent_mer_dup', 'merchant', 'OldShop', 'oldshop', 'active', '', '2026-01-02', '2026-01-02'],
          ],
        },
      ],
    });
    globalThis.fetch = api.mockFetch as unknown as typeof fetch;

    await deleteRowsById(api.spreadsheetId, 'Entities', ['ent_mer_dup']);

    const remaining = api.sheetMap.get('Entities')!.rows;
    expect(remaining).toHaveLength(2);
    expect(remaining[1][0]).toBe('ent_mer_keep');
  });
});

describe('Schema v2.0 Entity Catalog Lifecycle, Live Delete Guard (H1), Single-Mint Parity (N1) & Archived Linking (N2)', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('creates, updates (propagating strictly by *_id), archives, and restores structured merchant & payment_card entities', async () => {
    const ws = createMemoryWorkspaceDescriptor();
    const db = createSeedDemoDatabase();

    // 1. Create structured merchant with random ent_mer_* ID + custom 45d delivery policy
    const createdMer = await persistCreateEntity(ws, db, {
      entity_type: 'merchant',
      name: '  Uniqlo US  ',
      notes: 'Basics',
      default_return_window_days: 45,
      default_return_window_anchor: 'delivery',
    });
    expect(createdMer.entity.entity_id).toMatch(/^ent_mer_/);
    expect(createdMer.entity.name).toBe('Uniqlo US');
    expect(createdMer.entity.default_return_window_days).toBe(45);
    expect(createdMer.entity.default_return_window_anchor).toBe('delivery');

    await expect(
      persistCreateEntity(ws, createdMer.nextSnapshot, {
        entity_type: 'merchant',
        name: 'UNIQLO   us',
      }),
    ).rejects.toThrow(/ENTITY_ALREADY_EXISTS/);

    // 2. Create structured payment card with 5-digit leading-zero card_last_digits
    const createdCard = await persistCreateEntity(ws, createdMer.nextSnapshot, {
      entity_type: 'payment_card',
      card_issuer: 'Amex',
      card_product: 'Platinum CS',
      card_last_digits: '01002',
      card_holder: 'DZ',
      notes: 'Schwab',
    });
    expect(createdCard.entity.entity_id).toMatch(/^ent_crd_/);
    expect(createdCard.entity.name).toBe('DZ Amex Platinum CS 01002');
    expect(createdCard.entity.card_last_digits).toBe('01002');

    // Card validation rejects >5 digits, non-digits, or empty issuer+product
    await expect(
      persistCreateEntity(ws, createdCard.nextSnapshot, {
        entity_type: 'payment_card',
        card_issuer: 'Visa',
        card_last_digits: '123456',
      }),
    ).rejects.toThrow(/CARD_DIGITS_INVALID/);

    await expect(
      persistCreateEntity(ws, createdCard.nextSnapshot, {
        entity_type: 'payment_card',
        card_last_digits: '1234',
      }),
    ).rejects.toThrow(/CARD_IDENTITY_EMPTY/);

    // 3. Updating entity propagates cached display text ONLY to ID-linked rows (never empty-ID text matches) and never retro-mutates existing order return windows
    const nikeEntity = db.entities.find(
      (e) => e.entity_type === 'merchant' && e.normalized_name === 'nike.com',
    )!;
    const unlinkedSameTextOrder = {
      ...db.orders[0],
      order_id: 'ord_unlinked_same_text',
      merchant: 'NIKE.COM',
      merchant_id: '',
    };
    const snapWithUnlinked: DatabaseSnapshot = {
      ...createdCard.nextSnapshot,
      orders: [...createdCard.nextSnapshot.orders, unlinkedSameTextOrder],
    };
    const priorWindowDays = snapWithUnlinked.orders[0].return_window_days;

    const updatedNike = await persistUpdateEntity(ws, snapWithUnlinked, nikeEntity.entity_id, {
      name: 'Nike Official',
      default_return_window_days: 90,
      default_return_window_anchor: 'order',
    });
    expect(updatedNike.entity.name).toBe('Nike Official');
    expect(updatedNike.entity.default_return_window_days).toBe(90);
    expect(updatedNike.updatedOrders.map((o) => o.order_id)).toEqual(['ord_demo_nike']);
    expect(updatedNike.updatedOrders[0].return_window_days).toBe(priorWindowDays);
    // Unlinked row was NOT touched by value matching!
    const untouchedUnlinked = updatedNike.nextSnapshot.orders.find(
      (o) => o.order_id === 'ord_unlinked_same_text',
    )!;
    expect(untouchedUnlinked.merchant_id).toBe('');
    expect(untouchedUnlinked.merchant).toBe('NIKE.COM');

    // 4. Archive & restore without mutating referencing rows
    const archived = await persistArchiveEntity(ws, updatedNike.nextSnapshot, nikeEntity.entity_id);
    expect(archived.entity.status).toBe('archived');
    const restored = await persistRestoreEntity(ws, archived.nextSnapshot, nikeEntity.entity_id);
    expect(restored.entity.status).toBe('active');
  });

  it('merges source into target strictly by *_id: FIRST migrates references, THEN deletes source row, and aborts delete on write failure', async () => {
    const sourceId = 'ent_mer_src';
    const targetId = 'ent_mer_tgt';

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
            30,
            'delivery',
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
            'ord_unlinked_text',
            'Nike Store',
            '2',
            '2026-12-02',
            60,
            '',
            '',
            30,
            'delivery',
            '',
            '',
            '',
            '2026-12-02',
            '2026-12-02',
            '',
            '', // unlinked row must NOT be merged by string matching!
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
          [sourceId, 'merchant', 'Nike Store', 'nike store', 'active', '', '2026-12-01', '2026-12-01', '', '', '', '', '', ''],
          [targetId, 'merchant', 'nike.com', 'nike.com', 'active', '', '2026-12-01', '2026-12-01', '', '', '', '', '', ''],
        ],
      },
    ];

    const api = createMockGoogleApi({ canEdit: true, sheets: buildMockSheets() });
    globalThis.fetch = api.mockFetch as unknown as typeof fetch;

    const { snapshot } = parseFullDatabaseRanges({
      Orders: api.sheetMap.get('Orders')!.rows,
      Entities: api.sheetMap.get('Entities')!.rows,
    });

    const ws = makeGoogleWorkspace(api.spreadsheetId, true);
    const merged = await persistMergeEntities(ws, snapshot, sourceId, targetId);

    expect(merged.migratedCount).toBe(1);
    expect(merged.updatedOrders.map((o) => o.order_id)).toEqual(['ord_src_id']);
    expect(merged.updatedOrders[0].merchant_id).toBe(targetId);
    expect(merged.updatedOrders[0].merchant).toBe('nike.com');
    expect(
      merged.nextSnapshot.orders.find((o) => o.order_id === 'ord_unlinked_text')?.merchant_id,
    ).toBe('');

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
    expect(api.sheetMap.get('Orders')!.rows[1][17]).toBe('KEEP_CUSTOM_1');
    expect(api.sheetMap.get('Entities')!.rows).toHaveLength(2);

    // Crash safety: if reference migration fails, source entity row is NEVER deleted
    const failingApi = createMockGoogleApi({
      canEdit: true,
      sheets: buildMockSheets(),
      failOnValuesBatchUpdate: true,
    });
    globalThis.fetch = failingApi.mockFetch as unknown as typeof fetch;

    await expect(
      persistMergeEntities(
        makeGoogleWorkspace(failingApi.spreadsheetId, true),
        snapshot,
        sourceId,
        targetId,
      ),
    ).rejects.toThrow(/Simulated write failure/);
    expect(failingApi.sheetMap.get('Entities')!.rows).toHaveLength(3);
  });

  it('H1: persistDeleteEntity enforces 0-reference guard against BOTH local snapshot and live remote Google Sheet before physical row delete', async () => {
    const unusedCardId = 'ent_crd_unused';
    const api = createMockGoogleApi({
      canEdit: true,
      sheets: [
        { title: '_Meta', rows: serializeMetaToRows(createSeedDemoDatabase().meta) },
        { title: 'Orders', rows: [[...SHEET_HEADERS.Orders]] },
        { title: 'Items', rows: [[...SHEET_HEADERS.Items]] },
        { title: 'Shipments', rows: [[...SHEET_HEADERS.Shipments]] },
        { title: 'Returns', rows: [[...SHEET_HEADERS.Returns]] },
        { title: 'Attachments', rows: [[...SHEET_HEADERS.Attachments]] },
        {
          title: 'Entities',
          rows: [
            [...SHEET_HEADERS.Entities],
            [unusedCardId, 'payment_card', 'Chase Freedom 9999', 'chase freedom 9999', 'active', '', '2026-12-01', '2026-12-01', '', '', 'Chase', 'Freedom', '9999', ''],
          ],
        },
      ],
    });
    globalThis.fetch = api.mockFetch as unknown as typeof fetch;

    const { snapshot: localZeroRefSnapshot } = parseFullDatabaseRanges({
      _Meta: api.sheetMap.get('_Meta')!.rows,
      Orders: api.sheetMap.get('Orders')!.rows,
      Entities: api.sheetMap.get('Entities')!.rows,
    });
    const ws = makeGoogleWorkspace(api.spreadsheetId, true);

    // Simulate another device adding a referencing order in the remote Google Sheet right before delete!
    api.sheetMap.get('Orders')!.rows.push([
      'ord_concurrent_remote',
      'adidas.com',
      '777',
      '2026-12-10',
      88,
      'Chase Freedom 9999',
      '',
      30,
      'delivery',
      '',
      '',
      '',
      '2026-12-10',
      '2026-12-10',
      '',
      '',
      unusedCardId,
    ]);

    await expect(
      persistDeleteEntity(ws, localZeroRefSnapshot, unusedCardId),
    ).rejects.toThrow(/ENTITY_IN_USE/);

    // Zero deleteDimension calls executed; entity row remains safe in Sheets!
    const deleteCalls = api.calls.filter(
      (c) => c.method === 'POST' && JSON.stringify(c.body ?? '').includes('deleteDimension'),
    );
    expect(deleteCalls).toHaveLength(0);
    expect(api.sheetMap.get('Entities')!.rows).toHaveLength(2);

    // Once remote order is removed, 0-reference delete succeeds cleanly
    api.sheetMap.get('Orders')!.rows.pop();
    const deleted = await persistDeleteEntity(ws, localZeroRefSnapshot, unusedCardId);
    expect(deleted.deletedEntityId).toBe(unusedCardId);
    expect(deleted.nextSnapshot.entities).toEqual([]);
    expect(api.sheetMap.get('Entities')!.rows).toHaveLength(1);
  });

  it('N1: online Google workspace mutations (updateOrder, createShipmentForOrder, updateShipmentStatus, updateReturn, updateReturnStatus) mint strictly ONE entity ID shared identically between local state and remote Sheet', async () => {
    const seed = createSeedDemoDatabase();
    const ord0 = seed.orders[0];
    const itm0 = seed.items.find((i) => i.order_id === ord0.order_id)!;
    const shp0 = seed.shipments.find((s) => s.order_id === ord0.order_id)!;
    const ret0 = seed.returns[0];

    const api = createMockGoogleApi({
      canEdit: true,
      sheets: [
        { title: '_Meta', rows: serializeMetaToRows(seed.meta) },
        {
          title: 'Orders',
          rows: [
            [...SHEET_HEADERS.Orders],
            [
              ord0.order_id,
              ord0.merchant,
              ord0.order_number,
              ord0.order_date,
              ord0.total_amount ?? '',
              ord0.card,
              ord0.status_override,
              ord0.return_window_days ?? '',
              ord0.return_window_anchor,
              ord0.return_deadline,
              ord0.attachments_folder_id,
              ord0.notes,
              ord0.created_at,
              ord0.updated_at,
              ord0.title,
              ord0.merchant_id,
              ord0.payment_card_id,
            ],
          ],
        },
        {
          title: 'Items',
          rows: [
            [...SHEET_HEADERS.Items],
            [
              itm0.item_id,
              itm0.order_id,
              itm0.category,
              itm0.name,
              itm0.variant,
              itm0.sku,
              itm0.size,
              itm0.quantity,
              itm0.unit_price ?? '',
              itm0.image_url,
              itm0.shipment_id,
              itm0.decision,
              itm0.return_id,
              itm0.notes,
              itm0.updated_at,
            ],
          ],
        },
        {
          title: 'Shipments',
          rows: [
            [...SHEET_HEADERS.Shipments],
            [
              shp0.shipment_id,
              shp0.order_id,
              shp0.label,
              shp0.carrier,
              shp0.tracking_number,
              shp0.tracking_url,
              shp0.status,
              shp0.ship_date,
              shp0.deliver_date,
              shp0.notes,
              shp0.updated_at,
              shp0.carrier_id,
            ],
          ],
        },
        {
          title: 'Returns',
          rows: [
            [...SHEET_HEADERS.Returns],
            [
              ret0.return_id,
              ret0.order_id,
              ret0.return_method,
              ret0.rma_number,
              ret0.carrier,
              ret0.tracking_number,
              ret0.tracking_url,
              ret0.status,
              ret0.requested_date,
              ret0.packed_date,
              ret0.ship_date,
              ret0.deliver_date,
              ret0.completed_date,
              ret0.refunded_date,
              ret0.refund_amount ?? '',
              ret0.notes,
              ret0.updated_at,
              ret0.carrier_id,
            ],
          ],
        },
        { title: 'Attachments', rows: [[...SHEET_HEADERS.Attachments]] },
        {
          title: 'Entities',
          rows: [
            [...SHEET_HEADERS.Entities],
            ...seed.entities.map((e) => [
              e.entity_id,
              e.entity_type,
              e.name,
              e.normalized_name,
              e.status,
              e.notes,
              e.created_at,
              e.updated_at,
              e.default_return_window_days ?? '',
              e.default_return_window_anchor,
              e.card_issuer,
              e.card_product,
              e.card_last_digits,
              e.card_holder,
            ]),
          ],
        },
      ],
    });
    globalThis.fetch = api.mockFetch as unknown as typeof fetch;

    const initialSnap: DatabaseSnapshot = {
      meta: seed.meta,
      orders: [ord0],
      items: [itm0],
      shipments: [shp0],
      returns: [ret0],
      attachments: [],
      entities: seed.entities,
      schemaMigrationStatus: { status: 'ok' },
    };
    const ws = makeGoogleWorkspace(api.spreadsheetId, true);

    useAppStore.setState({
      isAuthenticated: true,
      sessionExpired: false,
      activeWorkspace: ws,
      snapshot: cloneSnapshot(initialSnap),
      baseSnapshot: cloneSnapshot(initialSnap),
      entities: initialSnap.entities,
      syncMeta: createEmptySyncMeta(),
      unsyncedCount: 0,
      syncState: 'idle',
    });

    const initialEntitiesCount = api.sheetMap.get('Entities')!.rows.length;

    // 1. updateOrder with brand-new merchant "REI Co-op"
    await useAppStore.getState().updateOrder(ord0.order_id, {
      merchant: 'REI Co-op',
      merchant_id: '',
    });
    const localOrdAfter = useAppStore.getState().snapshot!.orders[0];
    expect(localOrdAfter.merchant_id).toMatch(/^ent_mer_/);
    expect(api.sheetMap.get('Entities')!.rows).toHaveLength(initialEntitiesCount + 1);
    const entitiesRowsAfter1 = api.sheetMap.get('Entities')!.rows;
    const remoteMerRow = entitiesRowsAfter1[entitiesRowsAfter1.length - 1]!;
    expect(remoteMerRow[0]).toBe(localOrdAfter.merchant_id);
    expect(api.sheetMap.get('Orders')!.rows[1][15]).toBe(localOrdAfter.merchant_id);

    // 2. updateShipmentStatus with brand-new carrier "OnTrac Direct"
    await useAppStore
      .getState()
      .updateShipmentStatus(shp0.shipment_id, 'shipped', { carrier: 'OnTrac Direct' });
    const localShpAfter = useAppStore.getState().snapshot!.shipments[0];
    expect(localShpAfter.carrier_id).toMatch(/^ent_car_/);
    const entitiesRowsAfter2 = api.sheetMap.get('Entities')!.rows;
    expect(entitiesRowsAfter2).toHaveLength(initialEntitiesCount + 2);
    expect(entitiesRowsAfter2[entitiesRowsAfter2.length - 1]![0]).toBe(localShpAfter.carrier_id);
    expect(api.sheetMap.get('Shipments')!.rows[1][11]).toBe(localShpAfter.carrier_id);

    // 3. updateReturn with brand-new carrier "LaserShip Direct"
    await useAppStore.getState().updateReturn(ret0.return_id, {
      return_method: 'mail',
      carrier: 'LaserShip Direct',
      carrier_id: '',
    });
    const localRetAfterEdit = useAppStore.getState().snapshot!.returns[0];
    expect(localRetAfterEdit.carrier_id).toMatch(/^ent_car_/);
    const entitiesRowsAfter3 = api.sheetMap.get('Entities')!.rows;
    expect(entitiesRowsAfter3).toHaveLength(initialEntitiesCount + 3);
    expect(entitiesRowsAfter3[entitiesRowsAfter3.length - 1]![0]).toBe(localRetAfterEdit.carrier_id);
    expect(api.sheetMap.get('Returns')!.rows[1][17]).toBe(localRetAfterEdit.carrier_id);

    // 4. updateReturnStatus with brand-new carrier "Purolator Direct"
    await useAppStore
      .getState()
      .updateReturnStatus(ret0.return_id, 'shipped', { carrier: 'Purolator Direct' });
    const localRetAfterStatus = useAppStore.getState().snapshot!.returns[0];
    expect(localRetAfterStatus.carrier_id).toMatch(/^ent_car_/);
    const entitiesRowsAfter4 = api.sheetMap.get('Entities')!.rows;
    expect(entitiesRowsAfter4).toHaveLength(initialEntitiesCount + 4);
    expect(entitiesRowsAfter4[entitiesRowsAfter4.length - 1]![0]).toBe(
      localRetAfterStatus.carrier_id,
    );
    expect(api.sheetMap.get('Returns')!.rows[1][17]).toBe(localRetAfterStatus.carrier_id);

    // 5. createShipmentForOrder with brand-new carrier "UniUni Direct"
    const newShpId = await useAppStore.getState().createShipmentForOrder(
      ord0.order_id,
      {
        carrier: 'UniUni Direct',
        carrier_id: '',
        tracking_number: 'UU-999',
        status: 'shipped',
      },
      [],
    );
    expect(newShpId).toBeTruthy();
    const createdShp = useAppStore
      .getState()
      .snapshot!.shipments.find((s) => s.shipment_id === newShpId)!;
    expect(createdShp.carrier_id).toMatch(/^ent_car_/);
    const entitiesRowsAfter5 = api.sheetMap.get('Entities')!.rows;
    expect(entitiesRowsAfter5).toHaveLength(initialEntitiesCount + 5);
    expect(entitiesRowsAfter5[entitiesRowsAfter5.length - 1]![0]).toBe(createdShp.carrier_id);
    expect(useAppStore.getState().unsyncedCount).toBe(0);
  });

  it('N2: typing an archived merchant or carrier name links cleanly to the existing archived entity_id without throwing or minting a duplicate', async () => {
    const ws = createMemoryWorkspaceDescriptor();
    const seed = createSeedDemoDatabase();
    const nike = seed.entities.find(
      (e) => e.entity_type === 'merchant' && e.normalized_name === 'nike.com',
    )!;
    const ups = seed.entities.find(
      (e) => e.entity_type === 'carrier' && e.normalized_name === 'ups',
    )!;
    const activeCard = seed.entities.find((e) => e.entity_type === 'payment_card')!;

    const afterArchiveMer = await persistArchiveEntity(ws, seed, nike.entity_id);
    const afterArchiveBoth = await persistArchiveEntity(
      ws,
      afterArchiveMer.nextSnapshot,
      ups.entity_id,
    );

    const newOrd = await persistNewOrder(ws, afterArchiveBoth.nextSnapshot, {
      merchant: '  NIKE.COM ',
      merchant_id: '',
      order_number: 'NK-ARCH-1',
      order_date: '2026-12-12',
      total_amount: 110,
      payment_card_id: activeCard.entity_id,
      items: [{ name: 'Socks', quantity: 1 }],
    });
    expect(newOrd.createdEntities).toEqual([]);
    expect(newOrd.order.merchant_id).toBe(nike.entity_id);
    expect(newOrd.order.merchant).toBe('nike.com');

    const newShp = await persistCreateShipmentWithBinding(
      ws,
      newOrd.order.order_id,
      {
        carrier: 'ups',
        carrier_id: '',
        tracking_number: '1Z999AA10123456784',
        status: 'shipped',
      },
      [],
      {
        ...afterArchiveBoth.nextSnapshot,
        orders: [...afterArchiveBoth.nextSnapshot.orders, newOrd.order],
        items: [...afterArchiveBoth.nextSnapshot.items, ...newOrd.items],
      },
    );
    expect(newShp.createdEntities).toEqual([]);
    expect(newShp.shipment.carrier_id).toBe(ups.entity_id);
    expect(newShp.shipment.carrier).toBe('UPS');

    // Also verify service-level *WithEntities helpers remain clean
    const shpStatus = await persistShipmentStatusChangeWithEntities(
      ws,
      afterArchiveBoth.nextSnapshot,
      afterArchiveBoth.nextSnapshot.shipments[0],
      'shipped',
      { carrier: 'UPS' },
    );
    expect(shpStatus.createdEntities).toEqual([]);
    expect(shpStatus.shipment.carrier_id).toBe(ups.entity_id);

    const retStatus = await persistReturnStatusChangeWithEntities(
      ws,
      afterArchiveBoth.nextSnapshot,
      afterArchiveBoth.nextSnapshot.returns[0],
      'shipped',
      { carrier: 'UPS' },
    );
    expect(retStatus.createdEntities).toEqual([]);
    expect(retStatus.ret.carrier_id).toBe(ups.entity_id);

    const retEdit = await persistUpdateReturnWithEntities(
      ws,
      afterArchiveBoth.nextSnapshot,
      afterArchiveBoth.nextSnapshot.returns[0],
      { carrier: 'UPS', carrier_id: '' },
    );
    expect(retEdit.createdEntities).toEqual([]);
    expect(retEdit.ret.carrier_id).toBe(ups.entity_id);

    const legacyRetEdit = await persistUpdateReturn(
      ws,
      afterArchiveBoth.nextSnapshot.returns[0],
      { notes: 'checked' },
    );
    expect(legacyRetEdit.notes).toBe('checked');
  });
});
