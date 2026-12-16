import type {
  DatabaseSnapshot,
  EntityCandidate,
  EntityRecord,
  EntityType,
  MismatchReconciliationIssue,
  UnlinkedReconciliationIssue,
} from '../../../types/domain';
import type { useI18n } from '../../../i18n';
import { getEntityCandidates, normalizeEntityName } from '../../../lib/google/schema';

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
  | { kind: 'rename'; entity: EntityRecord }
  | { kind: 'merge'; source: EntityRecord }
  | { kind: 'unlink_remove'; entity: EntityRecord }
  | { kind: 'merge_unlinked'; issue: UnlinkedReconciliationIssue };

export interface EntityDisplayRow {
  key: string;
  entity: EntityRecord | null;
  name: string;
  normalizedName: string;
  status: 'active' | 'archived';
  usageCount: number;
  isLegacyFallback: boolean;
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

export interface ReconciliationActionHandlers {
  resolveUnlinkedMerge: (
    issue: UnlinkedReconciliationIssue,
    targetEntityId: string,
  ) => Promise<boolean>;
  resolveUnlinkedCreate: (
    issue: UnlinkedReconciliationIssue,
    customName?: string,
  ) => Promise<EntityRecord | null>;
  dismissUnlinkedIssue: (issue: UnlinkedReconciliationIssue) => Promise<boolean>;
  resolveMismatchAdopt: (issue: MismatchReconciliationIssue) => Promise<EntityRecord | null>;
  resolveMismatchRevert: (issue: MismatchReconciliationIssue) => Promise<boolean>;
}

/** Dispatches a typed RC2 reconciliation resolution action cleanly to store handlers. */
export async function dispatchReconciliationAction(
  action:
    | { type: 'unlinked_merge'; issue: UnlinkedReconciliationIssue; targetEntityId: string }
    | { type: 'unlinked_create'; issue: UnlinkedReconciliationIssue; customName?: string }
    | { type: 'unlinked_dismiss'; issue: UnlinkedReconciliationIssue }
    | { type: 'mismatch_adopt'; issue: MismatchReconciliationIssue }
    | { type: 'mismatch_revert'; issue: MismatchReconciliationIssue },
  handlers: ReconciliationActionHandlers,
): Promise<boolean> {
  switch (action.type) {
    case 'unlinked_merge':
      return handlers.resolveUnlinkedMerge(action.issue, action.targetEntityId);
    case 'unlinked_create':
      return Boolean(await handlers.resolveUnlinkedCreate(action.issue, action.customName));
    case 'unlinked_dismiss':
      return handlers.dismissUnlinkedIssue(action.issue);
    case 'mismatch_adopt':
      return Boolean(await handlers.resolveMismatchAdopt(action.issue));
    case 'mismatch_revert':
      return handlers.resolveMismatchRevert(action.issue);
  }
}

export function partitionEntityCandidateRows(
  categoryCandidates: readonly EntityCandidate[],
  entityById: ReadonlyMap<string, EntityRecord>,
): { activeRows: EntityDisplayRow[]; archivedRows: EntityDisplayRow[] } {
  const activeRows: EntityDisplayRow[] = [];
  const archivedRows: EntityDisplayRow[] = [];
  for (const cand of categoryCandidates) {
    const entity = cand.entity_id ? entityById.get(cand.entity_id) ?? null : null;
    const row: EntityDisplayRow = {
      key: cand.entity_id || `legacy:${cand.normalized_name}`,
      entity,
      name: cand.name,
      normalizedName: cand.normalized_name,
      status: cand.status,
      usageCount: cand.usageCount,
      isLegacyFallback: Boolean(cand.isLegacyFallback),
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
  if (!modal || !snapshot) return [];
  if (modal.kind === 'merge') {
    const sameTypeCandidates = getEntityCandidates(snapshot, modal.source.entity_type);
    return getEligibleMergeTargets(modal.source, sameTypeCandidates);
  }
  if (modal.kind === 'merge_unlinked') {
    return getEntityCandidates(snapshot, modal.issue.entityType).filter(
      (c) => c.status === 'active' && Boolean(c.entity_id),
    );
  }
  return [];
}

export function findConflictingEntity(
  snapshot: DatabaseSnapshot | null,
  modal: EntityModalState | null,
  nameInput: string,
): EntityRecord | null {
  if (!snapshot || !modal || (modal.kind !== 'add' && modal.kind !== 'rename')) return null;
  const norm = normalizeEntityName(nameInput);
  if (!norm) return null;
  const targetType = modal.kind === 'add' ? modal.entityType : modal.entity.entity_type;
  const excludeId = modal.kind === 'rename' ? modal.entity.entity_id : '';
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
  isReadOnly: boolean;
  entitiesReady: boolean;
  eDict: ReturnType<typeof useI18n>['dict']['entities'];
}): EntitiesProtectionNotice | null {
  const { isHeaderValidationFailed, isMigrationFailed, isReadOnly, entitiesReady, eDict } = params;
  if (isHeaderValidationFailed) {
    return { tone: 'amber', text: eDict.migrationWarningHeader };
  }
  if (isMigrationFailed) {
    return { tone: 'amber', text: eDict.migrationWarningFailed };
  }
  if (isReadOnly && !entitiesReady) {
    return { tone: 'neutral', text: `${eDict.readOnlyNotice} ${eDict.legacyNotice}` };
  }
  if (isReadOnly) {
    return { tone: 'neutral', text: eDict.readOnlyNotice };
  }
  if (!entitiesReady) {
    return { tone: 'neutral', text: eDict.legacyNotice };
  }
  return null;
}
