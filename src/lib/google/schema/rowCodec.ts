import type {
  AnySheetTabName,
  AttachmentCategory,
  AttachmentRecord,
  AttachmentTargetType,
  DatabaseSnapshot,
  EntityRecord,
  EntityType,
  ItemDecision,
  ItemRecord,
  OrderRecord,
  OrderStatusOverride,
  ReturnMethod,
  ReturnRecord,
  ReturnStatus,
  ReturnWindowAnchor,
  SheetRowIndexMap,
  ShipmentRecord,
  ShipmentStatus,
} from '../../../types/domain';
import { sanitizeExternalHttpUrl } from '../../attachmentPreview';
import { ALL_ATTACHMENT_CATEGORIES } from '../../attachmentTags';
import { sanitizeTrackingUrlCell } from '../../carrier';
import { normalizeMerchantReturnPolicy } from '../../returnWindow';
import {
  buildEntityMap,
  formatPaymentCardDisplayName,
  normalizeEntityName,
  parseEntityRowsWithNumbers,
} from './entityIdsAndDedupe';
import {
  buildHeaderIndex,
  nullableNumber,
  parseMetaRows,
  positiveInt,
  readCol,
  SHEET_HEADERS,
  str,
  type SheetCellValue,
} from './headersAndValidation';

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
  const isCard = e.entity_type === 'payment_card';
  const card_issuer = isCard ? (e.card_issuer ?? '').trim() : '';
  const card_product = isCard ? (e.card_product ?? '').trim() : '';
  const card_last_digits = isCard ? (e.card_last_digits ?? '').trim() : '';
  const card_holder = isCard ? (e.card_holder ?? '').trim() : '';
  const name = isCard
    ? formatPaymentCardDisplayName(
        { card_issuer, card_product, card_last_digits, card_holder },
        e.name,
      )
    : e.name.trim();
  const policy = normalizeMerchantReturnPolicy(
    e.entity_type,
    e.default_return_window_days,
    e.default_return_window_anchor,
  );

  return {
    entity_id: e.entity_id,
    entity_type: e.entity_type,
    name,
    normalized_name: normalizeEntityName(name),
    status: e.status,
    notes: e.notes,
    created_at: e.created_at,
    updated_at: e.updated_at,
    default_return_window_days: policy.days === null ? '' : policy.days,
    default_return_window_anchor: policy.anchor,
    card_issuer,
    card_product,
    card_last_digits,
    card_holder,
  };
}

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

type CanonicalResolver = (entityType: EntityType, entityId: string, rawText: string) => string;

function parseOrdersTab(
  orderRows: unknown[][],
  rowIndex: Record<string, number>,
  resolveCanonical: CanonicalResolver,
): OrderRecord[] {
  const orders: OrderRecord[] = [];
  const seenIds = new Set<string>();
  const header = buildHeaderIndex(orderRows[0], SHEET_HEADERS.Orders);
  for (let i = 1; i < orderRows.length; i++) {
    const row = orderRows[i] ?? [];
    const orderId = str(readCol(row, header, 'order_id')).trim();
    if (!orderId || seenIds.has(orderId)) continue;
    seenIds.add(orderId);
    rowIndex[orderId] = i + 1;
    const rawOverride = str(readCol(row, header, 'status_override')).trim() as OrderStatusOverride;
    const rawAnchor = str(
      readCol(row, header, 'return_window_anchor'),
    ).trim() as ReturnWindowAnchor;
    const rawWindowDays = nullableNumber(readCol(row, header, 'return_window_days'));

    const rawMerchant = str(readCol(row, header, 'merchant')).trim();
    const merchantId = str(readCol(row, header, 'merchant_id')).trim();
    const rawCard = str(readCol(row, header, 'card')).trim();
    const paymentCardId = str(readCol(row, header, 'payment_card_id')).trim();

    orders.push({
      order_id: orderId,
      merchant: resolveCanonical('merchant', merchantId, rawMerchant),
      merchant_id: merchantId,
      title: str(readCol(row, header, 'title')).trim(),
      order_number: str(readCol(row, header, 'order_number')).trim(),
      order_date: str(readCol(row, header, 'order_date')).trim(),
      total_amount: nullableNumber(readCol(row, header, 'total_amount')),
      card: resolveCanonical('payment_card', paymentCardId, rawCard),
      payment_card_id: paymentCardId,
      status_override: VALID_OVERRIDES.has(rawOverride) ? rawOverride : '',
      return_window_days:
        rawWindowDays !== null && rawWindowDays > 0 ? Math.round(rawWindowDays) : null,
      return_window_anchor: VALID_ANCHORS.has(rawAnchor) ? rawAnchor : '',
      return_deadline: str(readCol(row, header, 'return_deadline')).trim(),
      attachments_folder_id: str(readCol(row, header, 'attachments_folder_id')).trim(),
      notes: str(readCol(row, header, 'notes')),
      created_at: str(readCol(row, header, 'created_at')),
      updated_at: str(readCol(row, header, 'updated_at')),
    });
  }
  return orders;
}

