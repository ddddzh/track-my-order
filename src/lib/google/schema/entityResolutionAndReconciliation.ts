import type {
  DatabaseSnapshot,
  EntityCandidate,
  EntityRecord,
  EntityReferenceBreakdown,
  EntityType,
  OrderRecord,
  ReturnRecord,
  ShipmentRecord,
} from '../../../types/domain';
import { buildEntityMap, normalizeEntityName } from './entityIdsAndDedupe';

export interface ResolvedEntityGroup {
  /**
   * Stable aggregation key:
   * - `entity:<entity_id>` when linked to a catalog EntityRecord
   * - `missing:<entity_id>` when `entity_id` is non-blank but missing from catalog (`isDangling: true`)
   * - `unlinked:<normalized>` when `entity_id` is blank and raw text is non-blank
   * - `unknown` when both `entity_id` and raw text are blank
   */
  groupKey: string;
  /** Resolved entity_id (or preserved dangling entity_id), otherwise '' */
  entityId: string;
  /** Canonical Entities[id].name when linked, otherwise trimmed raw text, otherwise fallbackLabel */
  displayName: string;
  /** True when the record resolved to a catalog EntityRecord of the expected type */
  isLinked: boolean;
  /** True when `entityId` is non-blank in the record but does not exist in `Entities` */
  isDangling?: boolean;
}

/**
 * Resolves canonical display name and stable aggregation key strictly by primary key ID:
 * - Linked ID -> `Entities[id].name`
 * - Dangling non-blank ID -> `groupKey: missing:<id>`, preserves `entityId` and stored display fallback (`isDangling: true`)
 * - Blank ID -> `'unlinked:<norm>'` if raw text present, otherwise `'unknown'`
 */
function resolveEntityGroup(
  entityType: EntityType,
  entityId: string | undefined,
  rawText: string | undefined,
  entities: readonly EntityRecord[] | ReadonlyMap<string, EntityRecord>,
  fallbackLabel = '',
): ResolvedEntityGroup {
  const id = (entityId ?? '').trim();
  const raw = (rawText ?? '').trim();
  const map: ReadonlyMap<string, EntityRecord> = Array.isArray(entities)
    ? buildEntityMap(entities)
    : (entities as ReadonlyMap<string, EntityRecord>);

  if (id) {
    const resolved = map.get(id);
    if (resolved && resolved.entity_type === entityType) {
      return {
        groupKey: `entity:${resolved.entity_id}`,
        entityId: resolved.entity_id,
        displayName: resolved.name,
        isLinked: true,
        isDangling: false,
      };
    }
    return {
      groupKey: `missing:${id}`,
      entityId: id,
      displayName: raw || fallbackLabel || id,
      isLinked: false,
      isDangling: true,
    };
  }

  if (raw) {
    return {
      groupKey: `unlinked:${normalizeEntityName(raw)}`,
      entityId: '',
      displayName: raw,
      isLinked: false,
      isDangling: false,
    };
  }

  return {
    groupKey: 'unknown',
    entityId: '',
    displayName: fallbackLabel,
    isLinked: false,
    isDangling: false,
  };
}

export function resolveOrderMerchant(
  order: Pick<OrderRecord, 'merchant' | 'merchant_id'>,
  entities: readonly EntityRecord[] | ReadonlyMap<string, EntityRecord>,
  fallbackLabel = '',
): ResolvedEntityGroup {
  return resolveEntityGroup('merchant', order.merchant_id, order.merchant, entities, fallbackLabel);
}

export function resolveOrderPaymentCard(
  order: Pick<OrderRecord, 'card' | 'payment_card_id'>,
  entities: readonly EntityRecord[] | ReadonlyMap<string, EntityRecord>,
  fallbackLabel = '',
): ResolvedEntityGroup {
  return resolveEntityGroup(
    'payment_card',
    order.payment_card_id,
    order.card,
    entities,
    fallbackLabel,
  );
}

export function resolveShipmentCarrier(
  shipment: Pick<ShipmentRecord, 'carrier' | 'carrier_id'>,
  entities: readonly EntityRecord[] | ReadonlyMap<string, EntityRecord>,
  fallbackLabel = '',
): ResolvedEntityGroup {
  return resolveEntityGroup(
    'carrier',
    shipment.carrier_id,
    shipment.carrier,
    entities,
    fallbackLabel,
  );
}

