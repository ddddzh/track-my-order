import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  EntityCandidate,
  EntityRecord,
  EntityReferenceBreakdown,
  EntityType,
} from '../../../types/domain';
import {
  getEntityCandidates,
  getEntityReferenceCounts,
} from '../../../lib/google/schema';
import {
  getEntitiesManagerSessionState,
  setEntitiesManagerSessionState,
  type MerchantPolicyFilter,
} from '../../../lib/viewSessionState';
import { deriveWorkspaceAccessSummary } from '../../../lib/workspaceAccessState';
import { useI18n } from '../../../i18n';
import { useAppStore } from '../../../store/useAppStore';
import {
  buildEntityMutationFromDraft,
  createInitialEntityFormDraft,
  filterEntityDisplayRows,
  findConflictingEntity,
  getEligibleMergeTargets,
  isEntityFormDraftValid,
  partitionEntityCandidateRows,
  resolveEntitiesProtectionNotice,
  resolveModalFormEntityType,
  resolveModalMergeTargets,
  type EntityFormDraft,
  type EntityModalState,
} from './entitiesManagerHelpers';

export interface EntitiesManagerPanelProps {
  /** Locks the panel to a dedicated directory sub-page (hides 3-tab switcher) */
  fixedCategory?: EntityType;
  /** Optional initial category override (defaults to persisted per-workspace session state) */
  initialCategory?: EntityType;
  /** Optional initial archived drawer expanded state for active category */
  initialArchivedExpanded?: boolean;
  /** Optional initial search query */
  initialSearchQuery?: string;
  /** Optional initial merchant return-policy filter */
  initialMerchantPolicyFilter?: MerchantPolicyFilter;
  /** Optional initial modal state (useful for deterministic SSR testing) */
  initialModal?: EntityModalState | null;
  /** Optional initial input text for Add/Edit modal (useful for deterministic SSR testing) */
  initialNameInput?: string;
  /** Optional initial mobile action-sheet entity ID (useful for deterministic SSR testing) */
  initialMobileActionEntityId?: string | null;
}

