/**
 * Thin public facade for Google Sheets API v4 transport, schema initialization, and anti-drift RAW CRUD.
 * Sub-modules under `./sheets/` depend strictly downward and never import this facade.
 */

export {
  fetchCoreTabHeaders,
  fetchFullDatabase,
  fetchRawTabRows,
  getSpreadsheetStructure,
  hasAllCoreSchemaTabs,
  hasEntitiesTab,
  SheetsApiError,
  type CellPatchById,
  type CoreDataTabName,
  type DataTabName,
} from './sheets/sheetsTransport';

export {
  ensureEntitiesTab,
  ensureTrailingSchemaColumns,
  initializeDatabaseSpreadsheet,
} from './sheets/sheetsSchemaInit';

export {
  appendRecordsRaw,
  deleteRowsById,
  deleteVerifiedDuplicateEntityRows,
  patchMetaKeysRaw,
  updateCellsByIdRaw,
} from './sheets/sheetsCrudRaw';
