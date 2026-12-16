import type {
  DatabaseMeta,
  DatabaseSnapshot,
  EntityRecord,
  ItemRecord,
  ReturnMethod,
  ReturnRecord,
  ReturnStatus,
  WorkspaceDescriptor,
} from '../types/domain';
import { detectCarrier, normalizeTrackingUrl } from '../lib/carrier';
import { createId, nowIso, todayDateString } from '../lib/id';
import {
  entityRecordToMap,
  isEntitiesInitialized,
  itemRecordToMap,
  returnRecordToMap,
  type SheetCellValue,
} from '../lib/google/schema';
import {
  appendRecordsRaw,
  deleteRowsById,
  patchMetaKeysRaw,
  updateCellsByIdRaw,
} from '../lib/google/sheetsClient';
import {
  reconcileIgnoredUnlinkedForCreatedEntities,
  resolveOrStageEntity,
} from './workspaceCore';
import {
  resolveCarrierEntityMutation,
  splitAndBindItemsForCreate,
  type ResolvedCarrierMutation,
} from './carrierAndSplitHelpers';

export interface ReturnStatusTransitionOptions {
  date?: string;
  recordDate?: boolean;
  refundAmount?: number | null;
  rma_number?: string;
  carrier?: string;
  carrier_id?: string;
  tracking_number?: string;
  tracking_url?: string;
}

export type ReturnUpdatePatch = Partial<
  Pick<
    ReturnRecord,
    | 'return_method'
    | 'rma_number'
    | 'carrier'
    | 'carrier_id'
    | 'tracking_number'
    | 'tracking_url'
    | 'status'
    | 'requested_date'
    | 'packed_date'
    | 'ship_date'
    | 'deliver_date'
    | 'completed_date'
    | 'refunded_date'
    | 'refund_amount'
    | 'notes'
  >
>;

type ReturnDateField =
  | 'requested_date'
  | 'packed_date'
  | 'ship_date'
  | 'deliver_date'
  | 'completed_date'
  | 'refunded_date';

const RETURN_STATUS_DATE_FIELD: Partial<Record<ReturnStatus, ReturnDateField>> = {
  requested: 'requested_date',
  packed: 'packed_date',
  shipped: 'ship_date',
  delivered: 'deliver_date',
  return_completed: 'completed_date',
  refunded: 'refunded_date',
};

function resolveReturnTransitionDate(options: ReturnStatusTransitionOptions | undefined): string {
  if (options?.recordDate === false) return '';
  return options?.date !== undefined ? options.date.trim() : todayDateString();
}

function applyCarrierAndTrackingCells(
  cells: Record<string, SheetCellValue>,
  existing: ReturnRecord,
  updated: ReturnRecord,
  carrierRes: ResolvedCarrierMutation,
  inputCarrierId: string | undefined,
  trackingNumberPatched: boolean,
  trackingUrlPatched: boolean,
): void {
  if (carrierRes.carrierTouched) {
    cells.carrier = updated.carrier;
    if (
      carrierRes.entitiesReady ||
      inputCarrierId !== undefined ||
      (updated.carrier_id ?? '') !== (existing.carrier_id ?? '')
    ) {
      cells.carrier_id = updated.carrier_id ?? '';
    }
  }
  if (trackingNumberPatched || updated.return_method !== 'mail') {
    cells.tracking_number = updated.tracking_number;
  }
  if (trackingUrlPatched || updated.return_method !== 'mail') {
    cells.tracking_url = updated.tracking_url;
  }
}

async function persistReturnMutationToGoogle(
  spreadsheetId: string,
  returnId: string,
  cells: Record<string, SheetCellValue>,
  createdEntities: readonly EntityRecord[],
  metaPatch: Record<string, string>,
): Promise<void> {
  if (createdEntities.length > 0) {
    await appendRecordsRaw(spreadsheetId, 'Entities', createdEntities.map(entityRecordToMap));
  }
  await updateCellsByIdRaw(spreadsheetId, [{ tab: 'Returns', id: returnId, cells }]);
  if (Object.keys(metaPatch).length > 0) {
    await patchMetaKeysRaw(spreadsheetId, metaPatch);
  }
}

