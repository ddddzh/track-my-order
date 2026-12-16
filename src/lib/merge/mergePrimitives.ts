import type {
  AttachmentRecord,
  DatabaseMeta,
  DatabaseSnapshot,
  EntityRecord,
  ItemRecord,
  OrderRecord,
  ReturnRecord,
  ReturnStatus,
  ShipmentRecord,
  ShipmentStatus,
} from '../../types/domain';
import type { SheetCellValue } from '../google/schema';
import type { CellPatchById, DataTabName } from '../google/sheetsClient';
import type { PendingDriveOp, WorkspaceSyncMeta } from '../snapshotCache';

export interface RemoteWritePlan {
  appends: Partial<Record<DataTabName, Array<Record<string, SheetCellValue>>>>;
  cellUpdates: CellPatchById[];
  deletes: Partial<Record<DataTabName, string[]>>;
  metaPatch: Record<string, string>;
  isEmpty: boolean;
}

export type MergeUxNoticeKind =
  | 'notes_merged'
  | 'status_advanced_remotely'
  | 'return_binding_preserved'
  | 'split_conflict_reverted'
  | 'delete_cancelled_by_remote_edit'
  | 'local_edit_dropped_by_remote_delete'
  | 'empty_shell_dropped';

export interface RestoreDeletedPayload {
  orders: OrderRecord[];
  items: ItemRecord[];
  shipments: ShipmentRecord[];
  returns: ReturnRecord[];
  rebindShipmentItems?: Record<string, string[]>;
  rebindReturnItems?: Record<string, string[]>;
}

export interface MergeUxNotice {
  kind: MergeUxNoticeKind;
  label?: string;
  restorePayload?: RestoreDeletedPayload;
}

export interface MergeSnapshots3WayResult {
  mergedSnapshot: DatabaseSnapshot;
  remoteWritePlan: RemoteWritePlan;
  confirmedDriveOps: PendingDriveOp[];
  nextSyncMeta: WorkspaceSyncMeta;
  uxNotices: MergeUxNotice[];
  remoteChangedFromLocal: boolean;
}

export interface NoticeEmissionFlags {
  didEmitNotesNotice: boolean;
  didEmitStatusNotice: boolean;
  didEmitReturnBindingNotice: boolean;
}

export const SHIPMENT_STATUS_RANK: Record<ShipmentStatus, number> = {
  pending: 0,
  shipped: 1,
  delivered: 2,
};

export const RETURN_STATUS_RANK: Record<ReturnStatus, number> = {
  pending: 0,
  requested: 1,
  packed: 2,
  shipped: 3,
  delivered: 4,
  return_completed: 5,
  refunded: 6,
};

export const IN_STORE_VALID_RETURN_STATUSES = new Set<ReturnStatus>([
  'pending',
  'return_completed',
  'refunded',
]);

export function isNewerOrEqual(localIso: string | undefined, remoteIso: string | undefined): boolean {
  const l = (localIso ?? '').trim();
  const r = (remoteIso ?? '').trim();
  if (!r) return true;
  if (!l) return false;
  return l >= r;
}

export function mergeNotesField(
  baseVal: string,
  remoteVal: string,
  localVal: string,
): { value: string; didConcatenate: boolean } {
  if (localVal === baseVal) return { value: remoteVal, didConcatenate: false };
  if (remoteVal === baseVal) return { value: localVal, didConcatenate: false };
  if (localVal === remoteVal) return { value: remoteVal, didConcatenate: false };

  const rTrim = remoteVal.trim();
  const lTrim = localVal.trim();
  if (!rTrim && !lTrim) return { value: '', didConcatenate: false };
  if (!rTrim) return { value: lTrim, didConcatenate: false };
  if (!lTrim) return { value: rTrim, didConcatenate: false };
  if (rTrim.includes(lTrim)) return { value: remoteVal, didConcatenate: false };
  if (lTrim.includes(rTrim)) return { value: localVal, didConcatenate: false };
  return { value: `${rTrim}\n---\n${lTrim}`, didConcatenate: true };
}

export function mergeAdditiveStringField(
  baseVal: string,
  remoteVal: string,
  localVal: string,
  preferLocalOnConflict: boolean,
): string {
  if (localVal === baseVal) return remoteVal;
  if (remoteVal === baseVal) return localVal;
  if (localVal === remoteVal) return remoteVal;

  const rTrim = remoteVal.trim();
  const lTrim = localVal.trim();
  if (rTrim && !lTrim) return remoteVal;
  if (lTrim && !rTrim) return localVal;
  return preferLocalOnConflict ? localVal : remoteVal;
}

export function mergeScalarField<T>(
  baseVal: T,
  remoteVal: T,
  localVal: T,
  preferLocalOnConflict: boolean,
): T {
  if (localVal === baseVal) return remoteVal;
  if (remoteVal === baseVal) return localVal;
  if (localVal === remoteVal) return remoteVal;
  return preferLocalOnConflict ? localVal : remoteVal;
}

