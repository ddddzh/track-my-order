import type {
  EntityRecord,
  EntityType,
  ReturnWindowAnchor,
} from '../types/domain';
import { createId } from '../lib/id';
import { normalizeMerchantReturnPolicy } from '../lib/returnWindow';
import {
  entityRecordToMap,
  formatPaymentCardDisplayName,
  isValidCardLastDigits,
  normalizeEntityName,
  normalizeEntityRecord,
  type SheetCellValue,
} from '../lib/google/schema';
import type { CreateEntityInput, UpdateEntityPatch } from './entityCatalogService';

function validateMerchantReturnDaysInput(days: number | null | undefined): void {
  if (days === undefined || days === null) return;
  if (!Number.isFinite(days) || days < 0) {
    throw new Error(
      'MERCHANT_RETURN_DAYS_INVALID: Default return window days must be 0 or greater.',
    );
  }
}

function resolveValidatedPaymentCardFields(input: {
  card_issuer?: string;
  card_product?: string;
  card_last_digits?: string;
  card_holder?: string;
}): {
  name: string;
  card_issuer: string;
  card_product: string;
  card_last_digits: string;
  card_holder: string;
} {
  const card_issuer = (input.card_issuer ?? '').trim();
  const card_product = (input.card_product ?? '').trim();
  const card_last_digits = (input.card_last_digits ?? '').trim();
  const card_holder = (input.card_holder ?? '').trim();

  if (!isValidCardLastDigits(card_last_digits)) {
    throw new Error('CARD_DIGITS_INVALID: Card last digits must contain up to 5 digits (0-9).');
  }
  if (!card_issuer && !card_product) {
    throw new Error('CARD_IDENTITY_EMPTY: Card requires at least an issuer or product name.');
  }
  const name = formatPaymentCardDisplayName({
    card_holder,
    card_issuer,
    card_product,
    card_last_digits,
  });
  return { name, card_issuer, card_product, card_last_digits, card_holder };
}

export function assertUniqueNormalizedEntityName(
  existingEntities: readonly EntityRecord[],
  entityType: EntityType,
  normalizedName: string,
  excludeEntityId?: string,
  isUpdate = false,
): void {
  const conflict = existingEntities.find(
    (e) =>
      e.entity_id !== excludeEntityId &&
      e.entity_type === entityType &&
      normalizeEntityName(e.normalized_name || e.name) === normalizedName,
  );
  if (!conflict) return;
  if (conflict.status === 'archived') {
    throw new Error(
      `ENTITY_ARCHIVED_CONFLICT: "${conflict.name}" already exists in Archived entities. Restore it instead.`,
    );
  }
  throw new Error(
    isUpdate
      ? `ENTITY_NAME_CONFLICT: "${conflict.name}" already exists. Use Merge instead.`
      : `ENTITY_ALREADY_EXISTS: "${conflict.name}" already exists.`,
  );
}

export function buildNewEntityFromInput(
  existingEntities: readonly EntityRecord[],
  input: CreateEntityInput,
  now: string,
): EntityRecord {
  let cleanName = '';
  let cardFields = {
    card_issuer: '',
    card_product: '',
    card_last_digits: '',
    card_holder: '',
  };
  let policy: { days: number | null; anchor: ReturnWindowAnchor } = { days: null, anchor: '' };

  if (input.entity_type === 'payment_card') {
    const resolvedCard = resolveValidatedPaymentCardFields(input);
    cleanName = resolvedCard.name;
    cardFields = {
      card_issuer: resolvedCard.card_issuer,
      card_product: resolvedCard.card_product,
      card_last_digits: resolvedCard.card_last_digits,
      card_holder: resolvedCard.card_holder,
    };
  } else {
    cleanName = (input.name ?? '').trim();
    if (!cleanName) {
      throw new Error('ENTITY_NAME_EMPTY: Entity name cannot be empty.');
    }
    if (input.entity_type === 'merchant') {
      validateMerchantReturnDaysInput(input.default_return_window_days);
      policy = normalizeMerchantReturnPolicy(
        'merchant',
        input.default_return_window_days,
        input.default_return_window_anchor,
      );
    }
  }

  const norm = normalizeEntityName(cleanName);
  assertUniqueNormalizedEntityName(existingEntities, input.entity_type, norm);

  const prefix =
    input.entity_type === 'merchant'
      ? 'ent_mer'
      : input.entity_type === 'carrier'
        ? 'ent_car'
        : 'ent_crd';

  return normalizeEntityRecord({
    entity_id: createId(prefix),
    entity_type: input.entity_type,
    name: cleanName,
    normalized_name: norm,
    status: 'active',
    notes: (input.notes ?? '').trim(),
    default_return_window_days: policy.days,
    default_return_window_anchor: policy.anchor,
    ...cardFields,
    created_at: now,
    updated_at: now,
  });
}

