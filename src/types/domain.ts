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

export type AttachmentCategory =
  | 'invoice'
  | 'receipt'
  | 'return_label'
  | 'qr_code'
  | 'photo'
  | 'other';

export interface DatabaseMeta {
  schema_version: string;
  root_folder_id: string;
  attachments_folder_id: string;
  images_folder_id: string;
  saved_cards: string[];
  saved_merchants: string[];
  created_at: string;
  updated_at: string;
}

export interface OrderRecord {
  order_id: string;
  merchant: string;
  title: string; // Optional custom display title (blank = auto-generated "merchant | ...")
  order_number: string;
  order_date: string; // YYYY-MM-DD or ''
  total_amount: number | null; // USD
  card: string;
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

export interface DatabaseSnapshot {
  meta: DatabaseMeta;
  orders: OrderRecord[];
  items: ItemRecord[];
  shipments: ShipmentRecord[];
  returns: ReturnRecord[];
  attachments: AttachmentRecord[];
}

export type SheetTabName =
  | '_Meta'
  | 'Orders'
  | 'Items'
  | 'Shipments'
  | 'Returns'
  | 'Attachments';

export interface SheetRowIndexMap {
  Orders: Record<string, number>;
  Items: Record<string, number>;
  Shipments: Record<string, number>;
  Returns: Record<string, number>;
  Attachments: Record<string, number>;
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
  id: string; // spreadsheetId or 'demo-local'
  name: string;
  mode: 'google' | 'demo';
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
