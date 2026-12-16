import type {
  AnySheetTabName,
  AttachmentRecord,
  CoreSheetTabName,
  DatabaseMeta,
  DatabaseSnapshot,
  EntityRecord,
  ItemRecord,
  OrderRecord,
  ReturnRecord,
  SheetRowIndexMap,
  ShipmentRecord,
} from '../../types/domain';
import { getValidAccessToken, invalidateCachedToken } from './auth';
import {
  ALL_SHEET_TABS,
  buildHeaderIndex,
  colIndexToLetter,
  CORE_SHEET_TABS,
  createDefaultMeta,
  parseEntityRowsWithNumbers,
  parseFullDatabaseRanges,
  PLAIN_TEXT_COLUMNS,
  PRIMARY_KEY_COLUMN,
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
  type CoreHeaderValidationResult,
  type PlannedDuplicateEntityDelete,
  type SheetCellValue,
} from './schema';

const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';

export type CoreDataTabName = Exclude<CoreSheetTabName, '_Meta'>;
export type DataTabName = Exclude<AnySheetTabName, '_Meta'>;

export class SheetsApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'SheetsApiError';
    this.status = status;
  }
}

export interface SpreadsheetMetaResponse {
  spreadsheetId: string;
  properties?: { title?: string };
  sheets?: Array<{
    properties?: {
      sheetId: number;
      title: string;
      gridProperties?: { rowCount?: number; columnCount?: number };
    };
  }>;
}

export interface CellPatchById {
  tab: DataTabName;
  id: string;
  cells: Record<string, SheetCellValue>;
}

export interface LiveTabLayout {
  headers: string[];
  headerIndex: Map<string, number>;
  rowById: Record<string, number>;
  /** All 1-based row numbers matching each primary key ID (used by deleteRowsById to remove duplicate physical rows). */
  allRowsById: Record<string, number[]>;
  pkColIndex: number;
}

async function sheetsFetch<T>(
  url: string,
  init?: RequestInit,
  retried = false,
): Promise<T> {
  const token = await getValidAccessToken();
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.headers ?? {}),
    },
  });

  if (res.status === 401 && !retried) {
    invalidateCachedToken();
    return sheetsFetch<T>(url, init, true);
  }

  if (!res.ok) {
    let message = `Sheets API error (${res.status})`;
    try {
      const errBody = (await res.json()) as { error?: { message?: string } };
      if (errBody?.error?.message) {
        message = `Sheets API (${res.status}): ${errBody.error.message}`;
      }
    } catch {
      // ignore
    }
    throw new SheetsApiError(message, res.status);
  }

  return (await res.json()) as T;
}

function trimTrailingEmptyCells(row: unknown[] | undefined): string[] {
  const cells = (row ?? []).map((v) => String(v ?? '').trim());
  while (cells.length > 0 && cells[cells.length - 1] === '') {
    cells.pop();
  }
  return cells;
}

export async function getSpreadsheetStructure(
  spreadsheetId: string,
): Promise<SpreadsheetMetaResponse> {
  const params = new URLSearchParams({
    fields: 'spreadsheetId,properties.title,sheets.properties(sheetId,title,gridProperties)',
  });
  return sheetsFetch<SpreadsheetMetaResponse>(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}?${params.toString()}`,
  );
}

/**
 * Checks whether a spreadsheet already contains all 6 required core Track My Order tabs.
 * Intentionally excludes optional tabs like `Entities` so legacy v1.0-v1.4 spreadsheets
 * never trigger destructive `_Meta` re-initialization or block read-only users.
 */
export function hasAllCoreSchemaTabs(meta: SpreadsheetMetaResponse): boolean {
  const titles = new Set((meta.sheets ?? []).map((s) => s.properties?.title));
  return CORE_SHEET_TABS.every((tab) => titles.has(tab));
}

/**
 * Backward-compatible alias for `hasAllCoreSchemaTabs`.
 */
export function hasAllSchemaTabs(meta: SpreadsheetMetaResponse): boolean {
  return hasAllCoreSchemaTabs(meta);
}

/**
 * Checks whether the optional Schema v1.5 `Entities` tab is present in the spreadsheet.
 */
export function hasEntitiesTab(meta: SpreadsheetMetaResponse): boolean {
  const titles = new Set((meta.sheets ?? []).map((s) => s.properties?.title));
  return titles.has('Entities');
}

/**
 * Fetches Row 1 header rows for all 6 core tabs in one batch request.
 */
export async function fetchCoreTabHeaders(
  spreadsheetId: string,
): Promise<Record<CoreSheetTabName, string[]>> {
  const params = new URLSearchParams({ valueRenderOption: 'UNFORMATTED_VALUE' });
  for (const tab of CORE_SHEET_TABS) {
    params.append('ranges', `${tab}!1:1`);
  }

  const res = await sheetsFetch<{
    valueRanges?: Array<{ values?: unknown[][] }>;
  }>(`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchGet?${params.toString()}`);

  const out = {} as Record<CoreSheetTabName, string[]>;
  CORE_SHEET_TABS.forEach((tab, idx) => {
    out[tab] = trimTrailingEmptyCells(res.valueRanges?.[idx]?.values?.[0]);
  });
  return out;
}

export async function fetchTabHeaders(
  spreadsheetId: string,
  tab: AnySheetTabName,
): Promise<string[]> {
  const res = await sheetsFetch<{ values?: unknown[][] }>(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(
      `${tab}!1:1`,
    )}?valueRenderOption=UNFORMATTED_VALUE`,
  );
  return trimTrailingEmptyCells(res.values?.[0]);
}

