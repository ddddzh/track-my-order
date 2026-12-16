import type {
  DatabaseMeta,
  DatabaseSnapshot,
  EntityRecord,
  ItemRecord,
  ShipmentRecord,
  ShipmentStatus,
  WorkspaceDescriptor,
} from '../types/domain';
import { detectCarrier, normalizeTrackingUrl } from '../lib/carrier';
import { createId, nowIso, todayDateString } from '../lib/id';
import {
  entityRecordToMap,
  isEntitiesInitialized,
  itemRecordToMap,
  shipmentRecordToMap,
  type SheetCellValue,
} from '../lib/google/schema';
import {
  appendRecordsRaw,
  deleteRowsById,
  patchMetaKeysRaw,
  updateCellsByIdRaw,
  type CellPatchById,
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

export interface ShipmentStatusTransitionOptions {
  date?: string;
  carrier?: string;
  carrier_id?: string;
  tracking_number?: string;
  tracking_url?: string;
}

type ShipmentUpdatePatch = Partial<
  Pick<
    ShipmentRecord,
    | 'label'
    | 'carrier'
    | 'carrier_id'
    | 'tracking_number'
    | 'tracking_url'
    | 'status'
    | 'ship_date'
    | 'deliver_date'
    | 'notes'
  >
>;

function buildShipmentStatusCells(
  existing: ShipmentRecord,
  updated: ShipmentRecord,
  opts: ShipmentStatusTransitionOptions,
  carrierRes: ResolvedCarrierMutation,
  now: string,
): Record<string, SheetCellValue> {
  const cells: Record<string, SheetCellValue> = {
    status: updated.status,
    ship_date: updated.ship_date,
    deliver_date: updated.deliver_date,
    updated_at: now,
  };
  if (carrierRes.carrierTouched) {
    cells.carrier = updated.carrier;
    if (
      carrierRes.entitiesReady ||
      opts.carrier_id !== undefined ||
      (updated.carrier_id ?? '') !== (existing.carrier_id ?? '')
    ) {
      cells.carrier_id = updated.carrier_id ?? '';
    }
  }
  if (opts.tracking_number !== undefined) cells.tracking_number = updated.tracking_number;
  if (opts.tracking_url !== undefined) cells.tracking_url = updated.tracking_url;
  return cells;
}

async function executeShipmentStatusChange(
  workspace: WorkspaceDescriptor,
  shipment: ShipmentRecord,
  nextStatus: ShipmentStatus,
  dateOrOptions: string | ShipmentStatusTransitionOptions | undefined,
  currentSnapshot?: DatabaseSnapshot,
): Promise<{
  shipment: ShipmentRecord;
  createdEntities: EntityRecord[];
  nextMeta?: DatabaseMeta;
}> {
  const now = nowIso();
  const opts: ShipmentStatusTransitionOptions =
    typeof dateOrOptions === 'string' ? { date: dateOrOptions } : (dateOrOptions ?? {});
  const dateStr = opts.date !== undefined ? opts.date.trim() : todayDateString();
  const trackingNumber =
    opts.tracking_number !== undefined ? opts.tracking_number.trim() : shipment.tracking_number;
  const trackingUrl =
    opts.tracking_url !== undefined
      ? normalizeTrackingUrl(opts.tracking_url)
      : shipment.tracking_url;

  const carrierRes = resolveCarrierEntityMutation({
    existingCarrier: shipment.carrier,
    existingCarrierId: shipment.carrier_id,
    existingCarrierRaw: shipment.carrier_raw,
    inputCarrier: opts.carrier,
    inputCarrierId: opts.carrier_id,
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

  const nextShipDate =
    nextStatus === 'shipped' ? dateStr || shipment.ship_date : shipment.ship_date;
  const nextDeliverDate =
    nextStatus === 'delivered' ? dateStr || shipment.deliver_date : shipment.deliver_date;

  const updated: ShipmentRecord = {
    ...shipment,
    status: nextStatus,
    carrier: carrierRes.carrier,
    carrier_id: carrierRes.carrierId,
    carrier_raw: carrierRes.carrierRaw,
    tracking_number: trackingNumber,
    tracking_url: trackingUrl,
    ship_date: nextShipDate,
    deliver_date: nextDeliverDate,
    updated_at: now,
  };

  const cells = buildShipmentStatusCells(shipment, updated, opts, carrierRes, now);

  if (workspace.mode === 'google') {
    if (carrierRes.createdEntities.length > 0) {
      await appendRecordsRaw(
        workspace.id,
        'Entities',
        carrierRes.createdEntities.map(entityRecordToMap),
      );
    }
    await updateCellsByIdRaw(workspace.id, [
      { tab: 'Shipments', id: updated.shipment_id, cells },
    ]);
    if (Object.keys(metaPatch).length > 0) {
      await patchMetaKeysRaw(workspace.id, metaPatch);
    }
  }
  return { shipment: updated, createdEntities: carrierRes.createdEntities, nextMeta };
}

/**
 * Schema v1.5 Entity-aware shipment status transition returning any newly staged `Entities` rows.
 */
export async function persistShipmentStatusChangeWithEntities(
  workspace: WorkspaceDescriptor,
  currentSnapshot: DatabaseSnapshot,
  shipment: ShipmentRecord,
  nextStatus: ShipmentStatus,
  dateOrOptions?: string | ShipmentStatusTransitionOptions,
): Promise<{
  shipment: ShipmentRecord;
  createdEntities: EntityRecord[];
  nextMeta: DatabaseMeta;
}> {
  const res = await executeShipmentStatusChange(
    workspace,
    shipment,
    nextStatus,
    dateOrOptions,
    currentSnapshot,
  );
  return {
    shipment: res.shipment,
    createdEntities: res.createdEntities,
    nextMeta: res.nextMeta ?? currentSnapshot.meta,
  };
}

function buildUpdatedShipmentCells(
  shipment: ShipmentRecord,
  patch: ShipmentUpdatePatch,
  carrierTouched: boolean,
  now: string,
): Record<string, SheetCellValue> {
  const cells: Record<string, SheetCellValue> = { updated_at: now };
  if (patch.label !== undefined) cells.label = shipment.label;
  if (carrierTouched) {
    cells.carrier = shipment.carrier;
    cells.carrier_id = shipment.carrier_id ?? '';
  }
  const directKeys = [
    'tracking_number',
    'tracking_url',
    'status',
    'ship_date',
    'deliver_date',
    'notes',
  ] as const;
  for (const key of directKeys) {
    if (patch[key] !== undefined) cells[key] = shipment[key];
  }
  return cells;
}

function applyShipmentItemAdjustments(
  shipmentId: string,
  itemAdjustments: ReadonlyArray<{ item: ItemRecord; bindQty: number }> | undefined,
  now: string,
): {
  updatedItems: ItemRecord[];
  splitNewItems: ItemRecord[];
  splitLineage: Record<string, string>;
  itemCellPatches: CellPatchById[];
} {
  const updatedItems: ItemRecord[] = [];
  const splitNewItems: ItemRecord[] = [];
  const splitLineage: Record<string, string> = {};
  const itemCellPatches: CellPatchById[] = [];

  if (!itemAdjustments) {
    return { updatedItems, splitNewItems, splitLineage, itemCellPatches };
  }

  for (const { item, bindQty } of itemAdjustments) {
    const qty = Math.max(1, item.quantity);
    const desired = Math.max(0, Math.min(qty, Math.round(bindQty)));
    const wasBoundHere = item.shipment_id === shipmentId;
    const wasUnshipped = !item.shipment_id;

    if (wasBoundHere) {
      if (desired === qty) continue;
      if (desired === 0) {
        updatedItems.push({ ...item, shipment_id: '', updated_at: now });
        itemCellPatches.push({
          tab: 'Items',
          id: item.item_id,
          cells: { shipment_id: '', updated_at: now },
        });
      } else {
        updatedItems.push({ ...item, quantity: desired, updated_at: now });
        itemCellPatches.push({
          tab: 'Items',
          id: item.item_id,
          cells: { quantity: desired, updated_at: now },
        });
        const splitId = createId('itm');
        splitLineage[splitId] = item.item_id;
        splitNewItems.push({
          ...item,
          item_id: splitId,
          quantity: qty - desired,
          shipment_id: '',
          updated_at: now,
        });
      }
    } else if (wasUnshipped && desired > 0) {
      if (desired < qty) {
        updatedItems.push({ ...item, quantity: desired, shipment_id: shipmentId, updated_at: now });
        itemCellPatches.push({
          tab: 'Items',
          id: item.item_id,
          cells: { quantity: desired, shipment_id: shipmentId, updated_at: now },
        });
        const splitId = createId('itm');
        splitLineage[splitId] = item.item_id;
        splitNewItems.push({
          ...item,
          item_id: splitId,
          quantity: qty - desired,
          shipment_id: '',
          updated_at: now,
        });
      } else {
        updatedItems.push({ ...item, shipment_id: shipmentId, updated_at: now });
        itemCellPatches.push({
          tab: 'Items',
          id: item.item_id,
          cells: { shipment_id: shipmentId, updated_at: now },
        });
      }
    }
  }

  return { updatedItems, splitNewItems, splitLineage, itemCellPatches };
}

export async function persistUpdateShipment(
  workspace: WorkspaceDescriptor,
  existing: ShipmentRecord,
  patch: ShipmentUpdatePatch,
  itemAdjustments?: Array<{ item: ItemRecord; bindQty: number }>,
  currentSnapshot?: DatabaseSnapshot,
): Promise<{
  shipment: ShipmentRecord;
  updatedItems: ItemRecord[];
  splitNewItems: ItemRecord[];
  splitLineage: Record<string, string>;
  createdEntities: EntityRecord[];
}> {
  const now = nowIso();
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
    inputCarrier: patch.carrier,
    inputCarrierId: patch.carrier_id,
    trackingNumber,
    trackingUrl,
    currentSnapshot,
    preserveIdOnUntouchedCarrier: false,
    now,
  });

  const shipment: ShipmentRecord = {
    ...existing,
    label: patch.label !== undefined ? patch.label.trim() : existing.label,
    carrier: carrierRes.carrier,
    carrier_id: carrierRes.carrierId,
    carrier_raw: carrierRes.carrierRaw,
    tracking_number: trackingNumber,
    tracking_url: trackingUrl,
    status: patch.status ?? existing.status,
    ship_date: patch.ship_date !== undefined ? patch.ship_date.trim() : existing.ship_date,
    deliver_date:
      patch.deliver_date !== undefined ? patch.deliver_date.trim() : existing.deliver_date,
    notes: patch.notes !== undefined ? patch.notes.trim() : existing.notes,
    updated_at: now,
  };

  const shipmentCells = buildUpdatedShipmentCells(shipment, patch, carrierRes.carrierTouched, now);
  const { updatedItems, splitNewItems, splitLineage, itemCellPatches } =
    applyShipmentItemAdjustments(existing.shipment_id, itemAdjustments, now);

  if (workspace.mode === 'google') {
    if (carrierRes.createdEntities.length > 0) {
      await appendRecordsRaw(
        workspace.id,
        'Entities',
        carrierRes.createdEntities.map(entityRecordToMap),
      );
    }
    await updateCellsByIdRaw(workspace.id, [
      { tab: 'Shipments', id: shipment.shipment_id, cells: shipmentCells },
      ...itemCellPatches,
    ]);
    if (splitNewItems.length > 0) {
      await appendRecordsRaw(workspace.id, 'Items', splitNewItems.map(itemRecordToMap));
    }
  }

  return {
    shipment,
    updatedItems,
    splitNewItems,
    splitLineage,
    createdEntities: carrierRes.createdEntities,
  };
}

export async function persistDeleteShipment(
  workspace: WorkspaceDescriptor,
  shipmentId: string,
  boundItems: ItemRecord[],
): Promise<ItemRecord[]> {
  const now = nowIso();
  const unbound = boundItems.map((it) => ({
    ...it,
    shipment_id: '',
    updated_at: now,
  }));

  if (workspace.mode === 'google') {
    if (unbound.length > 0) {
      await updateCellsByIdRaw(
        workspace.id,
        unbound.map((it) => ({
          tab: 'Items',
          id: it.item_id,
          cells: { shipment_id: '', updated_at: now },
        })),
      );
    }
    await deleteRowsById(workspace.id, 'Shipments', [shipmentId]);
  }
  return unbound;
}

export async function persistCreateShipmentWithBinding(
  workspace: WorkspaceDescriptor,
  orderId: string,
  shipmentInput: {
    label?: string;
    carrier?: string;
    carrier_id?: string;
    tracking_number?: string;
    tracking_url?: string;
    status: ShipmentStatus;
    ship_date?: string;
    deliver_date?: string;
    notes?: string;
  },
  bindings: Array<{ item: ItemRecord; bindQty: number }>,
  currentSnapshot?: DatabaseSnapshot,
): Promise<{
  shipment: ShipmentRecord;
  updatedItems: ItemRecord[];
  splitNewItems: ItemRecord[];
  splitLineage: Record<string, string>;
  createdEntities: EntityRecord[];
}> {
  const now = nowIso();
  const shipmentId = createId('shp');
  const trackingNumber = (shipmentInput.tracking_number ?? '').trim();
  const trackingUrl = normalizeTrackingUrl(shipmentInput.tracking_url);
  let carrier =
    (shipmentInput.carrier ?? '').trim() || detectCarrier(trackingNumber, trackingUrl);
  let carrierId = (shipmentInput.carrier_id ?? '').trim();
  const createdEntities: EntityRecord[] = [];

  if (currentSnapshot && isEntitiesInitialized(currentSnapshot)) {
    const entityPool = [...(currentSnapshot.entities ?? [])];
    const resolved = resolveOrStageEntity(entityPool, 'carrier', carrier, carrierId, now, true);
    carrier = resolved.name;
    carrierId = resolved.entity_id;
    if (resolved.created) createdEntities.push(resolved.created);
  }

  const shipment: ShipmentRecord = {
    shipment_id: shipmentId,
    order_id: orderId,
    label: (shipmentInput.label ?? '').trim(),
    carrier,
    carrier_id: carrierId,
    carrier_raw: carrier,
    tracking_number: trackingNumber,
    tracking_url: trackingUrl,
    status: shipmentInput.status,
    ship_date: (shipmentInput.ship_date ?? '').trim(),
    deliver_date: (shipmentInput.deliver_date ?? '').trim(),
    notes: (shipmentInput.notes ?? '').trim(),
    updated_at: now,
  };

  const { updatedItems, splitNewItems, splitLineage, itemCellPatches } =
    splitAndBindItemsForCreate({
      bindings,
      boundFields: { shipment_id: shipmentId },
      boundCells: { shipment_id: shipmentId },
      splitRemainderFields: { shipment_id: '' },
      now,
    });

  if (workspace.mode === 'google') {
    if (createdEntities.length > 0) {
      await appendRecordsRaw(workspace.id, 'Entities', createdEntities.map(entityRecordToMap));
    }
    await appendRecordsRaw(workspace.id, 'Shipments', [shipmentRecordToMap(shipment)]);
    if (itemCellPatches.length > 0) {
      await updateCellsByIdRaw(workspace.id, itemCellPatches);
    }
    if (splitNewItems.length > 0) {
      await appendRecordsRaw(workspace.id, 'Items', splitNewItems.map(itemRecordToMap));
    }
  }

  return { shipment, updatedItems, splitNewItems, splitLineage, createdEntities };
}
