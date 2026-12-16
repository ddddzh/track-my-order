import type {
  AnySheetTabName,
  CoreSheetTabName,
  DatabaseMeta,
  OptionalSheetTabName,
} from '../../../types/domain';
import { nowIso } from '../../id';

export const SCHEMA_VERSION = '1.5';

export const CORE_SHEET_TABS: readonly CoreSheetTabName[] = [
  '_Meta',
  'Orders',
  'Items',
  'Shipments',
  'Returns',
  'Attachments',
];

export const OPTIONAL_SHEET_TABS: readonly OptionalSheetTabName[] = ['Entities'];

export const ALL_SHEET_TABS: readonly AnySheetTabName[] = [
  ...CORE_SHEET_TABS,
  ...OPTIONAL_SHEET_TABS,
];

/**
 * Backward-compatible export containing the 6 core schema tabs.
 * Legacy v1.0-v1.4 spreadsheets are recognized via `CORE_SHEET_TABS` so they
 * never trigger destructive `_Meta` re-initialization or block read-only users.
 */
export const SHEET_TABS: CoreSheetTabName[] = [...CORE_SHEET_TABS];

export const SHEET_HEADERS: Record<AnySheetTabName, readonly string[]> = {
  _Meta: ['key', 'value'],
  Orders: [
    'order_id',
    'merchant',
    'order_number',
    'order_date',
    'total_amount',
    'card',
    'status_override',
    'return_window_days',
    'return_window_anchor',
    'return_deadline',
    'attachments_folder_id',
    'notes',
    'created_at',
    'updated_at',
    'title',
    'merchant_id',
    'payment_card_id',
  ],
  Items: [
    'item_id',
    'order_id',
    'category',
    'name',
    'variant',
    'sku',
    'size',
    'quantity',
    'unit_price',
    'image_url',
    'shipment_id',
    'decision',
    'return_id',
    'notes',
    'updated_at',
  ],
  Shipments: [
    'shipment_id',
    'order_id',
    'label',
    'carrier',
    'tracking_number',
    'tracking_url',
    'status',
    'ship_date',
    'deliver_date',
    'notes',
    'updated_at',
    'carrier_id',
  ],
  Returns: [
    'return_id',
    'order_id',
    'return_method',
    'rma_number',
    'carrier',
    'tracking_number',
    'tracking_url',
    'status',
    'requested_date',
    'packed_date',
    'ship_date',
    'deliver_date',
    'completed_date',
    'refunded_date',
    'refund_amount',
    'notes',
    'updated_at',
    'carrier_id',
  ],
  Attachments: [
    'attachment_id',
    'order_id',
    'target_type',
    'target_id',
    'category',
    'file_name',
    'mime_type',
    'file_size',
    'drive_file_id',
    'web_view_link',
    'uploaded_by',
    'created_at',
    'notes',
  ],
  Entities: [
    'entity_id',
    'entity_type',
    'name',
    'normalized_name',
    'status',
    'notes',
    'created_at',
    'updated_at',
  ],
};

/**
 * Expected core column header prefixes shared across all Track My Order schema versions (v1.0-v1.5).
 * Trailing schema additions (`Orders.title`, `Orders.merchant_id`, `Orders.payment_card_id`,
 * `Shipments.carrier_id`, `Returns.carrier_id`) and any user custom trailing columns come after these prefixes.
 */
export const CORE_HEADER_PREFIXES: Record<CoreSheetTabName, readonly string[]> = {
  _Meta: ['key', 'value'],
  Orders: [
    'order_id',
    'merchant',
    'order_number',
    'order_date',
    'total_amount',
    'card',
    'status_override',
    'return_window_days',
    'return_window_anchor',
    'return_deadline',
    'attachments_folder_id',
    'notes',
    'created_at',
    'updated_at',
  ],
  Items: SHEET_HEADERS.Items,
  Shipments: [
    'shipment_id',
    'order_id',
    'label',
    'carrier',
    'tracking_number',
    'tracking_url',
    'status',
    'ship_date',
    'deliver_date',
    'notes',
    'updated_at',
  ],
  Returns: [
    'return_id',
    'order_id',
    'return_method',
    'rma_number',
    'carrier',
    'tracking_number',
    'tracking_url',
    'status',
    'requested_date',
    'packed_date',
    'ship_date',
    'deliver_date',
    'completed_date',
    'refunded_date',
    'refund_amount',
    'notes',
    'updated_at',
  ],
  Attachments: SHEET_HEADERS.Attachments,
};

