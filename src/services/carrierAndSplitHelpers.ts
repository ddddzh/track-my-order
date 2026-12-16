import type {
  DatabaseSnapshot,
  EntityRecord,
  ItemRecord,
} from '../types/domain';
import { detectCarrier } from '../lib/carrier';
import { createId } from '../lib/id';
import {
  isEntitiesInitialized,
  normalizeEntityName,
  type SheetCellValue,
} from '../lib/google/schema';
import type { CellPatchById } from '../lib/google/sheetsClient';
import { resolveOrStageEntity } from './workspaceCore';

export interface ResolvedCarrierMutation {
  carrier: string;
  carrierId: string;
  carrierRaw: string | undefined;
  carrierTouched: boolean;
  entitiesReady: boolean;
  createdEntities: EntityRecord[];
}

function resolveTouchedCarrierIdentity(params: {
  carrier: string;
  existingCarrier: string;
  existingCarrierId: string | undefined;
  existingCarrierRaw: string | undefined;
  inputCarrier: string | undefined;
  inputCarrierId: string | undefined;
  currentSnapshot: DatabaseSnapshot | undefined;
  entitiesReady: boolean;
  preserveIdOnUntouchedCarrier: boolean;
  now: string;
}): Pick<ResolvedCarrierMutation, 'carrier' | 'carrierId' | 'carrierRaw' | 'createdEntities'> {
  const {
    existingCarrier,
    existingCarrierId,
    existingCarrierRaw,
    inputCarrier,
    inputCarrierId,
    currentSnapshot,
    entitiesReady,
    preserveIdOnUntouchedCarrier,
    now,
  } = params;

  let carrier = params.carrier;
  let carrierId = existingCarrierId ?? '';
  let carrierRaw = existingCarrierRaw;
  const createdEntities: EntityRecord[] = [];

  if (entitiesReady && currentSnapshot) {
    if (!carrier && !inputCarrierId) {
      return { carrier, carrierId: '', carrierRaw: '', createdEntities };
    }
    const entityPool = [...(currentSnapshot.entities ?? [])];
    const keepExistingId =
      preserveIdOnUntouchedCarrier && inputCarrier === undefined && carrier === existingCarrier;
    const explicitId =
      inputCarrierId !== undefined ? inputCarrierId : keepExistingId ? existingCarrierId : undefined;
    const resolved = resolveOrStageEntity(entityPool, 'carrier', carrier, explicitId, now, true);
    carrier = resolved.name;
    carrierId = resolved.entity_id;
    carrierRaw = resolved.name;
    if (resolved.created) createdEntities.push(resolved.created);
    return { carrier, carrierId, carrierRaw, createdEntities };
  }

  if (inputCarrierId !== undefined) {
    return { carrier, carrierId: inputCarrierId.trim(), carrierRaw: carrier, createdEntities };
  }
  if (normalizeEntityName(carrier) !== normalizeEntityName(existingCarrier)) {
    return { carrier, carrierId: '', carrierRaw: carrier, createdEntities };
  }
  return { carrier, carrierId, carrierRaw, createdEntities };
}

export function resolveCarrierEntityMutation(params: {
  existingCarrier: string;
  existingCarrierId: string | undefined;
  existingCarrierRaw: string | undefined;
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
    existingCarrierRaw,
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

  const entitiesReady = Boolean(currentSnapshot && isEntitiesInitialized(currentSnapshot));

  if (!isMailMethod) {
    return {
      carrier: '',
      carrierId: '',
      carrierRaw: '',
      carrierTouched: Boolean(existingCarrier || existingCarrierId || methodExplicitlyPatched),
      entitiesReady,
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
      carrierRaw: existingCarrierRaw,
      carrierTouched: false,
      entitiesReady,
      createdEntities: [],
    };
  }

  const resolved = resolveTouchedCarrierIdentity({
    carrier,
    existingCarrier,
    existingCarrierId,
    existingCarrierRaw,
    inputCarrier,
    inputCarrierId,
    currentSnapshot,
    entitiesReady,
    preserveIdOnUntouchedCarrier,
    now,
  });

  return {
    ...resolved,
    carrierTouched: true,
    entitiesReady,
  };
}

export function splitAndBindItemsForCreate(params: {
  bindings: ReadonlyArray<{ item: ItemRecord; bindQty: number }>;
  boundFields: Partial<Pick<ItemRecord, 'shipment_id' | 'decision' | 'return_id'>>;
  boundCells: Record<string, SheetCellValue>;
  splitRemainderFields: Partial<Pick<ItemRecord, 'shipment_id' | 'return_id'>>;
  now: string;
}): {
  updatedItems: ItemRecord[];
  splitNewItems: ItemRecord[];
  splitLineage: Record<string, string>;
  itemCellPatches: CellPatchById[];
} {
  const { bindings, boundFields, boundCells, splitRemainderFields, now } = params;
  const updatedItems: ItemRecord[] = [];
  const splitNewItems: ItemRecord[] = [];
  const splitLineage: Record<string, string> = {};
  const itemCellPatches: CellPatchById[] = [];

  for (const { item, bindQty } of bindings) {
    const qty = Math.max(1, item.quantity);
    const take = Math.min(qty, Math.max(1, Math.round(bindQty)));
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
