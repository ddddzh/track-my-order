import type {
  DatabaseSnapshot,
  EntityCandidate,
  EntityRecord,
  EntityReferenceBreakdown,
  EntityType,
  MismatchReconciliationIssue,
  OrderRecord,
  ReconciliationIssue,
  ReconciliationRecordRef,
  ReturnRecord,
  ShipmentRecord,
  UnlinkedReconciliationIssue,
} from '../../../types/domain';
import {
  buildEntityMap,
  isEntitiesInitialized,
  makeIgnoredUnlinkedKey,
  normalizeEntityName,
} from './entityIdsAndDedupe';

export interface ResolvedEntityGroup {
  /** Stable aggregation key: `entity:<entity_id>` when linked, `text:<normalized>` when unlinked, or `unknown` */
  groupKey: string;
  /** Resolved canonical entity_id if linked and found in Entities, otherwise '' */
  entityId: string;
  /** Canonical Entities[id].name when linked, otherwise trimmed raw text, otherwise fallbackLabel */
  displayName: string;
  /** True when the record resolved to a catalog EntityRecord */
  isLinked: boolean;
}

/**
 * Resolves canonical display name and stable aggregation key (Constraint 5 & 9):
 * prefers `Entities[id].name` when `entityId` resolves, falling back to normalized raw text when unlinked.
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
      };
    }
  }

  if (raw) {
    return {
      groupKey: `text:${normalizeEntityName(raw)}`,
      entityId: '',
      displayName: raw,
      isLinked: false,
    };
  }

  return {
    groupKey: 'unknown',
    entityId: '',
    displayName: fallbackLabel,
    isLinked: false,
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
 * Matches a referencing record against an entity using Constraint 5 rules:
 * matches BOTH explicit `*_id === entity.entity_id` AND empty-`*_id` normalized text matches.
 */
export function recordMatchesEntity(
  entity: Pick<EntityRecord, 'entity_id' | 'normalized_name' | 'name'>,
  recordEntityId: string | undefined,
  recordRawText: string | undefined,
): boolean {
  const id = (recordEntityId ?? '').trim();
  if (id) {
    return id === entity.entity_id;
  }
  const raw = (recordRawText ?? '').trim();
  if (!raw) return false;
  return normalizeEntityName(raw) === normalizeEntityName(entity.normalized_name || entity.name);
}

export function countEntityReferences(
  snapshot: DatabaseSnapshot,
  entity: Pick<EntityRecord, 'entity_id' | 'entity_type' | 'normalized_name' | 'name'>,
): EntityReferenceBreakdown {
  let orders = 0;
  let shipments = 0;
  let returns = 0;

  if (entity.entity_type === 'merchant') {
    for (const o of snapshot.orders) {
      if (recordMatchesEntity(entity, o.merchant_id, o.merchant_raw ?? o.merchant)) {
        orders += 1;
      }
    }
  } else if (entity.entity_type === 'payment_card') {
    for (const o of snapshot.orders) {
      if (recordMatchesEntity(entity, o.payment_card_id, o.card_raw ?? o.card)) {
        orders += 1;
      }
    }
  } else if (entity.entity_type === 'carrier') {
    for (const s of snapshot.shipments) {
      if (recordMatchesEntity(entity, s.carrier_id, s.carrier_raw ?? s.carrier)) {
        shipments += 1;
      }
    }
    for (const r of snapshot.returns) {
      if (recordMatchesEntity(entity, r.carrier_id, r.carrier_raw ?? r.carrier)) {
        returns += 1;
      }
    }
  }

  return {
    total: orders + shipments + returns,
    orders,
    shipments,
    returns,
  };
}

export function getEntityReferenceCounts(
  snapshot: DatabaseSnapshot,
): Record<string, EntityReferenceBreakdown> {
  const out: Record<string, EntityReferenceBreakdown> = {};
  for (const entity of snapshot.entities ?? []) {
    out[entity.entity_id] = countEntityReferences(snapshot, entity);
  }
  return out;
}

function collectLegacyCandidateNames(
  snapshot: DatabaseSnapshot,
  entityType: EntityType,
): Map<string, { name: string; count: number }> {
  const legacyNames = new Map<string, { name: string; count: number }>();
  const addName = (raw: string | undefined, incrementCount: boolean) => {
    const clean = (raw ?? '').trim();
    if (!clean) return;
    const norm = normalizeEntityName(clean);
    const prev = legacyNames.get(norm);
    if (prev) {
      if (incrementCount) prev.count += 1;
    } else {
      legacyNames.set(norm, { name: clean, count: incrementCount ? 1 : 0 });
    }
  };

  if (entityType === 'merchant') {
    for (const o of snapshot.orders) addName(o.merchant, true);
    for (const m of snapshot.meta.saved_merchants ?? []) addName(m, false);
  } else if (entityType === 'payment_card') {
    for (const o of snapshot.orders) addName(o.card, true);
    for (const c of snapshot.meta.saved_cards ?? []) addName(c, false);
  } else {
    for (const s of snapshot.shipments) addName(s.carrier, true);
    for (const r of snapshot.returns) addName(r.carrier, true);
    for (const c of snapshot.meta.saved_carriers ?? []) addName(c, false);
  }

  return legacyNames;
}

