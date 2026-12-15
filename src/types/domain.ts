export type ShipmentStatus = 'pending' | 'shipped' | 'delivered';

export type ItemDecision = 'undecided' | 'keep' | 'return' | 'cancelled';

export type ReturnMethod = 'mail' | 'in_store';

export type ReturnStatus =
  | 'pending'
  | 'requested'
  | 'packed'
  | 'shipped'
  | 'delivered'
  | 'return_completed'
  | 'refunded';

export type OrderStatusOverride = '' | 'cancelled' | 'archived';

export type ReturnWindowAnchor = '' | 'order' | 'shipment' | 'delivery';

export type AttachmentTargetType = 'order' | 'shipment' | 'return' | 'item';

export type CanonicalAttachmentTag =
  | 'order_screenshot'
  | 'shipment_proof'
  | 'delivery_proof'
  | 'received_photo'
  | 'return_qr'
  | 'return_label'
  | 'return_carrier_receipt'
  | 'return_store_receipt'
  | 'return_delivery_proof'
  | 'return_completed'
  | 'bank_refund'
  | 'other';

export type LegacyAttachmentCategory = 'invoice' | 'receipt' | 'qr_code' | 'photo';

export type AttachmentCategory = CanonicalAttachmentTag | LegacyAttachmentCategory;

export type EntityType = 'merchant' | 'carrier' | 'payment_card';

export type EntityStatus = 'active' | 'archived';

