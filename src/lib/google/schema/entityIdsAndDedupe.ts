import type {
  EntityRecord,
  EntityStatus,
  EntityType,
} from '../../../types/domain';
import { normalizeMerchantReturnPolicy } from '../../returnWindow';
import {
  buildHeaderIndex,
  nullableNumber,
  readCol,
  SHEET_HEADERS,
  str,
} from './headersAndValidation';

export function normalizeEntityName(raw: string): string {
  return raw.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
}

const CARD_LAST_DIGITS_RE = /^\d{0,5}$/;

export function isValidCardLastDigits(value: string): boolean {
  return CARD_LAST_DIGITS_RE.test(value);
}

export function sanitizeCardLastDigitsInput(raw: string): string {
  return raw.replace(/\D+/g, '').slice(0, 5);
}

export function formatPaymentCardDisplayName(
  fields: {
    card_issuer?: string;
    card_product?: string;
    card_last_digits?: string;
    card_holder?: string;
  },
  fallbackName = '',
): string {
  const parts = [
    fields.card_holder,
    fields.card_issuer,
    fields.card_product,
    fields.card_last_digits,
  ]
    .map((s) => (s ?? '').trim())
    .filter(Boolean);
  return parts.length > 0 ? parts.join(' ') : fallbackName.trim();
}

/**
 * Formats a clean primary title for a payment card directory row (`[Issuer, Product]`)
 * without repeating `card_holder` or `card_last_digits` already shown in structured badges.
 */
export function formatPaymentCardPrimaryLabel(
  entity: Pick<EntityRecord, 'name' | 'card_issuer' | 'card_product'>,
  fallbackName = '',
): string {
  const structured = [entity.card_issuer, entity.card_product]
    .map((s) => (s ?? '').trim())
    .filter(Boolean)
    .join(' ');
  if (structured) return structured;
  return (entity.name ?? '').trim() || fallbackName.trim();
}

const VALID_ENTITY_TYPES = new Set<EntityType>(['merchant', 'carrier', 'payment_card']);
const VALID_ENTITY_STATUS = new Set<EntityStatus>(['active', 'archived']);