/**
 * Returns candidates for combobox/settings sorted by usage frequency descending.
 * When `Entities` is not initialized (legacy v1.0-v1.4 read-only fallback),
 * builds candidates from frozen `_Meta.saved_*` plus raw record values.
 */
export function getEntityCandidates(
  snapshot: DatabaseSnapshot,
  entityType: EntityType,
): EntityCandidate[] {
  if (isEntitiesInitialized(snapshot)) {
    const candidates: EntityCandidate[] = (snapshot.entities ?? [])
      .filter((e) => e.entity_type === entityType)
      .map((e) => ({
        entity_id: e.entity_id,
        entity_type: e.entity_type,
        name: e.name,
        normalized_name: normalizeEntityName(e.normalized_name || e.name),
        status: e.status,
        usageCount: countEntityReferences(snapshot, e).total,
      }));

    return candidates.sort((a, b) => b.usageCount - a.usageCount || a.name.localeCompare(b.name));
  }

  const legacyNames = collectLegacyCandidateNames(snapshot, entityType);
  return Array.from(legacyNames.entries())
    .map(([normalized_name, { name, count }]) => ({
      entity_id: '',
      entity_type: entityType,
      name,
      normalized_name,
      status: 'active' as const,
      usageCount: count,
      isLegacyFallback: true,
    }))
    .sort((a, b) => b.usageCount - a.usageCount || a.name.localeCompare(b.name));
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function stripDomainAndPunctuation(norm: string): string {
  return norm
    .replace(/\.(com|net|org|io|co|shop|store)$/i, '')
    .replace(/[^a-z0-9\u4e00-\u9fff]+/gi, '');
}

function scoreFuzzyEntityMatch(normalizedText: string, candNorm: string): number | null {
  const maxLen = Math.max(normalizedText.length, candNorm.length);
  const minLen = Math.min(normalizedText.length, candNorm.length);
  if (minLen < 3) return null;

  if (
    minLen >= 4 &&
    minLen / maxLen >= 0.6 &&
    (candNorm.includes(normalizedText) || normalizedText.includes(candNorm))
  ) {
    return 1 - minLen / maxLen;
  }

  if (maxLen >= 4) {
    const dist = levenshteinDistance(normalizedText, candNorm);
    if (dist <= 2 && dist / maxLen <= 0.35) {
      return dist / maxLen;
    }
  }

  return null;
}

function findSuggestedMatch(
  normalizedText: string,
  candidates: readonly EntityRecord[],
): EntityRecord | null {
  if (!normalizedText || candidates.length === 0) return null;

  const exactActive = candidates.find(
    (e) => e.status === 'active' && e.normalized_name === normalizedText,
  );
  if (exactActive) return exactActive;

  const exactArchived = candidates.find((e) => e.normalized_name === normalizedText);
  if (exactArchived) return exactArchived;

  const activeCandidates = candidates.filter((e) => e.status === 'active');
  const strippedTarget = stripDomainAndPunctuation(normalizedText);
  if (strippedTarget.length >= 2) {
    const strippedMatch = activeCandidates.find(
      (e) => stripDomainAndPunctuation(e.normalized_name) === strippedTarget,
    );
    if (strippedMatch) return strippedMatch;
  }

  let best: { entity: EntityRecord; score: number } | null = null;
  for (const e of activeCandidates) {
    const score = scoreFuzzyEntityMatch(normalizedText, e.normalized_name);
    if (score !== null && (!best || score < best.score)) {
      best = { entity: e, score };
    }
  }

  return best?.entity ?? null;
}

function buildRefsForEntityType(
  snapshot: DatabaseSnapshot,
  type: EntityType,
): ReconciliationRecordRef[] {
  if (type === 'merchant') {
    return snapshot.orders.map((o) => ({
      tab: 'Orders',
      recordId: o.order_id,
      field: 'merchant',
      idField: 'merchant_id',
      rawText: o.merchant_raw ?? o.merchant ?? '',
      currentEntityId: o.merchant_id ?? '',
    }));
  }

  if (type === 'payment_card') {
    return snapshot.orders.map((o) => ({
      tab: 'Orders',
      recordId: o.order_id,
      field: 'card',
      idField: 'payment_card_id',
      rawText: o.card_raw ?? o.card ?? '',
      currentEntityId: o.payment_card_id ?? '',
    }));
  }

  return [
    ...snapshot.shipments.map(
      (s): ReconciliationRecordRef => ({
        tab: 'Shipments',
        recordId: s.shipment_id,
        field: 'carrier',
        idField: 'carrier_id',
        rawText: s.carrier_raw ?? s.carrier ?? '',
        currentEntityId: s.carrier_id ?? '',
      }),
    ),
    ...snapshot.returns.map(
      (r): ReconciliationRecordRef => ({
        tab: 'Returns',
        recordId: r.return_id,
        field: 'carrier',
        idField: 'carrier_id',
        rawText: r.carrier_raw ?? r.carrier ?? '',
        currentEntityId: r.carrier_id ?? '',
      }),
    ),
  ];
}

interface ReconciliationCollectorContext {
  entityMap: ReadonlyMap<string, EntityRecord>;
  entitiesByType: Record<EntityType, EntityRecord[]>;
  ignoredSet: ReadonlySet<string>;
  includeIgnored: boolean;
  unlinkedGroups: Map<string, UnlinkedReconciliationIssue>;
  mismatchGroups: Map<string, MismatchReconciliationIssue>;
}

function recordReconciliationRef(
  ctx: ReconciliationCollectorContext,
  type: EntityType,
  ref: ReconciliationRecordRef,
): void {
  const rawText = ref.rawText.trim();
  const id = ref.currentEntityId.trim();
  if (!rawText && !id) return;

  const resolved = id ? ctx.entityMap.get(id) : undefined;
  if (resolved && resolved.entity_type === type) {
    if (rawText && rawText !== resolved.name.trim()) {
      const normRaw = normalizeEntityName(rawText);
      const key = `mismatch:${type}:${resolved.entity_id}:${rawText}`;
      const existing = ctx.mismatchGroups.get(key);
      if (existing) {
        existing.count += 1;
        existing.refs.push({ ...ref, rawText, currentEntityId: id });
      } else {
        ctx.mismatchGroups.set(key, {
          kind: 'mismatch',
          issueKey: key,
          entityType: type,
          entityId: resolved.entity_id,
          entityName: resolved.name,
          rawText,
          normalizedRawText: normRaw,
          count: 1,
          refs: [{ ...ref, rawText, currentEntityId: id }],
        });
      }
    }
    return;
  }

  if (!rawText) return;
  const norm = normalizeEntityName(rawText);
  if (!id && !ctx.includeIgnored && ctx.ignoredSet.has(makeIgnoredUnlinkedKey(type, norm))) {
    return;
  }

  const key = `unlinked:${type}:${norm}`;
  const existing = ctx.unlinkedGroups.get(key);
  if (existing) {
    existing.count += 1;
    existing.refs.push({ ...ref, rawText, currentEntityId: id });
  } else {
    ctx.unlinkedGroups.set(key, {
      kind: 'unlinked',
      issueKey: key,
      entityType: type,
      rawText,
      normalizedText: norm,
      count: 1,
      refs: [{ ...ref, rawText, currentEntityId: id }],
      suggestedMatch: findSuggestedMatch(norm, ctx.entitiesByType[type]),
    });
  }
}

/**
 * Detects external Google Sheet manual edits (`RC2` NEEDS REVIEW):
 * - `unlinked`: non-empty cell text whose `*_id` is blank (unless listed in `_Meta.ignored_unlinked` via
 *   Unlink & Remove or explicit dismiss) OR dangling (does not resolve to an entity of that type)
 * - `mismatch`: valid `*_id` resolving to an entity whose canonical `Entities[id].name` differs from the sheet's raw cell text
 */
export function detectReconciliationIssues(
  snapshot: DatabaseSnapshot,
  entityType?: EntityType,
  options?: { includeIgnored?: boolean },
): ReconciliationIssue[] {
  if (!isEntitiesInitialized(snapshot)) {
    return [];
  }

  const entities = snapshot.entities ?? [];
  const entitiesByType: Record<EntityType, EntityRecord[]> = {
    merchant: [],
    carrier: [],
    payment_card: [],
  };
  for (const e of entities) {
    entitiesByType[e.entity_type].push(e);
  }

  const ctx: ReconciliationCollectorContext = {
    entityMap: buildEntityMap(entities),
    entitiesByType,
    ignoredSet: new Set((snapshot.meta.ignored_unlinked ?? []).map((k) => k.trim()).filter(Boolean)),
    includeIgnored: Boolean(options?.includeIgnored),
    unlinkedGroups: new Map<string, UnlinkedReconciliationIssue>(),
    mismatchGroups: new Map<string, MismatchReconciliationIssue>(),
  };

  const typesToScan: EntityType[] = entityType
    ? [entityType]
    : ['merchant', 'carrier', 'payment_card'];

  for (const type of typesToScan) {
    for (const ref of buildRefsForEntityType(snapshot, type)) {
      recordReconciliationRef(ctx, type, ref);
    }
  }

  const mismatches = Array.from(ctx.mismatchGroups.values()).sort(
    (a, b) => b.count - a.count || a.rawText.localeCompare(b.rawText),
  );
  const unlinked = Array.from(ctx.unlinkedGroups.values()).sort(
    (a, b) => b.count - a.count || a.rawText.localeCompare(b.rawText),
  );

  return [...mismatches, ...unlinked];
}

export function countReconciliationIssuesByType(
  snapshot: DatabaseSnapshot,
): Record<EntityType, number> {
  const issues = detectReconciliationIssues(snapshot);
  const counts: Record<EntityType, number> = {
    merchant: 0,
    carrier: 0,
    payment_card: 0,
  };
  for (const issue of issues) {
    counts[issue.entityType] += 1;
  }
  return counts;
}
