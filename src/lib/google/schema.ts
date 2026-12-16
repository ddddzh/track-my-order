/**
 * Thin public facade for Google Sheets Schema v1.5 headers, row codecs, entity IDs, and RC2 reconciliation.
 * Sub-modules under `./schema/` depend strictly downward and never import this facade.
 */

export {
  ALL_SHEET_TABS,
  buildHeaderIndex,
  colIndexToLetter,
  compareSchemaVersion,
  CORE_HEADER_PREFIXES,
  CORE_SHEET_TABS,
  createDefaultMeta,
  OPTIONAL_SHEET_TABS,
  PLAIN_TEXT_COLUMNS,
  PRIMARY_KEY_COLUMN,
  SCHEMA_VERSION,
  serializeMetaToRows,
  SHEET_HEADERS,
  SHEET_TABS,
  validateCoreSheetHeaderPrefixes,
  type CoreHeaderValidationResult,
  type SheetCellValue,
} from './schema/headersAndValidation';

export {
  allocateDeterministicEntityId,
  buildEntityMap,
  createDeterministicEntityId,
  isEntitiesInitialized,
  makeIgnoredUnlinkedKey,
  normalizeEntityName,
  parseEntityRowsWithNumbers,
  planEntityRowDeduplication,
  sha256Hex,
  type PlannedDuplicateEntityDelete,
} from './schema/entityIdsAndDedupe';

export {
  attachmentRecordToMap,
  entityRecordToMap,
  itemRecordToMap,
  orderRecordToMap,
  parseFullDatabaseRanges,
  returnRecordToMap,
  serializeAttachmentRow,
  serializeEntityRow,
  serializeItemRow,
  serializeOrderRow,
  serializeRecordForHeaders,
  serializeReturnRow,
  serializeShipmentRow,
  shipmentRecordToMap,
} from './schema/rowCodec';

export {
  countEntityReferences,
  countReconciliationIssuesByType,
  detectReconciliationIssues,
  getEntityCandidates,
  getEntityReferenceCounts,
  recordMatchesEntity,
  resolveOrderMerchant,
  resolveOrderPaymentCard,
  resolveReturnCarrier,
  resolveShipmentCarrier,
  type ResolvedEntityGroup,
} from './schema/entityResolutionAndReconciliation';
