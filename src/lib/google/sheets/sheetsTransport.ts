import type {
  AnySheetTabName,
  CoreSheetTabName,
  DatabaseSnapshot,
  SheetRowIndexMap,
} from '../../../types/domain';
import { getValidAccessToken, invalidateCachedToken } from '../auth';
import { markCachedSessionMissingDriveScope } from '../authSessionStore';
import { isGoogleApiInsufficientScopeBody } from '../oauthScope';
import {
  buildHeaderIndex,
  colIndexToLetter,
  CORE_SHEET_TABS,
  LEGACY_SIX_CORE_TABS,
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
  isInsufficientScope?: boolean;

  constructor(message: string, status: number, options?: { isInsufficientScope?: boolean }) {
    super(message);
    this.name = 'SheetsApiError';
    this.status = status;
    if (options?.isInsufficientScope) {
      this.isInsufficientScope = true;
    }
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
    let isInsufficientScope = false;
    try {
      const errBody = (await res.json()) as { error?: { message?: string } };
      if (errBody?.error?.message) {
        message = `Sheets API (${res.status}): ${errBody.error.message}`;
      }
      if (res.status === 403 && isGoogleApiInsufficientScopeBody(errBody)) {
        isInsufficientScope = true;
        markCachedSessionMissingDriveScope();
      }
    } catch {
      // ignore
    }
    throw new SheetsApiError(message, res.status, { isInsufficientScope });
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
 * Checks whether a spreadsheet already contains all 7 required Schema v2.0 Track My Order tabs.
 */
export function hasAllCoreSchemaTabs(meta: SpreadsheetMetaResponse): boolean {
  const titles = new Set((meta.sheets ?? []).map((s) => s.properties?.title));
  return CORE_SHEET_TABS.every((tab) => titles.has(tab));
}

/**
 * Checks whether a spreadsheet contains the 6 pre-v1.5 core tabs (used to avoid destructive `_Meta`
 * re-initialization when opening a legacy 6-tab sheet that lacks `Entities`).
 */
export function hasLegacySixCoreTabs(meta: SpreadsheetMetaResponse): boolean {
  const titles = new Set((meta.sheets ?? []).map((s) => s.properties?.title));
  return LEGACY_SIX_CORE_TABS.every((tab) => titles.has(tab));
}

/**
 * Fetches Row 1 header rows for all 7 core tabs in one batch request.
 */
export async function fetchCoreTabHeaders(
  spreadsheetId: string,
): Promise<Record<CoreSheetTabName, string[]>> {
  const params = new URLSearchParams({
    valueRenderOption: 'UNFORMATTED_VALUE',
    dateTimeRenderOption: 'FORMATTED_STRING',
  });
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
 * Fetches all 7 core database tabs in ONE single HTTP request via `values.batchGet`.
 * Uses full-tab A1 ranges (`ranges=<tab>`) so custom trailing columns beyond column Z are never truncated.
 */
export async function fetchFullDatabase(
  spreadsheetId: string,
  options?: { includeEntitiesTab?: boolean },
): Promise<{
  snapshot: DatabaseSnapshot;
  rowIndexMap: SheetRowIndexMap;
  rawEntitiesRows: unknown[][];
  rawHeaders: Partial<Record<AnySheetTabName, string[]>>;
}> {
  const tabsToFetch: readonly AnySheetTabName[] =
    options?.includeEntitiesTab === false ? LEGACY_SIX_CORE_TABS : CORE_SHEET_TABS;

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
    rawEntitiesRows: rawTables.Entities ?? [],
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
  const params = new URLSearchParams({
    valueRenderOption: 'UNFORMATTED_VALUE',
    dateTimeRenderOption: 'FORMATTED_STRING',
  });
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
      )}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`,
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
