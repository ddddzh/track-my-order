import type {
  DatabaseSnapshot,
  EntityRecord,
  EntityType,
  OrderRecord,
  ReturnRecord,
  ShipmentRecord,
} from '../types/domain';
import { nowIso } from '../lib/id';
import {
  allocateDeterministicEntityId,
  buildEntityMap,
  entityRecordToMap,
  normalizeEntityName,
  planEntityRowDeduplication,
  SCHEMA_VERSION,
  type SheetCellValue,
} from '../lib/google/schema';
import {
  appendRecordsRaw,
  deleteVerifiedDuplicateEntityRows,
  fetchRawTabRows,
  patchMetaKeysRaw,
  updateCellsByIdRaw,
  type CellPatchById,
} from '../lib/google/sheetsClient';

function buildActivePreferredEntityIndex(
  entities: readonly EntityRecord[],
): Map<string, EntityRecord> {
  const byTypeAndNorm = new Map<string, EntityRecord>();
  for (const entity of entities) {
    const key = `${entity.entity_type}\u0000${normalizeEntityName(entity.normalized_name || entity.name)}`;
    const prev = byTypeAndNorm.get(key);
    if (!prev || (prev.status === 'archived' && entity.status === 'active')) {
      byTypeAndNorm.set(key, entity);
    }
  }
  return byTypeAndNorm;
}

function backfillSingleOrderFk(
  order: OrderRecord,
  byTypeAndNorm: ReadonlyMap<string, EntityRecord>,
  backfillPatches: CellPatchById[],
): OrderRecord {
  let nextOrder = order;
  const cells: Record<string, SheetCellValue> = {};

  const rawMerchant = (order.merchant_raw ?? order.merchant ?? '').trim();
  if (!(order.merchant_id ?? '').trim() && rawMerchant) {
    const match = byTypeAndNorm.get(`merchant\u0000${normalizeEntityName(rawMerchant)}`);
    if (match) {
      cells.merchant_id = match.entity_id;
      if (rawMerchant !== match.name) cells.merchant = match.name;
      nextOrder = {
        ...nextOrder,
        merchant: match.name,
        merchant_id: match.entity_id,
        merchant_raw: match.name,
      };
    }
  }

  const rawCard = (order.card_raw ?? order.card ?? '').trim();
  if (!(order.payment_card_id ?? '').trim() && rawCard) {
    const match = byTypeAndNorm.get(`payment_card\u0000${normalizeEntityName(rawCard)}`);
    if (match) {
      cells.payment_card_id = match.entity_id;
      if (rawCard !== match.name) cells.card = match.name;
      nextOrder = {
        ...nextOrder,
        card: match.name,
        payment_card_id: match.entity_id,
        card_raw: match.name,
      };
    }
  }

  if (Object.keys(cells).length > 0) {
    backfillPatches.push({ tab: 'Orders', id: order.order_id, cells });
  }
  return nextOrder;
}

function backfillCarrierRecordsFk<
  T extends { carrier: string; carrier_id?: string; carrier_raw?: string },
>(
  records: readonly T[],
  tab: 'Shipments' | 'Returns',
  getId: (record: T) => string,
  byTypeAndNorm: ReadonlyMap<string, EntityRecord>,
  backfillPatches: CellPatchById[],
): T[] {
  return records.map((record) => {
    const rawCarrier = (record.carrier_raw ?? record.carrier ?? '').trim();
    if (!(record.carrier_id ?? '').trim() && rawCarrier) {
      const match = byTypeAndNorm.get(`carrier\u0000${normalizeEntityName(rawCarrier)}`);
      if (match) {
        const cells: Record<string, SheetCellValue> = { carrier_id: match.entity_id };
        if (rawCarrier !== match.name) cells.carrier = match.name;
        backfillPatches.push({ tab, id: getId(record), cells });
        return {
          ...record,
          carrier: match.name,
          carrier_id: match.entity_id,
          carrier_raw: match.name,
        };
      }
    }
    return record;
  });
}