export const PRIMARY_KEY_COLUMN: Record<Exclude<AnySheetTabName, '_Meta'>, string> = {
  Orders: 'order_id',
  Items: 'item_id',
  Shipments: 'shipment_id',
  Returns: 'return_id',
  Attachments: 'attachment_id',
  Entities: 'entity_id',
};

export const PLAIN_TEXT_COLUMNS: Partial<Record<AnySheetTabName, readonly string[]>> = {
  Orders: [
    'order_id',
    'order_number',
    'order_date',
    'return_deadline',
    'attachments_folder_id',
    'merchant_id',
    'payment_card_id',
  ],
  Items: ['item_id', 'order_id', 'sku', 'size', 'image_url', 'shipment_id', 'return_id'],
  Shipments: [
    'shipment_id',
    'order_id',
    'tracking_number',
    'ship_date',
    'deliver_date',
    'carrier_id',
  ],
  Returns: [
    'return_id',
    'order_id',
    'rma_number',
    'tracking_number',
    'requested_date',
    'packed_date',
    'ship_date',
    'deliver_date',
    'completed_date',
    'refunded_date',
    'carrier_id',
  ],
  Attachments: ['attachment_id', 'order_id', 'target_id', 'drive_file_id'],
  Entities: ['entity_id'],
};

export type SheetCellValue = string | number;

export function str(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val);
}

export function nullableNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const cleaned = String(val).replace(/[$,\s]/g, '');
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

export function positiveInt(val: unknown, fallback = 1): number {
  const num = nullableNumber(val);
  if (num === null || num < 1) return fallback;
  return Math.round(num);
}

export function compareSchemaVersion(a: string | undefined, b: string): number {
  const pa = (a ?? '')
    .trim()
    .split('.')
    .map((part) => Number.parseInt(part, 10) || 0);
  const pb = b
    .trim()
    .split('.')
    .map((part) => Number.parseInt(part, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da !== db) return da < db ? -1 : 1;
  }
  return 0;
}

interface CoreHeaderValidationMismatch {
  tab: CoreSheetTabName;
  expectedPrefix: readonly string[];
  actualHeaders: string[];
  mismatchIndex: number;
  reason: string;
}

export interface CoreHeaderValidationResult {
  ok: boolean;
  mismatches: CoreHeaderValidationMismatch[];
}

/**
 * Validates that all 6 core tabs start with the expected core header prefixes before
 * creating `Entities` or appending foreign-key columns (`merchant_id`, `payment_card_id`, `carrier_id`).
 */
export function validateCoreSheetHeaderPrefixes(
  headersByTab: Partial<Record<CoreSheetTabName, unknown[]>>,
): CoreHeaderValidationResult {
  const mismatches: CoreHeaderValidationMismatch[] = [];

  for (const tab of CORE_SHEET_TABS) {
    const expectedPrefix = CORE_HEADER_PREFIXES[tab];
    const rawRow = headersByTab[tab];
    const actualHeaders = (rawRow ?? []).map((cell) => str(cell).trim());

    if (actualHeaders.length < expectedPrefix.length) {
      mismatches.push({
        tab,
        expectedPrefix,
        actualHeaders,
        mismatchIndex: actualHeaders.length,
        reason: `Tab "${tab}" has ${actualHeaders.length} header column(s), expected at least ${expectedPrefix.length}.`,
      });
      continue;
    }

    for (let i = 0; i < expectedPrefix.length; i++) {
      if (actualHeaders[i] !== expectedPrefix[i]) {
        mismatches.push({
          tab,
          expectedPrefix,
          actualHeaders,
          mismatchIndex: i,
          reason: `Tab "${tab}" column ${i + 1} is "${actualHeaders[i]}", expected "${expectedPrefix[i]}".`,
        });
        break;
      }
    }
  }

  return {
    ok: mismatches.length === 0,
    mismatches,
  };
}

