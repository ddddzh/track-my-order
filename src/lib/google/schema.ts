import type {
  AnySheetTabName,
  AttachmentCategory,
  AttachmentRecord,
  AttachmentTargetType,
  CoreSheetTabName,
  DatabaseMeta,
  DatabaseSnapshot,
  EntityCandidate,
  EntityRecord,
  EntityReferenceBreakdown,
  EntityStatus,
  EntityType,
  ItemDecision,
  ItemRecord,
  MismatchReconciliationIssue,
  OptionalSheetTabName,
  OrderRecord,
  OrderStatusOverride,
  ReconciliationIssue,
  ReconciliationRecordRef,
  ReturnMethod,
  ReturnRecord,
  ReturnStatus,
  ReturnWindowAnchor,
  SheetRowIndexMap,
  ShipmentRecord,
  ShipmentStatus,
  UnlinkedReconciliationIssue,
} from '../../types/domain';
import { nowIso } from '../id';
import { ALL_ATTACHMENT_CATEGORIES } from '../attachmentTags';
import { sanitizeExternalHttpUrl } from '../attachmentPreview';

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
  Shipments: ['shipment_id', 'order_id', 'tracking_number', 'ship_date', 'deliver_date', 'carrier_id'],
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

function str(val: unknown): string {
  if (val === null || val === undefined) return '';
  return String(val);
}

function nullableNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const cleaned = String(val).replace(/[$,\s]/g, '');
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

function positiveInt(val: unknown, fallback = 1): number {
  const num = nullableNumber(val);
  if (num === null || num < 1) return fallback;
  return Math.round(num);
}

