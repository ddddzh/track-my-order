import type {
  DatabaseSnapshot,
  EntityRecord,
  OrderRecord,
  ReturnRecord,
  ShipmentRecord,
} from '../../types/domain';
import {
  formatPaymentCardDisplayName,
  normalizeEntityName,
  normalizeEntityRecord,
} from '../google/schema';
import {
  normalizeMerchantReturnPolicy,
  type NormalizedMerchantReturnPolicy,
} from '../returnWindow';
import {
  entityRecordEqual,
  isNewerOrEqual,
  mergeAdditiveStringField,
  mergeNotesField,
  mergeScalarField,
  preserveOrderWithAdditions,
  type MergeUxNotice,
} from './mergePrimitives';

export interface EntityTupleFinalizer {
  (display: string, id: string | undefined): { display: string; id: string };
}

interface PhaseAOutput {
  mergedEntities: EntityRecord[];
  finalizeEntityTuple: EntityTupleFinalizer;
  workingLocalOrders: OrderRecord[];
  workingLocalShipments: ShipmentRecord[];
  workingLocalReturns: ReturnRecord[];
}

function policyEqual(
  a: NormalizedMerchantReturnPolicy,
  b: NormalizedMerchantReturnPolicy,
): boolean {
  return a.days === b.days && a.anchor === b.anchor;
}

function mergeMerchantPolicy3Way(
  bEnt: EntityRecord | undefined,
  rEnt: EntityRecord,
  lEnt: EntityRecord,
  preferLocal: boolean,
): NormalizedMerchantReturnPolicy {
  const bPol = bEnt
    ? normalizeMerchantReturnPolicy(
        'merchant',
        bEnt.default_return_window_days,
        bEnt.default_return_window_anchor,
      )
    : { days: null, anchor: '' as const };
  const rPol = normalizeMerchantReturnPolicy(
    'merchant',
    rEnt.default_return_window_days,
    rEnt.default_return_window_anchor,
  );
  const lPol = normalizeMerchantReturnPolicy(
    'merchant',
    lEnt.default_return_window_days,
    lEnt.default_return_window_anchor,
  );

  if (policyEqual(lPol, bPol)) return rPol;
  if (policyEqual(rPol, bPol)) return lPol;
  if (policyEqual(lPol, rPol)) return rPol;
  return preferLocal ? lPol : rPol;
}

function mergeEntityAttributes(
  bEnt: EntityRecord | undefined,
  rEnt: EntityRecord,
  lEnt: EntityRecord,
  now: string,
  preserveRemoteName = false,
): EntityRecord {
  const b = bEnt ? normalizeEntityRecord(bEnt) : undefined;
  const r = normalizeEntityRecord(rEnt);
  const l = normalizeEntityRecord(lEnt);
  const preferLocal = isNewerOrEqual(l.updated_at, r.updated_at);
  const preferLocalStrict = (l.updated_at ?? '').trim() > (r.updated_at ?? '').trim();

  const status = b
    ? mergeScalarField(b.status, r.status, l.status, preferLocal)
    : preferLocal
      ? l.status
      : r.status;
  const notesRes = mergeNotesField(b ? b.notes : '', r.notes, l.notes);

  let candidate: EntityRecord;
  if (r.entity_type === 'payment_card') {
    const card_issuer = b
      ? mergeScalarField(b.card_issuer, r.card_issuer, l.card_issuer, preferLocal)
      : mergeAdditiveStringField('', r.card_issuer, l.card_issuer, preferLocal);
    const card_product = b
      ? mergeScalarField(b.card_product, r.card_product, l.card_product, preferLocal)
      : mergeAdditiveStringField('', r.card_product, l.card_product, preferLocal);
    const card_last_digits = b
      ? mergeScalarField(b.card_last_digits, r.card_last_digits, l.card_last_digits, preferLocal)
      : mergeAdditiveStringField('', r.card_last_digits, l.card_last_digits, preferLocal);
    const card_holder = b
      ? mergeScalarField(b.card_holder, r.card_holder, l.card_holder, preferLocal)
      : mergeAdditiveStringField('', r.card_holder, l.card_holder, preferLocal);
    const rawMergedName = b
      ? mergeScalarField(b.name, r.name, l.name, preferLocal)
      : preferLocalStrict
        ? l.name
        : r.name;
    const synthesized = formatPaymentCardDisplayName(
      { card_holder, card_issuer, card_product, card_last_digits },
      rawMergedName,
    );
    candidate = normalizeEntityRecord({
      ...r,
      name: synthesized,
      normalized_name: normalizeEntityName(synthesized),
      status,
      notes: notesRes.value,
      card_issuer,
      card_product,
      card_last_digits,
      card_holder,
    });
  } else if (r.entity_type === 'merchant') {
    const name = preserveRemoteName
      ? r.name
      : b
        ? mergeScalarField(b.name, r.name, l.name, preferLocal)
        : preferLocalStrict
          ? l.name
          : r.name;
    const policy = mergeMerchantPolicy3Way(b, r, l, preferLocal);
    candidate = normalizeEntityRecord({
      ...r,
      name,
      normalized_name: normalizeEntityName(name),
      status,
      notes: notesRes.value,
      default_return_window_days: policy.days,
      default_return_window_anchor: policy.anchor,
    });
  } else {
    const name = preserveRemoteName
      ? r.name
      : b
        ? mergeScalarField(b.name, r.name, l.name, preferLocal)
        : preferLocalStrict
          ? l.name
          : r.name;
    candidate = normalizeEntityRecord({
      ...r,
      name,
      normalized_name: normalizeEntityName(name),
      status,
      notes: notesRes.value,
    });
  }

  return {
    ...candidate,
    updated_at: !entityRecordEqual(candidate, r) ? now : r.updated_at,
  };
}

