import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  GitMerge,
  Lock,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type {
  EntityCandidate,
  EntityRecord,
  EntityType,
  MismatchReconciliationIssue,
  ReconciliationIssue,
  UnlinkedReconciliationIssue,
} from '../../types/domain';
import {
  countReconciliationIssuesByType,
  detectReconciliationIssues,
  getEntityCandidates,
  getEntityReferenceCounts,
  isEntitiesInitialized,
  normalizeEntityName,
} from '../../lib/google/schema';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { QuickActionButtonB54 } from '../ui/QuickActionButtonB54';
import { SectionHeaderA3 } from '../ui/SectionHeaderA3';
import { SheetModal } from '../ui/SheetModal';
import { EntityTypeIcon } from '../ui/MetadataCombobox';

export const ENTITY_CATEGORY_ORDER: readonly EntityType[] = [
  'merchant',
  'carrier',
  'payment_card',
];

export interface EntitiesManagerSessionState {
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

export interface EntitiesManagerPanelProps {
  /** Optional initial category override (defaults to persisted per-workspace session state) */
  initialCategory?: EntityType;
  /** Optional initial archived drawer expanded state for active category */
  initialArchivedExpanded?: boolean;
  /** Optional initial modal state (useful for deterministic SSR testing) */
  initialModal?: EntityModalState | null;
  /** Optional initial input text for Add/Rename modal (useful for deterministic SSR testing) */
  initialNameInput?: string;
  /** Optional initial mobile action-sheet entity ID (useful for deterministic SSR testing) */
  initialMobileActionEntityId?: string | null;
}

/**
 * Group 5 Settings Entities Manager (`EMD1` Desktop + `EMM1` 375px Mobile + `RC2` Pinned `NEEDS REVIEW`):
 * - Segmented category switcher (`Merchants | Carriers | Cards`) with amber dot indicator per category.
 * - `+ Add` `B5-4` blue action button + read-only & `schemaMigrationStatus` lock banners.
 * - Pinned `RC2` `NEEDS REVIEW` section using `SectionHeaderA3` at top of active category (hidden when count === 0).
 * - Decoupled `EMD1` desktop inline icon buttons (`hidden md:flex`) vs `EMM1` mobile `⋯` trigger + action sheet (`flex md:hidden`).
 * - Modals for Add / Rename / Merge / Unlink & Remove, plus collapsed `Archived (N)` section with `Restore`.
 */
export function EntitiesManagerPanel({
  initialCategory,
  initialArchivedExpanded,
  initialModal = null,
  initialNameInput,
  initialMobileActionEntityId = null,
}: EntitiesManagerPanelProps) {
  const { locale, dict, fmt } = useI18n();
  const {
    activeWorkspace,
    snapshot,
    busyMessage,
    createEntity,
    renameEntity,
    mergeEntities,
    archiveEntity,
    restoreEntity,
    unlinkAndRemoveEntity,
    resolveUnlinkedMerge,
    resolveUnlinkedCreate,
    resolveMismatchAdopt,
    resolveMismatchRevert,
    dismissUnlinkedIssue,
  } = useAppStore();

  const workspaceId = activeWorkspace?.id ?? '';
  const persisted = workspaceId ? getEntitiesManagerSessionState(workspaceId) : undefined;

  const [activeCategory, setActiveCategory] = useState<EntityType>(
    () => initialCategory ?? persisted?.activeCategory ?? 'merchant',
  );
  const [archivedExpanded, setArchivedExpanded] = useState<Partial<Record<EntityType, boolean>>>(
    () => {
      const base = persisted?.archivedExpanded ? { ...persisted.archivedExpanded } : {};
      if (initialArchivedExpanded !== undefined) {
        const cat = initialCategory ?? persisted?.activeCategory ?? 'merchant';
        base[cat] = initialArchivedExpanded;
      }
      return base;
    },
  );

  const [modal, setModal] = useState<EntityModalState | null>(initialModal);
  const [nameInput, setNameInput] = useState(() =>
    initialNameInput !== undefined
      ? initialNameInput
      : initialModal?.kind === 'rename'
        ? initialModal.entity.name
        : '',
  );
  const [selectedMergeTargetId, setSelectedMergeTargetId] = useState<string>('');
  const [mobileMenuEntityId, setMobileMenuEntityId] = useState<string | null>(
    initialMobileActionEntityId,
  );

  // Sync local state when workspace changes
  const [trackedWorkspaceId, setTrackedWorkspaceId] = useState(workspaceId);
  if (workspaceId !== trackedWorkspaceId) {
    setTrackedWorkspaceId(workspaceId);
    const nextPersisted = workspaceId ? getEntitiesManagerSessionState(workspaceId) : undefined;
    setActiveCategory(initialCategory ?? nextPersisted?.activeCategory ?? 'merchant');
    setArchivedExpanded(
      nextPersisted?.archivedExpanded ? { ...nextPersisted.archivedExpanded } : {},
    );
    setModal(null);
    setNameInput('');
    setSelectedMergeTargetId('');
    setMobileMenuEntityId(null);
  }

  const eDict = dict.entities;
  const rDict = dict.entities.reconcile;

  const entitiesReady = snapshot ? isEntitiesInitialized(snapshot) : false;
  const migrationStatus = snapshot?.schemaMigrationStatus?.status;
  const isReadOnly = !activeWorkspace?.canEdit;
  const isHeaderValidationFailed = migrationStatus === 'header_validation_failed';
  const isMigrationFailed = migrationStatus === 'migration_failed';
  const canManageEntities = Boolean(
    activeWorkspace?.canEdit &&
      entitiesReady &&
      !isHeaderValidationFailed &&
      !isMigrationFailed,
  );

  const entityById = useMemo(() => {
    const map = new Map<string, EntityRecord>();
    for (const ent of snapshot?.entities ?? []) {
      map.set(ent.entity_id, ent);
    }
    return map;
  }, [snapshot?.entities]);

  const refCounts = useMemo(
    () => (snapshot ? getEntityReferenceCounts(snapshot) : {}),
    [snapshot],
  );

  const reconciliationCounts = useMemo(
    () =>
      snapshot
        ? countReconciliationIssuesByType(snapshot)
        : { merchant: 0, carrier: 0, payment_card: 0 },
    [snapshot],
  );

  const categoryIssues = useMemo<ReconciliationIssue[]>(
    () => (snapshot ? detectReconciliationIssues(snapshot, activeCategory) : []),
    [snapshot, activeCategory],
  );

  const categoryCandidates = useMemo(
    () => (snapshot ? getEntityCandidates(snapshot, activeCategory) : []),
    [snapshot, activeCategory],
  );

  const { activeRows, archivedRows } = useMemo(() => {
    const active: EntityDisplayRow[] = [];
    const archived: EntityDisplayRow[] = [];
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
        archived.push(row);
      } else {
        active.push(row);
      }
    }
    return { activeRows: active, archivedRows: archived };
  }, [categoryCandidates, entityById]);

  const categoryTabLabels: Record<EntityType, string> = {
    merchant: eDict.tabMerchants,
    carrier: eDict.tabCarriers,
    payment_card: eDict.tabCards,
  };

  const categorySingularLabels: Record<EntityType, string> = {
    merchant: eDict.typeMerchant,
    carrier: eDict.typeCarrier,
    payment_card: eDict.typeCard,
  };

  // Keep merge target selection valid when opening merge modals
  const mergeTargets = useMemo<EntityCandidate[]>(() => {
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
  }, [modal, snapshot]);

  useEffect(() => {
    if (modal?.kind === 'merge' || modal?.kind === 'merge_unlinked') {
      setSelectedMergeTargetId((prev) =>
        mergeTargets.some((t) => t.entity_id === prev) ? prev : mergeTargets[0]?.entity_id ?? '',
      );
    }
  }, [modal, mergeTargets]);

  const modalConflictEntity = useMemo(() => {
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
  }, [modal, nameInput, snapshot]);

  const effectiveMergeTargetId =
    selectedMergeTargetId && mergeTargets.some((t) => t.entity_id === selectedMergeTargetId)
      ? selectedMergeTargetId
      : mergeTargets[0]?.entity_id ?? '';

  if (!activeWorkspace || !snapshot) return null;

  const isArchivedExpanded = Boolean(archivedExpanded[activeCategory]);
  const isBusy = Boolean(busyMessage);

  const handleSelectCategory = (cat: EntityType) => {
    setActiveCategory(cat);
    setMobileMenuEntityId(null);
    if (workspaceId) {
      setEntitiesManagerSessionState(workspaceId, { activeCategory: cat });
    }
  };

  const handleToggleArchived = () => {
    const nextMap = { ...archivedExpanded, [activeCategory]: !isArchivedExpanded };
    setArchivedExpanded(nextMap);
    if (workspaceId) {
      setEntitiesManagerSessionState(workspaceId, { archivedExpanded: nextMap });
    }
  };

  const openAddModal = () => {
    if (!canManageEntities) return;
    setNameInput('');
    setModal({ kind: 'add', entityType: activeCategory });
  };

  const openRenameModal = (entity: EntityRecord) => {
    if (!canManageEntities) return;
    setMobileMenuEntityId(null);
    setNameInput(entity.name);
    setModal({ kind: 'rename', entity });
  };

  const openMergeModal = (source: EntityRecord) => {
    if (!canManageEntities) return;
    setMobileMenuEntityId(null);
    const targets = getEligibleMergeTargets(source, categoryCandidates);
    setSelectedMergeTargetId(targets[0]?.entity_id ?? '');
    setModal({ kind: 'merge', source });
  };

  const openUnlinkRemoveModal = (entity: EntityRecord) => {
    if (!canManageEntities) return;
    setMobileMenuEntityId(null);
    setModal({ kind: 'unlink_remove', entity });
  };

  const openMergeUnlinkedModal = (issue: UnlinkedReconciliationIssue) => {
    if (!canManageEntities) return;
    const activeTargets = categoryCandidates.filter(
      (c) => c.status === 'active' && Boolean(c.entity_id),
    );
    setSelectedMergeTargetId(activeTargets[0]?.entity_id ?? '');
    setModal({ kind: 'merge_unlinked', issue });
  };

  const handleArchiveEntity = async (entity: EntityRecord) => {
    if (!canManageEntities) return;
    setMobileMenuEntityId(null);
    await archiveEntity(entity.entity_id);
  };

  const handleRestoreEntity = async (entity: EntityRecord) => {
    if (!canManageEntities) return;
    await restoreEntity(entity.entity_id);
  };

  const handleModalClose = () => {
    setModal(null);
    setNameInput('');
    setSelectedMergeTargetId('');
  };

  const handleSubmitAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageEntities || modal?.kind !== 'add') return;
    const trimmed = nameInput.trim();
    if (!trimmed || modalConflictEntity) return;
    const created = await createEntity({ entity_type: modal.entityType, name: trimmed });
    if (created) handleModalClose();
  };

  const handleSubmitRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageEntities || modal?.kind !== 'rename') return;
    const trimmed = nameInput.trim();
    if (!trimmed || modalConflictEntity) return;
    const updated = await renameEntity(modal.entity.entity_id, trimmed);
    if (updated) handleModalClose();
  };

  const handleConfirmMerge = async () => {
    if (!canManageEntities || modal?.kind !== 'merge' || !effectiveMergeTargetId) return;
    const ok = await mergeEntities(modal.source.entity_id, effectiveMergeTargetId);
    if (ok) handleModalClose();
  };

  const handleConfirmMergeUnlinked = async () => {
    if (!canManageEntities || modal?.kind !== 'merge_unlinked' || !effectiveMergeTargetId) return;
    const ok = await resolveUnlinkedMerge(modal.issue, effectiveMergeTargetId);
    if (ok) handleModalClose();
  };

  const handleConfirmUnlinkRemove = async () => {
    if (!canManageEntities || modal?.kind !== 'unlink_remove') return;
    const ok = await unlinkAndRemoveEntity(modal.entity.entity_id);
    if (ok) handleModalClose();
  };

  const mobileMenuEntity = mobileMenuEntityId ? entityById.get(mobileMenuEntityId) ?? null : null;
  const mobileMenuRefCount = mobileMenuEntity
    ? refCounts[mobileMenuEntity.entity_id]?.total ?? 0
    : 0;

  const reconcileHandlers: ReconciliationActionHandlers = {
    resolveUnlinkedMerge,
    resolveUnlinkedCreate,
    dismissUnlinkedIssue,
    resolveMismatchAdopt,
    resolveMismatchRevert,
  };

  const protectionNotice = isHeaderValidationFailed
    ? { tone: 'amber' as const, text: eDict.migrationWarningHeader }
    : isMigrationFailed
      ? { tone: 'amber' as const, text: eDict.migrationWarningFailed }
      : isReadOnly && !entitiesReady
        ? { tone: 'neutral' as const, text: `${eDict.readOnlyNotice} ${eDict.legacyNotice}` }
        : isReadOnly
          ? { tone: 'neutral' as const, text: eDict.readOnlyNotice }
          : !entitiesReady
            ? { tone: 'neutral' as const, text: eDict.legacyNotice }
            : null;

  return (
    <div data-testid="entities-manager-panel" className="space-y-4">
      {/* Header Row: Title + B5-4 Blue "+ Add" Button */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[20px] font-bold tracking-tight text-[#1C1C1E]">
          {eDict.sectionTitle}
        </h2>
        <QuickActionButtonB54
          label={eDict.addBtn}
          tone="blue"
          disabled={!canManageEntities || isBusy}
          ariaLabel={fmt(eDict.addTitle, { type: categorySingularLabels[activeCategory] })}
          onClick={openAddModal}
        />
      </div>

      {/* Read-only / Schema Migration Status Protection Banner */}
      {protectionNotice && (
        <div
          data-entities-protection-banner="true"
          data-protection-tone={protectionNotice.tone}
          className={`flex items-start gap-2.5 rounded-2xl px-3.5 py-3 text-[13px] ${
            protectionNotice.tone === 'amber'
              ? 'bg-[#FEF3C7] text-[#92400E]'
              : 'bg-[#F2F3F6] text-[#52525B]'
          }`}
        >
          {protectionNotice.tone === 'amber' ? (
            <AlertTriangle
              className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]"
              strokeWidth={2}
              aria-hidden="true"
            />
          ) : (
            <Lock
              className="mt-0.5 h-4 w-4 shrink-0 text-[#71717A]"
              strokeWidth={2}
              aria-hidden="true"
            />
          )}
          <div className="min-w-0">
            <p className="font-medium leading-snug">{protectionNotice.text}</p>
            {isHeaderValidationFailed && snapshot.schemaMigrationStatus?.mismatches?.length ? (
              <p className="mt-1 text-[12px] opacity-85">
                {snapshot.schemaMigrationStatus.mismatches
                  .map((m) => `${m.tab}: ${m.reason}`)
                  .join(' · ')}
              </p>
            ) : null}
          </div>
        </div>
      )}

      {/* Segmented Category Switcher: Merchants | Carriers | Cards */}
      <div
        role="tablist"
        aria-label={eDict.sectionTitle}
        data-entities-category-tabs="true"
        className="grid grid-cols-3 rounded-[12px] bg-[#E5E5EA]/75 p-1 text-[13px] font-medium"
      >
        {ENTITY_CATEGORY_ORDER.map((cat) => {
          const isSelected = activeCategory === cat;
          const issueCount = reconciliationCounts[cat] ?? 0;
          return (
            <button
              key={cat}
              type="button"
              role="tab"
              aria-selected={isSelected}
              data-entity-tab={cat}
              onClick={() => handleSelectCategory(cat)}
              className={`flex min-h-[40px] md:min-h-[34px] items-center justify-center gap-1.5 rounded-[9px] px-2 py-1.5 transition ${
                isSelected
                  ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
                  : 'text-[#6E6E73] hover:text-[#1C1C1E]'
              }`}
            >
              <EntityTypeIcon
                entityType={cat}
                className={`h-3.5 w-3.5 shrink-0 ${isSelected ? 'text-[#1C1C1E]' : 'text-[#8E8E93]'}`}
              />
              <span className="truncate">{categoryTabLabels[cat]}</span>
              {issueCount > 0 && (
                <>
                  <span
                    data-reconcile-dot={cat}
                    aria-hidden="true"
                    className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-[#D97706]"
                  />
                  <span className="sr-only">
                    {` (${issueCount} ${rDict.sectionTitle})`}
                  </span>
                </>
              )}
            </button>
          );
        })}
      </div>

      {/* RC2 Pinned NEEDS REVIEW Section (strictly hidden when count === 0) */}
      {categoryIssues.length > 0 && (
        <section data-testid="rc2-needs-review-section" className="space-y-2.5">
          <SectionHeaderA3
            title={rDict.sectionTitle}
            count={categoryIssues.length}
            tone="needs_review"
          />

          <div className="space-y-2.5">
            {categoryIssues.map((issue) => {
              if (issue.kind === 'unlinked') {
                const canDismiss = issue.refs.every((r) => !r.currentEntityId.trim());
                const suggested = issue.suggestedMatch;
                const hasManualMergeTargets = activeRows.some((r) => Boolean(r.entity));

                return (
                  <div
                    key={issue.issueKey}
                    data-reconcile-card="true"
                    data-reconcile-kind="unlinked"
                    data-reconcile-key={issue.issueKey}
                    className="rounded-2xl border border-[#D97706]/20 bg-[#FFFBEB]/85 p-3.5 shadow-sm"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[12px] font-semibold text-[#B45309]">
                            {rDict.unlinkedTitle}
                          </span>
                          <span className="rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[#92400E]">
                            {issue.count}
                          </span>
                        </div>
                        <p className="mt-1 text-[13px] leading-snug text-[#1C1C1E]">
                          {fmt(rDict.unlinkedDesc, {
                            count: issue.count,
                            text: issue.rawText,
                            type: categorySingularLabels[issue.entityType],
                          })}
                        </p>
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {suggested ? (
                        <QuickActionButtonB54
                          label={fmt(rDict.mergeIntoBtn, { name: suggested.name })}
                          tone="blue"
                          disabled={!canManageEntities || isBusy}
                          onClick={() =>
                            void dispatchReconciliationAction(
                              {
                                type: 'unlinked_merge',
                                issue,
                                targetEntityId: suggested.entity_id,
                              },
                              reconcileHandlers,
                            )
                          }
                        />
                      ) : hasManualMergeTargets ? (
                        <QuickActionButtonB54
                          label={rDict.selectMergeTarget}
                          tone="blue"
                          disabled={!canManageEntities || isBusy}
                          onClick={() => openMergeUnlinkedModal(issue)}
                        />
                      ) : null}

                      <QuickActionButtonB54
                        label={rDict.createNewBtn}
                        tone="green"
                        disabled={!canManageEntities || isBusy}
                        onClick={() =>
                          void dispatchReconciliationAction(
                            { type: 'unlinked_create', issue },
                            reconcileHandlers,
                          )
                        }
                      />

                      {canDismiss && (
                        <button
                          type="button"
                          data-reconcile-dismiss="true"
                          disabled={!canManageEntities || isBusy}
                          onClick={() =>
                            void dispatchReconciliationAction(
                              { type: 'unlinked_dismiss', issue },
                              reconcileHandlers,
                            )
                          }
                          className="inline-flex min-h-[40px] md:min-h-[30px] items-center justify-center rounded-[8px] border border-black/[0.08] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#52525B] transition hover:bg-[#F2F3F6] disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          {rDict.dismissBtn}
                        </button>
                      )}
                    </div>
                  </div>
                );
              }

              // Mismatch issue
              return (
                <div
                  key={issue.issueKey}
                  data-reconcile-card="true"
                  data-reconcile-kind="mismatch"
                  data-reconcile-key={issue.issueKey}
                  className="rounded-2xl border border-[#D97706]/20 bg-[#FFFBEB]/85 p-3.5 shadow-sm"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[12px] font-semibold text-[#B45309]">
                          {rDict.mismatchTitle}
                        </span>
                        <span className="rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[#92400E]">
                          {issue.count}
                        </span>
                      </div>
                      <p className="mt-1 text-[13px] leading-snug text-[#1C1C1E]">
                        {fmt(rDict.mismatchDesc, {
                          count: issue.count,
                          rawText: issue.rawText,
                          entityName: issue.entityName,
                        })}
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <QuickActionButtonB54
                      label={fmt(rDict.adoptNewTextBtn, { text: issue.rawText })}
                      tone="indigo"
                      disabled={!canManageEntities || isBusy}
                      onClick={() =>
                        void dispatchReconciliationAction(
                          { type: 'mismatch_adopt', issue },
                          reconcileHandlers,
                        )
                      }
                    />
                    <QuickActionButtonB54
                      label={fmt(rDict.revertToEntityBtn, { name: issue.entityName })}
                      tone="blue"
                      disabled={!canManageEntities || isBusy}
                      onClick={() =>
                        void dispatchReconciliationAction(
                          { type: 'mismatch_revert', issue },
                          reconcileHandlers,
                        )
                      }
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Active Entities List: Decoupled EMD1 Desktop vs EMM1 Mobile */}
      <section data-testid="active-entities-section">
        {activeRows.length === 0 ? (
          <div className="ios-card px-4 py-8 text-center text-[13px] text-[#8E8E93]">
            {fmt(eDict.emptyCategory, { category: categoryTabLabels[activeCategory] })}
          </div>
        ) : (
          <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
            {activeRows.map((row) => {
              const entity = row.entity;
              const rowActionable = canManageEntities && Boolean(entity) && !isBusy;
              const usageTitle = fmt(eDict.usageCountFull, { count: row.usageCount });

              return (
                <div key={row.key} data-entity-row={row.key}>
                  {/* EMD1 Desktop Row (hidden md:flex) */}
                  <div
                    data-emd1-desktop-row="true"
                    className="hidden md:flex items-center justify-between gap-3 px-4 py-3"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <EntityTypeIcon
                        entityType={activeCategory}
                        className="h-4 w-4 shrink-0 text-[#6E6E73]"
                      />
                      <span className="truncate text-[14px] font-medium text-[#1C1C1E]">
                        {row.name}
                      </span>
                      <span
                        title={usageTitle}
                        data-entity-usage-pill="true"
                        className="inline-flex h-[20px] shrink-0 items-center rounded-full bg-[#F2F3F6] px-2 text-[11px] font-semibold tabular-nums text-[#52525B]"
                      >
                        {row.usageCount}
                      </span>
                    </div>

                    {entity && (
                      <div
                        data-emd1-inline-actions="true"
                        className="flex shrink-0 items-center gap-1"
                      >
                        <button
                          type="button"
                          disabled={!rowActionable}
                          title={eDict.actionRename}
                          aria-label={`${eDict.actionRename} ${row.name}`}
                          data-emd1-action="rename"
                          onClick={() => openRenameModal(entity)}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#6E6E73] transition hover:bg-[#F2F3F6] hover:text-[#1C1C1E] disabled:cursor-not-allowed disabled:opacity-35"
                        >
                          <Pencil className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          disabled={!rowActionable}
                          title={eDict.actionMerge}
                          aria-label={`${eDict.actionMerge} ${row.name}`}
                          data-emd1-action="merge"
                          onClick={() => openMergeModal(entity)}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#6E6E73] transition hover:bg-[#F2F3F6] hover:text-[#1C1C1E] disabled:cursor-not-allowed disabled:opacity-35"
                        >
                          <GitMerge className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          disabled={!rowActionable}
                          title={eDict.actionArchive}
                          aria-label={`${eDict.actionArchive} ${row.name}`}
                          data-emd1-action="archive"
                          onClick={() => void handleArchiveEntity(entity)}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#6E6E73] transition hover:bg-[#F2F3F6] hover:text-[#1C1C1E] disabled:cursor-not-allowed disabled:opacity-35"
                        >
                          <Archive className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          disabled={!rowActionable}
                          title={eDict.actionUnlinkRemove}
                          aria-label={`${eDict.actionUnlinkRemove} ${row.name}`}
                          data-emd1-action="unlink_remove"
                          onClick={() => openUnlinkRemoveModal(entity)}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#6E6E73] transition hover:bg-[#FEE2E2] hover:text-[#DC2626] disabled:cursor-not-allowed disabled:opacity-35"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>

                  {/* EMM1 375px Mobile Row (flex md:hidden) */}
                  <div
                    data-emm1-mobile-row="true"
                    className="flex md:hidden items-center justify-between gap-2 px-3.5 py-2"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <EntityTypeIcon
                        entityType={activeCategory}
                        className="h-4 w-4 shrink-0 text-[#6E6E73]"
                      />
                      <span className="truncate text-[14px] font-medium text-[#1C1C1E]">
                        {row.name}
                      </span>
                      <span
                        title={usageTitle}
                        data-entity-usage-pill="true"
                        className="inline-flex h-[20px] shrink-0 items-center rounded-full bg-[#F2F3F6] px-2 text-[11px] font-semibold tabular-nums text-[#52525B]"
                      >
                        {row.usageCount}
                      </span>
                    </div>

                    {entity && (
                      <button
                        type="button"
                        disabled={!rowActionable}
                        aria-label={`${dict.app.moreActions}: ${row.name}`}
                        aria-haspopup="dialog"
                        data-emm1-more-trigger="true"
                        onClick={() => setMobileMenuEntityId(entity.entity_id)}
                        className="-mr-1.5 inline-flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl text-[#6E6E73] transition hover:bg-[#F2F3F6] hover:text-[#1C1C1E] disabled:cursor-not-allowed disabled:opacity-35"
                      >
                        <MoreHorizontal className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Collapsed Archived (N) Section at Bottom */}
      {archivedRows.length > 0 && (
        <section data-testid="archived-entities-section" className="space-y-2">
          <button
            type="button"
            data-archived-toggle="true"
            aria-expanded={isArchivedExpanded}
            onClick={handleToggleArchived}
            className="flex min-h-[40px] md:min-h-[32px] w-full items-center gap-2 rounded-xl px-1.5 py-1 text-left text-[12px] font-semibold text-[#6E6E73] transition hover:text-[#1C1C1E]"
          >
            {isArchivedExpanded ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0" strokeWidth={2.2} aria-hidden="true" />
            )}
            <Archive className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
            <span>{fmt(eDict.archivedHeader, { count: archivedRows.length })}</span>
            <span className="h-px flex-1 bg-black/[0.08]" aria-hidden="true" />
          </button>

          {isArchivedExpanded && (
            <div
              data-archived-entities-list="true"
              className="ios-card divide-y divide-black/[0.06] overflow-hidden"
            >
              {archivedRows.map((row) => {
                const entity = row.entity;
                const rowActionable = canManageEntities && Boolean(entity) && !isBusy;
                return (
                  <div
                    key={row.key}
                    data-archived-entity-row={row.key}
                    className="flex items-center justify-between gap-2 px-4 py-3"
                  >
                    <div className="flex min-w-0 items-center gap-2.5 opacity-75">
                      <EntityTypeIcon
                        entityType={activeCategory}
                        className="h-4 w-4 shrink-0 text-[#8E8E93]"
                      />
                      <span className="truncate text-[14px] font-medium text-[#52525B]">
                        {row.name}
                      </span>
                      <span className="inline-flex h-[20px] shrink-0 items-center rounded-full bg-[#F2F3F6] px-2 text-[11px] font-semibold tabular-nums text-[#71717A]">
                        {row.usageCount}
                      </span>
                    </div>

                    {entity && (
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          disabled={!rowActionable}
                          data-entity-restore-btn={entity.entity_id}
                          onClick={() => void handleRestoreEntity(entity)}
                          className="inline-flex min-h-[40px] md:min-h-[30px] items-center gap-1 rounded-[8px] border border-black/[0.08] bg-[#F2F3F6] px-2.5 py-1 text-[12px] font-semibold text-[#1C1C1E] transition hover:bg-[#E5E5EA] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <RotateCcw className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                          <span>{eDict.actionRestore}</span>
                        </button>
                        <button
                          type="button"
                          disabled={!rowActionable}
                          title={eDict.actionUnlinkRemove}
                          aria-label={`${eDict.actionUnlinkRemove} ${row.name}`}
                          onClick={() => openUnlinkRemoveModal(entity)}
                          className="inline-flex min-h-[40px] min-w-[40px] md:min-h-[30px] md:min-w-[30px] items-center justify-center rounded-[8px] text-[#8E8E93] transition hover:bg-[#FEE2E2] hover:text-[#DC2626] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* EMM1 Mobile Action Sheet */}
      <SheetModal
        open={Boolean(mobileMenuEntity)}
        onClose={() => setMobileMenuEntityId(null)}
        title={mobileMenuEntity?.name ?? ''}
        subtitle={
          mobileMenuEntity
            ? `${categorySingularLabels[mobileMenuEntity.entity_type]} · ${fmt(
                eDict.usageCountFull,
                { count: mobileMenuRefCount },
              )}`
            : undefined
        }
      >
        {mobileMenuEntity && (
          <div
            data-emm1-action-sheet="true"
            className="ios-card divide-y divide-black/[0.06] overflow-hidden"
          >
            <button
              type="button"
              disabled={!canManageEntities || isBusy}
              data-emm1-sheet-action="rename"
              onClick={() => openRenameModal(mobileMenuEntity)}
              className="flex min-h-[48px] w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-medium text-[#1C1C1E] hover:bg-black/[0.02] disabled:opacity-40"
            >
              <Pencil className="h-4 w-4 text-[#6E6E73]" strokeWidth={2} aria-hidden="true" />
              <span>{eDict.actionRename}</span>
            </button>
            <button
              type="button"
              disabled={!canManageEntities || isBusy}
              data-emm1-sheet-action="merge"
              onClick={() => openMergeModal(mobileMenuEntity)}
              className="flex min-h-[48px] w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-medium text-[#1C1C1E] hover:bg-black/[0.02] disabled:opacity-40"
            >
              <GitMerge className="h-4 w-4 text-[#6E6E73]" strokeWidth={2} aria-hidden="true" />
              <span>{eDict.actionMerge}</span>
            </button>
            <button
              type="button"
              disabled={!canManageEntities || isBusy}
              data-emm1-sheet-action="archive"
              onClick={() => void handleArchiveEntity(mobileMenuEntity)}
              className="flex min-h-[48px] w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-medium text-[#1C1C1E] hover:bg-black/[0.02] disabled:opacity-40"
            >
              <Archive className="h-4 w-4 text-[#6E6E73]" strokeWidth={2} aria-hidden="true" />
              <span>{eDict.actionArchive}</span>
            </button>
            <button
              type="button"
              disabled={!canManageEntities || isBusy}
              data-emm1-sheet-action="unlink_remove"
              onClick={() => openUnlinkRemoveModal(mobileMenuEntity)}
              className="flex min-h-[48px] w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-medium text-[#DC2626] hover:bg-[#FEE2E2]/40 disabled:opacity-40"
            >
              <Trash2 className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
              <span>{eDict.actionUnlinkRemove}</span>
            </button>
          </div>
        )}
      </SheetModal>

      {/* Modal 1: Add Entity */}
      <SheetModal
        open={modal?.kind === 'add'}
        onClose={handleModalClose}
        title={
          modal?.kind === 'add'
            ? fmt(eDict.addTitle, { type: categorySingularLabels[modal.entityType] })
            : ''
        }
        footer={
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={handleModalClose}
              className="rounded-xl px-4 py-2.5 text-[14px] font-medium text-[#6E6E73]"
            >
              {dict.app.cancel}
            </button>
            <button
              type="submit"
              form="entity-add-form"
              disabled={!nameInput.trim() || Boolean(modalConflictEntity) || isBusy}
              className="rounded-xl bg-[#007AFF] px-5 py-2.5 text-[14px] font-semibold text-white shadow-sm disabled:opacity-40"
            >
              {dict.app.save}
            </button>
          </div>
        }
      >
        {modal?.kind === 'add' && (
          <form
            id="entity-add-form"
            data-entity-modal="add"
            onSubmit={handleSubmitAdd}
            className="space-y-3"
          >
            <div className="ios-card p-3.5">
              <label className="block text-[12px] font-medium text-[#8E8E93]">
                {categorySingularLabels[modal.entityType]}
              </label>
              <input
                type="text"
                autoFocus
                required
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder={fmt(eDict.addPlaceholder, {
                  type: categorySingularLabels[modal.entityType],
                })}
                className="mt-1.5 w-full bg-transparent text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:outline-none"
              />
            </div>

            {modalConflictEntity && (
              <div
                data-entity-conflict-banner="true"
                className="flex items-center gap-2 rounded-xl bg-[#FEF3C7] px-3 py-2 text-[12px] text-[#92400E]"
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#D97706]" aria-hidden="true" />
                <span>
                  {modalConflictEntity.status === 'archived'
                    ? fmt(eDict.combobox.archivedMatchNote, { name: modalConflictEntity.name })
                    : locale === 'zh-CN'
                      ? `「${modalConflictEntity.name}」已存在。`
                      : `"${modalConflictEntity.name}" already exists.`}
                </span>
              </div>
            )}
          </form>
        )}
      </SheetModal>

      {/* Modal 2: Rename Entity */}
      <SheetModal
        open={modal?.kind === 'rename'}
        onClose={handleModalClose}
        title={
          modal?.kind === 'rename'
            ? fmt(eDict.renameTitle, { type: categorySingularLabels[modal.entity.entity_type] })
            : ''
        }
        subtitle={modal?.kind === 'rename' ? modal.entity.name : undefined}
        footer={
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={handleModalClose}
              className="rounded-xl px-4 py-2.5 text-[14px] font-medium text-[#6E6E73]"
            >
              {dict.app.cancel}
            </button>
            <button
              type="submit"
              form="entity-rename-form"
              disabled={!nameInput.trim() || Boolean(modalConflictEntity) || isBusy}
              className="rounded-xl bg-[#007AFF] px-5 py-2.5 text-[14px] font-semibold text-white shadow-sm disabled:opacity-40"
            >
              {dict.app.saveChanges}
            </button>
          </div>
        }
      >
        {modal?.kind === 'rename' && (
          <form
            id="entity-rename-form"
            data-entity-modal="rename"
            onSubmit={handleSubmitRename}
            className="space-y-3"
          >
            <p className="px-1 text-[13px] text-[#6E6E73]">
              {fmt(eDict.renameDesc, {
                count: refCounts[modal.entity.entity_id]?.total ?? 0,
              })}
            </p>
            <div className="ios-card p-3.5">
              <input
                type="text"
                autoFocus
                required
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder={eDict.renamePlaceholder}
                className="w-full bg-transparent text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:outline-none"
              />
            </div>

            {modalConflictEntity && (
              <div
                data-entity-conflict-banner="true"
                className="flex items-center gap-2 rounded-xl bg-[#FEF3C7] px-3 py-2 text-[12px] text-[#92400E]"
              >
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#D97706]" aria-hidden="true" />
                <span>
                  {modalConflictEntity.status === 'archived'
                    ? fmt(eDict.combobox.archivedMatchNote, { name: modalConflictEntity.name })
                    : locale === 'zh-CN'
                      ? `「${modalConflictEntity.name}」已存在。`
                      : `"${modalConflictEntity.name}" already exists.`}
                </span>
              </div>
            )}
          </form>
        )}
      </SheetModal>

      {/* Modal 3: Merge Entity (or Merge Unlinked Issue) */}
      <SheetModal
        open={modal?.kind === 'merge' || modal?.kind === 'merge_unlinked'}
        onClose={handleModalClose}
        title={
          modal?.kind === 'merge'
            ? fmt(eDict.mergeTitle, { name: modal.source.name })
            : modal?.kind === 'merge_unlinked'
              ? fmt(eDict.mergeTitle, { name: modal.issue.rawText })
              : ''
        }
        footer={
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={handleModalClose}
              className="rounded-xl px-4 py-2.5 text-[14px] font-medium text-[#6E6E73]"
            >
              {dict.app.cancel}
            </button>
            <button
              type="button"
              data-entity-merge-confirm="true"
              disabled={!effectiveMergeTargetId || mergeTargets.length === 0 || isBusy}
              onClick={() =>
                void (modal?.kind === 'merge'
                  ? handleConfirmMerge()
                  : handleConfirmMergeUnlinked())
              }
              className="rounded-xl bg-[#007AFF] px-5 py-2.5 text-[14px] font-semibold text-white shadow-sm disabled:opacity-40"
            >
              {modal?.kind === 'merge' ? eDict.mergeConfirmBtn : rDict.selectMergeTarget}
            </button>
          </div>
        }
      >
        {(modal?.kind === 'merge' || modal?.kind === 'merge_unlinked') && (
          <div data-entity-modal={modal.kind} className="space-y-3">
            <p className="px-1 text-[13px] leading-relaxed text-[#6E6E73]">
              {modal.kind === 'merge'
                ? fmt(eDict.mergeDesc, {
                    count: refCounts[modal.source.entity_id]?.total ?? 0,
                    name: modal.source.name,
                  })
                : fmt(rDict.unlinkedDesc, {
                    count: modal.issue.count,
                    text: modal.issue.rawText,
                    type: categorySingularLabels[modal.issue.entityType],
                  })}
            </p>

            <div>
              <div className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
                {fmt(eDict.mergeTargetLabel, {
                  type: categorySingularLabels[
                    modal.kind === 'merge' ? modal.source.entity_type : modal.issue.entityType
                  ],
                })}
              </div>

              {mergeTargets.length === 0 ? (
                <div className="ios-card px-4 py-6 text-center text-[13px] text-[#8E8E93]">
                  {fmt(eDict.mergeNoTargets, {
                    category:
                      categoryTabLabels[
                        modal.kind === 'merge' ? modal.source.entity_type : modal.issue.entityType
                      ],
                  })}
                </div>
              ) : (
                <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
                  {mergeTargets.map((target) => {
                    const selected = effectiveMergeTargetId === target.entity_id;
                    return (
                      <button
                        key={target.entity_id}
                        type="button"
                        data-merge-target-option={target.entity_id}
                        aria-pressed={selected}
                        onClick={() => setSelectedMergeTargetId(target.entity_id)}
                        className={`flex min-h-[44px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition ${
                          selected ? 'bg-[#007AFF]/[0.08]' : 'hover:bg-black/[0.02]'
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <EntityTypeIcon
                            entityType={target.entity_type}
                            className={`h-4 w-4 shrink-0 ${selected ? 'text-[#007AFF]' : 'text-[#8E8E93]'}`}
                          />
                          <span className="truncate text-[14px] font-medium text-[#1C1C1E]">
                            {target.name}
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-2">
                          <span className="rounded-full bg-[#F2F3F6] px-2 py-0.5 text-[11px] font-semibold tabular-nums text-[#52525B]">
                            {target.usageCount}
                          </span>
                          {selected && (
                            <Check className="h-4 w-4 text-[#007AFF]" strokeWidth={2.4} aria-hidden="true" />
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}
      </SheetModal>

      {/* Modal 4: Unlink & Remove Confirmation */}
      <SheetModal
        open={modal?.kind === 'unlink_remove'}
        onClose={handleModalClose}
        title={
          modal?.kind === 'unlink_remove'
            ? fmt(eDict.unlinkRemoveTitle, { name: modal.entity.name })
            : ''
        }
        footer={
          <div className="flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={handleModalClose}
              className="rounded-xl px-4 py-2.5 text-[14px] font-medium text-[#6E6E73]"
            >
              {dict.app.cancel}
            </button>
            <button
              type="button"
              data-entity-unlink-confirm="true"
              disabled={isBusy}
              onClick={() => void handleConfirmUnlinkRemove()}
              className="rounded-xl bg-[#DC2626] px-5 py-2.5 text-[14px] font-semibold text-white shadow-sm hover:bg-[#B91C1C] disabled:opacity-40"
            >
              {eDict.unlinkRemoveConfirmBtn}
            </button>
          </div>
        }
      >
        {modal?.kind === 'unlink_remove' && (
          <div data-entity-modal="unlink_remove" className="space-y-3">
            <div className="rounded-2xl border border-black/[0.06] bg-white p-4 text-[13px] leading-relaxed text-[#3A3A3C]">
              {fmt(eDict.unlinkRemoveDesc, {
                name: modal.entity.name,
                count: refCounts[modal.entity.entity_id]?.total ?? 0,
              })}
            </div>
          </div>
        )}
      </SheetModal>
    </div>
  );
}