async function executeReturnStatusChange(
  workspace: WorkspaceDescriptor,
  ret: ReturnRecord,
  nextStatus: ReturnStatus,
  options: ReturnStatusTransitionOptions | undefined,
  currentSnapshot?: DatabaseSnapshot,
): Promise<{
  ret: ReturnRecord;
  createdEntities: EntityRecord[];
  nextMeta?: DatabaseMeta;
}> {
  const now = nowIso();
  const dateStr = resolveReturnTransitionDate(options);
  const trackingNumber =
    options?.tracking_number !== undefined ? options.tracking_number.trim() : ret.tracking_number;
  const trackingUrl =
    options?.tracking_url !== undefined
      ? normalizeTrackingUrl(options.tracking_url)
      : ret.tracking_url;

  const isMail = ret.return_method === 'mail';
  const carrierRes = resolveCarrierEntityMutation({
    existingCarrier: ret.carrier,
    existingCarrierId: ret.carrier_id,
    existingCarrierRaw: ret.carrier_raw,
    isMailMethod: isMail,
    methodExplicitlyPatched: false,
    inputCarrier: options?.carrier,
    inputCarrierId: options?.carrier_id,
    trackingNumber,
    trackingUrl,
    currentSnapshot,
    preserveIdOnUntouchedCarrier: true,
    now,
  });

  const { nextMeta, metaPatch } = reconcileIgnoredUnlinkedForCreatedEntities(
    currentSnapshot,
    carrierRes.entitiesReady,
    carrierRes.createdEntities,
    now,
  );

  const updated: ReturnRecord = {
    ...ret,
    status: nextStatus,
    rma_number: options?.rma_number !== undefined ? options.rma_number.trim() : ret.rma_number,
    carrier: carrierRes.carrier,
    carrier_id: carrierRes.carrierId,
    carrier_raw: carrierRes.carrierRaw,
    tracking_number: isMail ? trackingNumber : '',
    tracking_url: isMail ? trackingUrl : '',
    refund_amount:
      options?.refundAmount !== undefined ? options.refundAmount : ret.refund_amount,
    updated_at: now,
  };

  const cells: Record<string, SheetCellValue> = {
    status: nextStatus,
    updated_at: now,
  };

  const dateField = RETURN_STATUS_DATE_FIELD[nextStatus];
  if (dateField && dateStr) {
    updated[dateField] = dateStr;
    cells[dateField] = dateStr;
  }
  if (options?.rma_number !== undefined) cells.rma_number = updated.rma_number;
  applyCarrierAndTrackingCells(
    cells,
    ret,
    updated,
    carrierRes,
    options?.carrier_id,
    options?.tracking_number !== undefined,
    options?.tracking_url !== undefined,
  );
  if (options?.refundAmount !== undefined) {
    cells.refund_amount = updated.refund_amount === null ? '' : updated.refund_amount;
  }

  if (workspace.mode === 'google') {
    await persistReturnMutationToGoogle(
      workspace.id,
      updated.return_id,
      cells,
      carrierRes.createdEntities,
      metaPatch,
    );
  }
  return { ret: updated, createdEntities: carrierRes.createdEntities, nextMeta };
}

/**
 * Schema v1.5 Entity-aware return status transition returning any newly staged `Entities` rows.
 */
export async function persistReturnStatusChangeWithEntities(
  workspace: WorkspaceDescriptor,
  currentSnapshot: DatabaseSnapshot,
  ret: ReturnRecord,
  nextStatus: ReturnStatus,
  options?: ReturnStatusTransitionOptions,
): Promise<{
  ret: ReturnRecord;
  createdEntities: EntityRecord[];
  nextMeta: DatabaseMeta;
}> {
  const res = await executeReturnStatusChange(
    workspace,
    ret,
    nextStatus,
    options,
    currentSnapshot,
  );
  return {
    ret: res.ret,
    createdEntities: res.createdEntities,
    nextMeta: res.nextMeta ?? currentSnapshot.meta,
  };
}

function buildPatchedReturnRecord(
  existing: ReturnRecord,
  patch: ReturnUpdatePatch,
  method: ReturnMethod,
  carrierRes: ResolvedCarrierMutation,
  trackingNumber: string,
  trackingUrl: string,
  now: string,
): ReturnRecord {
  const isMail = method === 'mail';
  const trimField = (val: string | undefined, fallback: string) =>
    val !== undefined ? val.trim() : fallback;

  return {
    ...existing,
    return_method: method,
    rma_number: trimField(patch.rma_number, existing.rma_number),
    carrier: carrierRes.carrier,
    carrier_id: carrierRes.carrierId,
    carrier_raw: carrierRes.carrierRaw,
    tracking_number: isMail ? trackingNumber : '',
    tracking_url: isMail ? trackingUrl : '',
    status: patch.status ?? existing.status,
    requested_date: trimField(patch.requested_date, existing.requested_date),
    packed_date: trimField(patch.packed_date, existing.packed_date),
    ship_date: trimField(patch.ship_date, existing.ship_date),
    deliver_date: trimField(patch.deliver_date, existing.deliver_date),
    completed_date: trimField(patch.completed_date, existing.completed_date),
    refunded_date: trimField(patch.refunded_date, existing.refunded_date),
    refund_amount:
      patch.refund_amount !== undefined ? patch.refund_amount : existing.refund_amount,
    notes: trimField(patch.notes, existing.notes),
    updated_at: now,
  };
}