function mergeLocalOnlyAddedEntity(params: {
  normalizedLocal: EntityRecord;
  baseEntitiesById: ReadonlyMap<string, EntityRecord>;
  remoteEntityByTypeNorm: ReadonlyMap<string, EntityRecord>;
  entityIdRemap: Map<string, string>;
  mergedEntitiesMap: Map<string, EntityRecord>;
  now: string;
}): void {
  const { normalizedLocal, now } = params;
  if (normalizedLocal.entity_type === 'payment_card') {
    params.mergedEntitiesMap.set(normalizedLocal.entity_id, normalizedLocal);
    return;
  }

  const key = `${normalizedLocal.entity_type}\u0000${normalizeEntityName(
    normalizedLocal.normalized_name || normalizedLocal.name,
  )}`;
  const existingRemote = params.remoteEntityByTypeNorm.get(key);
  if (!existingRemote || params.baseEntitiesById.has(existingRemote.entity_id)) {
    params.mergedEntitiesMap.set(normalizedLocal.entity_id, normalizedLocal);
    return;
  }

  if (existingRemote.entity_id !== normalizedLocal.entity_id) {
    params.entityIdRemap.set(normalizedLocal.entity_id, existingRemote.entity_id);
  }
  const currentTarget =
    params.mergedEntitiesMap.get(existingRemote.entity_id) ?? existingRemote;
  const collapsed = mergeEntityAttributes(
    undefined,
    currentTarget,
    { ...normalizedLocal, entity_id: existingRemote.entity_id },
    now,
    true,
  );
  params.mergedEntitiesMap.set(existingRemote.entity_id, collapsed);
}

function mergeSingleEntity3Way(params: {
  entityId: string;
  bEnt: EntityRecord | undefined;
  rEnt: EntityRecord | undefined;
  lEnt: EntityRecord | undefined;
  baseEntitiesById: ReadonlyMap<string, EntityRecord>;
  remoteEntityByTypeNorm: ReadonlyMap<string, EntityRecord>;
  entityIdRemap: Map<string, string>;
  mergedEntitiesMap: Map<string, EntityRecord>;
  now: string;
}): void {
  const { entityId, bEnt, rEnt, lEnt, now } = params;
  if (!bEnt) {
    if (lEnt && !rEnt) {
      mergeLocalOnlyAddedEntity({
        normalizedLocal: normalizeEntityRecord(lEnt),
        baseEntitiesById: params.baseEntitiesById,
        remoteEntityByTypeNorm: params.remoteEntityByTypeNorm,
        entityIdRemap: params.entityIdRemap,
        mergedEntitiesMap: params.mergedEntitiesMap,
        now,
      });
      return;
    }
    if (rEnt && !lEnt) {
      if (!params.mergedEntitiesMap.has(rEnt.entity_id)) {
        params.mergedEntitiesMap.set(rEnt.entity_id, normalizeEntityRecord(rEnt));
      }
      return;
    }
    if (rEnt && lEnt) {
      params.mergedEntitiesMap.set(entityId, mergeEntityAttributes(undefined, rEnt, lEnt, now));
    }
    return;
  }

  if (!lEnt && rEnt) {
    if (!entityRecordEqual(bEnt, rEnt)) {
      params.mergedEntitiesMap.set(entityId, normalizeEntityRecord(rEnt));
    }
    return;
  }
  if (!lEnt || !rEnt) return;

  params.mergedEntitiesMap.set(entityId, mergeEntityAttributes(bEnt, rEnt, lEnt, now));
}

