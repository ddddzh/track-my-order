import type {
  DatabaseSnapshot,
  EntityCandidate,
  EntityRecord,
  EntityType,
  ReturnWindowAnchor,
} from '../../../types/domain';
import type { useI18n } from '../../../i18n';
import {
  formatPaymentCardDisplayName,
  getEntityCandidates,
  isValidCardLastDigits,
  normalizeEntityName,
} from '../../../lib/google/schema';
import { normalizeMerchantReturnPolicy } from '../../../lib/returnWindow';
import type { CreateEntityInput, UpdateEntityPatch } from '../../../services/workspaceService';

export const ENTITY_CATEGORY_ORDER: readonly EntityType[] = [
  'merchant',
  'carrier',
  'payment_card',
];

interface EntitiesManagerSessionState {
  activeCategory: EntityType;
  archivedExpanded: Partial<Record<EntityType, boolean>>;
}

function createDefaultEntitiesSessionState(): EntitiesManagerSessionState {
  return {
    activeCategory: 'merchant',
    archivedExpanded: {},
  };
}

const entitiesSessionByWorkspace = new Map<string, EntitiesManagerSessionState>();

/** Reads persisted EntitiesManagerPanel state for a workspace across tab switches. */
export function getEntitiesManagerSessionState(
  workspaceId: string,
): EntitiesManagerSessionState | undefined {
  return entitiesSessionByWorkspace.get(workspaceId);
}

/** Merges a partial patch into a workspace's persisted EntitiesManagerPanel session state. */
export function setEntitiesManagerSessionState(
  workspaceId: string,
  patch: Partial<EntitiesManagerSessionState>,
): EntitiesManagerSessionState {
  const prev = entitiesSessionByWorkspace.get(workspaceId) ?? createDefaultEntitiesSessionState();
  const next: EntitiesManagerSessionState = {
    activeCategory: patch.activeCategory ?? prev.activeCategory,
    archivedExpanded: patch.archivedExpanded ?? prev.archivedExpanded,
  };
  entitiesSessionByWorkspace.set(workspaceId, next);
  return next;
}

/** Clears persisted EntitiesManagerPanel session state for one workspace (or all workspaces). */
export function resetEntitiesManagerSessionState(workspaceId?: string): void {
  if (workspaceId) {
    entitiesSessionByWorkspace.delete(workspaceId);
  } else {
    entitiesSessionByWorkspace.clear();
  }
}

export type EntityModalState =
  | { kind: 'add'; entityType: EntityType }
  | { kind: 'edit'; entity: EntityRecord }
  | { kind: 'merge'; source: EntityRecord }
  | { kind: 'delete'; entity: EntityRecord };

export type MerchantPolicyMode = 'default' | 'custom' | 'none';

export interface EntityFormDraft {
  name: string;
  notes: string;
  policyMode: MerchantPolicyMode;
  customPolicyDays: string;
  customPolicyAnchor: 'order' | 'shipment' | 'delivery';
  cardIssuer: string;
  cardProduct: string;
  cardLastDigits: string;
  cardHolder: string;
}

export function createInitialEntityFormDraft(
  modal: EntityModalState | null,
  initialNameInput?: string,
): EntityFormDraft {
  if (modal?.kind === 'edit') {
    const ent = modal.entity;
    const normPol = normalizeMerchantReturnPolicy(
      'merchant',
      ent.default_return_window_days,
      ent.default_return_window_anchor,
    );
    const policyMode: MerchantPolicyMode =
      normPol.days === null ? 'default' : normPol.days === 0 ? 'none' : 'custom';
    const customPolicyDays = normPol.days && normPol.days > 0 ? String(normPol.days) : '30';
    const customPolicyAnchor: 'order' | 'shipment' | 'delivery' =
      normPol.anchor === 'order' || normPol.anchor === 'shipment' || normPol.anchor === 'delivery'
        ? normPol.anchor
        : 'delivery';
    return {
      name: initialNameInput !== undefined ? initialNameInput : ent.name,
      notes: ent.notes ?? '',
      policyMode,
      customPolicyDays,
      customPolicyAnchor,
      cardIssuer: ent.card_issuer ?? '',
      cardProduct: ent.card_product ?? '',
      cardLastDigits: ent.card_last_digits ?? '',
      cardHolder: ent.card_holder ?? '',
    };
  }

  return {
    name: initialNameInput ?? '',
    notes: '',
    policyMode: 'custom',
    customPolicyDays: '30',
    customPolicyAnchor: 'delivery',
    cardIssuer: '',
    cardProduct: '',
    cardLastDigits: '',
    cardHolder: '',
  };
}

export function resolveModalFormEntityType(modal: EntityModalState | null): EntityType | null {
  if (!modal) return null;
  if (modal.kind === 'add') return modal.entityType;
  if (modal.kind === 'edit') return modal.entity.entity_type;
  return null;
}

export function computeDraftEffectiveName(entityType: EntityType, draft: EntityFormDraft): string {
  if (entityType === 'payment_card') {
    return formatPaymentCardDisplayName({
      card_holder: draft.cardHolder,
      card_issuer: draft.cardIssuer,
      card_product: draft.cardProduct,
      card_last_digits: draft.cardLastDigits,
    });
  }
  return draft.name.trim();
}

export function isEntityFormDraftValid(entityType: EntityType, draft: EntityFormDraft): boolean {
  if (entityType === 'payment_card') {
    const hasIdentity = Boolean(draft.cardIssuer.trim() || draft.cardProduct.trim());
    return hasIdentity && isValidCardLastDigits(draft.cardLastDigits.trim());
  }
  if (!draft.name.trim()) return false;
  if (entityType === 'merchant' && draft.policyMode === 'custom') {
    const days = Number(draft.customPolicyDays.trim());
    return Number.isInteger(days) && days >= 1 && days <= 365;
  }
  return true;
}