export function normalizeEntityName(raw: string): string {
  return raw.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/**
 * Synchronous, dependency-free FIPS 180-4 SHA-256 returning lowercase hex.
 */
export function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 =
        ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^
        ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^
        (w[i - 15] >>> 3);
      const s1 =
        ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^
        ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^
        (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

const ENTITY_ID_PREFIX: Record<EntityType, string> = {
  merchant: 'ent_mer',
  carrier: 'ent_car',
  payment_card: 'ent_crd',
};

/**
 * Generates a deterministic hash ID incorporating `entity_type` and normalized name.
 * Optional `collisionIndex` (>0) provides a deterministic suffix when guarded against ID collisions.
 */
export function createDeterministicEntityId(
  entityType: EntityType,
  nameOrNormalized: string,
  collisionIndex = 0,
): string {
  const normalized = normalizeEntityName(nameOrNormalized);
  const hash12 = sha256Hex(`${entityType}\u0000${normalized}`).slice(0, 12);
  const base = `${ENTITY_ID_PREFIX[entityType]}_${hash12}`;
  return collisionIndex > 0 ? `${base}_${collisionIndex}` : base;
}

/**
 * Allocates a deterministic entity ID with collision guard:
 * - If an entity with the exact same `(entity_type, normalized_name)` already exists, returns its ID.
 * - If the base hash ID is already occupied by a different entity (e.g. hash collision or prior rename),
 *   deterministically increments the collision suffix until a free ID is found.
 */
export function allocateDeterministicEntityId(
  entityType: EntityType,
  nameOrNormalized: string,
  existingEntities: readonly EntityRecord[],
): string {
  const normalized = normalizeEntityName(nameOrNormalized);
  const exactExisting = existingEntities.find(
    (e) =>
      e.entity_type === entityType &&
      normalizeEntityName(e.normalized_name || e.name) === normalized,
  );
  if (exactExisting) {
    return exactExisting.entity_id;
  }

  const usedIds = new Set(existingEntities.map((e) => e.entity_id));
  for (let idx = 0; idx < 10_000; idx++) {
    const candidate = createDeterministicEntityId(entityType, normalized, idx);
    if (!usedIds.has(candidate)) {
      return candidate;
    }
  }
  throw new Error(`Unable to allocate deterministic entity ID for ${entityType}:${normalized}`);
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

export function makeIgnoredUnlinkedKey(entityType: EntityType, nameOrNormalized: string): string {
  return `${entityType}:${normalizeEntityName(nameOrNormalized)}`;
}

export function isEntitiesInitialized(snapshot: DatabaseSnapshot): boolean {
  if (
    snapshot.schemaMigrationStatus?.status === 'header_validation_failed' ||
    snapshot.schemaMigrationStatus?.status === 'migration_failed'
  ) {
    return false;
  }
  if (snapshot.hasEntitiesTab !== undefined) {
    return snapshot.hasEntitiesTab;
  }
  return (
    (snapshot.entities?.length ?? 0) > 0 ||
    compareSchemaVersion(snapshot.meta.schema_version, '1.5') >= 0
  );
}

export interface CoreHeaderValidationMismatch {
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

function readCol(row: unknown[], headerIndex: Map<string, number>, colName: string): unknown {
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

  try {
    const cards = JSON.parse(kv.get('saved_cards') || '[]');
    if (Array.isArray(cards)) meta.saved_cards = cards.map(String).filter(Boolean);
  } catch {
    meta.saved_cards = [];
  }

  try {
    const merchants = JSON.parse(kv.get('saved_merchants') || '[]');
    if (Array.isArray(merchants)) meta.saved_merchants = merchants.map(String).filter(Boolean);
  } catch {
    meta.saved_merchants = [];
  }

  try {
    const carriers = JSON.parse(kv.get('saved_carriers') || '[]');
    if (Array.isArray(carriers)) meta.saved_carriers = carriers.map(String).filter(Boolean);
  } catch {
    meta.saved_carriers = [];
  }

  try {
    const ignored = JSON.parse(kv.get('ignored_unlinked') || '[]');
    if (Array.isArray(ignored)) meta.ignored_unlinked = ignored.map(String).filter(Boolean);
  } catch {
    meta.ignored_unlinked = [];
  }

  return meta;
}

export function orderRecordToMap(order: OrderRecord): Record<string, SheetCellValue> {
  return {
    order_id: order.order_id,
    merchant: order.merchant,
    order_number: order.order_number,
    order_date: order.order_date,
    total_amount: order.total_amount === null ? '' : order.total_amount,
    card: order.card,
    status_override: order.status_override,
    return_window_days: order.return_window_days === null ? '' : order.return_window_days,
    return_window_anchor: order.return_window_anchor,
    return_deadline: order.return_deadline,
    attachments_folder_id: order.attachments_folder_id,
    notes: order.notes,
    created_at: order.created_at,
    updated_at: order.updated_at,
    title: order.title || '',
    merchant_id: order.merchant_id || '',
    payment_card_id: order.payment_card_id || '',
  };
}

export function itemRecordToMap(item: ItemRecord): Record<string, SheetCellValue> {
  return {
    item_id: item.item_id,
    order_id: item.order_id,
    category: item.category,
    name: item.name,
    variant: item.variant,
    sku: item.sku,
    size: item.size,
    quantity: positiveInt(item.quantity, 1),
    unit_price: item.unit_price === null ? '' : item.unit_price,
    image_url: item.image_url,
    shipment_id: item.shipment_id,
    decision: item.decision,
    return_id: item.return_id,
    notes: item.notes,
    updated_at: item.updated_at,
  };
}

export function shipmentRecordToMap(s: ShipmentRecord): Record<string, SheetCellValue> {
  return {
    shipment_id: s.shipment_id,
    order_id: s.order_id,
    label: s.label,
    carrier: s.carrier,
    tracking_number: s.tracking_number,
    tracking_url: s.tracking_url,
    status: s.status,
    ship_date: s.ship_date,
    deliver_date: s.deliver_date,
    notes: s.notes,
    updated_at: s.updated_at,
    carrier_id: s.carrier_id || '',
  };
}

export function returnRecordToMap(r: ReturnRecord): Record<string, SheetCellValue> {
  return {
    return_id: r.return_id,
    order_id: r.order_id,
    return_method: r.return_method,
    rma_number: r.rma_number,
    carrier: r.carrier,
    tracking_number: r.tracking_number,
    tracking_url: r.tracking_url,
    status: r.status,
    requested_date: r.requested_date,
    packed_date: r.packed_date,
    ship_date: r.ship_date,
    deliver_date: r.deliver_date,
    completed_date: r.completed_date,
    refunded_date: r.refunded_date,
    refund_amount: r.refund_amount === null ? '' : r.refund_amount,
    notes: r.notes,
    updated_at: r.updated_at,
    carrier_id: r.carrier_id || '',
  };
}

export function attachmentRecordToMap(a: AttachmentRecord): Record<string, SheetCellValue> {
  return {
    attachment_id: a.attachment_id,
    order_id: a.order_id,
    target_type: a.target_type,
    target_id: a.target_id,
    category: a.category,
    file_name: a.file_name,
    mime_type: a.mime_type,
    file_size: Math.max(0, Number(a.file_size) || 0),
    drive_file_id: a.drive_file_id,
    web_view_link: a.web_view_link,
    uploaded_by: a.uploaded_by,
    created_at: a.created_at,
    notes: a.notes,
  };
}

export function entityRecordToMap(e: EntityRecord): Record<string, SheetCellValue> {
  return {
    entity_id: e.entity_id,
    entity_type: e.entity_type,
    name: e.name,
    normalized_name: normalizeEntityName(e.normalized_name || e.name),
    status: e.status,
    notes: e.notes,
    created_at: e.created_at,
    updated_at: e.updated_at,
  };
}

export const recordToColumnMap = {
  Orders: orderRecordToMap,
  Items: itemRecordToMap,
  Shipments: shipmentRecordToMap,
  Returns: returnRecordToMap,
  Attachments: attachmentRecordToMap,
  Entities: entityRecordToMap,
};

/**
 * Maps a column-name dictionary to an ordered row array matching the live sheet headers.
 * Any user custom columns receive `''` on newly appended rows so schema columns never shift.
 */
export function serializeRecordForHeaders(
  recordMap: Record<string, SheetCellValue>,
  headers: readonly string[],
): SheetCellValue[] {
  return headers.map((col) => {
    const trimmed = col.trim();
    return Object.prototype.hasOwnProperty.call(recordMap, trimmed) ? recordMap[trimmed] : '';
  });
}

export function serializeOrderRow(order: OrderRecord): SheetCellValue[] {
  return serializeRecordForHeaders(orderRecordToMap(order), SHEET_HEADERS.Orders);
}

export function serializeItemRow(item: ItemRecord): SheetCellValue[] {
  return serializeRecordForHeaders(itemRecordToMap(item), SHEET_HEADERS.Items);
}

export function serializeShipmentRow(s: ShipmentRecord): SheetCellValue[] {
  return serializeRecordForHeaders(shipmentRecordToMap(s), SHEET_HEADERS.Shipments);
}

export function serializeReturnRow(r: ReturnRecord): SheetCellValue[] {
  return serializeRecordForHeaders(returnRecordToMap(r), SHEET_HEADERS.Returns);
}

export function serializeAttachmentRow(a: AttachmentRecord): SheetCellValue[] {
  return serializeRecordForHeaders(attachmentRecordToMap(a), SHEET_HEADERS.Attachments);
}

export function serializeEntityRow(e: EntityRecord): SheetCellValue[] {
  return serializeRecordForHeaders(entityRecordToMap(e), SHEET_HEADERS.Entities);
}

const VALID_OVERRIDES = new Set<OrderStatusOverride>(['', 'cancelled', 'archived']);
const VALID_ANCHORS = new Set<ReturnWindowAnchor>(['', 'order', 'shipment', 'delivery']);
const VALID_DECISIONS = new Set<ItemDecision>(['undecided', 'keep', 'return', 'cancelled']);
const VALID_SHIPMENT_STATUS = new Set<ShipmentStatus>(['pending', 'shipped', 'delivered']);
const VALID_RETURN_METHOD = new Set<ReturnMethod>(['mail', 'in_store']);
const VALID_RETURN_STATUS = new Set<ReturnStatus>([
  'pending',
  'requested',
  'packed',
  'shipped',
  'delivered',
  'return_completed',
  'refunded',
]);
const VALID_TARGET_TYPES = new Set<AttachmentTargetType>(['order', 'shipment', 'return', 'item']);
const VALID_ATT_CATEGORIES = new Set<AttachmentCategory>(ALL_ATTACHMENT_CATEGORIES);
const VALID_ENTITY_TYPES = new Set<EntityType>(['merchant', 'carrier', 'payment_card']);
const VALID_ENTITY_STATUS = new Set<EntityStatus>(['active', 'archived']);

export function buildEntityMap(entities: readonly EntityRecord[]): Map<string, EntityRecord> {
  const map = new Map<string, EntityRecord>();
  for (const entity of entities) {
    if (entity.entity_id && !map.has(entity.entity_id)) {
      map.set(entity.entity_id, entity);
    }
  }
  return map;
}

export interface ParsedEntityRowWithNumber {
  rowNumber: number;
  entity: EntityRecord;
}

export function parseEntityRowsWithNumbers(
  entityRows: unknown[][] | undefined,
): ParsedEntityRowWithNumber[] {
  if (!entityRows || entityRows.length < 2) return [];
  const header = buildHeaderIndex(entityRows[0], SHEET_HEADERS.Entities);
  const parsed: ParsedEntityRowWithNumber[] = [];

  for (let i = 1; i < entityRows.length; i++) {
    const row = entityRows[i] ?? [];
    const entityId = str(readCol(row, header, 'entity_id')).trim();
    const rawType = str(readCol(row, header, 'entity_type')).trim() as EntityType;
    const name = str(readCol(row, header, 'name')).trim();
    if (!entityId || !name || !VALID_ENTITY_TYPES.has(rawType)) continue;

    const rawStatus = str(readCol(row, header, 'status')).trim().toLowerCase() as EntityStatus;
    const normalized = normalizeEntityName(name);

    parsed.push({
      rowNumber: i + 1,
      entity: {
        entity_id: entityId,
        entity_type: rawType,
        name,
        normalized_name: normalized,
        status: VALID_ENTITY_STATUS.has(rawStatus) ? rawStatus : 'active',
        notes: str(readCol(row, header, 'notes')),
        created_at: str(readCol(row, header, 'created_at')),
        updated_at: str(readCol(row, header, 'updated_at')),
      },
    });
  }

  return parsed;
}

export interface PlannedDuplicateEntityDelete {
  rowNumber: number;
  entityId: string;
  entityType: EntityType;
  normalizedName: string;
  survivorEntityId: string;
}

export interface EntityDuplicatePlan {
  keepEntities: EntityRecord[];
  duplicateRowNumbers: number[];
  plannedDeletes: PlannedDuplicateEntityDelete[];
  remapEntityIds: Record<string, string>;
}

function compareCandidateEntityRows(
  a: ParsedEntityRowWithNumber,
  b: ParsedEntityRowWithNumber,
): number {
  // Prefer active over archived
  if (a.entity.status !== b.entity.status) {
    return a.entity.status === 'active' ? -1 : 1;
  }
  // Prefer exact deterministic base ID match
  const detId = createDeterministicEntityId(a.entity.entity_type, a.entity.normalized_name);
  const aDet = a.entity.entity_id === detId;
  const bDet = b.entity.entity_id === detId;
  if (aDet !== bDet) {
    return aDet ? -1 : 1;
  }
  // Prefer earliest non-empty created_at
  const aCreated = a.entity.created_at.trim();
  const bCreated = b.entity.created_at.trim();
  if (aCreated && bCreated && aCreated !== bCreated) {
    return aCreated < bCreated ? -1 : 1;
  }
  if (aCreated !== bCreated) {
    return aCreated ? -1 : 1;
  }
  // Tie-breaker: earliest sheet row
  return a.rowNumber - b.rowNumber;
}

/**
 * Inspects raw `Entities` sheet rows and computes a deterministic deduplication plan:
 * - Physical duplicate rows sharing the same `entity_id` (concurrent migration race) are marked for deletion.
 * - Duplicate rows sharing the same `(entity_type, normalized_name)` with different IDs select a
 *   deterministic survivor, remap losing IDs -> winning ID, and mark losing row numbers for deletion.
 */
export function planEntityRowDeduplication(
  rawEntityRows: unknown[][] | undefined,
): EntityDuplicatePlan {
  const allRows = parseEntityRowsWithNumbers(rawEntityRows);
  const plannedDeleteByRow = new Map<number, PlannedDuplicateEntityDelete>();
  const remapEntityIds: Record<string, string> = {};

  // Pass 1: Collapse rows with identical `entity_id`
  const byId = new Map<string, ParsedEntityRowWithNumber[]>();
  for (const item of allRows) {
    const bucket = byId.get(item.entity.entity_id);
    if (bucket) {
      bucket.push(item);
    } else {
      byId.set(item.entity.entity_id, [item]);
    }
  }

  const uniqueById: ParsedEntityRowWithNumber[] = [];
  for (const bucket of byId.values()) {
    const sorted = [...bucket].sort(compareCandidateEntityRows);
    const winner = sorted[0];
    uniqueById.push(winner);
    for (let i = 1; i < sorted.length; i++) {
      const loser = sorted[i];
      plannedDeleteByRow.set(loser.rowNumber, {
        rowNumber: loser.rowNumber,
        entityId: loser.entity.entity_id,
        entityType: loser.entity.entity_type,
        normalizedName: loser.entity.normalized_name,
        survivorEntityId: winner.entity.entity_id,
      });
    }
  }

  // Pass 2: Collapse distinct `entity_id`s sharing the same `(entity_type, normalized_name)`
  const byTypeAndNorm = new Map<string, ParsedEntityRowWithNumber[]>();
  for (const item of uniqueById) {
    const key = `${item.entity.entity_type}\u0000${item.entity.normalized_name}`;
    const bucket = byTypeAndNorm.get(key);
    if (bucket) {
      bucket.push(item);
    } else {
      byTypeAndNorm.set(key, [item]);
    }
  }

  const survivors: ParsedEntityRowWithNumber[] = [];
  for (const bucket of byTypeAndNorm.values()) {
    const sorted = [...bucket].sort(compareCandidateEntityRows);
    const winner = sorted[0];
    survivors.push(winner);
    for (let i = 1; i < sorted.length; i++) {
      const loser = sorted[i];
      plannedDeleteByRow.set(loser.rowNumber, {
        rowNumber: loser.rowNumber,
        entityId: loser.entity.entity_id,
        entityType: loser.entity.entity_type,
        normalizedName: loser.entity.normalized_name,
        survivorEntityId: winner.entity.entity_id,
      });
      if (loser.entity.entity_id !== winner.entity.entity_id) {
        remapEntityIds[loser.entity.entity_id] = winner.entity.entity_id;
      }
    }
  }

  // Update survivorEntityId on Pass 1 deletes if their Pass 1 winner was itself remapped in Pass 2
  for (const entry of plannedDeleteByRow.values()) {
    if (remapEntityIds[entry.survivorEntityId]) {
      entry.survivorEntityId = remapEntityIds[entry.survivorEntityId];
    }
  }

  survivors.sort((a, b) => a.rowNumber - b.rowNumber);
  const plannedDeletes = Array.from(plannedDeleteByRow.values()).sort(
    (a, b) => b.rowNumber - a.rowNumber,
  );

  return {
    keepEntities: survivors.map((s) => s.entity),
    duplicateRowNumbers: plannedDeletes.map((d) => d.rowNumber),
    plannedDeletes,
    remapEntityIds,
  };
}

export function parseFullDatabaseRanges(
  rawTables: Partial<Record<AnySheetTabName, unknown[][]>>,
): { snapshot: DatabaseSnapshot; rowIndexMap: SheetRowIndexMap } {
  const rowIndexMap: SheetRowIndexMap = {
    Orders: {},
    Items: {},
    Shipments: {},
    Returns: {},
    Attachments: {},
    Entities: {},
  };

  const meta = parseMetaRows(rawTables._Meta);

  // Entities (parsed first so Orders/Shipments/Returns reads prefer canonical Entities[id].name)
  const hasEntitiesTab = rawTables.Entities !== undefined;
  const entities: EntityRecord[] = [];
  const seenEntityIds = new Set<string>();
  const parsedEntities = parseEntityRowsWithNumbers(rawTables.Entities);
  for (const { rowNumber, entity } of parsedEntities) {
    if (seenEntityIds.has(entity.entity_id)) continue;
    seenEntityIds.add(entity.entity_id);
    rowIndexMap.Entities[entity.entity_id] = rowNumber;
    entities.push(entity);
  }
  const entityMap = buildEntityMap(entities);

  const resolveCanonical = (
    entityType: EntityType,
    entityId: string,
    rawText: string,
  ): string => {
    if (entityId) {
      const entity = entityMap.get(entityId);
      if (entity && entity.entity_type === entityType) {
        return entity.name;
      }
    }
    return rawText;
  };

  // Orders
  const orders: OrderRecord[] = [];
  const orderRows = rawTables.Orders ?? [];
  const orderHeader = buildHeaderIndex(orderRows[0], SHEET_HEADERS.Orders);
  for (let i = 1; i < orderRows.length; i++) {
    const row = orderRows[i] ?? [];
    const orderId = str(readCol(row, orderHeader, 'order_id')).trim();
    if (!orderId) continue;
    rowIndexMap.Orders[orderId] = i + 1;
    const rawOverride = str(readCol(row, orderHeader, 'status_override')).trim() as OrderStatusOverride;
    const rawAnchor = str(
      readCol(row, orderHeader, 'return_window_anchor'),
    ).trim() as ReturnWindowAnchor;
    const rawWindowDays = nullableNumber(readCol(row, orderHeader, 'return_window_days'));

    const rawMerchant = str(readCol(row, orderHeader, 'merchant')).trim();
    const merchantId = str(readCol(row, orderHeader, 'merchant_id')).trim();
    const rawCard = str(readCol(row, orderHeader, 'card')).trim();
    const paymentCardId = str(readCol(row, orderHeader, 'payment_card_id')).trim();

    orders.push({
      order_id: orderId,
      merchant: resolveCanonical('merchant', merchantId, rawMerchant),
      merchant_id: merchantId,
      merchant_raw: rawMerchant,
      title: str(readCol(row, orderHeader, 'title')).trim(),
      order_number: str(readCol(row, orderHeader, 'order_number')).trim(),
      order_date: str(readCol(row, orderHeader, 'order_date')).trim(),
      total_amount: nullableNumber(readCol(row, orderHeader, 'total_amount')),
      card: resolveCanonical('payment_card', paymentCardId, rawCard),
      payment_card_id: paymentCardId,
      card_raw: rawCard,
      status_override: VALID_OVERRIDES.has(rawOverride) ? rawOverride : '',
      return_window_days: rawWindowDays !== null && rawWindowDays > 0 ? Math.round(rawWindowDays) : null,
      return_window_anchor: VALID_ANCHORS.has(rawAnchor) ? rawAnchor : '',
      return_deadline: str(readCol(row, orderHeader, 'return_deadline')).trim(),
      attachments_folder_id: str(readCol(row, orderHeader, 'attachments_folder_id')).trim(),
      notes: str(readCol(row, orderHeader, 'notes')),
      created_at: str(readCol(row, orderHeader, 'created_at')),
      updated_at: str(readCol(row, orderHeader, 'updated_at')),
    });
  }

  // Items
  const items: ItemRecord[] = [];
  const itemRows = rawTables.Items ?? [];
  const itemHeader = buildHeaderIndex(itemRows[0], SHEET_HEADERS.Items);
  for (let i = 1; i < itemRows.length; i++) {
    const row = itemRows[i] ?? [];
    const itemId = str(readCol(row, itemHeader, 'item_id')).trim();
    if (!itemId) continue;
    rowIndexMap.Items[itemId] = i + 1;
    const rawDecision = str(readCol(row, itemHeader, 'decision')).trim() as ItemDecision;
    items.push({
      item_id: itemId,
      order_id: str(readCol(row, itemHeader, 'order_id')).trim(),
      category: str(readCol(row, itemHeader, 'category')).trim(),
      name: str(readCol(row, itemHeader, 'name')).trim(),
      variant: str(readCol(row, itemHeader, 'variant')).trim(),
      sku: str(readCol(row, itemHeader, 'sku')).trim(),
      size: str(readCol(row, itemHeader, 'size')).trim(),
      quantity: positiveInt(readCol(row, itemHeader, 'quantity'), 1),
      unit_price: nullableNumber(readCol(row, itemHeader, 'unit_price')),
      image_url: str(readCol(row, itemHeader, 'image_url')).trim(),
      shipment_id: str(readCol(row, itemHeader, 'shipment_id')).trim(),
      decision: VALID_DECISIONS.has(rawDecision) ? rawDecision : 'undecided',
      return_id: str(readCol(row, itemHeader, 'return_id')).trim(),
      notes: str(readCol(row, itemHeader, 'notes')),
      updated_at: str(readCol(row, itemHeader, 'updated_at')),
    });
  }

  // Shipments
  const shipments: ShipmentRecord[] = [];
  const shipmentRows = rawTables.Shipments ?? [];
  const shipmentHeader = buildHeaderIndex(shipmentRows[0], SHEET_HEADERS.Shipments);
  for (let i = 1; i < shipmentRows.length; i++) {
    const row = shipmentRows[i] ?? [];
    const shipmentId = str(readCol(row, shipmentHeader, 'shipment_id')).trim();
    if (!shipmentId) continue;
    rowIndexMap.Shipments[shipmentId] = i + 1;
    const rawStatus = str(readCol(row, shipmentHeader, 'status')).trim() as ShipmentStatus;
    const rawCarrier = str(readCol(row, shipmentHeader, 'carrier')).trim();
    const carrierId = str(readCol(row, shipmentHeader, 'carrier_id')).trim();

    shipments.push({
      shipment_id: shipmentId,
      order_id: str(readCol(row, shipmentHeader, 'order_id')).trim(),
      label: str(readCol(row, shipmentHeader, 'label')).trim(),
      carrier: resolveCanonical('carrier', carrierId, rawCarrier),
      carrier_id: carrierId,
      carrier_raw: rawCarrier,
      tracking_number: str(readCol(row, shipmentHeader, 'tracking_number')).trim(),
      tracking_url: str(readCol(row, shipmentHeader, 'tracking_url')).trim(),
      status: VALID_SHIPMENT_STATUS.has(rawStatus) ? rawStatus : 'pending',
      ship_date: str(readCol(row, shipmentHeader, 'ship_date')).trim(),
      deliver_date: str(readCol(row, shipmentHeader, 'deliver_date')).trim(),
      notes: str(readCol(row, shipmentHeader, 'notes')),
      updated_at: str(readCol(row, shipmentHeader, 'updated_at')),
    });
  }

  // Returns
  const returns: ReturnRecord[] = [];
  const returnRows = rawTables.Returns ?? [];
  const returnHeader = buildHeaderIndex(returnRows[0], SHEET_HEADERS.Returns);
  for (let i = 1; i < returnRows.length; i++) {
    const row = returnRows[i] ?? [];
    const returnId = str(readCol(row, returnHeader, 'return_id')).trim();
    if (!returnId) continue;
    rowIndexMap.Returns[returnId] = i + 1;
    const rawMethod = str(readCol(row, returnHeader, 'return_method')).trim() as ReturnMethod;
    const rawStatus = str(readCol(row, returnHeader, 'status')).trim() as ReturnStatus;
    const rawCarrier = str(readCol(row, returnHeader, 'carrier')).trim();
    const carrierId = str(readCol(row, returnHeader, 'carrier_id')).trim();

    returns.push({
      return_id: returnId,
      order_id: str(readCol(row, returnHeader, 'order_id')).trim(),
      return_method: VALID_RETURN_METHOD.has(rawMethod) ? rawMethod : 'mail',
      rma_number: str(readCol(row, returnHeader, 'rma_number')).trim(),
      carrier: resolveCanonical('carrier', carrierId, rawCarrier),
      carrier_id: carrierId,
      carrier_raw: rawCarrier,
      tracking_number: str(readCol(row, returnHeader, 'tracking_number')).trim(),
      tracking_url: str(readCol(row, returnHeader, 'tracking_url')).trim(),
      status: VALID_RETURN_STATUS.has(rawStatus) ? rawStatus : 'pending',
      requested_date: str(readCol(row, returnHeader, 'requested_date')).trim(),
      packed_date: str(readCol(row, returnHeader, 'packed_date')).trim(),
      ship_date: str(readCol(row, returnHeader, 'ship_date')).trim(),
      deliver_date: str(readCol(row, returnHeader, 'deliver_date')).trim(),
      completed_date: str(readCol(row, returnHeader, 'completed_date')).trim(),
      refunded_date: str(readCol(row, returnHeader, 'refunded_date')).trim(),
      refund_amount: nullableNumber(readCol(row, returnHeader, 'refund_amount')),
      notes: str(readCol(row, returnHeader, 'notes')),
      updated_at: str(readCol(row, returnHeader, 'updated_at')),
    });
  }

  // Attachments
  const attachments: AttachmentRecord[] = [];
  const attRows = rawTables.Attachments ?? [];
  const attHeader = buildHeaderIndex(attRows[0], SHEET_HEADERS.Attachments);
  for (let i = 1; i < attRows.length; i++) {
    const row = attRows[i] ?? [];
    const attId = str(readCol(row, attHeader, 'attachment_id')).trim();
    if (!attId) continue;
    rowIndexMap.Attachments[attId] = i + 1;
    const rawTarget = str(readCol(row, attHeader, 'target_type')).trim() as AttachmentTargetType;
    const rawCat = str(readCol(row, attHeader, 'category')).trim() as AttachmentCategory;
    attachments.push({
      attachment_id: attId,
      order_id: str(readCol(row, attHeader, 'order_id')).trim(),
      target_type: VALID_TARGET_TYPES.has(rawTarget) ? rawTarget : 'order',
      target_id: str(readCol(row, attHeader, 'target_id')).trim(),
      category: VALID_ATT_CATEGORIES.has(rawCat) ? rawCat : 'other',
      file_name: str(readCol(row, attHeader, 'file_name')).trim(),
      mime_type: str(readCol(row, attHeader, 'mime_type')).trim(),
      file_size: Number(nullableNumber(readCol(row, attHeader, 'file_size')) ?? 0),
      drive_file_id: str(readCol(row, attHeader, 'drive_file_id')).trim(),
      web_view_link: sanitizeExternalHttpUrl(str(readCol(row, attHeader, 'web_view_link'))),
      uploaded_by: str(readCol(row, attHeader, 'uploaded_by')).trim(),
      created_at: str(readCol(row, attHeader, 'created_at')),
      notes: str(readCol(row, attHeader, 'notes')),
    });
  }

  return {
    snapshot: {
      meta,
      orders,
      items,
      shipments,
      returns,
      attachments,
      entities,
      hasEntitiesTab,
    },
    rowIndexMap,
  };
}

export interface ResolvedEntityGroup {
  /** Stable aggregation key: `entity:<entity_id>` when linked, `text:<normalized>` when unlinked, or `unknown` */
  groupKey: string;
  /** Resolved canonical entity_id if linked and found in Entities, otherwise '' */
  entityId: string;
  /** Canonical Entities[id].name when linked, otherwise trimmed raw text, otherwise fallbackLabel */
  displayName: string;
  /** True when the record resolved to a catalog EntityRecord */
  isLinked: boolean;
}

/**
 * Resolves canonical display name and stable aggregation key (Constraint 5 & 9):
 * prefers `Entities[id].name` when `entityId` resolves, falling back to normalized raw text when unlinked.
 */
export function resolveEntityGroup(
  entityType: EntityType,
  entityId: string | undefined,
  rawText: string | undefined,
  entities: readonly EntityRecord[] | ReadonlyMap<string, EntityRecord>,
  fallbackLabel = '',
): ResolvedEntityGroup {
  const id = (entityId ?? '').trim();
  const raw = (rawText ?? '').trim();
  const map: ReadonlyMap<string, EntityRecord> = Array.isArray(entities)
    ? buildEntityMap(entities)
    : (entities as ReadonlyMap<string, EntityRecord>);

  if (id) {
    const resolved = map.get(id);
    if (resolved && resolved.entity_type === entityType) {
      return {
        groupKey: `entity:${resolved.entity_id}`,
        entityId: resolved.entity_id,
        displayName: resolved.name,
        isLinked: true,
      };
    }
  }

  if (raw) {
    return {
      groupKey: `text:${normalizeEntityName(raw)}`,
      entityId: '',
      displayName: raw,
      isLinked: false,
    };
  }

  return {
    groupKey: 'unknown',
    entityId: '',
    displayName: fallbackLabel,
    isLinked: false,
  };
}

export function resolveOrderMerchant(
  order: Pick<OrderRecord, 'merchant' | 'merchant_id'>,
  entities: readonly EntityRecord[] | ReadonlyMap<string, EntityRecord>,
  fallbackLabel = '',
): ResolvedEntityGroup {
  return resolveEntityGroup('merchant', order.merchant_id, order.merchant, entities, fallbackLabel);
}

export function resolveOrderPaymentCard(
  order: Pick<OrderRecord, 'card' | 'payment_card_id'>,
  entities: readonly EntityRecord[] | ReadonlyMap<string, EntityRecord>,
  fallbackLabel = '',
): ResolvedEntityGroup {
  return resolveEntityGroup(
    'payment_card',
    order.payment_card_id,
    order.card,
    entities,
    fallbackLabel,
  );
}

export function resolveShipmentCarrier(
  shipment: Pick<ShipmentRecord, 'carrier' | 'carrier_id'>,
  entities: readonly EntityRecord[] | ReadonlyMap<string, EntityRecord>,
  fallbackLabel = '',
): ResolvedEntityGroup {
  return resolveEntityGroup(
    'carrier',
    shipment.carrier_id,
    shipment.carrier,
    entities,
    fallbackLabel,
  );
}

export function resolveReturnCarrier(
  ret: Pick<ReturnRecord, 'carrier' | 'carrier_id'>,
  entities: readonly EntityRecord[] | ReadonlyMap<string, EntityRecord>,
  fallbackLabel = '',
): ResolvedEntityGroup {
  return resolveEntityGroup('carrier', ret.carrier_id, ret.carrier, entities, fallbackLabel);
}

/**
 * Matches a referencing record against an entity using Constraint 5 rules:
 * matches BOTH explicit `*_id === entity.entity_id` AND empty-`*_id` normalized text matches.
 */
export function recordMatchesEntity(
  entity: Pick<EntityRecord, 'entity_id' | 'normalized_name' | 'name'>,
  recordEntityId: string | undefined,
  recordRawText: string | undefined,
): boolean {
  const id = (recordEntityId ?? '').trim();
  if (id) {
    return id === entity.entity_id;
  }
  const raw = (recordRawText ?? '').trim();
  if (!raw) return false;
  return normalizeEntityName(raw) === normalizeEntityName(entity.normalized_name || entity.name);
}

export function countEntityReferences(
  snapshot: DatabaseSnapshot,
  entity: Pick<EntityRecord, 'entity_id' | 'entity_type' | 'normalized_name' | 'name'>,
): EntityReferenceBreakdown {
  let orders = 0;
  let shipments = 0;
  let returns = 0;

  if (entity.entity_type === 'merchant') {
    for (const o of snapshot.orders) {
      if (recordMatchesEntity(entity, o.merchant_id, o.merchant_raw ?? o.merchant)) {
        orders += 1;
      }
    }
  } else if (entity.entity_type === 'payment_card') {
    for (const o of snapshot.orders) {
      if (recordMatchesEntity(entity, o.payment_card_id, o.card_raw ?? o.card)) {
        orders += 1;
      }
    }
  } else if (entity.entity_type === 'carrier') {
    for (const s of snapshot.shipments) {
      if (recordMatchesEntity(entity, s.carrier_id, s.carrier_raw ?? s.carrier)) {
        shipments += 1;
      }
    }
    for (const r of snapshot.returns) {
      if (recordMatchesEntity(entity, r.carrier_id, r.carrier_raw ?? r.carrier)) {
        returns += 1;
      }
    }
  }

  return {
    total: orders + shipments + returns,
    orders,
    shipments,
    returns,
  };
}

export function getEntityReferenceCounts(
  snapshot: DatabaseSnapshot,
): Record<string, EntityReferenceBreakdown> {
  const out: Record<string, EntityReferenceBreakdown> = {};
  for (const entity of snapshot.entities ?? []) {
    out[entity.entity_id] = countEntityReferences(snapshot, entity);
  }
  return out;
}

/**
 * Returns candidates for combobox/settings sorted by usage frequency descending.
 * When `Entities` is not initialized (legacy v1.0-v1.4 read-only fallback),
 * builds candidates from frozen `_Meta.saved_*` plus raw record values.
 */
export function getEntityCandidates(
  snapshot: DatabaseSnapshot,
  entityType: EntityType,
): EntityCandidate[] {
  if (isEntitiesInitialized(snapshot)) {
    const candidates: EntityCandidate[] = (snapshot.entities ?? [])
      .filter((e) => e.entity_type === entityType)
      .map((e) => ({
        entity_id: e.entity_id,
        entity_type: e.entity_type,
        name: e.name,
        normalized_name: normalizeEntityName(e.normalized_name || e.name),
        status: e.status,
        usageCount: countEntityReferences(snapshot, e).total,
      }));

    return candidates.sort((a, b) => {
      if (b.usageCount !== a.usageCount) return b.usageCount - a.usageCount;
      return a.name.localeCompare(b.name);
    });
  }

  // Legacy read-only fallback when Entities tab does not exist
  const legacyNames = new Map<string, { name: string; count: number }>();
  const addName = (raw: string | undefined, incrementCount: boolean) => {
    const clean = (raw ?? '').trim();
    if (!clean) return;
    const norm = normalizeEntityName(clean);
    const prev = legacyNames.get(norm);
    if (prev) {
      if (incrementCount) prev.count += 1;
    } else {
      legacyNames.set(norm, { name: clean, count: incrementCount ? 1 : 0 });
    }
  };

  if (entityType === 'merchant') {
    for (const o of snapshot.orders) addName(o.merchant, true);
    for (const m of snapshot.meta.saved_merchants ?? []) addName(m, false);
  } else if (entityType === 'payment_card') {
    for (const o of snapshot.orders) addName(o.card, true);
    for (const c of snapshot.meta.saved_cards ?? []) addName(c, false);
  } else if (entityType === 'carrier') {
    for (const s of snapshot.shipments) addName(s.carrier, true);
    for (const r of snapshot.returns) addName(r.carrier, true);
    for (const c of snapshot.meta.saved_carriers ?? []) addName(c, false);
  }

  return Array.from(legacyNames.entries())
    .map(([normalized_name, { name, count }]) => ({
      entity_id: '',
      entity_type: entityType,
      name,
      normalized_name,
      status: 'active' as const,
      usageCount: count,
      isLegacyFallback: true,
    }))
    .sort((a, b) => {
      if (b.usageCount !== a.usageCount) return b.usageCount - a.usageCount;
      return a.name.localeCompare(b.name);
    });
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function stripDomainAndPunctuation(norm: string): string {
  return norm
    .replace(/\.(com|net|org|io|co|shop|store)$/i, '')
    .replace(/[^a-z0-9\u4e00-\u9fff]+/gi, '');
}

function findSuggestedMatch(
  normalizedText: string,
  candidates: readonly EntityRecord[],
): EntityRecord | null {
  if (!normalizedText || candidates.length === 0) return null;

  // 1. Exact normalized match (prefer active over archived)
  const exactActive = candidates.find(
    (e) => e.status === 'active' && e.normalized_name === normalizedText,
  );
  if (exactActive) return exactActive;

  const exactArchived = candidates.find((e) => e.normalized_name === normalizedText);
  if (exactArchived) return exactArchived;

  // 2. Domain/punctuation-normalized match among active entities (e.g. "nike" <-> "nike.com")
  const activeCandidates = candidates.filter((e) => e.status === 'active');
  const strippedTarget = stripDomainAndPunctuation(normalizedText);
  if (strippedTarget.length >= 2) {
    const strippedMatch = activeCandidates.find(
      (e) => stripDomainAndPunctuation(e.normalized_name) === strippedTarget,
    );
    if (strippedMatch) return strippedMatch;
  }

  // 3. Conservative fuzzy match (typo edit distance <= 2 or high-overlap containment)
  let best: { entity: EntityRecord; score: number } | null = null;
  for (const e of activeCandidates) {
    const candNorm = e.normalized_name;
    const maxLen = Math.max(normalizedText.length, candNorm.length);
    const minLen = Math.min(normalizedText.length, candNorm.length);
    if (minLen < 3) continue;

    if (
      minLen >= 4 &&
      minLen / maxLen >= 0.6 &&
      (candNorm.includes(normalizedText) || normalizedText.includes(candNorm))
    ) {
      const score = 1 - minLen / maxLen;
      if (!best || score < best.score) {
        best = { entity: e, score };
      }
      continue;
    }

    if (maxLen >= 4) {
      const dist = levenshteinDistance(normalizedText, candNorm);
      if (dist <= 2 && dist / maxLen <= 0.35) {
        const score = dist / maxLen;
        if (!best || score < best.score) {
          best = { entity: e, score };
        }
      }
    }
  }

  return best?.entity ?? null;
}

/**
 * Detects external Google Sheet manual edits (`RC2` NEEDS REVIEW):
 * - `unlinked`: non-empty cell text whose `*_id` is blank (unless listed in `_Meta.ignored_unlinked` via
 *   Unlink & Remove or explicit dismiss) OR dangling (does not resolve to an entity of that type)
 * - `mismatch`: valid `*_id` resolving to an entity whose canonical `Entities[id].name` differs from the sheet's raw cell text
 */
export function detectReconciliationIssues(
  snapshot: DatabaseSnapshot,
  entityType?: EntityType,
  options?: { includeIgnored?: boolean },
): ReconciliationIssue[] {
  if (!isEntitiesInitialized(snapshot)) {
    return [];
  }

  const ignoredSet = new Set(
    (snapshot.meta.ignored_unlinked ?? []).map((k) => k.trim()).filter(Boolean),
  );
  const includeIgnored = Boolean(options?.includeIgnored);

  const entities = snapshot.entities ?? [];
  const entityMap = buildEntityMap(entities);
  const entitiesByType: Record<EntityType, EntityRecord[]> = {
    merchant: [],
    carrier: [],
    payment_card: [],
  };
  for (const e of entities) {
    entitiesByType[e.entity_type].push(e);
  }

  const typesToScan: EntityType[] = entityType
    ? [entityType]
    : ['merchant', 'carrier', 'payment_card'];

  const unlinkedGroups = new Map<string, UnlinkedReconciliationIssue>();
  const mismatchGroups = new Map<string, MismatchReconciliationIssue>();

  const scanRef = (type: EntityType, ref: ReconciliationRecordRef) => {
    const rawText = ref.rawText.trim();
    const id = ref.currentEntityId.trim();
    if (!rawText && !id) return;

    const resolved = id ? entityMap.get(id) : undefined;
    if (resolved && resolved.entity_type === type) {
      if (rawText && rawText !== resolved.name.trim()) {
        const normRaw = normalizeEntityName(rawText);
        const key = `mismatch:${type}:${resolved.entity_id}:${rawText}`;
        const existing = mismatchGroups.get(key);
        if (existing) {
          existing.count += 1;
          existing.refs.push({ ...ref, rawText, currentEntityId: id });
        } else {
          mismatchGroups.set(key, {
            kind: 'mismatch',
            issueKey: key,
            entityType: type,
            entityId: resolved.entity_id,
            entityName: resolved.name,
            rawText,
            normalizedRawText: normRaw,
            count: 1,
            refs: [{ ...ref, rawText, currentEntityId: id }],
          });
        }
      }
      return;
    }

    // Either empty *_id OR dangling *_id that does not resolve to an existing entity of this type
    if (!rawText) return;
    const norm = normalizeEntityName(rawText);
    // Intentionally unlinked / dismissed empty-ID text stays quiet in NEEDS REVIEW unless includeIgnored is set.
    // Dangling non-empty FKs are always surfaced so broken references get repaired.
    if (!id && !includeIgnored && ignoredSet.has(makeIgnoredUnlinkedKey(type, norm))) {
      return;
    }

    const key = `unlinked:${type}:${norm}`;
    const existing = unlinkedGroups.get(key);
    if (existing) {
      existing.count += 1;
      existing.refs.push({ ...ref, rawText, currentEntityId: id });
    } else {
      unlinkedGroups.set(key, {
        kind: 'unlinked',
        issueKey: key,
        entityType: type,
        rawText,
        normalizedText: norm,
        count: 1,
        refs: [{ ...ref, rawText, currentEntityId: id }],
        suggestedMatch: findSuggestedMatch(norm, entitiesByType[type]),
      });
    }
  };

  for (const type of typesToScan) {
    if (type === 'merchant') {
      for (const o of snapshot.orders) {
        scanRef('merchant', {
          tab: 'Orders',
          recordId: o.order_id,
          field: 'merchant',
          idField: 'merchant_id',
          rawText: o.merchant_raw ?? o.merchant ?? '',
          currentEntityId: o.merchant_id ?? '',
        });
      }
    } else if (type === 'payment_card') {
      for (const o of snapshot.orders) {
        scanRef('payment_card', {
          tab: 'Orders',
          recordId: o.order_id,
          field: 'card',
          idField: 'payment_card_id',
          rawText: o.card_raw ?? o.card ?? '',
          currentEntityId: o.payment_card_id ?? '',
        });
      }
    } else if (type === 'carrier') {
      for (const s of snapshot.shipments) {
        scanRef('carrier', {
          tab: 'Shipments',
          recordId: s.shipment_id,
          field: 'carrier',
          idField: 'carrier_id',
          rawText: s.carrier_raw ?? s.carrier ?? '',
          currentEntityId: s.carrier_id ?? '',
        });
      }
      for (const r of snapshot.returns) {
        scanRef('carrier', {
          tab: 'Returns',
          recordId: r.return_id,
          field: 'carrier',
          idField: 'carrier_id',
          rawText: r.carrier_raw ?? r.carrier ?? '',
          currentEntityId: r.carrier_id ?? '',
        });
      }
    }
  }

  const mismatches = Array.from(mismatchGroups.values()).sort(
    (a, b) => b.count - a.count || a.rawText.localeCompare(b.rawText),
  );
  const unlinked = Array.from(unlinkedGroups.values()).sort(
    (a, b) => b.count - a.count || a.rawText.localeCompare(b.rawText),
  );

  return [...mismatches, ...unlinked];
}

export function countReconciliationIssuesByType(
  snapshot: DatabaseSnapshot,
): Record<EntityType, number> {
  const issues = detectReconciliationIssues(snapshot);
  const counts: Record<EntityType, number> = {
    merchant: 0,
    carrier: 0,
    payment_card: 0,
  };
  for (const issue of issues) {
    counts[issue.entityType] += 1;
  }
  return counts;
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
