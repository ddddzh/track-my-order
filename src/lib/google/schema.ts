import type {
  AttachmentCategory,
  AttachmentRecord,
  AttachmentTargetType,
  DatabaseMeta,
  DatabaseSnapshot,
  ItemDecision,
  ItemRecord,
  OrderRecord,
  OrderStatusOverride,
  ReturnMethod,
  ReturnRecord,
  ReturnStatus,
  ReturnWindowAnchor,
  SheetRowIndexMap,
  SheetTabName,
  ShipmentRecord,
  ShipmentStatus,
} from '../../types/domain';
import { nowIso } from '../id';

export const SCHEMA_VERSION = '1.4';

export const SHEET_TABS: SheetTabName[] = [
  '_Meta',
  'Orders',
  'Items',
  'Shipments',
  'Returns',
  'Attachments',
];

export const SHEET_HEADERS: Record<SheetTabName, readonly string[]> = {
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
};

export const PLAIN_TEXT_COLUMNS: Partial<Record<SheetTabName, readonly string[]>> = {
  Orders: ['order_id', 'order_number', 'order_date', 'return_deadline', 'attachments_folder_id'],
  Items: ['item_id', 'order_id', 'sku', 'size', 'image_url', 'shipment_id', 'return_id'],
  Shipments: ['shipment_id', 'order_id', 'tracking_number', 'ship_date', 'deliver_date'],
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
  ],
  Attachments: ['attachment_id', 'order_id', 'target_id', 'drive_file_id'],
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

function buildHeaderIndex(
  headerRow: unknown[] | undefined,
  fallbackHeaders: readonly string[],
): Map<string, number> {
  const map = new Map<string, number>();
  const source =
    headerRow && headerRow.length > 0
      ? headerRow.map((h) => String(h).trim())
      : [...fallbackHeaders];
  source.forEach((name, idx) => {
    if (name) map.set(name, idx);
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

  meta.schema_version = kv.get('schema_version') || SCHEMA_VERSION;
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

  return meta;
}

export function serializeOrderRow(order: OrderRecord): SheetCellValue[] {
  return [
    order.order_id,
    order.merchant,
    order.order_number,
    order.order_date,
    order.total_amount === null ? '' : order.total_amount,
    order.card,
    order.status_override,
    order.return_window_days === null ? '' : order.return_window_days,
    order.return_window_anchor,
    order.return_deadline,
    order.attachments_folder_id,
    order.notes,
    order.created_at,
    order.updated_at,
    order.title || '',
  ];
}

export function serializeItemRow(item: ItemRecord): SheetCellValue[] {
  return [
    item.item_id,
    item.order_id,
    item.category,
    item.name,
    item.variant,
    item.sku,
    item.size,
    positiveInt(item.quantity, 1),
    item.unit_price === null ? '' : item.unit_price,
    item.image_url,
    item.shipment_id,
    item.decision,
    item.return_id,
    item.notes,
    item.updated_at,
  ];
}

export function serializeShipmentRow(s: ShipmentRecord): SheetCellValue[] {
  return [
    s.shipment_id,
    s.order_id,
    s.label,
    s.carrier,
    s.tracking_number,
    s.tracking_url,
    s.status,
    s.ship_date,
    s.deliver_date,
    s.notes,
    s.updated_at,
  ];
}

export function serializeReturnRow(r: ReturnRecord): SheetCellValue[] {
  return [
    r.return_id,
    r.order_id,
    r.return_method,
    r.rma_number,
    r.carrier,
    r.tracking_number,
    r.tracking_url,
    r.status,
    r.requested_date,
    r.packed_date,
    r.ship_date,
    r.deliver_date,
    r.completed_date,
    r.refunded_date,
    r.refund_amount === null ? '' : r.refund_amount,
    r.notes,
    r.updated_at,
  ];
}

export function serializeAttachmentRow(a: AttachmentRecord): SheetCellValue[] {
  return [
    a.attachment_id,
    a.order_id,
    a.target_type,
    a.target_id,
    a.category,
    a.file_name,
    a.mime_type,
    Math.max(0, Number(a.file_size) || 0),
    a.drive_file_id,
    a.web_view_link,
    a.uploaded_by,
    a.created_at,
    a.notes,
  ];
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
const VALID_ATT_CATEGORIES = new Set<AttachmentCategory>([
  'invoice',
  'receipt',
  'return_label',
  'qr_code',
  'photo',
  'other',
]);

export function parseFullDatabaseRanges(
  rawTables: Partial<Record<SheetTabName, unknown[][]>>,
): { snapshot: DatabaseSnapshot; rowIndexMap: SheetRowIndexMap } {
  const rowIndexMap: SheetRowIndexMap = {
    Orders: {},
    Items: {},
    Shipments: {},
    Returns: {},
    Attachments: {},
  };

  const meta = parseMetaRows(rawTables._Meta);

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

    orders.push({
      order_id: orderId,
      merchant: str(readCol(row, orderHeader, 'merchant')).trim(),
      title: str(readCol(row, orderHeader, 'title')).trim(),
      order_number: str(readCol(row, orderHeader, 'order_number')).trim(),
      order_date: str(readCol(row, orderHeader, 'order_date')).trim(),
      total_amount: nullableNumber(readCol(row, orderHeader, 'total_amount')),
      card: str(readCol(row, orderHeader, 'card')).trim(),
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
    shipments.push({
      shipment_id: shipmentId,
      order_id: str(readCol(row, shipmentHeader, 'order_id')).trim(),
      label: str(readCol(row, shipmentHeader, 'label')).trim(),
      carrier: str(readCol(row, shipmentHeader, 'carrier')).trim(),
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
    returns.push({
      return_id: returnId,
      order_id: str(readCol(row, returnHeader, 'order_id')).trim(),
      return_method: VALID_RETURN_METHOD.has(rawMethod) ? rawMethod : 'mail',
      rma_number: str(readCol(row, returnHeader, 'rma_number')).trim(),
      carrier: str(readCol(row, returnHeader, 'carrier')).trim(),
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
      web_view_link: str(readCol(row, attHeader, 'web_view_link')).trim(),
      uploaded_by: str(readCol(row, attHeader, 'uploaded_by')).trim(),
      created_at: str(readCol(row, attHeader, 'created_at')),
      notes: str(readCol(row, attHeader, 'notes')),
    });
  }

  return {
    snapshot: { meta, orders, items, shipments, returns, attachments },
    rowIndexMap,
  };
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