export function pickTupleWinner<T>(
  localChanged: boolean,
  remoteChanged: boolean,
  preferLocal: boolean,
  localRow: T,
  remoteRow: T,
): T {
  if (localChanged && !remoteChanged) return localRow;
  if (!localChanged && remoteChanged) return remoteRow;
  if (localChanged && remoteChanged) return preferLocal ? localRow : remoteRow;
  return remoteRow;
}

export function preserveOrderWithAdditions<T>(
  remoteList: readonly T[],
  mergedMap: Map<string, T>,
  localList: readonly T[],
  getId: (x: T) => string,
  prependLocalAdditions = false,
): T[] {
  const placed = new Set<string>();
  const remoteOrdered: T[] = [];

  for (const r of remoteList) {
    const id = getId(r);
    const m = mergedMap.get(id);
    if (m) {
      remoteOrdered.push(m);
      placed.add(id);
    }
  }

  const localAdditions: T[] = [];
  for (const l of localList) {
    const id = getId(l);
    if (!placed.has(id) && mergedMap.has(id)) {
      localAdditions.push(mergedMap.get(id)!);
      placed.add(id);
    }
  }

  for (const [id, m] of mergedMap.entries()) {
    if (!placed.has(id)) {
      localAdditions.push(m);
      placed.add(id);
    }
  }

  return prependLocalAdditions
    ? [...localAdditions, ...remoteOrdered]
    : [...remoteOrdered, ...localAdditions];
}

export function orderRecordEqual(a: OrderRecord, b: OrderRecord): boolean {
  return (
    a.order_id === b.order_id &&
    a.merchant === b.merchant &&
    (a.merchant_id ?? '') === (b.merchant_id ?? '') &&
    a.title === b.title &&
    a.order_number === b.order_number &&
    a.order_date === b.order_date &&
    a.total_amount === b.total_amount &&
    a.card === b.card &&
    (a.payment_card_id ?? '') === (b.payment_card_id ?? '') &&
    a.status_override === b.status_override &&
    a.return_window_days === b.return_window_days &&
    a.return_window_anchor === b.return_window_anchor &&
    a.return_deadline === b.return_deadline &&
    a.attachments_folder_id === b.attachments_folder_id &&
    a.notes === b.notes
  );
}

export function itemRecordEqual(a: ItemRecord, b: ItemRecord): boolean {
  return (
    a.item_id === b.item_id &&
    a.order_id === b.order_id &&
    a.category === b.category &&
    a.name === b.name &&
    a.variant === b.variant &&
    a.sku === b.sku &&
    a.size === b.size &&
    a.quantity === b.quantity &&
    a.unit_price === b.unit_price &&
    a.image_url === b.image_url &&
    a.shipment_id === b.shipment_id &&
    a.decision === b.decision &&
    a.return_id === b.return_id &&
    a.notes === b.notes
  );
}

export function shipmentRecordEqual(a: ShipmentRecord, b: ShipmentRecord): boolean {
  return (
    a.shipment_id === b.shipment_id &&
    a.order_id === b.order_id &&
    a.label === b.label &&
    a.carrier === b.carrier &&
    (a.carrier_id ?? '') === (b.carrier_id ?? '') &&
    a.tracking_number === b.tracking_number &&
    a.tracking_url === b.tracking_url &&
    a.status === b.status &&
    a.ship_date === b.ship_date &&
    a.deliver_date === b.deliver_date &&
    a.notes === b.notes
  );
}

export function returnRecordEqual(a: ReturnRecord, b: ReturnRecord): boolean {
  return (
    a.return_id === b.return_id &&
    a.order_id === b.order_id &&
    a.return_method === b.return_method &&
    a.rma_number === b.rma_number &&
    a.carrier === b.carrier &&
    (a.carrier_id ?? '') === (b.carrier_id ?? '') &&
    a.tracking_number === b.tracking_number &&
    a.tracking_url === b.tracking_url &&
    a.status === b.status &&
    a.requested_date === b.requested_date &&
    a.packed_date === b.packed_date &&
    a.ship_date === b.ship_date &&
    a.deliver_date === b.deliver_date &&
    a.completed_date === b.completed_date &&
    a.refunded_date === b.refunded_date &&
    a.refund_amount === b.refund_amount &&
    a.notes === b.notes
  );
}

export function attachmentRecordEqual(a: AttachmentRecord, b: AttachmentRecord): boolean {
  return (
    a.attachment_id === b.attachment_id &&
    a.order_id === b.order_id &&
    a.target_type === b.target_type &&
    a.target_id === b.target_id &&
    a.category === b.category &&
    a.file_name === b.file_name &&
    a.mime_type === b.mime_type &&
    a.file_size === b.file_size &&
    a.drive_file_id === b.drive_file_id &&
    a.web_view_link === b.web_view_link &&
    a.uploaded_by === b.uploaded_by &&
    a.notes === b.notes
  );
}