function useEntitiesPanelLocalState(workspaceId: string, props: EntitiesManagerPanelProps) {
  const persisted = workspaceId ? getEntitiesManagerSessionState(workspaceId) : undefined;
  const resolvedInitialCategory =
    props.fixedCategory ?? props.initialCategory ?? persisted?.activeCategory ?? 'merchant';

  const [activeCategoryState, setActiveCategory] = useState<EntityType>(
    () => resolvedInitialCategory,
  );
  const activeCategory: EntityType = props.fixedCategory ?? activeCategoryState;

  const [archivedExpanded, setArchivedExpanded] = useState<Partial<Record<EntityType, boolean>>>(
    () => {
      const base = persisted?.archivedExpanded ? { ...persisted.archivedExpanded } : {};
      if (props.initialArchivedExpanded !== undefined) {
        base[resolvedInitialCategory] = props.initialArchivedExpanded;
      }
      return base;
    },
  );
  const [searchQuery, setSearchQuery] = useState<string>(() => props.initialSearchQuery ?? '');
  const [merchantPolicyFilter, setMerchantPolicyFilterState] = useState<MerchantPolicyFilter>(
    () => props.initialMerchantPolicyFilter ?? persisted?.merchantPolicyFilter ?? 'all',
  );

  const [modal, setModalState] = useState<EntityModalState | null>(props.initialModal ?? null);
  const modalEpochRef = useRef(0);
  const setModal = (next: EntityModalState | null) => {
    modalEpochRef.current += 1;
    setModalState(next);
  };
  const [draft, setDraft] = useState<EntityFormDraft>(() =>
    createInitialEntityFormDraft(props.initialModal ?? null, props.initialNameInput),
  );
  const [selectedMergeTargetId, setSelectedMergeTargetId] = useState<string>('');
  const [mobileMenuEntityId, setMobileMenuEntityId] = useState<string | null>(
    props.initialMobileActionEntityId ?? null,
  );

  const [trackedWorkspaceId, setTrackedWorkspaceId] = useState(workspaceId);
  if (workspaceId !== trackedWorkspaceId) {
    setTrackedWorkspaceId(workspaceId);
    const nextPersisted = workspaceId ? getEntitiesManagerSessionState(workspaceId) : undefined;
    setActiveCategory(
      props.fixedCategory ?? props.initialCategory ?? nextPersisted?.activeCategory ?? 'merchant',
    );
    setArchivedExpanded(
      nextPersisted?.archivedExpanded ? { ...nextPersisted.archivedExpanded } : {},
    );
    setSearchQuery('');
    setMerchantPolicyFilterState(
      props.initialMerchantPolicyFilter ?? nextPersisted?.merchantPolicyFilter ?? 'all',
    );
    modalEpochRef.current += 1;
    setModalState(null);
    setDraft(createInitialEntityFormDraft(null));
    setSelectedMergeTargetId('');
    setMobileMenuEntityId(null);
  }

  const updateDraft = (patch: Partial<EntityFormDraft>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
  };

  const setMerchantPolicyFilter = (next: MerchantPolicyFilter) => {
    setMerchantPolicyFilterState(next);
    if (workspaceId) {
      setEntitiesManagerSessionState(workspaceId, { merchantPolicyFilter: next });
    }
  };

  const closeModal = () => {
    modalEpochRef.current += 1;
    setModalState(null);
    setDraft(createInitialEntityFormDraft(null));
    setSelectedMergeTargetId('');
  };

  return {
    activeCategory,
    setActiveCategory,
    archivedExpanded,
    setArchivedExpanded,
    searchQuery,
    setSearchQuery,
    merchantPolicyFilter,
    setMerchantPolicyFilter,
    modal,
    setModal,
    modalEpochRef,
    draft,
    setDraft,
    updateDraft,
    selectedMergeTargetId,
    setSelectedMergeTargetId,
    mobileMenuEntityId,
    setMobileMenuEntityId,
    closeModal,
  };
}