function buildPatchedReturnCells(
  existing: ReturnRecord,
  updated: ReturnRecord,
  patch: ReturnUpdatePatch,
  carrierRes: ResolvedCarrierMutation,
  now: string,
): Record<string, SheetCellValue> {
  const cells: Record<string, SheetCellValue> = { updated_at: now };
  const directKeys = [
    'return_method',
    'rma_number',
    'status',
    'requested_date',
    'packed_date',
    'ship_date',
    'deliver_date',
    'completed_date',
    'refunded_date',
    'notes',
  ] as const;
  for (const key of directKeys) {
    if (patch[key] !== undefined) cells[key] = updated[key];
  }
  applyCarrierAndTrackingCells(
    cells,
    existing,
    updated,
    carrierRes,
    patch.carrier_id,
    patch.tracking_number !== undefined,
    patch.tracking_url !== undefined,
  );
  if (patch.refund_amount !== undefined) {
    cells.refund_amount = updated.refund_amount === null ? '' : updated.refund_amount;
  }
  return cells;
}

async function executeUpdateReturn(
  workspace: WorkspaceDescriptor,
  existing: ReturnRecord,
  patch: ReturnUpdatePatch,
  currentSnapshot?: DatabaseSnapshot,
): Promise<{
  ret: ReturnRecord;
  createdEntities: EntityRecord[];
  nextMeta?: DatabaseMeta;
}> {
  const now = nowIso();
  const method = patch.return_method ?? existing.return_method;
  const trackingNumber =
    patch.tracking_number !== undefined ? patch.tracking_number.trim() : existing.tracking_number;
  const trackingUrl =
    patch.tracking_url !== undefined
      ? normalizeTrackingUrl(patch.tracking_url)
      : existing.tracking_url;

  const carrierRes = resolveCarrierEntityMutation({
    existingCarrier: existing.carrier,
    existingCarrierId: existing.carrier_id,
    existingCarrierRaw: existing.carrier_raw,
    isMailMethod: method === 'mail',
    methodExplicitlyPatched: patch.return_method !== undefined,
    inputCarrier: patch.carrier,
    inputCarrierId: patch.carrier_id,
    trackingNumber,
    trackingUrl,
    currentSnapshot,
    preserveIdOnUntouchedCarrier: false,
    now,
  });

  const { nextMeta, metaPatch } = reconcileIgnoredUnlinkedForCreatedEntities(
    currentSnapshot,
    carrierRes.entitiesReady,
    carrierRes.createdEntities,
    now,
  );

  const updated = buildPatchedReturnRecord(
    existing,
    patch,
    method,
    carrierRes,
    trackingNumber,
    trackingUrl,
    now,
  );
  const cells = buildPatchedReturnCells(existing, updated, patch, carrierRes, now);

  if (workspace.mode === 'google') {
    await persistReturnMutationToGoogle(
      workspace.id,
      updated.return_id,
      cells,
      carrierRes.createdEntities,
      metaPatch,
    );
  }
  return { ret: updated, createdEntities: carrierRes.createdEntities, nextMeta };
}

/**
 * Schema v1.5 Entity-aware return update returning any newly staged `Entities` rows.
 */
export async function persistUpdateReturnWithEntities(
  workspace: WorkspaceDescriptor,
  currentSnapshot: DatabaseSnapshot,
  existing: ReturnRecord,
  patch: ReturnUpdatePatch,
): Promise<{
  ret: ReturnRecord;
  createdEntities: EntityRecord[];
  nextMeta: DatabaseMeta;
}> {
  const res = await executeUpdateReturn(workspace, existing, patch, currentSnapshot);
  return {
    ret: res.ret,
    createdEntities: res.createdEntities,
    nextMeta: res.nextMeta ?? currentSnapshot.meta,
  };
}

/**
 * Backward-compatible return update wrapper (never silently creates & drops entities).
 */