function computeFkBackfillForSnapshot(
  snapshot: DatabaseSnapshot,
  entities: readonly EntityRecord[],
): {
  backfillPatches: CellPatchById[];
  orders: OrderRecord[];
  shipments: ShipmentRecord[];
  returns: ReturnRecord[];
} {
  const byTypeAndNorm = buildActivePreferredEntityIndex(entities);
  const backfillPatches: CellPatchById[] = [];
  const orders = snapshot.orders.map((order) =>
    backfillSingleOrderFk(order, byTypeAndNorm, backfillPatches),
  );
  const shipments = backfillCarrierRecordsFk(
    snapshot.shipments,
    'Shipments',
    (s) => s.shipment_id,
    byTypeAndNorm,
    backfillPatches,
  );
  const returns = backfillCarrierRecordsFk(
    snapshot.returns,
    'Returns',
    (r) => r.return_id,
    byTypeAndNorm,
    backfillPatches,
  );
  return { backfillPatches, orders, shipments, returns };
}

type NameStats = {
  preferredName: string;
  casingCounts: Map<string, number>;
  bestCount: number;
};

function collectSnapshotEntityBuckets(
  snapshot: DatabaseSnapshot,
): Record<EntityType, Map<string, NameStats>> {
  const buckets: Record<EntityType, Map<string, NameStats>> = {
    merchant: new Map(),
    carrier: new Map(),
    payment_card: new Map(),
  };

  const observeName = (type: EntityType, raw: string | undefined, weight: number) => {
    const clean = (raw ?? '').trim();
    if (!clean) return;
    const norm = normalizeEntityName(clean);
    if (!norm) return;
    const bucket = buckets[type];
    const existing = bucket.get(norm);
    if (!existing) {
      const casingCounts = new Map<string, number>([[clean, weight]]);
      bucket.set(norm, { preferredName: clean, casingCounts, bestCount: weight });
      return;
    }
    const nextCount = (existing.casingCounts.get(clean) ?? 0) + weight;
    existing.casingCounts.set(clean, nextCount);
    if (nextCount > existing.bestCount) {
      existing.bestCount = nextCount;
      existing.preferredName = clean;
    }
  };

  for (const order of snapshot.orders) {
    observeName('merchant', order.merchant_raw ?? order.merchant, 1);
    observeName('payment_card', order.card_raw ?? order.card, 1);
  }
  for (const shipment of snapshot.shipments) {
    observeName('carrier', shipment.carrier_raw ?? shipment.carrier, 1);
  }
  for (const ret of snapshot.returns) {
    observeName('carrier', ret.carrier_raw ?? ret.carrier, 1);
  }
  for (const m of snapshot.meta.saved_merchants ?? []) observeName('merchant', m, 0);
  for (const c of snapshot.meta.saved_cards ?? []) observeName('payment_card', c, 0);
  for (const car of snapshot.meta.saved_carriers ?? []) observeName('carrier', car, 0);

  return buckets;
}

/**
 * Pure deterministic planner for migrating legacy v1.0-v1.4 spreadsheets into Schema v1.5 `Entities`.
 * Collects unique merchants, carriers, and payment cards from records + legacy `_Meta.saved_*`,
 * allocates deterministic hash IDs with collision guard, and prepares targeted FK backfill patches.
 */