export function mergeEntitiesPhaseA(
  base: DatabaseSnapshot,
  remote: DatabaseSnapshot,
  local: DatabaseSnapshot,
  now: string,
): PhaseAOutput {
  const baseEntitiesById = new Map((base.entities ?? []).map((e) => [e.entity_id, normalizeEntityRecord(e)]));
  const remoteEntitiesById = new Map((remote.entities ?? []).map((e) => [e.entity_id, normalizeEntityRecord(e)]));
  const localEntitiesById = new Map((local.entities ?? []).map((e) => [e.entity_id, normalizeEntityRecord(e)]));

  const remoteEntityByTypeNorm = new Map<string, EntityRecord>();
  for (const re of remoteEntitiesById.values()) {
    const key = `${re.entity_type}\u0000${normalizeEntityName(re.normalized_name || re.name)}`;
    if (!remoteEntityByTypeNorm.has(key)) {
      remoteEntityByTypeNorm.set(key, re);
    }
  }

  const entityIdRemap = new Map<string, string>();
  const mergedEntitiesMap = new Map<string, EntityRecord>();
  const allEntityIds = new Set<string>([
    ...baseEntitiesById.keys(),
    ...remoteEntitiesById.keys(),
    ...localEntitiesById.keys(),
  ]);

  for (const entityId of allEntityIds) {
    mergeSingleEntity3Way({
      entityId,
      bEnt: baseEntitiesById.get(entityId),
      rEnt: remoteEntitiesById.get(entityId),
      lEnt: localEntitiesById.get(entityId),
      baseEntitiesById,
      remoteEntityByTypeNorm,
      entityIdRemap,
      mergedEntitiesMap,
      now,
    });
  }

  const mergedEntities = preserveOrderWithAdditions(
    remote.entities ?? [],
    mergedEntitiesMap,
    local.entities ?? [],
    (e) => e.entity_id,
  );
  const mergedEntityById = new Map(mergedEntities.map((e) => [e.entity_id, e]));

  const normalizeLocalEntityRef = (
    origId: string | undefined,
    origDisplay: string,
  ): { id: string; display: string } => {
    const clean = (origId ?? '').trim();
    if (!clean) return { id: '', display: origDisplay };
    const wasRemapped = entityIdRemap.has(clean);
    const targetId = entityIdRemap.get(clean) ?? clean;
    const mergedEnt = mergedEntityById.get(targetId);
    if (!mergedEnt) {
      return { id: targetId, display: origDisplay };
    }
    if (wasRemapped) {
      return { id: targetId, display: mergedEnt.name };
    }
    return { id: targetId, display: origDisplay };
  };

  const workingLocalOrders: OrderRecord[] = local.orders.map((o) => {
    const mRef = normalizeLocalEntityRef(o.merchant_id, o.merchant);
    const cRef = normalizeLocalEntityRef(o.payment_card_id, o.card);
    return {
      ...o,
      merchant_id: mRef.id,
      merchant: mRef.display,
      payment_card_id: cRef.id,
      card: cRef.display,
    };
  });

  const workingLocalShipments: ShipmentRecord[] = local.shipments.map((s) => {
    const carRef = normalizeLocalEntityRef(s.carrier_id, s.carrier);
    return { ...s, carrier_id: carRef.id, carrier: carRef.display };
  });

  const workingLocalReturns: ReturnRecord[] = local.returns.map((r) => {
    const carRef = normalizeLocalEntityRef(r.carrier_id, r.carrier);
    return { ...r, carrier_id: carRef.id, carrier: carRef.display };
  });

  const finalizeEntityTuple: EntityTupleFinalizer = (display, id) => {
    const cleanId = (id ?? '').trim();
    if (!cleanId) return { display, id: '' };
    const mergedEnt = mergedEntityById.get(cleanId);
    if (!mergedEnt) return { display, id: cleanId };
    return { display: mergedEnt.name, id: cleanId };
  };

  return {
    mergedEntities,
    finalizeEntityTuple,
    workingLocalOrders,
    workingLocalShipments,
    workingLocalReturns,
  };
}