export function normalizeEntityRecord(
  raw: Partial<EntityRecord> & Pick<EntityRecord, 'entity_id' | 'entity_type' | 'name'>,
): EntityRecord {
  const entityType = VALID_ENTITY_TYPES.has(raw.entity_type) ? raw.entity_type : 'merchant';
  const rawStatus = String(raw.status ?? 'active').trim().toLowerCase() as EntityStatus;
  const status: EntityStatus = VALID_ENTITY_STATUS.has(rawStatus) ? rawStatus : 'active';
  const notes = String(raw.notes ?? '');
  const created_at = String(raw.created_at ?? '');
  const updated_at = String(raw.updated_at ?? '');

  if (entityType === 'payment_card') {
    const card_issuer = String(raw.card_issuer ?? '').trim();
    const card_product = String(raw.card_product ?? '').trim();
    const rawDigits = String(raw.card_last_digits ?? '').trim();
    const card_last_digits = isValidCardLastDigits(rawDigits)
      ? rawDigits
      : sanitizeCardLastDigitsInput(rawDigits);
    const card_holder = String(raw.card_holder ?? '').trim();
    const name = formatPaymentCardDisplayName(
      { card_issuer, card_product, card_last_digits, card_holder },
      raw.name,
    );
    return {
      entity_id: raw.entity_id.trim(),
      entity_type: 'payment_card',
      name,
      normalized_name: normalizeEntityName(name),
      status,
      notes,
      created_at,
      updated_at,
      default_return_window_days: null,
      default_return_window_anchor: '',
      card_issuer,
      card_product,
      card_last_digits,
      card_holder,
    };
  }

  const cleanName = raw.name.trim();
  const policy = normalizeMerchantReturnPolicy(
    entityType,
    raw.default_return_window_days,
    raw.default_return_window_anchor,
  );
  return {
    entity_id: raw.entity_id.trim(),
    entity_type: entityType,
    name: cleanName,
    normalized_name: normalizeEntityName(cleanName),
    status,
    notes,
    created_at,
    updated_at,
    default_return_window_days: policy.days,
    default_return_window_anchor: policy.anchor,
    card_issuer: '',
    card_product: '',
    card_last_digits: '',
    card_holder: '',
  };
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
    if (!entityId || !VALID_ENTITY_TYPES.has(rawType)) continue;

    const rawName = str(readCol(row, header, 'name')).trim();
    const card_issuer = str(readCol(row, header, 'card_issuer')).trim();
    const card_product = str(readCol(row, header, 'card_product')).trim();
    const card_last_digits = str(readCol(row, header, 'card_last_digits')).trim();
    const card_holder = str(readCol(row, header, 'card_holder')).trim();

    const effectiveName =
      rawType === 'payment_card'
        ? formatPaymentCardDisplayName(
            { card_issuer, card_product, card_last_digits, card_holder },
            rawName,
          )
        : rawName;
    if (!effectiveName) continue;

    const rawDaysCell = readCol(row, header, 'default_return_window_days');
    const rawDays =
      rawDaysCell === '' || rawDaysCell === null || rawDaysCell === undefined
        ? null
        : nullableNumber(rawDaysCell);

    parsed.push({
      rowNumber: i + 1,
      entity: normalizeEntityRecord({
        entity_id: entityId,
        entity_type: rawType,
        name: effectiveName,
        status: str(readCol(row, header, 'status')).trim().toLowerCase() as EntityStatus,
        notes: str(readCol(row, header, 'notes')),
        created_at: str(readCol(row, header, 'created_at')),
        updated_at: str(readCol(row, header, 'updated_at')),
        default_return_window_days: rawDays,
        default_return_window_anchor: str(
          readCol(row, header, 'default_return_window_anchor'),
        ).trim() as EntityRecord['default_return_window_anchor'],
        card_issuer,
        card_product,
        card_last_digits,
        card_holder,
      }),
    });
  }

  return parsed;
}

export interface PlannedDuplicateEntityDelete {
  rowNumber: number;
  entityId: string;
  survivorEntityId: string;
}

interface EntityDuplicatePlan {
  keepEntities: EntityRecord[];
  duplicateRowNumbers: number[];
  plannedDeletes: PlannedDuplicateEntityDelete[];
}

function compareCandidateEntityRows(
  a: ParsedEntityRowWithNumber,
  b: ParsedEntityRowWithNumber,
): number {
  if (a.entity.status !== b.entity.status) {
    return a.entity.status === 'active' ? -1 : 1;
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
 * Inspects raw `Entities` sheet rows and computes a Pass-1-only physical deduplication plan:
 * - Physical duplicate rows sharing the exact same `entity_id` select a deterministic survivor and
 *   mark losing row numbers for deletion.
 * - Distinct `entity_id` rows are NEVER merged by name so strict ID indexing is preserved.
 */
export function planEntityRowDeduplication(
  rawEntityRows: unknown[][] | undefined,
): EntityDuplicatePlan {
  const allRows = parseEntityRowsWithNumbers(rawEntityRows);
  const plannedDeleteByRow = new Map<number, PlannedDuplicateEntityDelete>();
  const byId = new Map<string, ParsedEntityRowWithNumber[]>();

  for (const item of allRows) {
    const bucket = byId.get(item.entity.entity_id);
    if (bucket) {
      bucket.push(item);
    } else {
      byId.set(item.entity.entity_id, [item]);
    }
  }

  const survivors: ParsedEntityRowWithNumber[] = [];
  for (const bucket of byId.values()) {
    const sorted = [...bucket].sort(compareCandidateEntityRows);
    const winner = sorted[0];
    survivors.push(winner);
    for (let i = 1; i < sorted.length; i++) {
      const loser = sorted[i];
      plannedDeleteByRow.set(loser.rowNumber, {
        rowNumber: loser.rowNumber,
        entityId: loser.entity.entity_id,
        survivorEntityId: winner.entity.entity_id,
      });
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
  };
}