export function buildHeaderIndex(
  headerRow: unknown[] | undefined,
  fallbackHeaders: readonly string[],
): Map<string, number> {
  const map = new Map<string, number>();
  const source =
    headerRow && headerRow.length > 0
      ? headerRow.map((h) => String(h ?? '').trim())
      : [...fallbackHeaders];
  source.forEach((name, idx) => {
    // Keep the first occurrence so an accidental duplicate trailing header never shadows a core column
    if (name && !map.has(name)) {
      map.set(name, idx);
    }
  });
  return map;
}

export function readCol(row: unknown[], headerIndex: Map<string, number>, colName: string): unknown {
  const idx = headerIndex.get(colName);
  if (idx === undefined || idx >= row.length) return '';
  return row[idx];
}

export function createDefaultMeta(
  rootFolderId = '',
  attachmentsFolderId = '',
  imagesFolderId = '',
): DatabaseMeta {
  const now = nowIso();
  return {
    schema_version: SCHEMA_VERSION,
    root_folder_id: rootFolderId,
    attachments_folder_id: attachmentsFolderId,
    images_folder_id: imagesFolderId,
    saved_cards: [],
    saved_merchants: [],
    saved_carriers: [],
    ignored_unlinked: [],
    created_at: now,
    updated_at: now,
  };
}

export function serializeMetaToRows(meta: DatabaseMeta): SheetCellValue[][] {
  return [
    ['key', 'value'],
    ['schema_version', meta.schema_version || SCHEMA_VERSION],
    ['root_folder_id', meta.root_folder_id || ''],
    ['attachments_folder_id', meta.attachments_folder_id || ''],
    ['images_folder_id', meta.images_folder_id || ''],
    ['saved_cards', JSON.stringify(meta.saved_cards ?? [])],
    ['saved_merchants', JSON.stringify(meta.saved_merchants ?? [])],
    ['saved_carriers', JSON.stringify(meta.saved_carriers ?? [])],
    ['ignored_unlinked', JSON.stringify(meta.ignored_unlinked ?? [])],
    ['created_at', meta.created_at || nowIso()],
    ['updated_at', meta.updated_at || nowIso()],
  ];
}

function parseJsonStringArray(raw: string | undefined): string[] {
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function parseMetaRows(rows: unknown[][] | undefined): DatabaseMeta {
  const meta = createDefaultMeta();
  if (!rows || rows.length < 2) return meta;

  const kv = new Map<string, string>();
  for (let i = 1; i < rows.length; i++) {
    const key = str(rows[i]?.[0]).trim();
    const value = str(rows[i]?.[1]);
    if (key) kv.set(key, value);
  }

  // If `_Meta` rows exist without a `schema_version` key, treat as legacy v1.0 rather than latest
  meta.schema_version = kv.get('schema_version') || '1.0';
  meta.root_folder_id = kv.get('root_folder_id') || '';
  meta.attachments_folder_id = kv.get('attachments_folder_id') || '';
  meta.images_folder_id = kv.get('images_folder_id') || '';
  meta.created_at = kv.get('created_at') || meta.created_at;
  meta.updated_at = kv.get('updated_at') || meta.updated_at;
  meta.saved_cards = parseJsonStringArray(kv.get('saved_cards'));
  meta.saved_merchants = parseJsonStringArray(kv.get('saved_merchants'));
  meta.saved_carriers = parseJsonStringArray(kv.get('saved_carriers'));
  meta.ignored_unlinked = parseJsonStringArray(kv.get('ignored_unlinked'));

  return meta;
}

export function colIndexToLetter(index: number): string {
  let n = index + 1;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}