export async function fetchRawTabRows(
  spreadsheetId: string,
  tab: AnySheetTabName,
): Promise<unknown[][]> {
  const res = await sheetsFetch<{ values?: unknown[][] }>(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(
      tab,
    )}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`,
  );
  return res.values ?? [];
}

/**
 * Non-destructively appends any newly added trailing schema columns to existing core tabs
 * (e.g. `Orders.title`, `Orders.merchant_id`, `Orders.payment_card_id`, `Shipments.carrier_id`,
 * `Returns.carrier_id`) ONLY after validating all 6 core tabs' header prefixes.
 * Preserves any user custom trailing columns by appending missing schema columns strictly after them.
 */
export async function ensureTrailingSchemaColumns(
  spreadsheetId: string,
  structure: SpreadsheetMetaResponse,
  preloadedCoreHeaders?: Partial<Record<CoreSheetTabName, string[]>>,
): Promise<{
  ok: boolean;
  updatedTabs: CoreDataTabName[];
  validation: CoreHeaderValidationResult;
  coreHeaders: Partial<Record<CoreSheetTabName, string[]>>;
}> {
  const coreHeaders: Partial<Record<CoreSheetTabName, string[]>> =
    preloadedCoreHeaders ?? (await fetchCoreTabHeaders(spreadsheetId));
  const validation = validateCoreSheetHeaderPrefixes(coreHeaders);
  if (!validation.ok) {
    return {
      ok: false,
      updatedTabs: [],
      validation,
      coreHeaders,
    };
  }

  const coreDataTabs = CORE_SHEET_TABS.filter((t): t is CoreDataTabName => t !== '_Meta');
  const sheetByTitle = new Map<string, { sheetId: number; columnCount: number }>();
  for (const s of structure.sheets ?? []) {
    const title = s.properties?.title;
    const sheetId = s.properties?.sheetId;
    if (title && sheetId !== undefined) {
      sheetByTitle.set(title, {
        sheetId,
        columnCount: s.properties?.gridProperties?.columnCount ?? 0,
      });
    }
  }

  const resizeRequests: unknown[] = [];
  const formatRequests: unknown[] = [];
  const headerUpdates: Array<{ range: string; values: string[][] }> = [];
  const updatedTabs: CoreDataTabName[] = [];

  for (const tab of coreDataTabs) {
    const expected = SHEET_HEADERS[tab];
    const currentRow = trimTrailingEmptyCells(coreHeaders[tab]);
    const currentSet = new Set(currentRow);
    const missing = expected.filter((col) => !currentSet.has(col));
    if (missing.length === 0) continue;

    const startAppendIdx = currentRow.length;
    const nextRow = [...currentRow, ...missing];
    updatedTabs.push(tab);

    const sheetMeta = sheetByTitle.get(tab);
    if (sheetMeta) {
      if (sheetMeta.columnCount < nextRow.length) {
        resizeRequests.push({
          updateSheetProperties: {
            properties: {
              sheetId: sheetMeta.sheetId,
              gridProperties: { columnCount: nextRow.length },
            },
            fields: 'gridProperties.columnCount',
          },
        });
      }

      formatRequests.push({
        repeatCell: {
          range: {
            sheetId: sheetMeta.sheetId,
            startRowIndex: 0,
            endRowIndex: 1,
            startColumnIndex: startAppendIdx,
            endColumnIndex: nextRow.length,
          },
          cell: {
            userEnteredFormat: {
              backgroundColor: { red: 0.06, green: 0.09, blue: 0.16 },
              textFormat: {
                foregroundColor: { red: 1, green: 1, blue: 1 },
                bold: true,
                fontSize: 10,
              },
            },
          },
          fields: 'userEnteredFormat(backgroundColor,textFormat)',
        },
      });

      const plainTextSet = new Set(PLAIN_TEXT_COLUMNS[tab] ?? []);
      missing.forEach((colName, offset) => {
        if (!plainTextSet.has(colName)) return;
        const actualIdx = startAppendIdx + offset;
        formatRequests.push({
          repeatCell: {
            range: {
              sheetId: sheetMeta.sheetId,
              startRowIndex: 1,
              startColumnIndex: actualIdx,
              endColumnIndex: actualIdx + 1,
            },
            cell: {
              userEnteredFormat: {
                numberFormat: { type: 'TEXT' },
              },
            },
            fields: 'userEnteredFormat.numberFormat',
          },
        });
      });
    }

    const startCol = colIndexToLetter(startAppendIdx);
    const endCol = colIndexToLetter(nextRow.length - 1);
    headerUpdates.push({
      range: `${tab}!${startCol}1:${endCol}1`,
      values: [missing],
    });
  }

  const batchRequests = [...resizeRequests, ...formatRequests];
  if (batchRequests.length > 0) {
    await sheetsFetch(`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests: batchRequests }),
    });
  }

  if (headerUpdates.length > 0) {
    await sheetsFetch(
      `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          valueInputOption: 'RAW',
          data: headerUpdates,
        }),
      },
    );
  }

  return {
    ok: true,
    updatedTabs,
    validation,
    coreHeaders,
  };
}

/**
 * Safely creates ONLY the optional `Entities` tab on an existing legacy v1.0-v1.4 spreadsheet
 * AFTER verifying all 6 core tabs' header prefixes. Never touches or overwrites `_Meta`.
 */
export async function ensureEntitiesTab(
  spreadsheetId: string,
  structure: SpreadsheetMetaResponse,
  preloadedCoreHeaders?: Partial<Record<CoreSheetTabName, string[]>>,
): Promise<{
  ok: boolean;
  created: boolean;
  validation: CoreHeaderValidationResult;
}> {
  const coreHeaders: Partial<Record<CoreSheetTabName, string[]>> =
    preloadedCoreHeaders ?? (await fetchCoreTabHeaders(spreadsheetId));
  const validation = validateCoreSheetHeaderPrefixes(coreHeaders);
  if (!validation.ok) {
    return {
      ok: false,
      created: false,
      validation,
    };
  }

  const entityHeaders = SHEET_HEADERS.Entities;
  const endCol = colIndexToLetter(entityHeaders.length - 1);

  if (hasEntitiesTab(structure)) {
    const existingHeader = await fetchTabHeaders(spreadsheetId, 'Entities');
    if (existingHeader.length === 0) {
      await sheetsFetch(
        `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            valueInputOption: 'RAW',
            data: [
              {
                range: `Entities!A1:${endCol}1`,
                values: [[...entityHeaders]],
              },
            ],
          }),
        },
      );
    }
    return { ok: true, created: false, validation };
  }

  let created = false;
  try {
    await sheetsFetch(`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requests: [
          {
            addSheet: {
              properties: {
                title: 'Entities',
                gridProperties: {
                  frozenRowCount: 1,
                  columnCount: entityHeaders.length,
                },
              },
            },
          },
        ],
      }),
    });
    created = true;
  } catch (err) {
    // Handle concurrent race where another tab created `Entities` at the exact same moment
    if (
      err instanceof SheetsApiError &&
      err.status === 400 &&
      /already exists/i.test(err.message)
    ) {
      const refreshed = await getSpreadsheetStructure(spreadsheetId);
      if (!hasEntitiesTab(refreshed)) {
        throw err;
      }
      const existingHeader = await fetchTabHeaders(spreadsheetId, 'Entities');
      if (existingHeader.length === 0) {
        await sheetsFetch(
          `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              valueInputOption: 'RAW',
              data: [
                {
                  range: `Entities!A1:${endCol}1`,
                  values: [[...entityHeaders]],
                },
              ],
            }),
          },
        );
      }
      return { ok: true, created: false, validation };
    }
    throw err;
  }

  const updatedStructure = await getSpreadsheetStructure(spreadsheetId);
  const sheetId = updatedStructure.sheets?.find((s) => s.properties?.title === 'Entities')
    ?.properties?.sheetId;

  if (sheetId !== undefined) {
    const formatRequests: unknown[] = [
      {
        updateSheetProperties: {
          properties: {
            sheetId,
            gridProperties: { frozenRowCount: 1 },
          },
          fields: 'gridProperties.frozenRowCount',
        },
      },
      {
        repeatCell: {
          range: {
            sheetId,
            startRowIndex: 0,
            endRowIndex: 1,
            startColumnIndex: 0,
            endColumnIndex: entityHeaders.length,
          },
          cell: {
            userEnteredFormat: {
              backgroundColor: { red: 0.06, green: 0.09, blue: 0.16 },
              textFormat: {
                foregroundColor: { red: 1, green: 1, blue: 1 },
                bold: true,
                fontSize: 10,
              },
            },
          },
          fields: 'userEnteredFormat(backgroundColor,textFormat)',
        },
      },
    ];

    for (const colName of PLAIN_TEXT_COLUMNS.Entities ?? []) {
      const colIdx = entityHeaders.indexOf(colName);
      if (colIdx === -1) continue;
      formatRequests.push({
        repeatCell: {
          range: {
            sheetId,
            startRowIndex: 1,
            startColumnIndex: colIdx,
            endColumnIndex: colIdx + 1,
          },
          cell: {
            userEnteredFormat: {
              numberFormat: { type: 'TEXT' },
            },
          },
          fields: 'userEnteredFormat.numberFormat',
        },
      });
    }

    await sheetsFetch(`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests: formatRequests }),
    });
  }

  await sheetsFetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data: [
          {
            range: `Entities!A1:${endCol}1`,
            values: [[...entityHeaders]],
          },
        ],
      }),
    },
  );

  return { ok: true, created, validation };
}

/**
 * Initializes all 7 Track My Order v1.5 worksheets (6 core tabs + optional `Entities` tab)
 * inside a newly created or uninitialized Google Sheet:
 * 1. Creates any missing tabs (and deletes default "Sheet1" / "工作表1" if empty & unused).
 * 2. Freezes row 1, styles bold dark slate headers, and applies Plain Text ('@') numberFormat
 *    on order_number / tracking_number / ID columns so manual Google Sheets edits never corrupt digits.
 * 3. Writes headers and `_Meta` rows using `valueInputOption=RAW`.
 */
export async function initializeDatabaseSpreadsheet(
  spreadsheetId: string,
  options: {
    rootFolderId: string;
    attachmentsFolderId: string;
    imagesFolderId?: string;
    initialMeta?: Partial<DatabaseMeta>;
  },
): Promise<DatabaseMeta> {
  const structure = await getSpreadsheetStructure(spreadsheetId);
  const existingSheets = structure.sheets ?? [];
  const existingTitles = new Map<string, number>();
  for (const s of existingSheets) {
    if (s.properties?.title !== undefined) {
      existingTitles.set(s.properties.title, s.properties.sheetId);
    }
  }

  // Step 1: Add missing schema tabs (6 core + Entities)
  const addRequests: unknown[] = [];
  for (const tab of ALL_SHEET_TABS) {
    if (!existingTitles.has(tab)) {
      addRequests.push({
        addSheet: {
          properties: {
            title: tab,
            gridProperties: {
              frozenRowCount: 1,
              columnCount: Math.max(SHEET_HEADERS[tab].length, 4),
            },
          },
        },
      });
    }
  }

  if (addRequests.length > 0) {
    await sheetsFetch(`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests: addRequests }),
    });
  }

  // Reload sheetIds after tab creation
  const updatedStructure = await getSpreadsheetStructure(spreadsheetId);
  const sheetIdByTitle = new Map<string, number>();
  const extraneousDefaultIds: number[] = [];

  for (const s of updatedStructure.sheets ?? []) {
    const title = s.properties?.title ?? '';
    const sid = s.properties?.sheetId;
    if (sid === undefined) continue;
    sheetIdByTitle.set(title, sid);
    if (
      !ALL_SHEET_TABS.includes(title as AnySheetTabName) &&
      (title === 'Sheet1' || title === '工作表1' || title === 'Hoja 1')
    ) {
      extraneousDefaultIds.push(sid);
    }
  }

  // Step 2: Format headers, freeze row 1, enforce Plain Text ('@') on sensitive string columns, remove default Sheet1
  const formatRequests: unknown[] = [];

  for (const tab of ALL_SHEET_TABS) {
    const sheetId = sheetIdByTitle.get(tab);
    if (sheetId === undefined) continue;
    const headers = SHEET_HEADERS[tab];

    formatRequests.push({
      updateSheetProperties: {
        properties: {
          sheetId,
          gridProperties: { frozenRowCount: 1 },
        },
        fields: 'gridProperties.frozenRowCount',
      },
    });

    formatRequests.push({
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: headers.length,
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 0.06, green: 0.09, blue: 0.16 },
            textFormat: {
              foregroundColor: { red: 1, green: 1, blue: 1 },
              bold: true,
              fontSize: 10,
            },
          },
        },
        fields: 'userEnteredFormat(backgroundColor,textFormat)',
      },
    });

    const plainTextCols = PLAIN_TEXT_COLUMNS[tab] ?? [];
    for (const colName of plainTextCols) {
      const colIdx = headers.indexOf(colName);
      if (colIdx === -1) continue;
      formatRequests.push({
        repeatCell: {
          range: {
            sheetId,
            startRowIndex: 1,
            startColumnIndex: colIdx,
            endColumnIndex: colIdx + 1,
          },
          cell: {
            userEnteredFormat: {
              numberFormat: { type: 'TEXT' },
            },
          },
          fields: 'userEnteredFormat.numberFormat',
        },
      });
    }
  }

  for (const defaultId of extraneousDefaultIds) {
    formatRequests.push({ deleteSheet: { sheetId: defaultId } });
  }

  if (formatRequests.length > 0) {
    await sheetsFetch(`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests: formatRequests }),
    });
  }

  // Step 3: Write headers + `_Meta` using valueInputOption=RAW
  const meta: DatabaseMeta = {
    ...createDefaultMeta(
      options.rootFolderId,
      options.attachmentsFolderId,
      options.imagesFolderId || '',
    ),
    ...(options.initialMeta ?? {}),
  };

  const metaRows = serializeMetaToRows(meta);
  const valueData = [
    {
      range: `_Meta!A1:B${metaRows.length}`,
      values: metaRows,
    },
    ...ALL_SHEET_TABS.filter((t): t is DataTabName => t !== '_Meta').map((tab) => {
      const headers = SHEET_HEADERS[tab];
      const endCol = colIndexToLetter(headers.length - 1);
      return {
        range: `${tab}!A1:${endCol}1`,
        values: [[...headers]],
      };
    }),
  ];

  await sheetsFetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data: valueData,
      }),
    },
  );

  return meta;
}

/**
 * Fetches all existing database tabs (6 core tabs + optional `Entities` tab when present)
 * in ONE single HTTP request via `values.batchGet`.
 * Uses full-tab A1 ranges (`ranges=<tab>`) so custom trailing columns beyond column Z are never truncated.
 */
export async function fetchFullDatabase(
  spreadsheetId: string,
  options?: {
    structure?: SpreadsheetMetaResponse;
    hasEntitiesTab?: boolean;
  },
): Promise<{
  snapshot: DatabaseSnapshot;
  rowIndexMap: SheetRowIndexMap;
  rawEntitiesRows?: unknown[][];
  rawHeaders: Partial<Record<AnySheetTabName, string[]>>;
}> {
  let includeEntities: boolean;
  if (options?.hasEntitiesTab !== undefined) {
    includeEntities = options.hasEntitiesTab;
  } else if (options?.structure !== undefined) {
    includeEntities = hasEntitiesTab(options.structure);
  } else {
    const structure = await getSpreadsheetStructure(spreadsheetId);
    includeEntities = hasEntitiesTab(structure);
  }

  const tabsToFetch: readonly AnySheetTabName[] = includeEntities
    ? ALL_SHEET_TABS
    : CORE_SHEET_TABS;

  const params = new URLSearchParams({
    valueRenderOption: 'UNFORMATTED_VALUE',
    dateTimeRenderOption: 'FORMATTED_STRING',
  });
  for (const tab of tabsToFetch) {
    params.append('ranges', tab);
  }

  const data = await sheetsFetch<{
    valueRanges?: Array<{ range?: string; values?: unknown[][] }>;
  }>(`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchGet?${params.toString()}`);

  const rawTables: Partial<Record<AnySheetTabName, unknown[][]>> = {};
  const rawHeaders: Partial<Record<AnySheetTabName, string[]>> = {};
  const ranges = data.valueRanges ?? [];
  tabsToFetch.forEach((tab, idx) => {
    const rows = ranges[idx]?.values ?? [];
    rawTables[tab] = rows;
    rawHeaders[tab] = trimTrailingEmptyCells(rows[0]);
  });

  const parsed = parseFullDatabaseRanges(rawTables);
  return {
    ...parsed,
    rawEntitiesRows: includeEntities ? rawTables.Entities : undefined,
    rawHeaders,
  };
}

/**
 * Reads live Row 1 headers and the live primary-key column for a tab.
 * Uses a single `values:batchGet` (`1:1` + `A:A`) when the primary key is in Column A,
 * and falls back to reading the relocated primary-key column if the user reordered columns in Sheets.
 */
export async function fetchLiveTabLayout(
  spreadsheetId: string,
  tab: DataTabName,
): Promise<LiveTabLayout> {
  const params = new URLSearchParams({ valueRenderOption: 'UNFORMATTED_VALUE' });
  params.append('ranges', `${tab}!1:1`);
  params.append('ranges', `${tab}!A:A`);

  const res = await sheetsFetch<{
    valueRanges?: Array<{ values?: unknown[][] }>;
  }>(`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchGet?${params.toString()}`);

  const rawHeaders = trimTrailingEmptyCells(res.valueRanges?.[0]?.values?.[0]);
  const headers = rawHeaders.length > 0 ? rawHeaders : [...SHEET_HEADERS[tab]];
  const headerIndex = buildHeaderIndex(headers, SHEET_HEADERS[tab]);
  const pkColName = PRIMARY_KEY_COLUMN[tab];
  const pkColIndex = headerIndex.get(pkColName) ?? 0;

  let pkColumnRows: unknown[][] = res.valueRanges?.[1]?.values ?? [];
  if (pkColIndex !== 0) {
    const pkColLetter = colIndexToLetter(pkColIndex);
    const pkRes = await sheetsFetch<{ values?: unknown[][] }>(
      `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(
        `${tab}!${pkColLetter}:${pkColLetter}`,
      )}?valueRenderOption=UNFORMATTED_VALUE`,
    );
    pkColumnRows = pkRes.values ?? [];
  }

  const rowById: Record<string, number> = {};
  const allRowsById: Record<string, number[]> = {};
  for (let i = 1; i < pkColumnRows.length; i++) {
    const id = String(pkColumnRows[i]?.[0] ?? '').trim();
    if (!id) continue;
    const rowNum = i + 1;
    if (!(id in rowById)) {
      rowById[id] = rowNum;
    }
    if (!allRowsById[id]) {
      allRowsById[id] = [rowNum];
    } else {
      allRowsById[id].push(rowNum);
    }
  }

  return {
    headers,
    headerIndex,
    rowById,
    allRowsById,
    pkColIndex,
  };
}

/**
 * Reads the live primary-key column of a tab to verify / rebuild the live row index map.
 * Protects against row-index drift and column reordering in Google Sheets UI.
 */
export async function fetchLiveIdRowMap(
  spreadsheetId: string,
  tab: DataTabName,
): Promise<Record<string, number>> {
  const layout = await fetchLiveTabLayout(spreadsheetId, tab);
  return layout.rowById;
}

/**
 * Appends new records mapped dynamically by live Row 1 header names (`valueInputOption=RAW`).
 * Preserves any user custom trailing/interleaved columns by emitting `''` for non-schema columns.
 */
export async function appendRecordsRaw(
  spreadsheetId: string,
  tab: DataTabName,
  records: Array<Record<string, SheetCellValue>>,
): Promise<void> {
  if (records.length === 0) return;

  const liveHeaders = await fetchTabHeaders(spreadsheetId, tab);
  const effectiveHeaders = liveHeaders.length > 0 ? liveHeaders : [...SHEET_HEADERS[tab]];
  const rows = records.map((rec) => serializeRecordForHeaders(rec, effectiveHeaders));
  const endCol = colIndexToLetter(effectiveHeaders.length - 1);
  const range = `${tab}!A:${endCol}`;
  const params = new URLSearchParams({
    valueInputOption: 'RAW',
    insertDataOption: 'INSERT_ROWS',
  });

  await sheetsFetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(
      range,
    )}:append?${params.toString()}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ values: rows }),
    },
  );
}

/**
 * Backward-compatible positional append helper that converts `SHEET_HEADERS[tab]` arrays
 * into header-mapped records so live column ordering and custom columns are still respected.
 */
export async function appendRowsRaw(
  spreadsheetId: string,
  tab: DataTabName,
  rows: SheetCellValue[][],
): Promise<void> {
  if (rows.length === 0) return;
  const schemaHeaders = SHEET_HEADERS[tab];
  const mappedRecords = rows.map((row) => {
    const rec: Record<string, SheetCellValue> = {};
    schemaHeaders.forEach((colName, idx) => {
      if (idx < row.length) {
        rec[colName] = row[idx];
      }
    });
    return rec;
  });
  await appendRecordsRaw(spreadsheetId, tab, mappedRecords);
}

/**
 * Safely updates targeted columns/cells by primary key ID using live Row 1 header-name mapping:
 * 1. Fetches live headers & primary-key row indexes per target tab to eliminate row-drift and reordering risks.
 * 2. Coalesces strictly adjacent target columns into minimal contiguous A1 ranges so untouched and
 *    user custom trailing/interleaved columns are NEVER overwritten.
 * 3. When `options.strictColumns` is true, throws an explicit error if any requested column is missing
 *    from the live sheet header instead of silently dropping it.
 * 4. Sends ONE atomic `values.batchUpdate` with `valueInputOption: 'RAW'`.
 */
export async function updateCellsByIdRaw(
  spreadsheetId: string,
  updates: CellPatchById[],
  options?: { strictColumns?: boolean },
): Promise<void> {
  if (updates.length === 0) return;
  const strictColumns = Boolean(options?.strictColumns);

  // Merge duplicate patches targeting the same (tab, id) in call order
  const mergedOrder: Array<{ tab: DataTabName; id: string; cells: Record<string, SheetCellValue> }> =
    [];
  const mergedMap = new Map<string, { tab: DataTabName; id: string; cells: Record<string, SheetCellValue> }>();

  for (const update of updates) {
    const key = `${update.tab}\u0000${update.id}`;
    const existing = mergedMap.get(key);
    if (existing) {
      Object.assign(existing.cells, update.cells);
    } else {
      const entry = { tab: update.tab, id: update.id, cells: { ...update.cells } };
      mergedMap.set(key, entry);
      mergedOrder.push(entry);
    }
  }

  const uniqueTabs = Array.from(new Set(mergedOrder.map((u) => u.tab)));
  const layouts = new Map<DataTabName, LiveTabLayout>();
  await Promise.all(
    uniqueTabs.map(async (tab) => {
      layouts.set(tab, await fetchLiveTabLayout(spreadsheetId, tab));
    }),
  );

  const data: Array<{ range: string; values: SheetCellValue[][] }> = [];
  for (const update of mergedOrder) {
    const layout = layouts.get(update.tab)!;
    const rowNumber = layout.rowById[update.id];
    if (!rowNumber) {
      throw new Error(
        `Sync check failed: record "${update.id}" not found in ${update.tab}. Please sync and retry.`,
      );
    }

    const targets: Array<{ colIdx: number; value: SheetCellValue }> = [];
    for (const [colName, value] of Object.entries(update.cells)) {
      const colIdx = layout.headerIndex.get(colName);
      if (colIdx === undefined) {
        if (strictColumns) {
          throw new Error(
            `SCHEMA_COLUMN_MISSING: Required column "${colName}" not found in ${update.tab} header row.`,
          );
        }
        continue;
      }
      targets.push({ colIdx, value });
    }

    if (targets.length === 0) continue;
    targets.sort((a, b) => a.colIdx - b.colIdx);

    // Coalesce ONLY strictly adjacent column indices; skip custom/untouched gaps completely
    let runStart = targets[0].colIdx;
    let runEnd = targets[0].colIdx;
    let runValues: SheetCellValue[] = [targets[0].value];

    const flushRun = () => {
      const startLetter = colIndexToLetter(runStart);
      const endLetter = colIndexToLetter(runEnd);
      data.push({
        range: `${update.tab}!${startLetter}${rowNumber}:${endLetter}${rowNumber}`,
        values: [runValues],
      });
    };

    for (let i = 1; i < targets.length; i++) {
      const t = targets[i];
      if (t.colIdx === runEnd + 1) {
        runEnd = t.colIdx;
        runValues.push(t.value);
      } else {
        flushRun();
        runStart = t.colIdx;
        runEnd = t.colIdx;
        runValues = [t.value];
      }
    }
    flushRun();
  }

  if (data.length === 0) return;

  await sheetsFetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data,
      }),
    },
  );
}

/**
 * Backward-compatible row update helper that maps positional `SHEET_HEADERS[tab]` values
 * by column name through `updateCellsByIdRaw` so custom columns are never clobbered.
 */
export async function updateRowsByIdRaw(
  spreadsheetId: string,
  updates: Array<{ tab: DataTabName; id: string; values: SheetCellValue[] }>,
): Promise<void> {
  if (updates.length === 0) return;
  const cellUpdates: CellPatchById[] = updates.map((u) => {
    const schemaHeaders = SHEET_HEADERS[u.tab];
    const cells: Record<string, SheetCellValue> = {};
    schemaHeaders.forEach((colName, idx) => {
      if (idx < u.values.length) {
        cells[colName] = u.values[idx];
      }
    });
    return {
      tab: u.tab,
      id: u.id,
      cells,
    };
  });
  await updateCellsByIdRaw(spreadsheetId, cellUpdates);
}

/**
 * Deletes specific 1-based sheet row numbers (>= 2) in descending order inside one `spreadsheets.batchUpdate`.
 */
export async function deleteRowNumbers(
  spreadsheetId: string,
  tab: DataTabName,
  rowNumbers: number[],
): Promise<void> {
  const uniqueDescending = Array.from(
    new Set(rowNumbers.filter((n) => Number.isInteger(n) && n >= 2)),
  ).sort((a, b) => b - a);

  if (uniqueDescending.length === 0) return;

  const structure = await getSpreadsheetStructure(spreadsheetId);
  const sheetId = structure.sheets?.find((s) => s.properties?.title === tab)?.properties?.sheetId;
  if (sheetId === undefined) {
    throw new Error(`Worksheet "${tab}" not found.`);
  }

  const requests = uniqueDescending.map((rowNum) => ({
    deleteDimension: {
      range: {
        sheetId,
        dimension: 'ROWS',
        startIndex: rowNum - 1,
        endIndex: rowNum,
      },
    },
  }));

  await sheetsFetch(`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests }),
  });
}

