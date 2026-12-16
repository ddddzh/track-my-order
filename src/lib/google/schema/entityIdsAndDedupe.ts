import type {
  DatabaseSnapshot,
  EntityRecord,
  EntityStatus,
  EntityType,
} from '../../../types/domain';
import {
  buildHeaderIndex,
  compareSchemaVersion,
  readCol,
  SHEET_HEADERS,
  str,
} from './headersAndValidation';

export function normalizeEntityName(raw: string): string {
  return raw.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/**
 * Synchronous, dependency-free FIPS 180-4 SHA-256 returning lowercase hex.
 */
export function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 =
        ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^
        ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^
        (w[i - 15] >>> 3);
      const s1 =
        ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^
        ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^
        (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

const ENTITY_ID_PREFIX: Record<EntityType, string> = {
  merchant: 'ent_mer',
  carrier: 'ent_car',
  payment_card: 'ent_crd',
};

/**
 * Generates a deterministic hash ID incorporating `entity_type` and normalized name.
 * Optional `collisionIndex` (>0) provides a deterministic suffix when guarded against ID collisions.
 */
export function createDeterministicEntityId(
  entityType: EntityType,
  nameOrNormalized: string,
  collisionIndex = 0,
): string {
  const normalized = normalizeEntityName(nameOrNormalized);
  const hash12 = sha256Hex(`${entityType}\u0000${normalized}`).slice(0, 12);
  const base = `${ENTITY_ID_PREFIX[entityType]}_${hash12}`;
  return collisionIndex > 0 ? `${base}_${collisionIndex}` : base;
}

/**
 * Allocates a deterministic entity ID with collision guard:
 * - If an entity with the exact same `(entity_type, normalized_name)` already exists, returns its ID.
 * - If the base hash ID is already occupied by a different entity (e.g. hash collision or prior rename),
 *   deterministically increments the collision suffix until a free ID is found.
 */
export function allocateDeterministicEntityId(
  entityType: EntityType,
  nameOrNormalized: string,
  existingEntities: readonly EntityRecord[],
): string {
  const normalized = normalizeEntityName(nameOrNormalized);
  const exactExisting = existingEntities.find(
    (e) =>
      e.entity_type === entityType &&
      normalizeEntityName(e.normalized_name || e.name) === normalized,
  );
  if (exactExisting) {
    return exactExisting.entity_id;
  }

  const usedIds = new Set(existingEntities.map((e) => e.entity_id));
  for (let idx = 0; idx < 10_000; idx++) {
    const candidate = createDeterministicEntityId(entityType, normalized, idx);
    if (!usedIds.has(candidate)) {
      return candidate;
    }
  }
  throw new Error(`Unable to allocate deterministic entity ID for ${entityType}:${normalized}`);
}

export function makeIgnoredUnlinkedKey(entityType: EntityType, nameOrNormalized: string): string {
  return `${entityType}:${normalizeEntityName(nameOrNormalized)}`;
}

export function isEntitiesInitialized(snapshot: DatabaseSnapshot): boolean {
  if (
    snapshot.schemaMigrationStatus?.status === 'header_validation_failed' ||
    snapshot.schemaMigrationStatus?.status === 'migration_failed'
  ) {
    return false;
  }
  if (snapshot.hasEntitiesTab !== undefined) {
    return snapshot.hasEntitiesTab;
  }
  return (
    (snapshot.entities?.length ?? 0) > 0 ||
    compareSchemaVersion(snapshot.meta.schema_version, '1.5') >= 0
  );
}

export function buildEntityMap(entities: readonly EntityRecord[]): Map<string, EntityRecord> {
  const map = new Map<string, EntityRecord>();
  for (const entity of entities) {
    if (entity.entity_id && !map.has(entity.entity_id)) {
      map.set(entity.entity_id, entity);
    }
  }
  return map;
}

const VALID_ENTITY_TYPES = new Set<EntityType>(['merchant', 'carrier', 'payment_card']);
const VALID_ENTITY_STATUS = new Set<EntityStatus>(['active', 'archived']);

interface ParsedEntityRowWithNumber {
  rowNumber: number;
  entity: EntityRecord;
}

export function parseEntityRowsWithNumbers(
  entityRows: unknown[][] | undefined,
): ParsedEntityRowWithNumber[] {
  if (!entityRows || entityRows.length < 2) return [];
  const header = buildHeaderIndex(entityRows[0], SHEET_HEADERS.Entities);
  const parsed: ParsedEntityRowWithNumber[] = [];

  for (let i = 1; i < entityRows.length; i++) {
    const row = entityRows[i] ?? [];
    const entityId = str(readCol(row, header, 'entity_id')).trim();
    const rawType = str(readCol(row, header, 'entity_type')).trim() as EntityType;
    const name = str(readCol(row, header, 'name')).trim();
    if (!entityId || !name || !VALID_ENTITY_TYPES.has(rawType)) continue;

    const rawStatus = str(readCol(row, header, 'status')).trim().toLowerCase() as EntityStatus;
    const normalized = normalizeEntityName(name);

    parsed.push({
      rowNumber: i + 1,
      entity: {
        entity_id: entityId,
        entity_type: rawType,
        name,
        normalized_name: normalized,
        status: VALID_ENTITY_STATUS.has(rawStatus) ? rawStatus : 'active',
        notes: str(readCol(row, header, 'notes')),
        created_at: str(readCol(row, header, 'created_at')),
        updated_at: str(readCol(row, header, 'updated_at')),
      },
    });
  }

  return parsed;
}

export interface PlannedDuplicateEntityDelete {
  rowNumber: number;
  entityId: string;
  entityType: EntityType;
  normalizedName: string;
  survivorEntityId: string;
}

interface EntityDuplicatePlan {
  keepEntities: EntityRecord[];
  duplicateRowNumbers: number[];
  plannedDeletes: PlannedDuplicateEntityDelete[];
  remapEntityIds: Record<string, string>;
}

function compareCandidateEntityRows(
  a: ParsedEntityRowWithNumber,
  b: ParsedEntityRowWithNumber,
): number {
  if (a.entity.status !== b.entity.status) {
    return a.entity.status === 'active' ? -1 : 1;
  }
  const detId = createDeterministicEntityId(a.entity.entity_type, a.entity.normalized_name);
  const aDet = a.entity.entity_id === detId;
  const bDet = b.entity.entity_id === detId;
  if (aDet !== bDet) {
    return aDet ? -1 : 1;
  }
  const aCreated = a.entity.created_at.trim();
  const bCreated = b.entity.created_at.trim();
  if (aCreated && bCreated && aCreated !== bCreated) {
    return aCreated < bCreated ? -1 : 1;
  }
  if (aCreated !== bCreated) {
    return aCreated ? -1 : 1;
  }
  return a.rowNumber - b.rowNumber;
}

/**
 * Inspects raw `Entities` sheet rows and computes a deterministic deduplication plan:
 * - Physical duplicate rows sharing the same `entity_id` (concurrent migration race) are marked for deletion.
 * - Duplicate rows sharing the same `(entity_type, normalized_name)` with different IDs select a
 *   deterministic survivor, remap losing IDs -> winning ID, and mark losing row numbers for deletion.
 */
export function planEntityRowDeduplication(
  rawEntityRows: unknown[][] | undefined,
): EntityDuplicatePlan {
  const allRows = parseEntityRowsWithNumbers(rawEntityRows);
  const plannedDeleteByRow = new Map<number, PlannedDuplicateEntityDelete>();
  const remapEntityIds: Record<string, string> = {};

  // Pass 1: Collapse rows with identical `entity_id`
  const byId = new Map<string, ParsedEntityRowWithNumber[]>();
  for (const item of allRows) {
    const bucket = byId.get(item.entity.entity_id);
    if (bucket) {
      bucket.push(item);
    } else {
      byId.set(item.entity.entity_id, [item]);
    }
  }

  const uniqueById: ParsedEntityRowWithNumber[] = [];
  for (const bucket of byId.values()) {
    const sorted = [...bucket].sort(compareCandidateEntityRows);
    const winner = sorted[0];
    uniqueById.push(winner);
    for (let i = 1; i < sorted.length; i++) {
      const loser = sorted[i];
      plannedDeleteByRow.set(loser.rowNumber, {
        rowNumber: loser.rowNumber,
        entityId: loser.entity.entity_id,
        entityType: loser.entity.entity_type,
        normalizedName: loser.entity.normalized_name,
        survivorEntityId: winner.entity.entity_id,
      });
    }
  }

  // Pass 2: Collapse distinct `entity_id`s sharing the same `(entity_type, normalized_name)`
  const byTypeAndNorm = new Map<string, ParsedEntityRowWithNumber[]>();
  for (const item of uniqueById) {
    const key = `${item.entity.entity_type}\u0000${item.entity.normalized_name}`;
    const bucket = byTypeAndNorm.get(key);
    if (bucket) {
      bucket.push(item);
    } else {
      byTypeAndNorm.set(key, [item]);
    }
  }

  const survivors: ParsedEntityRowWithNumber[] = [];
  for (const bucket of byTypeAndNorm.values()) {
    const sorted = [...bucket].sort(compareCandidateEntityRows);
    const winner = sorted[0];
    survivors.push(winner);
    for (let i = 1; i < sorted.length; i++) {
      const loser = sorted[i];
      plannedDeleteByRow.set(loser.rowNumber, {
        rowNumber: loser.rowNumber,
        entityId: loser.entity.entity_id,
        entityType: loser.entity.entity_type,
        normalizedName: loser.entity.normalized_name,
        survivorEntityId: winner.entity.entity_id,
      });
      if (loser.entity.entity_id !== winner.entity.entity_id) {
        remapEntityIds[loser.entity.entity_id] = winner.entity.entity_id;
      }
    }
  }

  for (const entry of plannedDeleteByRow.values()) {
    if (remapEntityIds[entry.survivorEntityId]) {
      entry.survivorEntityId = remapEntityIds[entry.survivorEntityId];
    }
  }

  survivors.sort((a, b) => a.rowNumber - b.rowNumber);
  const plannedDeletes = Array.from(plannedDeleteByRow.values()).sort(
    (a, b) => b.rowNumber - a.rowNumber,
  );

  return {
    keepEntities: survivors.map((s) => s.entity),
    duplicateRowNumbers: plannedDeletes.map((d) => d.rowNumber),
    plannedDeletes,
    remapEntityIds,
  };
}