export function entityRecordEqual(a: EntityRecord, b: EntityRecord): boolean {
  return (
    a.entity_id === b.entity_id &&
    a.entity_type === b.entity_type &&
    a.name === b.name &&
    a.normalized_name === b.normalized_name &&
    a.status === b.status &&
    a.notes === b.notes
  );
}

export function stringArraysEqual(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined,
): boolean {
  const arrA = a ?? [];
  const arrB = b ?? [];
  if (arrA.length !== arrB.length) return false;
  for (let i = 0; i < arrA.length; i += 1) {
    if (arrA[i] !== arrB[i]) return false;
  }
  return true;
}

export function metaEqual(a: DatabaseMeta, b: DatabaseMeta): boolean {
  return (
    a.schema_version === b.schema_version &&
    a.root_folder_id === b.root_folder_id &&
    a.attachments_folder_id === b.attachments_folder_id &&
    a.images_folder_id === b.images_folder_id &&
    stringArraysEqual(a.saved_cards, b.saved_cards) &&
    stringArraysEqual(a.saved_merchants, b.saved_merchants) &&
    stringArraysEqual(a.saved_carriers, b.saved_carriers) &&
    stringArraysEqual(a.ignored_unlinked, b.ignored_unlinked)
  );
}

function tableEqualByKey<T>(
  listA: readonly T[],
  listB: readonly T[],
  getId: (item: T) => string,
  eq: (a: T, b: T) => boolean,
): boolean {
  if (listA.length !== listB.length) return false;
  const mapB = new Map<string, T>();
  for (const item of listB) mapB.set(getId(item), item);
  if (mapB.size !== listA.length) return false;
  for (const itemA of listA) {
    const itemB = mapB.get(getId(itemA));
    if (!itemB || !eq(itemA, itemB)) return false;
  }
  return true;
}

export function snapshotsEqual(a: DatabaseSnapshot, b: DatabaseSnapshot): boolean {
  return (
    metaEqual(a.meta, b.meta) &&
    tableEqualByKey(a.orders, b.orders, (x) => x.order_id, orderRecordEqual) &&
    tableEqualByKey(a.items, b.items, (x) => x.item_id, itemRecordEqual) &&
    tableEqualByKey(a.shipments, b.shipments, (x) => x.shipment_id, shipmentRecordEqual) &&
    tableEqualByKey(a.returns, b.returns, (x) => x.return_id, returnRecordEqual) &&
    tableEqualByKey(a.attachments, b.attachments, (x) => x.attachment_id, attachmentRecordEqual) &&
    tableEqualByKey(a.entities ?? [], b.entities ?? [], (x) => x.entity_id, entityRecordEqual)
  );
}

function countTableDiffs<T>(
  baseList: readonly T[],
  localList: readonly T[],
  getId: (item: T) => string,
  eq: (a: T, b: T) => boolean,
): number {
  const baseMap = new Map(baseList.map((x) => [getId(x), x]));
  const localMap = new Map(localList.map((x) => [getId(x), x]));
  let diffs = 0;

  for (const [id, localItem] of localMap) {
    const baseItem = baseMap.get(id);
    if (!baseItem || !eq(baseItem, localItem)) diffs += 1;
  }
  for (const id of baseMap.keys()) {
    if (!localMap.has(id)) diffs += 1;
  }
  return diffs;
}

export function countUnsyncedChanges(
  base: DatabaseSnapshot | null,
  local: DatabaseSnapshot | null,
  syncMeta?: WorkspaceSyncMeta | null,
): number {
  const pendingAtts = Math.max(0, syncMeta?.pendingAttachmentCount ?? 0);
  if (!base || !local) return pendingAtts;

  const rawTotal =
    countTableDiffs(base.orders, local.orders, (x) => x.order_id, orderRecordEqual) +
    countTableDiffs(base.items, local.items, (x) => x.item_id, itemRecordEqual) +
    countTableDiffs(base.shipments, local.shipments, (x) => x.shipment_id, shipmentRecordEqual) +
    countTableDiffs(base.returns, local.returns, (x) => x.return_id, returnRecordEqual) +
    countTableDiffs(base.attachments, local.attachments, (x) => x.attachment_id, attachmentRecordEqual) +
    countTableDiffs(base.entities ?? [], local.entities ?? [], (x) => x.entity_id, entityRecordEqual) +
    pendingAtts;

  if (rawTotal > 0) return rawTotal;
  if (!metaEqual(base.meta, local.meta) || (syncMeta?.pendingDriveOps.length ?? 0) > 0) return 1;
  return 0;
}

export function hasUnsyncedChanges(
  base: DatabaseSnapshot | null,
  local: DatabaseSnapshot | null,
  syncMeta?: WorkspaceSyncMeta | null,
): boolean {
  return countUnsyncedChanges(base, local, syncMeta) > 0;
}