function buildEntityModalActionHandlers(params: {
  canManageEntities: boolean;
  workspaceId: string;
  fixedCategory?: EntityType;
  activeCategory: EntityType;
  isArchivedExpanded: boolean;
  modal: EntityModalState | null;
  draft: EntityFormDraft;
  modalConflictEntity: EntityRecord | null;
  effectiveMergeTargetId: string;
  refCounts: Record<string, EntityReferenceBreakdown>;
  categoryCandidates: readonly EntityCandidate[];
  state: ReturnType<typeof useEntitiesPanelLocalState>;
  store: ReturnType<typeof useAppStore.getState>;
}) {
  const {
    canManageEntities,
    workspaceId,
    fixedCategory,
    activeCategory,
    isArchivedExpanded,
    modal,
    draft,
    modalConflictEntity,
    effectiveMergeTargetId,
    refCounts,
    categoryCandidates,
    state,
    store,
  } = params;

  return {
    openAddModal: () => {
      if (!canManageEntities) return;
      const nextModal: EntityModalState = { kind: 'add', entityType: activeCategory };
      state.setDraft(createInitialEntityFormDraft(nextModal));
      state.setModal(nextModal);
    },
    openEditModal: (entity: EntityRecord) => {
      if (!canManageEntities) return;
      state.setMobileMenuEntityId(null);
      const nextModal: EntityModalState = { kind: 'edit', entity };
      state.setDraft(createInitialEntityFormDraft(nextModal));
      state.setModal(nextModal);
    },
    openMergeModal: (source: EntityRecord) => {
      if (!canManageEntities) return;
      state.setMobileMenuEntityId(null);
      const targets = getEligibleMergeTargets(source, categoryCandidates);
      if (targets.length === 0) return;
      state.setSelectedMergeTargetId(targets[0]?.entity_id ?? '');
      state.setModal({ kind: 'merge', source });
    },
    openDeleteModal: (entity: EntityRecord) => {
      if (!canManageEntities) return;
      const count = refCounts[entity.entity_id]?.total ?? 0;
      if (count > 0) return;
      state.setMobileMenuEntityId(null);
      state.setModal({ kind: 'delete', entity });
    },
    handleSelectCategory: (cat: EntityType) => {
      if (fixedCategory) return;
      state.setActiveCategory(cat);
      state.setSearchQuery('');
      state.setMobileMenuEntityId(null);
      if (workspaceId) setEntitiesManagerSessionState(workspaceId, { activeCategory: cat });
    },
    handleToggleArchived: () => {
      const nextMap = { ...state.archivedExpanded, [activeCategory]: !isArchivedExpanded };
      state.setArchivedExpanded(nextMap);
      if (workspaceId) setEntitiesManagerSessionState(workspaceId, { archivedExpanded: nextMap });
    },
    handleSubmitForm: (e: React.FormEvent) => {
      e.preventDefault();
      const targetType = resolveModalFormEntityType(modal);
      if (
        !canManageEntities ||
        !modal ||
        !targetType ||
        !isEntityFormDraftValid(targetType, draft) ||
        modalConflictEntity
      ) {
        return;
      }
      const payload = buildEntityMutationFromDraft(targetType, draft);
      const startModalEpoch = state.modalEpochRef.current;
      const closeIfCurrent = (ok: unknown) => {
        if (ok && state.modalEpochRef.current === startModalEpoch) {
          state.closeModal();
        }
      };
      if (modal.kind === 'add') {
        void store.createEntity(payload).then(closeIfCurrent);
      } else if (modal.kind === 'edit') {
        void store.updateEntity(modal.entity.entity_id, payload).then(closeIfCurrent);
      }
    },
    handleConfirmMerge: () => {
      if (!canManageEntities || modal?.kind !== 'merge' || !effectiveMergeTargetId) return;
      const startModalEpoch = state.modalEpochRef.current;
      void store.mergeEntities(modal.source.entity_id, effectiveMergeTargetId).then((ok) => {
        if (ok && state.modalEpochRef.current === startModalEpoch) {
          state.closeModal();
        }
      });
    },
    handleConfirmDelete: () => {
      if (!canManageEntities || modal?.kind !== 'delete') return;
      const startModalEpoch = state.modalEpochRef.current;
      void store.deleteEntity(modal.entity.entity_id).then((ok) => {
        if (ok && state.modalEpochRef.current === startModalEpoch) {
          state.closeModal();
        }
      });
    },
    handleArchiveEntity: (entity: EntityRecord) => {
      if (!canManageEntities) return;
      state.setMobileMenuEntityId(null);
      void store.archiveEntity(entity.entity_id);
    },
  };
}