function collectLiveReferencedEntityIds(
  orders: Iterable<OrderRecord>,
  shipments: Iterable<ShipmentRecord>,
  returns: Iterable<ReturnRecord>,
): Set<string> {
  const referencedIds = new Set<string>();
  for (const order of orders) {
    const mid = (order.merchant_id ?? '').trim();
    const cid = (order.payment_card_id ?? '').trim();
    if (mid) referencedIds.add(mid);
    if (cid) referencedIds.add(cid);
  }
  for (const shp of shipments) {
    const carId = (shp.carrier_id ?? '').trim();
    if (carId) referencedIds.add(carId);
  }
  for (const ret of returns) {
    const carId = (ret.carrier_id ?? '').trim();
    if (carId) referencedIds.add(carId);
  }
  return referencedIds;
}

function backfillBlankDisplayForResurrectedEntity(
  refId: string,
  displayName: string,
  mergedOrdersMap: Map<string, OrderRecord>,
  mergedShipmentsMap: Map<string, ShipmentRecord>,
  mergedReturnsMap: Map<string, ReturnRecord>,
): void {
  for (const [oid, order] of mergedOrdersMap.entries()) {
    let nextOrder = order;
    if ((order.merchant_id ?? '').trim() === refId && !order.merchant) {
      nextOrder = { ...nextOrder, merchant: displayName };
    }
    if ((order.payment_card_id ?? '').trim() === refId && !order.card) {
      nextOrder = { ...nextOrder, card: displayName };
    }
    if (nextOrder !== order) mergedOrdersMap.set(oid, nextOrder);
  }
  for (const [sid, shp] of mergedShipmentsMap.entries()) {
    if ((shp.carrier_id ?? '').trim() === refId && !shp.carrier) {
      mergedShipmentsMap.set(sid, { ...shp, carrier: displayName });
    }
  }
  for (const [rid, ret] of mergedReturnsMap.entries()) {
    if ((ret.carrier_id ?? '').trim() === refId && !ret.carrier) {
      mergedReturnsMap.set(rid, { ...ret, carrier: displayName });
    }
  }
}

export function resurrectReferencedDeletedEntities(params: {
  base: DatabaseSnapshot;
  local: DatabaseSnapshot;
  mergedEntities: EntityRecord[];
  mergedOrdersMap: Map<string, OrderRecord>;
  mergedShipmentsMap: Map<string, ShipmentRecord>;
  mergedReturnsMap: Map<string, ReturnRecord>;
  uxNotices: MergeUxNotice[];
}): void {
  const {
    base,
    local,
    mergedEntities,
    mergedOrdersMap,
    mergedShipmentsMap,
    mergedReturnsMap,
    uxNotices,
  } = params;

  const referencedIds = collectLiveReferencedEntityIds(
    mergedOrdersMap.values(),
    mergedShipmentsMap.values(),
    mergedReturnsMap.values(),
  );
  if (referencedIds.size === 0) return;

  const mergedEntityById = new Map(mergedEntities.map((e) => [e.entity_id, e]));
  const localEntitiesById = new Map((local.entities ?? []).map((e) => [e.entity_id, e]));
  const baseEntitiesById = new Map((base.entities ?? []).map((e) => [e.entity_id, e]));

  for (const refId of referencedIds) {
    if (mergedEntityById.has(refId)) continue;
    const lEnt = localEntitiesById.get(refId);
    const bEnt = baseEntitiesById.get(refId);
    const source = lEnt ?? bEnt;
    if (!source) continue;

    const resurrected = normalizeEntityRecord(source);
    mergedEntities.push(resurrected);
    mergedEntityById.set(refId, resurrected);

    if (bEnt && !lEnt) {
      uxNotices.push({
        kind: 'entity_delete_cancelled_by_reference',
        label: resurrected.name,
      });
    }

    backfillBlankDisplayForResurrectedEntity(
      refId,
      resurrected.name,
      mergedOrdersMap,
      mergedShipmentsMap,
      mergedReturnsMap,
    );
  }
}