export function buildEntityMutationFromDraft(
  entityType: EntityType,
  draft: EntityFormDraft,
): CreateEntityInput & UpdateEntityPatch {
  if (entityType === 'payment_card') {
    const card_issuer = draft.cardIssuer.trim();
    const card_product = draft.cardProduct.trim();
    const card_last_digits = draft.cardLastDigits.trim();
    const card_holder = draft.cardHolder.trim();
    return {
      entity_type: 'payment_card',
      name: formatPaymentCardDisplayName({
        card_holder,
        card_issuer,
        card_product,
        card_last_digits,
      }),
      notes: draft.notes.trim(),
      card_issuer,
      card_product,
      card_last_digits,
      card_holder,
    };
  }

  if (entityType === 'merchant') {
    let days: number | null = null;
    let anchor: ReturnWindowAnchor = '';
    if (draft.policyMode === 'none') {
      days = 0;
      anchor = '';
    } else if (draft.policyMode === 'custom') {
      days = Number(draft.customPolicyDays.trim());
      anchor = draft.customPolicyAnchor;
    }
    return {
      entity_type: 'merchant',
      name: draft.name.trim(),
      notes: draft.notes.trim(),
      default_return_window_days: days,
      default_return_window_anchor: anchor,
    };
  }

  return {
    entity_type: 'carrier',
    name: draft.name.trim(),
    notes: draft.notes.trim(),
  };
}

export interface EntityDisplayRow {
  key: string;
  entity: EntityRecord;
  name: string;
  normalizedName: string;
  status: 'active' | 'archived';
  usageCount: number;
}

export interface EntitiesProtectionNotice {
  tone: 'amber' | 'neutral';
  text: string;
}

/** Returns selectable merge targets for a source entity (active same-type entities excluding source). */
export function getEligibleMergeTargets(
  source: Pick<EntityRecord, 'entity_id' | 'entity_type'>,
  candidates: readonly EntityCandidate[],
): EntityCandidate[] {
  return candidates
    .filter(
      (c) =>
        c.entity_type === source.entity_type &&
        c.status === 'active' &&
        Boolean(c.entity_id) &&
        c.entity_id !== source.entity_id,
    )
    .slice()
    .sort((a, b) => b.usageCount - a.usageCount || a.name.localeCompare(b.name));
}

export function partitionEntityCandidateRows(
  categoryCandidates: readonly EntityCandidate[],
  entityById: ReadonlyMap<string, EntityRecord>,
): { activeRows: EntityDisplayRow[]; archivedRows: EntityDisplayRow[] } {
  const activeRows: EntityDisplayRow[] = [];
  const archivedRows: EntityDisplayRow[] = [];
  for (const cand of categoryCandidates) {
    const entity = entityById.get(cand.entity_id);
    if (!entity) continue;
    const row: EntityDisplayRow = {
      key: cand.entity_id,
      entity,
      name: cand.name,
      normalizedName: cand.normalized_name,
      status: cand.status,
      usageCount: cand.usageCount,
    };
    if (cand.status === 'archived') {
      archivedRows.push(row);
    } else {
      activeRows.push(row);
    }
  }
  return { activeRows, archivedRows };
}

export function resolveModalMergeTargets(
  modal: EntityModalState | null,
  snapshot: DatabaseSnapshot | null,
): EntityCandidate[] {
  if (!modal || !snapshot || modal.kind !== 'merge') return [];
  const sameTypeCandidates = getEntityCandidates(snapshot, modal.source.entity_type);
  return getEligibleMergeTargets(modal.source, sameTypeCandidates);
}

export function findConflictingEntity(
  snapshot: DatabaseSnapshot | null,
  modal: EntityModalState | null,
  draft: EntityFormDraft,
): EntityRecord | null {
  const targetType = resolveModalFormEntityType(modal);
  if (!snapshot || !modal || !targetType) return null;
  const effectiveName = computeDraftEffectiveName(targetType, draft);
  const norm = normalizeEntityName(effectiveName);
  if (!norm) return null;
  const excludeId = modal.kind === 'edit' ? modal.entity.entity_id : '';
  return (
    (snapshot.entities ?? []).find(
      (e) =>
        e.entity_type === targetType &&
        e.entity_id !== excludeId &&
        normalizeEntityName(e.normalized_name || e.name) === norm,
    ) ?? null
  );
}

export function resolveEntitiesProtectionNotice(params: {
  isHeaderValidationFailed: boolean;
  isMigrationFailed: boolean;
  isReadOnlyLegacy: boolean;
  isReadOnly: boolean;
  eDict: ReturnType<typeof useI18n>['dict']['entities'];
}): EntitiesProtectionNotice | null {
  const { isHeaderValidationFailed, isMigrationFailed, isReadOnlyLegacy, isReadOnly, eDict } =
    params;
  if (isHeaderValidationFailed) {
    return { tone: 'amber', text: eDict.migrationWarningHeader };
  }
  if (isMigrationFailed) {
    return { tone: 'amber', text: eDict.migrationWarningFailed };
  }
  if (isReadOnlyLegacy) {
    return { tone: 'neutral', text: `${eDict.readOnlyNotice} ${eDict.legacyNotice}` };
  }
  if (isReadOnly) {
    return { tone: 'neutral', text: eDict.readOnlyNotice };
  }
  return null;
}
