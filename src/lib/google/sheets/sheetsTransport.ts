import type {
  AnySheetTabName,
  CoreSheetTabName,
  DatabaseSnapshot,
  SheetRowIndexMap,
} from '../../../types/domain';
import { getValidAccessToken, invalidateCachedToken } from '../auth';
import {
  ALL_SHEET_TABS,
  buildHeaderIndex,
  colIndexToLetter,
  CORE_SHEET_TABS,
  parseFullDatabaseRanges,
  PRIMARY_KEY_COLUMN,
  SHEET_HEADERS,
  type SheetCellValue,
} from '../schema';

export const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';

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

export async function sheetsFetch<T>(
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

export function trimTrailingEmptyCells(row: unknown[] | undefined): string[] {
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