export function resolveReturnCarrier(
  ret: Pick<ReturnRecord, 'carrier' | 'carrier_id'>,
  entities: readonly EntityRecord[] | ReadonlyMap<string, EntityRecord>,
  fallbackLabel = '',
): ResolvedEntityGroup {
  return resolveEntityGroup('carrier', ret.carrier_id, ret.carrier, entities, fallbackLabel);
}

/**
 * Strict ID-only relational match: true if and only if `recordEntityId` matches `entity.entity_id`.
 */
export function recordMatchesEntity(
  entity: Pick<EntityRecord, 'entity_id'>,
  recordEntityId: string | undefined,
): boolean {
  const id = (recordEntityId ?? '').trim();
  return Boolean(id) && id === entity.entity_id;
}

/**
 * Single-pass `O(Orders + Shipments + Returns + Entities)` foreign-key reference counter.
 */
export function getEntityReferenceCounts(
  snapshot: DatabaseSnapshot,
): Record<string, EntityReferenceBreakdown> {
  const out: Record<string, EntityReferenceBreakdown> = {};
  const entityTypeById = new Map<string, EntityType>();

  for (const entity of snapshot.entities ?? []) {
    out[entity.entity_id] = { total: 0, orders: 0, shipments: 0, returns: 0 };
    entityTypeById.set(entity.entity_id, entity.entity_type);
  }

  for (const o of snapshot.orders) {
    const mid = (o.merchant_id ?? '').trim();
    if (mid && entityTypeById.get(mid) === 'merchant') {
      out[mid].orders += 1;
      out[mid].total += 1;
    }
    const cid = (o.payment_card_id ?? '').trim();
    if (cid && entityTypeById.get(cid) === 'payment_card') {
      out[cid].orders += 1;
      out[cid].total += 1;
    }
  }

  for (const s of snapshot.shipments) {
    const carId = (s.carrier_id ?? '').trim();
    if (carId && entityTypeById.get(carId) === 'carrier') {
      out[carId].shipments += 1;
      out[carId].total += 1;
    }
  }

  for (const r of snapshot.returns) {
    const carId = (r.carrier_id ?? '').trim();
    if (carId && entityTypeById.get(carId) === 'carrier') {
      out[carId].returns += 1;
      out[carId].total += 1;
    }
  }

  return out;
}

export function countEntityReferences(
  snapshot: DatabaseSnapshot,
  entity: Pick<EntityRecord, 'entity_id' | 'entity_type'>,
): EntityReferenceBreakdown {
  let orders = 0;
  let shipments = 0;
  let returns = 0;

  if (entity.entity_type === 'merchant') {
    for (const o of snapshot.orders) {
      if (recordMatchesEntity(entity, o.merchant_id)) orders += 1;
    }
  } else if (entity.entity_type === 'payment_card') {
    for (const o of snapshot.orders) {
      if (recordMatchesEntity(entity, o.payment_card_id)) orders += 1;
    }
  } else if (entity.entity_type === 'carrier') {
    for (const s of snapshot.shipments) {
      if (recordMatchesEntity(entity, s.carrier_id)) shipments += 1;
    }
    for (const r of snapshot.returns) {
      if (recordMatchesEntity(entity, r.carrier_id)) returns += 1;
    }
  }

  return {
    total: orders + shipments + returns,
    orders,
    shipments,
    returns,
  };
}

/**
 * Returns ID-indexed catalog candidates for combobox/settings sorted by usage frequency descending.
 */
export function getEntityCandidates(
  snapshot: DatabaseSnapshot,
  entityType: EntityType,
  precomputedCounts?: Readonly<Record<string, EntityReferenceBreakdown>>,
): EntityCandidate[] {
  const counts = precomputedCounts ?? getEntityReferenceCounts(snapshot);
  const candidates: EntityCandidate[] = (snapshot.entities ?? [])
    .filter((e) => e.entity_type === entityType)
    .map((e) => ({
      entity_id: e.entity_id,
      entity_type: e.entity_type,
      name: e.name,
      normalized_name: normalizeEntityName(e.normalized_name || e.name),
      status: e.status,
      usageCount: counts[e.entity_id]?.total ?? 0,
      notes: e.notes ?? '',
      default_return_window_days: e.default_return_window_days ?? null,
      default_return_window_anchor: e.default_return_window_anchor ?? '',
      card_issuer: e.card_issuer ?? '',
      card_product: e.card_product ?? '',
      card_last_digits: e.card_last_digits ?? '',
      card_holder: e.card_holder ?? '',
    }));

  return candidates.sort((a, b) => b.usageCount - a.usageCount || a.name.localeCompare(b.name));
}