function parseItemsTab(itemRows: unknown[][], rowIndex: Record<string, number>): ItemRecord[] {
  const items: ItemRecord[] = [];
  const seenIds = new Set<string>();
  const header = buildHeaderIndex(itemRows[0], SHEET_HEADERS.Items);
  for (let i = 1; i < itemRows.length; i++) {
    const row = itemRows[i] ?? [];
    const itemId = str(readCol(row, header, 'item_id')).trim();
    if (!itemId || seenIds.has(itemId)) continue;
    seenIds.add(itemId);
    rowIndex[itemId] = i + 1;
    const rawDecision = str(readCol(row, header, 'decision')).trim() as ItemDecision;
    items.push({
      item_id: itemId,
      order_id: str(readCol(row, header, 'order_id')).trim(),
      category: str(readCol(row, header, 'category')).trim(),
      name: str(readCol(row, header, 'name')).trim(),
      variant: str(readCol(row, header, 'variant')).trim(),
      sku: str(readCol(row, header, 'sku')).trim(),
      size: str(readCol(row, header, 'size')).trim(),
      quantity: positiveInt(readCol(row, header, 'quantity'), 1),
      unit_price: nullableNumber(readCol(row, header, 'unit_price')),
      image_url: str(readCol(row, header, 'image_url')).trim(),
      shipment_id: str(readCol(row, header, 'shipment_id')).trim(),
      decision: VALID_DECISIONS.has(rawDecision) ? rawDecision : 'undecided',
      return_id: str(readCol(row, header, 'return_id')).trim(),
      notes: str(readCol(row, header, 'notes')),
      updated_at: str(readCol(row, header, 'updated_at')),
    });
  }
  return items;
}

function parseShipmentsTab(
  shipmentRows: unknown[][],
  rowIndex: Record<string, number>,
  resolveCanonical: CanonicalResolver,
): ShipmentRecord[] {
  const shipments: ShipmentRecord[] = [];
  const seenIds = new Set<string>();
  const header = buildHeaderIndex(shipmentRows[0], SHEET_HEADERS.Shipments);
  for (let i = 1; i < shipmentRows.length; i++) {
    const row = shipmentRows[i] ?? [];
    const shipmentId = str(readCol(row, header, 'shipment_id')).trim();
    if (!shipmentId || seenIds.has(shipmentId)) continue;
    seenIds.add(shipmentId);
    rowIndex[shipmentId] = i + 1;
    const rawStatus = str(readCol(row, header, 'status')).trim() as ShipmentStatus;
    const rawCarrier = str(readCol(row, header, 'carrier')).trim();
    const carrierId = str(readCol(row, header, 'carrier_id')).trim();

    shipments.push({
      shipment_id: shipmentId,
      order_id: str(readCol(row, header, 'order_id')).trim(),
      label: str(readCol(row, header, 'label')).trim(),
      carrier: resolveCanonical('carrier', carrierId, rawCarrier),
      carrier_id: carrierId,
      tracking_number: str(readCol(row, header, 'tracking_number')).trim(),
      tracking_url: sanitizeTrackingUrlCell(str(readCol(row, header, 'tracking_url'))),
      status: VALID_SHIPMENT_STATUS.has(rawStatus) ? rawStatus : 'pending',
      ship_date: str(readCol(row, header, 'ship_date')).trim(),
      deliver_date: str(readCol(row, header, 'deliver_date')).trim(),
      notes: str(readCol(row, header, 'notes')),
      updated_at: str(readCol(row, header, 'updated_at')),
    });
  }
  return shipments;
}