/**
 * Safely deletes planned duplicate `Entities` rows by re-reading the live `Entities` tab
 * right before issuing `deleteDimension`. A planned row is deleted ONLY if:
 * 1. The live row at that exact rowNumber still holds the planned losing `(entityId, entityType, normalizedName)`, AND
 * 2. At least one surviving row for `survivorEntityId` still exists at a different row number.
 * Protects against concurrent double-dedupe races deleting shifted unrelated rows or throwing 400 out-of-range.
 */
export async function deleteVerifiedDuplicateEntityRows(
  spreadsheetId: string,
  plannedDeletes: readonly PlannedDuplicateEntityDelete[],
): Promise<{ deletedRowNumbers: number[] }> {
  if (plannedDeletes.length === 0) {
    return { deletedRowNumbers: [] };
  }

  const liveRawRows = await fetchRawTabRows(spreadsheetId, 'Entities');
  const liveParsed = parseEntityRowsWithNumbers(liveRawRows);

  const liveByRow = new Map<number, EntityRecord>();
  const liveRowsById = new Map<string, Set<number>>();
  const liveCountByKey = new Map<string, number>();

  for (const item of liveParsed) {
    liveByRow.set(item.rowNumber, item.entity);
    const idSet = liveRowsById.get(item.entity.entity_id);
    if (idSet) idSet.add(item.rowNumber);
    else liveRowsById.set(item.entity.entity_id, new Set([item.rowNumber]));

    const key = `${item.entity.entity_type}\u0000${item.entity.normalized_name}`;
    liveCountByKey.set(key, (liveCountByKey.get(key) ?? 0) + 1);
  }

  // Deduplicate by rowNumber and inspect descending
  const sortedTargets = Array.from(
    new Map(plannedDeletes.map((d) => [d.rowNumber, d])).values(),
  ).sort((a, b) => b.rowNumber - a.rowNumber);

  const verifiedRowNumbers: number[] = [];
  for (const target of sortedTargets) {
    const live = liveByRow.get(target.rowNumber);
    if (!live) continue;
    if (
      live.entity_id !== target.entityId ||
      live.entity_type !== target.entityType ||
      live.normalized_name !== target.normalizedName
    ) {
      continue;
    }

    const key = `${target.entityType}\u0000${target.normalizedName}`;
    const remainingForKey = liveCountByKey.get(key) ?? 0;
    if (remainingForKey <= 1) continue;

    // Confirm a surviving row with survivorEntityId still exists at a different row number
    const survivorRows = liveRowsById.get(target.survivorEntityId);
    let hasOtherSurvivor = false;
    if (survivorRows) {
      for (const r of survivorRows) {
        if (r !== target.rowNumber) {
          hasOtherSurvivor = true;
          break;
        }
      }
    }
    if (!hasOtherSurvivor) continue;

    verifiedRowNumbers.push(target.rowNumber);
    liveCountByKey.set(key, remainingForKey - 1);
    liveRowsById.get(target.entityId)?.delete(target.rowNumber);
  }

  if (verifiedRowNumbers.length > 0) {
    await deleteRowNumbers(spreadsheetId, 'Entities', verifiedRowNumbers);
  }

  return { deletedRowNumbers: verifiedRowNumbers };
}