export interface EntityRecord {
  entity_id: string;
  entity_type: EntityType;
  name: string;
  normalized_name: string;
  status: EntityStatus;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface EntityReferenceBreakdown {
  total: number;
  orders: number;
  shipments: number;
  returns: number;
}

export interface EntityCandidate {
  entity_id: string;
  entity_type: EntityType;
  name: string;
  normalized_name: string;
  status: EntityStatus;
  usageCount: number;
  isLegacyFallback?: boolean;
}

export type ReconciliationIssueKind = 'unlinked' | 'mismatch';

export interface ReconciliationRecordRef {
  tab: 'Orders' | 'Shipments' | 'Returns';
  recordId: string;
  field: 'merchant' | 'card' | 'carrier';
  idField: 'merchant_id' | 'payment_card_id' | 'carrier_id';
  rawText: string;
  currentEntityId: string;
}

export interface UnlinkedReconciliationIssue {
  kind: 'unlinked';
  issueKey: string;
  entityType: EntityType;
  rawText: string;
  normalizedText: string;
  count: number;
  refs: ReconciliationRecordRef[];
  suggestedMatch: EntityRecord | null;
}

export interface MismatchReconciliationIssue {
  kind: 'mismatch';
  issueKey: string;
  entityType: EntityType;
  entityId: string;
  entityName: string;
  rawText: string;
  normalizedRawText: string;
  count: number;
  refs: ReconciliationRecordRef[];
}

export type ReconciliationIssue =
  | UnlinkedReconciliationIssue
  | MismatchReconciliationIssue;

export interface DatabaseMeta {
  schema_version: string;
  root_folder_id: string;
  attachments_folder_id: string;
  images_folder_id: string;
  saved_cards: string[];
  saved_merchants: string[];
  saved_carriers?: string[];
  /** Keys (`${entityType}:${normalizedName}`) intentionally unlinked or dismissed from RC2 NEEDS REVIEW */
  ignored_unlinked?: string[];
  created_at: string;
  updated_at: string;
}

export interface OrderRecord {
  order_id: string;
  merchant: string;
  merchant_id?: string;
  merchant_raw?: string; // Raw cell text observed from Sheet (for mismatch detection)
  title: string; // Optional custom display title (blank = auto-generated "merchant | ...")
  order_number: string;
  order_date: string; // YYYY-MM-DD or ''
  total_amount: number | null; // USD
  card: string;
  payment_card_id?: string;
  card_raw?: string; // Raw cell text observed from Sheet (for mismatch detection)
  status_override: OrderStatusOverride;
  return_window_days: number | null; // e.g. 30, 60
  return_window_anchor: ReturnWindowAnchor; // 'order' | 'shipment' | 'delivery' | ''
  return_deadline: string; // Explicit override YYYY-MM-DD or ''
  attachments_folder_id: string;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface ItemRecord {
  item_id: string;
  order_id: string;
  category: string;
  name: string;
  variant: string;
  sku: string;
  size: string;
  quantity: number;
  unit_price: number | null; // Optional USD price per unit (helps partial return estimation)
  image_url: string; // Optional https:// URL, drive:<fileId>, or data:image/...
  shipment_id: string; // FK -> Shipments.shipment_id or ''
  decision: ItemDecision;
  return_id: string; // FK -> Returns.return_id or ''
  notes: string;
  updated_at: string;
}

export interface ShipmentRecord {
  shipment_id: string;
  order_id: string;
  label: string;
  carrier: string;
  carrier_id?: string;
  carrier_raw?: string; // Raw cell text observed from Sheet (for mismatch detection)
  tracking_number: string;
  tracking_url: string;
  status: ShipmentStatus;
  ship_date: string;
  deliver_date: string;
  notes: string;
  updated_at: string;
}

export interface ReturnRecord {
  return_id: string;
  order_id: string;
  return_method: ReturnMethod;
  rma_number: string;
  carrier: string;
  carrier_id?: string;
  carrier_raw?: string; // Raw cell text observed from Sheet (for mismatch detection)
  tracking_number: string;
  tracking_url: string;
  status: ReturnStatus;
  requested_date: string;
  packed_date: string;
  ship_date: string;
  deliver_date: string;
  completed_date: string;
  refunded_date: string;
  refund_amount: number | null; // USD
  notes: string;
  updated_at: string;
}

export interface AttachmentRecord {
  attachment_id: string;
  order_id: string;
  target_type: AttachmentTargetType;
  target_id: string;
  category: AttachmentCategory;
  file_name: string;
  mime_type: string;
  file_size: number;
  drive_file_id: string;
  web_view_link: string;
  uploaded_by: string;
  created_at: string;
  notes: string;
}

export interface SchemaMigrationStatus {
  status: 'ok' | 'read_only_legacy' | 'header_validation_failed' | 'migration_failed';
  reason?: string;
  mismatches?: Array<{ tab: CoreSheetTabName; reason: string }>;
}

export interface DatabaseSnapshot {
  meta: DatabaseMeta;
  orders: OrderRecord[];
  items: ItemRecord[];
  shipments: ShipmentRecord[];
  returns: ReturnRecord[];
  attachments: AttachmentRecord[];
  entities: EntityRecord[];
  hasEntitiesTab?: boolean;
  schemaMigrationStatus?: SchemaMigrationStatus;
}

export type CoreSheetTabName =
  | '_Meta'
  | 'Orders'
  | 'Items'
  | 'Shipments'
  | 'Returns'
  | 'Attachments';

export type OptionalSheetTabName = 'Entities';

export type AnySheetTabName = CoreSheetTabName | OptionalSheetTabName;

// Preserved as CoreSheetTabName so existing UI components (e.g. DatabaseInspector) remain type-compatible.
export type SheetTabName = CoreSheetTabName;

export interface SheetRowIndexMap {
  Orders: Record<string, number>;
  Items: Record<string, number>;
  Shipments: Record<string, number>;
  Returns: Record<string, number>;
  Attachments: Record<string, number>;
  Entities: Record<string, number>;
}

export type DerivedOrderStatusCode =
  | 'cancelled'
  | 'archived'
  | 'ordered'
  | 'partially_shipped'
  | 'in_transit'
  | 'partially_delivered'
  | 'delivered_pending_decision'
  | 'return_in_progress'
  | 'settled_kept'
  | 'settled_partial_return_refunded'
  | 'settled_full_return_refunded';

export interface DerivedOrderSummary {
  code: DerivedOrderStatusCode;
  label: string;
  detail: string;
  isSettled: boolean;
  totalUnits: number;
  activeUnits: number;
  unshippedUnits: number;
  shippedUnits: number;
  deliveredUnits: number;
  undecidedUnits: number;
  keepUnits: number;
  returnUnits: number;
  shipmentCount: number;
  deliveredShipmentCount: number;
  returnCount: number;
  unrefundedReturnCount: number;
}

export interface WorkspaceDescriptor {
  id: string; // spreadsheetId
  name: string;
  mode: 'google' | 'memory';
  rootFolderId?: string;
  attachmentsFolderId?: string;
  imagesFolderId?: string;
  rootFolderName?: string;
  parentFolderId?: string;
  parentFolderName?: string;
  isOwner?: boolean;
  isDedicatedRootFolder?: boolean;
  isShared?: boolean;
  webViewLink?: string;
  canEdit: boolean;
  canRename?: boolean;
  canMove?: boolean;
  canTrash?: boolean;
  canShare?: boolean;
  lastOpenedAt: string;
}

export interface GoogleUserProfile {
  email: string;
  name: string;
  picture?: string;
}

export interface GoogleCredentialsConfig {
  clientId: string;
  apiKey: string;
  source: 'env' | 'localStorage' | 'none';
}
