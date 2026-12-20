/**
 * Thin public facade for Google Sheets Schema v2.0 headers, row codecs, entity normalization, and ID resolution.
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
  LEGACY_SIX_CORE_TABS,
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
  buildEntityMap,
  formatPaymentCardDisplayName,
  formatPaymentCardPrimaryLabel,
  isValidCardLastDigits,
  normalizeEntityName,
  normalizeEntityRecord,
  parseEntityRowsWithNumbers,
  planEntityRowDeduplication,
  sanitizeCardLastDigitsInput,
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
  getEntityCandidates,
  getEntityReferenceCounts,
  recordMatchesEntity,
  resolveOrderMerchant,
  resolveOrderPaymentCard,
  resolveReturnCarrier,
  resolveShipmentCarrier,
  type ResolvedEntityGroup,
} from './schema/entityResolutionAndReconciliation';