/**
 * Deletes ALL physical rows matching the given primary key IDs safely in descending row-index order
 * inside one `spreadsheets.batchUpdate` (ensuring duplicate rows with the same ID cannot survive deletion).
 */
export async function deleteRowsById(
  spreadsheetId: string,
  tab: DataTabName,
  ids: string[],
): Promise<void> {
  if (ids.length === 0) return;
  const layout = await fetchLiveTabLayout(spreadsheetId, tab);

  const rowNumbers: number[] = [];
  for (const id of ids) {
    const matches = layout.allRowsById[id];
    if (matches && matches.length > 0) {
      rowNumbers.push(...matches);
    }
  }

  if (rowNumbers.length === 0) return;
  await deleteRowNumbers(spreadsheetId, tab, rowNumbers);
}

/**
 * Non-destructively updates specific keys in `_Meta` (in place if present, or appended at the bottom)
 * without overwriting or resetting any untouched `_Meta` keys (such as frozen `saved_*` or folder IDs).
 */
export async function patchMetaKeysRaw(
  spreadsheetId: string,
  patch: Record<string, string>,
): Promise<void> {
  const entries = Object.entries(patch);
  if (entries.length === 0) return;

  const res = await sheetsFetch<{ values?: unknown[][] }>(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(
      '_Meta!A:B',
    )}?valueRenderOption=UNFORMATTED_VALUE`,
  );

  const existingRows = res.values ?? [];
  const rowByKey = new Map<string, number>();
  for (let i = 1; i < existingRows.length; i++) {
    const key = String(existingRows[i]?.[0] ?? '').trim();
    if (key && !rowByKey.has(key)) {
      rowByKey.set(key, i + 1);
    }
  }

  const data: Array<{ range: string; values: SheetCellValue[][] }> = [];
  let nextRowNum = Math.max(existingRows.length + 1, 2);

  if (existingRows.length === 0) {
    data.push({
      range: '_Meta!A1:B1',
      values: [['key', 'value']],
    });
  }

  for (const [key, value] of entries) {
    const existingRowNum = rowByKey.get(key);
    if (existingRowNum !== undefined) {
      data.push({
        range: `_Meta!B${existingRowNum}:B${existingRowNum}`,
        values: [[value]],
      });
    } else {
      data.push({
        range: `_Meta!A${nextRowNum}:B${nextRowNum}`,
        values: [[key, value]],
      });
      nextRowNum += 1;
    }
  }

  await sheetsFetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data,
      }),
    },
  );
}

export async function writeMetaRaw(spreadsheetId: string, meta: DatabaseMeta): Promise<void> {
  const rows = serializeMetaToRows(meta);
  await sheetsFetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data: [
          {
            range: `_Meta!A1:B${rows.length}`,
            values: rows,
          },
        ],
      }),
    },
  );
}

export const rowSerializers = {
  Orders: serializeOrderRow as (record: OrderRecord) => SheetCellValue[],
  Items: serializeItemRow as (record: ItemRecord) => SheetCellValue[],
  Shipments: serializeShipmentRow as (record: ShipmentRecord) => SheetCellValue[],
  Returns: serializeReturnRow as (record: ReturnRecord) => SheetCellValue[],
  Attachments: serializeAttachmentRow as (record: AttachmentRecord) => SheetCellValue[],
  Entities: serializeEntityRow as (record: EntityRecord) => SheetCellValue[],
};