export async function persistUpdateReturn(
  workspace: WorkspaceDescriptor,
  existing: ReturnRecord,
  patch: ReturnUpdatePatch,
): Promise<ReturnRecord> {
  const res = await executeUpdateReturn(workspace, existing, patch, undefined);
  return res.ret;
}

export async function persistDeleteReturn(
  workspace: WorkspaceDescriptor,
  returnId: string,
  boundItems: ItemRecord[],
): Promise<ItemRecord[]> {
  const now = nowIso();
  const unbound = boundItems.map((it) => ({
    ...it,
    decision: 'undecided' as const,
    return_id: '',
    updated_at: now,
  }));

  if (workspace.mode === 'google') {
    if (unbound.length > 0) {
      await updateCellsByIdRaw(
        workspace.id,
        unbound.map((it) => ({
          tab: 'Items',
          id: it.item_id,
          cells: { decision: 'undecided', return_id: '', updated_at: now },
        })),
      );
    }
    await deleteRowsById(workspace.id, 'Returns', [returnId]);
  }
  return unbound;
}

export async function persistCreateReturnWithBinding(
  workspace: WorkspaceDescriptor,
  orderId: string,
  returnInput: {
    return_method: ReturnMethod;
    rma_number?: string;
    carrier?: string;
    carrier_id?: string;
    tracking_number?: string;
    tracking_url?: string;
    status: ReturnStatus;
    refund_amount?: number | null;
    notes?: string;
  },
  bindings: Array<{ item: ItemRecord; bindQty: number }>,
  currentSnapshot?: DatabaseSnapshot,
): Promise<{
  ret: ReturnRecord;
  updatedItems: ItemRecord[];
  splitNewItems: ItemRecord[];
  splitLineage: Record<string, string>;
  createdEntities: EntityRecord[];
}> {
  const now = nowIso();
  const returnId = createId('ret');
  const isMail = returnInput.return_method === 'mail';
  const trackingNumber = (returnInput.tracking_number ?? '').trim();
  const trackingUrl = normalizeTrackingUrl(returnInput.tracking_url);
  let carrier = isMail
    ? (returnInput.carrier ?? '').trim() || detectCarrier(trackingNumber, trackingUrl)
    : '';
  let carrierId = isMail ? (returnInput.carrier_id ?? '').trim() : '';
  const createdEntities: EntityRecord[] = [];

  if (isMail && currentSnapshot && isEntitiesInitialized(currentSnapshot)) {
    const entityPool = [...(currentSnapshot.entities ?? [])];
    const resolved = resolveOrStageEntity(entityPool, 'carrier', carrier, carrierId, now, true);
    carrier = resolved.name;
    carrierId = resolved.entity_id;
    if (resolved.created) createdEntities.push(resolved.created);
  }

  const today = todayDateString();
  const ret: ReturnRecord = {
    return_id: returnId,
    order_id: orderId,
    return_method: returnInput.return_method,
    rma_number: (returnInput.rma_number ?? '').trim(),
    carrier,
    carrier_id: carrierId,
    carrier_raw: carrier,
    tracking_number: isMail ? trackingNumber : '',
    tracking_url: isMail ? trackingUrl : '',
    status: returnInput.status,
    requested_date: '',
    packed_date: '',
    ship_date: '',
    deliver_date: '',
    completed_date: '',
    refunded_date: '',
    refund_amount: returnInput.refund_amount ?? null,
    notes: (returnInput.notes ?? '').trim(),
    updated_at: now,
  };
  const initialDateField = RETURN_STATUS_DATE_FIELD[returnInput.status];
  if (initialDateField) ret[initialDateField] = today;

  const { updatedItems, splitNewItems, splitLineage, itemCellPatches } =
    splitAndBindItemsForCreate({
      bindings,
      boundFields: { decision: 'return', return_id: returnId },
      boundCells: { decision: 'return', return_id: returnId },
      splitRemainderFields: { return_id: '' },
      now,
    });

  if (workspace.mode === 'google') {
    if (createdEntities.length > 0) {
      await appendRecordsRaw(workspace.id, 'Entities', createdEntities.map(entityRecordToMap));
    }
    await appendRecordsRaw(workspace.id, 'Returns', [returnRecordToMap(ret)]);
    if (itemCellPatches.length > 0) {
      await updateCellsByIdRaw(workspace.id, itemCellPatches);
    }
    if (splitNewItems.length > 0) {
      await appendRecordsRaw(workspace.id, 'Items', splitNewItems.map(itemRecordToMap));
    }
  }

  return { ret, updatedItems, splitNewItems, splitLineage, createdEntities };
}
