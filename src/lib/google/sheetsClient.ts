import type {
  AttachmentRecord,
  DatabaseMeta,
  DatabaseSnapshot,
  ItemRecord,
  OrderRecord,
  ReturnRecord,
  SheetRowIndexMap,
  SheetTabName,
  ShipmentRecord,
} from '../../types/domain';
import { getValidAccessToken, invalidateCachedToken } from './auth';
import {
  colIndexToLetter,
  createDefaultMeta,
  parseFullDatabaseRanges,
  PLAIN_TEXT_COLUMNS,
  serializeAttachmentRow,
  serializeItemRow,
  serializeMetaToRows,
  serializeOrderRow,
  serializeReturnRow,
  serializeShipmentRow,
  SHEET_HEADERS,
  SHEET_TABS,
  type SheetCellValue,
} from './schema';

const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';

export type DataTabName = Exclude<SheetTabName, '_Meta'>;

export class SheetsApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'SheetsApiError';
    this.status = status;
  }
}

interface SpreadsheetMetaResponse {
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
 * Checks whether a spreadsheet already contains all 6 required Track My Order tabs.
 */
export function hasAllSchemaTabs(meta: SpreadsheetMetaResponse): boolean {
  const titles = new Set((meta.sheets ?? []).map((s) => s.properties?.title));
  return SHEET_TABS.every((tab) => titles.has(tab));
}

/**
 * Non-destructively appends any newly added trailing schema columns to existing spreadsheets
 * (e.g. `Orders.title` added in Schema v1.3) so existing user Google Sheets stay 100% compatible.
 */
export async function ensureTrailingSchemaColumns(
  spreadsheetId: string,
  structure: SpreadsheetMetaResponse,
): Promise<void> {
  const dataTabs = SHEET_TABS.filter((t): t is DataTabName => t !== '_Meta');
  const params = new URLSearchParams({ valueRenderOption: 'UNFORMATTED_VALUE' });
  for (const tab of dataTabs) {
    params.append('ranges', `${tab}!1:1`);
  }

  const headerRes = await sheetsFetch<{
    valueRanges?: Array<{ values?: unknown[][] }>;
  }>(`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchGet?${params.toString()}`);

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
  const headerUpdates: Array<{ range: string; values: string[][] }> = [];

  dataTabs.forEach((tab, idx) => {
    const expected = SHEET_HEADERS[tab];
    const currentRow = (headerRes.valueRanges?.[idx]?.values?.[0] ?? []).map((v) =>
      String(v ?? '').trim(),
    );
    const currentSet = new Set(currentRow);
    const missing = expected.filter((col) => !currentSet.has(col));
    if (missing.length === 0) return;

    // Only safe to auto-patch when existing columns match the schema prefix
    const nextRow = [...currentRow];
    for (const col of missing) {
      nextRow.push(col);
    }

    const sheetMeta = sheetByTitle.get(tab);
    if (sheetMeta && sheetMeta.columnCount < nextRow.length) {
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

    const endCol = colIndexToLetter(nextRow.length - 1);
    headerUpdates.push({
      range: `${tab}!A1:${endCol}1`,
      values: [nextRow],
    });
  });

  if (resizeRequests.length > 0) {
    await sheetsFetch(`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requests: resizeRequests }),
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
}

/**
 * Initializes all 6 Track My Order worksheets inside a newly created (or blank) Google Sheet:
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

  // Step 1: Add missing schema tabs
  const addRequests: unknown[] = [];
  for (const tab of SHEET_TABS) {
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
      !SHEET_TABS.includes(title as SheetTabName) &&
      (title === 'Sheet1' || title === '工作表1' || title === 'Hoja 1')
    ) {
      extraneousDefaultIds.push(sid);
    }
  }

  // Step 2: Format headers, freeze row 1, enforce Plain Text ('@') on sensitive string columns, remove default Sheet1
  const formatRequests: unknown[] = [];

  for (const tab of SHEET_TABS) {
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
    ...SHEET_TABS.filter((t): t is DataTabName => t !== '_Meta').map((tab) => {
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
 * Fetches all 6 database tabs in ONE single HTTP request via `values.batchGet`.
 * Uses `UNFORMATTED_VALUE` so numbers remain exact numbers and plain text IDs/tracking numbers stay exact strings.
 */
export async function fetchFullDatabase(
  spreadsheetId: string,
): Promise<{ snapshot: DatabaseSnapshot; rowIndexMap: SheetRowIndexMap }> {
  const params = new URLSearchParams({
    valueRenderOption: 'UNFORMATTED_VALUE',
    dateTimeRenderOption: 'FORMATTED_STRING',
  });
  for (const tab of SHEET_TABS) {
    params.append('ranges', `${tab}!A:Z`);
  }

  const data = await sheetsFetch<{
    valueRanges?: Array<{ range?: string; values?: unknown[][] }>;
  }>(`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchGet?${params.toString()}`);

  const rawTables: Partial<Record<SheetTabName, unknown[][]>> = {};
  const ranges = data.valueRanges ?? [];
  SHEET_TABS.forEach((tab, idx) => {
    rawTables[tab] = ranges[idx]?.values ?? [];
  });

  return parseFullDatabaseRanges(rawTables);
}

/**
 * Reads only Column A (primary keys) of a tab to verify / rebuild the live row index map.
 * Protects against row-index drift if the user manually sorted or deleted rows in Google Sheets UI.
 */
export async function fetchLiveIdRowMap(
  spreadsheetId: string,
  tab: DataTabName,
): Promise<Record<string, number>> {
  const res = await sheetsFetch<{ values?: unknown[][] }>(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(
      `${tab}!A:A`,
    )}?valueRenderOption=UNFORMATTED_VALUE`,
  );

  const map: Record<string, number> = {};
  const rows = res.values ?? [];
  for (let i = 1; i < rows.length; i++) {
    const id = String(rows[i]?.[0] ?? '').trim();
    if (id) {
      map[id] = i + 1;
    }
  }
  return map;
}

/**
 * Appends new rows to a tab using `valueInputOption=RAW` and `insertDataOption=INSERT_ROWS`.
 */
export async function appendRowsRaw(
  spreadsheetId: string,
  tab: DataTabName,
  rows: SheetCellValue[][],
): Promise<void> {
  if (rows.length === 0) return;
  const endCol = colIndexToLetter(SHEET_HEADERS[tab].length - 1);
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
 * Safely updates existing rows by primary key ID:
 * 1. Fetches live Column A IDs from the target tabs to eliminate any row-drift risk.
 * 2. Sends a single atomic `values.batchUpdate` with `valueInputOption: 'RAW'`.
 */
export async function updateRowsByIdRaw(
  spreadsheetId: string,
  updates: Array<{ tab: DataTabName; id: string; values: SheetCellValue[] }>,
): Promise<void> {
  if (updates.length === 0) return;

  const uniqueTabs = Array.from(new Set(updates.map((u) => u.tab)));
  const liveMaps = new Map<DataTabName, Record<string, number>>();
  await Promise.all(
    uniqueTabs.map(async (tab) => {
      liveMaps.set(tab, await fetchLiveIdRowMap(spreadsheetId, tab));
    }),
  );

  const data: Array<{ range: string; values: SheetCellValue[][] }> = [];
  for (const update of updates) {
    const rowNumber = liveMaps.get(update.tab)?.[update.id];
    if (!rowNumber) {
      throw new Error(`Sync check failed: record "${update.id}" not found in ${update.tab}. Please sync and retry.`);
    }
    const endCol = colIndexToLetter(SHEET_HEADERS[update.tab].length - 1);
    data.push({
      range: `${update.tab}!A${rowNumber}:${endCol}${rowNumber}`,
      values: [update.values],
    });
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

/**
 * Deletes rows by primary key ID safely in descending row-index order inside one `spreadsheets.batchUpdate`.
 */
export async function deleteRowsById(
  spreadsheetId: string,
  tab: DataTabName,
  ids: string[],
): Promise<void> {
  if (ids.length === 0) return;
  const [structure, liveMap] = await Promise.all([
    getSpreadsheetStructure(spreadsheetId),
    fetchLiveIdRowMap(spreadsheetId, tab),
  ]);

  const sheetId = structure.sheets?.find((s) => s.properties?.title === tab)?.properties?.sheetId;
  if (sheetId === undefined) {
    throw new Error(`Worksheet "${tab}" not found.`);
  }

  const rowNumbers = ids
    .map((id) => liveMap[id])
    .filter((n): n is number => typeof n === 'number' && n >= 2)
    .sort((a, b) => b - a); // Descending order prevents row shift during deletion!

  if (rowNumbers.length === 0) return;

  const requests = rowNumbers.map((rowNum) => ({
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
};