export function useEntitiesManagerController(props: EntitiesManagerPanelProps) {
  const { dict, fmt } = useI18n();
  const store = useAppStore();
  const { activeWorkspace, snapshot, busyMessage } = store;

  const workspaceId = activeWorkspace?.id ?? '';
  const state = useEntitiesPanelLocalState(workspaceId, props);
  const {
    activeCategory,
    searchQuery,
    merchantPolicyFilter,
    modal,
    draft,
    selectedMergeTargetId,
    mobileMenuEntityId,
    setSelectedMergeTargetId,
  } = state;

  const eDict = dict.entities;
  const access = deriveWorkspaceAccessSummary(activeWorkspace, snapshot?.schemaMigrationStatus);
  const canManageEntities = access.isEffectiveWritable;

  const entityById = useMemo(
    () => new Map((snapshot?.entities ?? []).map((ent) => [ent.entity_id, ent])),
    [snapshot?.entities],
  );
  const refCounts = useMemo(() => (snapshot ? getEntityReferenceCounts(snapshot) : {}), [snapshot]);
  const categoryCandidates = useMemo(
    () => (snapshot ? getEntityCandidates(snapshot, activeCategory, refCounts) : []),
    [snapshot, activeCategory, refCounts],
  );
  const { activeRows: allActiveRows, archivedRows } = useMemo(
    () =>
      partitionEntityCandidateRows(
        categoryCandidates,
        entityById,
        refCounts,
        eDict.unnamedCardFallback,
      ),
    [categoryCandidates, entityById, refCounts, eDict.unnamedCardFallback],
  );
  const filteredActiveRows = useMemo(
    () => filterEntityDisplayRows(allActiveRows, activeCategory, searchQuery, merchantPolicyFilter),
    [allActiveRows, activeCategory, searchQuery, merchantPolicyFilter],
  );
  const mergeTargets = useMemo<EntityCandidate[]>(
    () => resolveModalMergeTargets(modal, snapshot, refCounts),
    [modal, snapshot, refCounts],
  );

  useEffect(() => {
    if (modal?.kind === 'merge') {
      setSelectedMergeTargetId((prev) =>
        mergeTargets.some((t) => t.entity_id === prev) ? prev : mergeTargets[0]?.entity_id ?? '',
      );
    }
  }, [modal, mergeTargets, setSelectedMergeTargetId]);

  const modalConflictEntity = useMemo(
    () => findConflictingEntity(snapshot, modal, draft),
    [modal, draft, snapshot],
  );

  if (!activeWorkspace || !snapshot) return null;

  const effectiveMergeTargetId =
    selectedMergeTargetId && mergeTargets.some((t) => t.entity_id === selectedMergeTargetId)
      ? selectedMergeTargetId
      : mergeTargets[0]?.entity_id ?? '';
  const isArchivedExpanded = Boolean(state.archivedExpanded[activeCategory]);
  const mobileMenuEntity = mobileMenuEntityId ? entityById.get(mobileMenuEntityId) ?? null : null;
  const totalActiveCount = allActiveRows.length;
  const hasActiveFilter =
    Boolean(searchQuery.trim()) ||
    (activeCategory === 'merchant' && merchantPolicyFilter !== 'all');
  const canMergeMobileEntity = mobileMenuEntity
    ? mobileMenuEntity.status === 'archived'
      ? totalActiveCount >= 1
      : totalActiveCount >= 2
    : false;

  return {
    dict,
    fmt,
    eDict,
    store,
    snapshot,
    workspaceId,
    fixedCategory: props.fixedCategory,
    state,
    canManageEntities,
    isHeaderValidationFailed: access.isHeaderValidationFailed,
    protectionNotice: resolveEntitiesProtectionNotice({
      isHeaderValidationFailed: access.isHeaderValidationFailed,
      isMigrationFailed: access.isMigrationFailed,
      isReadOnlyLegacy: access.isReadOnlyLegacy,
      isReadOnly: !activeWorkspace.canEdit,
      eDict,
    }),
    refCounts,
    categoryCandidates,
    totalActiveCount,
    hasActiveFilter,
    activeRows: filteredActiveRows,
    archivedRows,
    mergeTargets,
    modalConflictEntity,
    effectiveMergeTargetId,
    isArchivedExpanded,
    isBusy: Boolean(busyMessage),
    mobileMenuEntity,
    mobileMenuRefCount: mobileMenuEntity ? refCounts[mobileMenuEntity.entity_id]?.total ?? 0 : 0,
    canMergeMobileEntity,
    categoryTabLabels: {
      merchant: eDict.tabMerchants,
      carrier: eDict.tabCarriers,
      payment_card: eDict.tabCards,
    } satisfies Record<EntityType, string>,
    categorySingularLabels: {
      merchant: eDict.typeMerchant,
      carrier: eDict.typeCarrier,
      payment_card: eDict.typeCard,
    } satisfies Record<EntityType, string>,
    ...buildEntityModalActionHandlers({
      canManageEntities,
      workspaceId,
      fixedCategory: props.fixedCategory,
      activeCategory,
      isArchivedExpanded,
      modal,
      draft,
      modalConflictEntity,
      effectiveMergeTargetId,
      refCounts,
      categoryCandidates,
      state,
      store,
    }),
  };
}
