import type {
  DatabaseSnapshot,
  EntityRecord,
  ItemRecord,
} from '../types/domain';
import { detectCarrier } from '../lib/carrier';
import { createId } from '../lib/id';
import {
  normalizeEntityName,
  type SheetCellValue,
} from '../lib/google/schema';
import type { CellPatchById } from '../lib/google/sheetsClient';
import { resolveOrCreateNamedEntity } from './workspaceCore';

export interface ResolvedCarrierMutation {
  carrier: string;
  carrierId: string;
  carrierTouched: boolean;
  createdEntities: EntityRecord[];
}

function resolveTouchedCarrierIdentity(params: {
  carrier: string;
  existingCarrier: string;
  existingCarrierId: string | undefined;
  inputCarrier: string | undefined;
  inputCarrierId: string | undefined;
  currentSnapshot: DatabaseSnapshot | undefined;
  preserveIdOnUntouchedCarrier: boolean;
  now: string;
}): Pick<ResolvedCarrierMutation, 'carrier' | 'carrierId' | 'createdEntities'> {
  const {
    existingCarrier,
    existingCarrierId,
    inputCarrier,
    inputCarrierId,
    currentSnapshot,
    preserveIdOnUntouchedCarrier,
    now,
  } = params;

  let carrier = params.carrier;
  let carrierId = existingCarrierId ?? '';
  const createdEntities: EntityRecord[] = [];

  if (currentSnapshot) {
    if (!carrier && !inputCarrierId) {
      return { carrier: '', carrierId: '', createdEntities };
    }
    const entityPool = [...(currentSnapshot.entities ?? [])];
    const keepExistingId =
      preserveIdOnUntouchedCarrier && inputCarrier === undefined && carrier === existingCarrier;
    const explicitId =
      inputCarrierId !== undefined ? inputCarrierId : keepExistingId ? existingCarrierId : undefined;
    const resolved = resolveOrCreateNamedEntity(entityPool, 'carrier', carrier, explicitId, now);
    carrier = resolved.name;
    carrierId = resolved.entity_id;
    if (resolved.created) createdEntities.push(resolved.created);
    return { carrier, carrierId, createdEntities };
  }

  if (inputCarrierId !== undefined) {
    return { carrier, carrierId: inputCarrierId.trim(), createdEntities };
  }
  if (normalizeEntityName(carrier) !== normalizeEntityName(existingCarrier)) {
    return { carrier, carrierId: '', createdEntities };
  }
  return { carrier, carrierId, createdEntities };
}

export function resolveCarrierEntityMutation(params: {
  existingCarrier: string;
  existingCarrierId: string | undefined;
  isMailMethod?: boolean;
  methodExplicitlyPatched?: boolean;
  inputCarrier: string | undefined;
  inputCarrierId: string | undefined;
  trackingNumber: string;
  trackingUrl: string;
  currentSnapshot: DatabaseSnapshot | undefined;
  preserveIdOnUntouchedCarrier: boolean;
  now: string;
}): ResolvedCarrierMutation {
  const {
    existingCarrier,
    existingCarrierId,
    isMailMethod = true,
    methodExplicitlyPatched = false,
    inputCarrier,
    inputCarrierId,
    trackingNumber,
    trackingUrl,
    currentSnapshot,
    preserveIdOnUntouchedCarrier,
    now,
  } = params;

  if (!isMailMethod) {
    return {
      carrier: '',
      carrierId: '',
      carrierTouched: Boolean(existingCarrier || existingCarrierId || methodExplicitlyPatched),
      createdEntities: [],
    };
  }

  const detected = detectCarrier(trackingNumber, trackingUrl);
  const carrier =
    inputCarrier !== undefined ? inputCarrier.trim() || detected : existingCarrier || detected;
  const carrierTouched =
    inputCarrier !== undefined || inputCarrierId !== undefined || carrier !== existingCarrier;

  if (!carrierTouched) {
    return {
      carrier,
      carrierId: existingCarrierId ?? '',
      carrierTouched: false,
      createdEntities: [],
    };
  }

  const resolved = resolveTouchedCarrierIdentity({
    carrier,
    existingCarrier,
    existingCarrierId,
    inputCarrier,
    inputCarrierId,
    currentSnapshot,
    preserveIdOnUntouchedCarrier,
    now,
  });

  return {
    ...resolved,
    carrierTouched: true,
  };
}

export function resolveLiveItemBindings(
  bindings: ReadonlyArray<{ item: ItemRecord; bindQty: number }> | undefined,
  currentSnapshot?: DatabaseSnapshot,
  orderId?: string,
): Array<{ item: ItemRecord; bindQty: number }> {
  if (!bindings || bindings.length === 0) return [];
  const liveById = currentSnapshot
    ? new Map(currentSnapshot.items.map((it) => [it.item_id, it]))
    : null;
  const seenIds = new Set<string>();
  const resolved: Array<{ item: ItemRecord; bindQty: number }> = [];

  for (const entry of bindings) {
    const itemId = entry.item.item_id;
    if (!itemId || seenIds.has(itemId)) continue;
    const liveItem = liveById?.get(itemId) ?? entry.item;
    if (orderId && liveItem.order_id !== orderId) continue;
    seenIds.add(itemId);
    resolved.push({ item: liveItem, bindQty: entry.bindQty });
  }
  return resolved;
}

export function splitAndBindItemsForCreate(params: {
  bindings: ReadonlyArray<{ item: ItemRecord; bindQty: number }>;
  targetFkField: 'shipment_id' | 'return_id';
  boundFields: Partial<Pick<ItemRecord, 'shipment_id' | 'decision' | 'return_id'>>;
  boundCells: Record<string, SheetCellValue>;
  splitRemainderFields: Partial<Pick<ItemRecord, 'shipment_id' | 'return_id'>>;
  currentSnapshot?: DatabaseSnapshot;
  orderId?: string;
  now: string;
}): {
  updatedItems: ItemRecord[];
  splitNewItems: ItemRecord[];
  splitLineage: Record<string, string>;
  itemCellPatches: CellPatchById[];
} {
  const {
    boundFields,
    boundCells,
    splitRemainderFields,
    targetFkField,
    currentSnapshot,
    orderId,
    now,
  } = params;
  const liveBindings = resolveLiveItemBindings(params.bindings, currentSnapshot, orderId);
  const updatedItems: ItemRecord[] = [];
  const splitNewItems: ItemRecord[] = [];
  const splitLineage: Record<string, string> = {};
  const itemCellPatches: CellPatchById[] = [];

  for (const { item, bindQty } of liveBindings) {
    const roundedDesired = Math.round(bindQty);
    if (roundedDesired <= 0) continue;
    if (item[targetFkField]) continue;

    const qty = Math.max(1, item.quantity);
    const take = Math.min(qty, roundedDesired);
    if (take < qty) {
      updatedItems.push({ ...item, quantity: take, ...boundFields, updated_at: now });
      itemCellPatches.push({
        tab: 'Items',
        id: item.item_id,
        cells: { quantity: take, ...boundCells, updated_at: now },
      });
      const splitId = createId('itm');
      splitLineage[splitId] = item.item_id;
      splitNewItems.push({
        ...item,
        item_id: splitId,
        quantity: qty - take,
        ...splitRemainderFields,
        updated_at: now,
      });
    } else {
      updatedItems.push({ ...item, ...boundFields, updated_at: now });
      itemCellPatches.push({
        tab: 'Items',
        id: item.item_id,
        cells: { ...boundCells, updated_at: now },
      });
    }
  }

  return { updatedItems, splitNewItems, splitLineage, itemCellPatches };
}