export function buildUpdatedEntityFromPatch(
  target: EntityRecord,
  patch: UpdateEntityPatch,
  now: string,
): EntityRecord {
  const normalizedTarget = normalizeEntityRecord(target);
  const notes = patch.notes !== undefined ? patch.notes.trim() : normalizedTarget.notes;

  if (normalizedTarget.entity_type === 'payment_card') {
    const resolvedCard = resolveValidatedPaymentCardFields({
      card_issuer:
        patch.card_issuer !== undefined ? patch.card_issuer : normalizedTarget.card_issuer,
      card_product:
        patch.card_product !== undefined ? patch.card_product : normalizedTarget.card_product,
      card_last_digits:
        patch.card_last_digits !== undefined
          ? patch.card_last_digits
          : normalizedTarget.card_last_digits,
      card_holder:
        patch.card_holder !== undefined ? patch.card_holder : normalizedTarget.card_holder,
    });
    return normalizeEntityRecord({
      ...normalizedTarget,
      name: resolvedCard.name,
      normalized_name: normalizeEntityName(resolvedCard.name),
      notes,
      card_issuer: resolvedCard.card_issuer,
      card_product: resolvedCard.card_product,
      card_last_digits: resolvedCard.card_last_digits,
      card_holder: resolvedCard.card_holder,
      updated_at: now,
    });
  }

  const cleanName = patch.name !== undefined ? patch.name.trim() : normalizedTarget.name;
  if (!cleanName) {
    throw new Error('ENTITY_NAME_EMPTY: Entity name cannot be empty.');
  }

  if (normalizedTarget.entity_type === 'merchant') {
    validateMerchantReturnDaysInput(patch.default_return_window_days);
    const nextDays =
      patch.default_return_window_days !== undefined
        ? patch.default_return_window_days
        : normalizedTarget.default_return_window_days;
    const nextAnchor =
      patch.default_return_window_anchor !== undefined
        ? patch.default_return_window_anchor
        : normalizedTarget.default_return_window_anchor;
    const policy = normalizeMerchantReturnPolicy('merchant', nextDays, nextAnchor);
    return normalizeEntityRecord({
      ...normalizedTarget,
      name: cleanName,
      normalized_name: normalizeEntityName(cleanName),
      notes,
      default_return_window_days: policy.days,
      default_return_window_anchor: policy.anchor,
      updated_at: now,
    });
  }

  return normalizeEntityRecord({
    ...normalizedTarget,
    name: cleanName,
    normalized_name: normalizeEntityName(cleanName),
    notes,
    updated_at: now,
  });
}

export function diffEntityCells(
  previous: EntityRecord,
  updated: EntityRecord,
  now: string,
): Record<string, SheetCellValue> {
  const prevMap = entityRecordToMap(previous);
  const nextMap = entityRecordToMap(updated);
  const cells: Record<string, SheetCellValue> = {};
  for (const [col, val] of Object.entries(nextMap)) {
    if (col === 'entity_id' || col === 'created_at' || col === 'updated_at') continue;
    if (String(prevMap[col] ?? '') !== String(val ?? '')) {
      cells[col] = val;
    }
  }
  if (Object.keys(cells).length > 0) {
    cells.updated_at = now;
  }
  return cells;
}