function buildLegacyEntitiesMigrationPlan(
  snapshot: DatabaseSnapshot,
  timestamp = nowIso(),
): {
  newEntities: EntityRecord[];
  allEntities: EntityRecord[];
  backfillPatches: CellPatchById[];
  nextSnapshot: DatabaseSnapshot;
} {
  const buckets = collectSnapshotEntityBuckets(snapshot);
  const allEntities: EntityRecord[] = [...(snapshot.entities ?? [])];
  const newEntities: EntityRecord[] = [];

  for (const entityType of ['merchant', 'carrier', 'payment_card'] as const) {
    const entries = Array.from(buckets[entityType].entries()).sort(([a], [b]) =>
      a.localeCompare(b),
    );
    for (const [norm, stats] of entries) {
      const exists = allEntities.some(
        (e) =>
          e.entity_type === entityType &&
          normalizeEntityName(e.normalized_name || e.name) === norm,
      );
      if (exists) continue;
      const entityId = allocateDeterministicEntityId(entityType, norm, allEntities);
      const created: EntityRecord = {
        entity_id: entityId,
        entity_type: entityType,
        name: stats.preferredName,
        normalized_name: norm,
        status: 'active',
        notes: '',
        created_at: timestamp,
        updated_at: timestamp,
      };
      allEntities.push(created);
      newEntities.push(created);
    }
  }

  const { backfillPatches, orders, shipments, returns } = computeFkBackfillForSnapshot(
    snapshot,
    allEntities,
  );

  const nextSnapshot: DatabaseSnapshot = {
    ...snapshot,
    meta: {
      ...snapshot.meta,
      schema_version: SCHEMA_VERSION,
      updated_at: timestamp,
    },
    orders,
    shipments,
    returns,
    entities: allEntities,
    hasEntitiesTab: true,
  };

  return { newEntities, allEntities, backfillPatches, nextSnapshot };
}

function remapOrderDuplicateEntityIds(
  order: OrderRecord,
  remapEntityIds: Readonly<Record<string, string>>,
  winnerById: ReadonlyMap<string, EntityRecord>,
  remapPatches: CellPatchById[],
): OrderRecord {
  let updated = order;
  const cells: Record<string, SheetCellValue> = {};

  const remappedMerchantId = order.merchant_id ? remapEntityIds[order.merchant_id] : undefined;
  if (remappedMerchantId) {
    const winner = winnerById.get(remappedMerchantId);
    cells.merchant_id = remappedMerchantId;
    if (winner) {
      cells.merchant = winner.name;
      updated = {
        ...updated,
        merchant_id: remappedMerchantId,
        merchant: winner.name,
        merchant_raw: winner.name,
      };
    } else {
      updated = { ...updated, merchant_id: remappedMerchantId };
    }
  }

  const remappedCardId = order.payment_card_id ? remapEntityIds[order.payment_card_id] : undefined;
  if (remappedCardId) {
    const winner = winnerById.get(remappedCardId);
    cells.payment_card_id = remappedCardId;
    if (winner) {
      cells.card = winner.name;
      updated = {
        ...updated,
        payment_card_id: remappedCardId,
        card: winner.name,
        card_raw: winner.name,
      };
    } else {
      updated = { ...updated, payment_card_id: remappedCardId };
    }
  }

  if (Object.keys(cells).length > 0) {
    remapPatches.push({ tab: 'Orders', id: order.order_id, cells });
  }
  return updated;
}

function remapCarrierDuplicateEntityIds<
  T extends { carrier: string; carrier_id?: string; carrier_raw?: string },
>(
  records: readonly T[],
  tab: 'Shipments' | 'Returns',
  getId: (record: T) => string,
  remapEntityIds: Readonly<Record<string, string>>,
  winnerById: ReadonlyMap<string, EntityRecord>,
  remapPatches: CellPatchById[],
): T[] {
  return records.map((record) => {
    const remappedCarrierId = record.carrier_id ? remapEntityIds[record.carrier_id] : undefined;
    if (!remappedCarrierId) return record;
    const winner = winnerById.get(remappedCarrierId);
    const cells: Record<string, SheetCellValue> = { carrier_id: remappedCarrierId };
    if (winner) cells.carrier = winner.name;
    remapPatches.push({ tab, id: getId(record), cells });
    return {
      ...record,
      carrier_id: remappedCarrierId,
      carrier: winner ? winner.name : record.carrier,
      carrier_raw: winner ? winner.name : record.carrier_raw,
    };
  });
}

/**
 * Remaps any references pointing to losing duplicate entity IDs and physically deletes
 * concurrent duplicate rows from the `Entities` sheet tab in descending row order.
 */
