import type { EntityRecord } from '../../../types/domain';
import {
  colIndexToLetter,
  parseEntityRowsWithNumbers,
  serializeRecordForHeaders,
  SHEET_HEADERS,
  type PlannedDuplicateEntityDelete,
  type SheetCellValue,
} from '../schema';
import {
  fetchLiveTabLayout,
  fetchRawTabRows,
  fetchTabHeaders,
  getSpreadsheetStructure,
  SHEETS_API_BASE,
  sheetsFetch,
  type CellPatchById,
  type DataTabName,
  type LiveTabLayout,
} from './sheetsTransport';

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

function mergeDuplicateCellPatches(updates: readonly CellPatchById[]): CellPatchById[] {
  const mergedOrder: CellPatchById[] = [];
  const mergedMap = new Map<string, CellPatchById>();

  for (const update of updates) {
    const key = `${update.tab}\u0000${update.id}`;
    const existing = mergedMap.get(key);
    if (existing) {
      Object.assign(existing.cells, update.cells);
    } else {
      const entry: CellPatchById = { tab: update.tab, id: update.id, cells: { ...update.cells } };
      mergedMap.set(key, entry);
      mergedOrder.push(entry);
    }
  }
  return mergedOrder;
}

function buildContiguousCellRangesForRow(
  update: CellPatchById,
  layout: LiveTabLayout,
  strictColumns: boolean,
): Array<{ range: string; values: SheetCellValue[][] }> {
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

  if (targets.length === 0) return [];
  targets.sort((a, b) => a.colIdx - b.colIdx);

  const ranges: Array<{ range: string; values: SheetCellValue[][] }> = [];
  let runStart = targets[0].colIdx;
  let runEnd = targets[0].colIdx;
  let runValues: SheetCellValue[] = [targets[0].value];

  const flushRun = () => {
    const startLetter = colIndexToLetter(runStart);
    const endLetter = colIndexToLetter(runEnd);
    ranges.push({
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
  return ranges;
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
  const mergedOrder = mergeDuplicateCellPatches(updates);

  const uniqueTabs = Array.from(new Set(mergedOrder.map((u) => u.tab)));
  const layouts = new Map<DataTabName, LiveTabLayout>();
  await Promise.all(
    uniqueTabs.map(async (tab) => {
      layouts.set(tab, await fetchLiveTabLayout(spreadsheetId, tab));
    }),
  );

  const data: Array<{ range: string; values: SheetCellValue[][] }> = [];
  for (const update of mergedOrder) {
    data.push(...buildContiguousCellRangesForRow(update, layouts.get(update.tab)!, strictColumns));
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
 * Deletes specific 1-based sheet row numbers (>= 2) in descending order inside one `spreadsheets.batchUpdate`.
 */
async function deleteRowNumbers(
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

function hasSurvivingRowOtherThan(
  rowsForSurvivor: ReadonlySet<number> | undefined,
  excludedRowNumber: number,
): boolean {
  if (!rowsForSurvivor) return false;
  for (const r of rowsForSurvivor) {
    if (r !== excludedRowNumber) return true;
  }
  return false;
}

/**
 * Safely deletes planned physical duplicate `Entities` rows (Pass 1) by re-reading the live `Entities` tab
 * right before issuing `deleteDimension`. A planned row is deleted ONLY if:
 * 1. The live row at that exact rowNumber still holds the planned `entityId`, AND
 * 2. At least one other surviving row with that exact `entityId` still exists at a different row number.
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

  for (const item of liveParsed) {
    liveByRow.set(item.rowNumber, item.entity);
    const idSet = liveRowsById.get(item.entity.entity_id);
    if (idSet) idSet.add(item.rowNumber);
    else liveRowsById.set(item.entity.entity_id, new Set([item.rowNumber]));
  }

  const sortedTargets = Array.from(
    new Map(plannedDeletes.map((d) => [d.rowNumber, d])).values(),
  ).sort((a, b) => b.rowNumber - a.rowNumber);

  const verifiedRowNumbers: number[] = [];
  for (const target of sortedTargets) {
    const live = liveByRow.get(target.rowNumber);
    if (!live || live.entity_id !== target.entityId) {
      continue;
    }

    const idRows = liveRowsById.get(target.entityId);
    if (!idRows || idRows.size <= 1) continue;
    if (!hasSurvivingRowOtherThan(idRows, target.rowNumber)) {
      continue;
    }

    verifiedRowNumbers.push(target.rowNumber);
    idRows.delete(target.rowNumber);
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

/**
 * Safely deletes deprecated `_Meta` key rows by re-reading live `_Meta!A:B`, verifying Column A
 * key names (`rowNum >= 2`), and deleting matching rows in strictly descending row order.
 */
export async function deleteMetaKeysRaw(
  spreadsheetId: string,
  keysToDelete: readonly string[],
): Promise<{ deletedKeys: string[] }> {
  const targetKeys = new Set(keysToDelete.map((k) => k.trim()).filter(Boolean));
  if (targetKeys.size === 0) return { deletedKeys: [] };

  const res = await sheetsFetch<{ values?: unknown[][] }>(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(
      '_Meta!A:B',
    )}?valueRenderOption=UNFORMATTED_VALUE`,
  );

  const existingRows = res.values ?? [];
  const matches: Array<{ rowNumber: number; key: string }> = [];
  for (let i = 1; i < existingRows.length; i++) {
    const key = String(existingRows[i]?.[0] ?? '').trim();
    if (key && targetKeys.has(key)) {
      matches.push({ rowNumber: i + 1, key });
    }
  }

  if (matches.length === 0) return { deletedKeys: [] };

  const structure = await getSpreadsheetStructure(spreadsheetId);
  const metaSheetId = structure.sheets?.find((s) => s.properties?.title === '_Meta')?.properties
    ?.sheetId;
  if (metaSheetId === undefined) return { deletedKeys: [] };

  matches.sort((a, b) => b.rowNumber - a.rowNumber);
  const requests = matches.map((m) => ({
    deleteDimension: {
      range: {
        sheetId: metaSheetId,
        dimension: 'ROWS',
        startIndex: m.rowNumber - 1,
        endIndex: m.rowNumber,
      },
    },
  }));

  await sheetsFetch(`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests }),
  });

  return { deletedKeys: matches.map((m) => m.key) };
}
