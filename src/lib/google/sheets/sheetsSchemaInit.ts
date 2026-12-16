import type {
  AnySheetTabName,
  CoreSheetTabName,
  DatabaseMeta,
} from '../../../types/domain';
import {
  ALL_SHEET_TABS,
  colIndexToLetter,
  CORE_SHEET_TABS,
  createDefaultMeta,
  PLAIN_TEXT_COLUMNS,
  serializeMetaToRows,
  SHEET_HEADERS,
  validateCoreSheetHeaderPrefixes,
  type CoreHeaderValidationResult,
  type SheetCellValue,
} from '../schema';
import {
  fetchCoreTabHeaders,
  fetchTabHeaders,
  getSpreadsheetStructure,
  hasEntitiesTab,
  SHEETS_API_BASE,
  SheetsApiError,
  sheetsFetch,
  trimTrailingEmptyCells,
  type CoreDataTabName,
  type DataTabName,
  type SpreadsheetMetaResponse,
} from './sheetsTransport';

function buildFrozenRowRequest(sheetId: number): unknown {
  return {
    updateSheetProperties: {
      properties: {
        sheetId,
        gridProperties: { frozenRowCount: 1 },
      },
      fields: 'gridProperties.frozenRowCount',
    },
  };
}

function buildHeaderStyleRepeatCellRequest(
  sheetId: number,
  startColumnIndex: number,
  endColumnIndex: number,
): unknown {
  return {
    repeatCell: {
      range: {
        sheetId,
        startRowIndex: 0,
        endRowIndex: 1,
        startColumnIndex,
        endColumnIndex,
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
  };
}

function buildPlainTextColumnRequest(sheetId: number, colIdx: number): unknown {
  return {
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
  };
}

function buildTabFormatRequests(sheetId: number, tab: AnySheetTabName): unknown[] {
  const headers = SHEET_HEADERS[tab];
  const requests: unknown[] = [
    buildFrozenRowRequest(sheetId),
    buildHeaderStyleRepeatCellRequest(sheetId, 0, headers.length),
  ];

  for (const colName of PLAIN_TEXT_COLUMNS[tab] ?? []) {
    const colIdx = headers.indexOf(colName);
    if (colIdx !== -1) {
      requests.push(buildPlainTextColumnRequest(sheetId, colIdx));
    }
  }
  return requests;
}

async function postValuesBatchUpdateRaw(
  spreadsheetId: string,
  data: Array<{ range: string; values: SheetCellValue[][] }>,
): Promise<void> {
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

async function postSpreadsheetBatchUpdate(
  spreadsheetId: string,
  requests: unknown[],
): Promise<void> {
  if (requests.length === 0) return;
  await sheetsFetch(`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests }),
  });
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

      formatRequests.push(
        buildHeaderStyleRepeatCellRequest(sheetMeta.sheetId, startAppendIdx, nextRow.length),
      );

      const plainTextSet = new Set(PLAIN_TEXT_COLUMNS[tab] ?? []);
      missing.forEach((colName, offset) => {
        if (plainTextSet.has(colName)) {
          formatRequests.push(
            buildPlainTextColumnRequest(sheetMeta.sheetId, startAppendIdx + offset),
          );
        }
      });
    }

    const startCol = colIndexToLetter(startAppendIdx);
    const endCol = colIndexToLetter(nextRow.length - 1);
    headerUpdates.push({
      range: `${tab}!${startCol}1:${endCol}1`,
      values: [missing],
    });
  }

  await postSpreadsheetBatchUpdate(spreadsheetId, [...resizeRequests, ...formatRequests]);
  if (headerUpdates.length > 0) {
    await postValuesBatchUpdateRaw(spreadsheetId, headerUpdates);
  }

  return {
    ok: true,
    updatedTabs,
    validation,
    coreHeaders,
  };
}

async function ensureEntitiesHeaderWritten(spreadsheetId: string): Promise<void> {
  const existingHeader = await fetchTabHeaders(spreadsheetId, 'Entities');
  if (existingHeader.length > 0) return;

  const entityHeaders = SHEET_HEADERS.Entities;
  const endCol = colIndexToLetter(entityHeaders.length - 1);
  await postValuesBatchUpdateRaw(spreadsheetId, [
    {
      range: `Entities!A1:${endCol}1`,
      values: [[...entityHeaders]],
    },
  ]);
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

  if (hasEntitiesTab(structure)) {
    await ensureEntitiesHeaderWritten(spreadsheetId);
    return { ok: true, created: false, validation };
  }

  const entityHeaders = SHEET_HEADERS.Entities;
  const endCol = colIndexToLetter(entityHeaders.length - 1);
  let created = false;

  try {
    await postSpreadsheetBatchUpdate(spreadsheetId, [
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
    ]);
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
      await ensureEntitiesHeaderWritten(spreadsheetId);
      return { ok: true, created: false, validation };
    }
    throw err;
  }

  const updatedStructure = await getSpreadsheetStructure(spreadsheetId);
  const sheetId = updatedStructure.sheets?.find((s) => s.properties?.title === 'Entities')
    ?.properties?.sheetId;

  if (sheetId !== undefined) {
    await postSpreadsheetBatchUpdate(spreadsheetId, buildTabFormatRequests(sheetId, 'Entities'));
  }

  await postValuesBatchUpdateRaw(spreadsheetId, [
    {
      range: `Entities!A1:${endCol}1`,
      values: [[...entityHeaders]],
    },
  ]);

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
  const existingTitles = new Set(
    (structure.sheets ?? [])
      .map((s) => s.properties?.title)
      .filter((title): title is string => title !== undefined),
  );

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
  await postSpreadsheetBatchUpdate(spreadsheetId, addRequests);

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
    if (sheetId !== undefined) {
      formatRequests.push(...buildTabFormatRequests(sheetId, tab));
    }
  }
  for (const defaultId of extraneousDefaultIds) {
    formatRequests.push({ deleteSheet: { sheetId: defaultId } });
  }
  await postSpreadsheetBatchUpdate(spreadsheetId, formatRequests);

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
  const valueData: Array<{ range: string; values: SheetCellValue[][] }> = [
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

  await postValuesBatchUpdateRaw(spreadsheetId, valueData);
  return meta;
}