function parseReturnsTab(
  returnRows: unknown[][],
  rowIndex: Record<string, number>,
  resolveCanonical: CanonicalResolver,
): ReturnRecord[] {
  const returns: ReturnRecord[] = [];
  const seenIds = new Set<string>();
  const header = buildHeaderIndex(returnRows[0], SHEET_HEADERS.Returns);
  for (let i = 1; i < returnRows.length; i++) {
    const row = returnRows[i] ?? [];
    const returnId = str(readCol(row, header, 'return_id')).trim();
    if (!returnId || seenIds.has(returnId)) continue;
    seenIds.add(returnId);
    rowIndex[returnId] = i + 1;
    const rawMethod = str(readCol(row, header, 'return_method')).trim() as ReturnMethod;
    const rawStatus = str(readCol(row, header, 'status')).trim() as ReturnStatus;
    const rawCarrier = str(readCol(row, header, 'carrier')).trim();
    const carrierId = str(readCol(row, header, 'carrier_id')).trim();

    returns.push({
      return_id: returnId,
      order_id: str(readCol(row, header, 'order_id')).trim(),
      return_method: VALID_RETURN_METHOD.has(rawMethod) ? rawMethod : 'mail',
      rma_number: str(readCol(row, header, 'rma_number')).trim(),
      carrier: resolveCanonical('carrier', carrierId, rawCarrier),
      carrier_id: carrierId,
      tracking_number: str(readCol(row, header, 'tracking_number')).trim(),
      tracking_url: sanitizeTrackingUrlCell(str(readCol(row, header, 'tracking_url'))),
      status: VALID_RETURN_STATUS.has(rawStatus) ? rawStatus : 'pending',
      requested_date: str(readCol(row, header, 'requested_date')).trim(),
      packed_date: str(readCol(row, header, 'packed_date')).trim(),
      ship_date: str(readCol(row, header, 'ship_date')).trim(),
      deliver_date: str(readCol(row, header, 'deliver_date')).trim(),
      completed_date: str(readCol(row, header, 'completed_date')).trim(),
      refunded_date: str(readCol(row, header, 'refunded_date')).trim(),
      refund_amount: nullableNumber(readCol(row, header, 'refund_amount')),
      notes: str(readCol(row, header, 'notes')),
      updated_at: str(readCol(row, header, 'updated_at')),
    });
  }
  return returns;
}

function parseAttachmentsTab(
  attRows: unknown[][],
  rowIndex: Record<string, number>,
): AttachmentRecord[] {
  const attachments: AttachmentRecord[] = [];
  const seenIds = new Set<string>();
  const header = buildHeaderIndex(attRows[0], SHEET_HEADERS.Attachments);
  for (let i = 1; i < attRows.length; i++) {
    const row = attRows[i] ?? [];
    const attId = str(readCol(row, header, 'attachment_id')).trim();
    if (!attId || seenIds.has(attId)) continue;
    seenIds.add(attId);
    rowIndex[attId] = i + 1;
    const rawTarget = str(readCol(row, header, 'target_type')).trim() as AttachmentTargetType;
    const rawCat = str(readCol(row, header, 'category')).trim() as AttachmentCategory;
    attachments.push({
      attachment_id: attId,
      order_id: str(readCol(row, header, 'order_id')).trim(),
      target_type: VALID_TARGET_TYPES.has(rawTarget) ? rawTarget : 'order',
      target_id: str(readCol(row, header, 'target_id')).trim(),
      category: VALID_ATT_CATEGORIES.has(rawCat) ? rawCat : 'other',
      file_name: str(readCol(row, header, 'file_name')).trim(),
      mime_type: str(readCol(row, header, 'mime_type')).trim(),
      file_size: Number(nullableNumber(readCol(row, header, 'file_size')) ?? 0),
      drive_file_id: str(readCol(row, header, 'drive_file_id')).trim(),
      web_view_link: sanitizeExternalHttpUrl(str(readCol(row, header, 'web_view_link'))),
      uploaded_by: str(readCol(row, header, 'uploaded_by')).trim(),
      created_at: str(readCol(row, header, 'created_at')),
      notes: str(readCol(row, header, 'notes')),
    });
  }
  return attachments;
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
  const entities: EntityRecord[] = [];
  const seenEntityIds = new Set<string>();
  for (const { rowNumber, entity } of parseEntityRowsWithNumbers(rawTables.Entities)) {
    if (seenEntityIds.has(entity.entity_id)) continue;
    seenEntityIds.add(entity.entity_id);
    rowIndexMap.Entities[entity.entity_id] = rowNumber;
    entities.push(entity);
  }
  const entityMap = buildEntityMap(entities);

  const resolveCanonical: CanonicalResolver = (entityType, entityId, rawText) => {
    if (entityId) {
      const entity = entityMap.get(entityId);
      if (entity && entity.entity_type === entityType) {
        return entity.name;
      }
    }
    return rawText;
  };

  return {
    snapshot: {
      meta,
      orders: parseOrdersTab(rawTables.Orders ?? [], rowIndexMap.Orders, resolveCanonical),
      items: parseItemsTab(rawTables.Items ?? [], rowIndexMap.Items),
      shipments: parseShipmentsTab(
        rawTables.Shipments ?? [],
        rowIndexMap.Shipments,
        resolveCanonical,
      ),
      returns: parseReturnsTab(rawTables.Returns ?? [], rowIndexMap.Returns, resolveCanonical),
      attachments: parseAttachmentsTab(rawTables.Attachments ?? [], rowIndexMap.Attachments),
      entities,
    },
    rowIndexMap,
  };
}