export async function deduplicateEntitiesInSheet(
  spreadsheetId: string,
  rawEntitiesRows: unknown[][] | undefined,
  currentSnapshot: DatabaseSnapshot,
): Promise<DatabaseSnapshot> {
  const plan = planEntityRowDeduplication(rawEntitiesRows);
  const remapKeys = Object.keys(plan.remapEntityIds);
  if (plan.duplicateRowNumbers.length === 0 && remapKeys.length === 0) {
    return {
      ...currentSnapshot,
      entities: plan.keepEntities.length > 0 ? plan.keepEntities : currentSnapshot.entities,
    };
  }

  const winnerById = buildEntityMap(plan.keepEntities);
  const remapPatches: CellPatchById[] = [];
  let nextOrders = currentSnapshot.orders;
  let nextShipments = currentSnapshot.shipments;
  let nextReturns = currentSnapshot.returns;

  if (remapKeys.length > 0) {
    nextOrders = currentSnapshot.orders.map((order) =>
      remapOrderDuplicateEntityIds(order, plan.remapEntityIds, winnerById, remapPatches),
    );
    nextShipments = remapCarrierDuplicateEntityIds(
      currentSnapshot.shipments,
      'Shipments',
      (s) => s.shipment_id,
      plan.remapEntityIds,
      winnerById,
      remapPatches,
    );
    nextReturns = remapCarrierDuplicateEntityIds(
      currentSnapshot.returns,
      'Returns',
      (r) => r.return_id,
      plan.remapEntityIds,
      winnerById,
      remapPatches,
    );

    if (remapPatches.length > 0) {
      await updateCellsByIdRaw(spreadsheetId, remapPatches, { strictColumns: true });
    }
  }

  if (plan.plannedDeletes.length > 0) {
    await deleteVerifiedDuplicateEntityRows(spreadsheetId, plan.plannedDeletes);
  }

  return {
    ...currentSnapshot,
    orders: nextOrders,
    shipments: nextShipments,
    returns: nextReturns,
    entities: plan.keepEntities,
  };
}

/**
 * Executes idempotent legacy v1.0-v1.4 -> v1.5 migration on a Google Spreadsheet:
 * 1. Appends missing deterministic-hash Entity rows.
 * 2. Re-reads live `Entities` and physically deletes any concurrent duplicate rows (re-verified live).
 * 3. Backfills `merchant_id`, `payment_card_id`, `carrier_id` using targeted cell updates (strict columns).
 * 4. Patches ONLY `_Meta.schema_version` & `updated_at` (leaving legacy `_Meta.saved_*` frozen).
 */
export async function migrateLegacySnapshotToEntities(
  spreadsheetId: string,
  currentSnapshot: DatabaseSnapshot,
): Promise<DatabaseSnapshot> {
  const now = nowIso();
  const plan = buildLegacyEntitiesMigrationPlan(currentSnapshot, now);

  if (plan.newEntities.length > 0) {
    await appendRecordsRaw(
      spreadsheetId,
      'Entities',
      plan.newEntities.map(entityRecordToMap),
    );
  }

  const liveEntityRows = await fetchRawTabRows(spreadsheetId, 'Entities');
  const dedupedSnapshot = await deduplicateEntitiesInSheet(
    spreadsheetId,
    liveEntityRows,
    currentSnapshot,
  );

  const { backfillPatches, orders, shipments, returns } = computeFkBackfillForSnapshot(
    dedupedSnapshot,
    dedupedSnapshot.entities,
  );

  if (backfillPatches.length > 0) {
    await updateCellsByIdRaw(spreadsheetId, backfillPatches, { strictColumns: true });
  }

  await patchMetaKeysRaw(spreadsheetId, {
    schema_version: SCHEMA_VERSION,
    updated_at: now,
  });

  return {
    ...dedupedSnapshot,
    meta: {
      ...dedupedSnapshot.meta,
      schema_version: SCHEMA_VERSION,
      updated_at: now,
    },
    orders,
    shipments,
    returns,
    hasEntitiesTab: true,
    schemaMigrationStatus: { status: 'ok' },
  };
}
