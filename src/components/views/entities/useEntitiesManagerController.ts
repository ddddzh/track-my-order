import { useEffect, useMemo, useState } from 'react';
import type {
  EntityCandidate,
  EntityRecord,
  EntityType,
  ReconciliationIssue,
  UnlinkedReconciliationIssue,
} from '../../../types/domain';
import {
  countReconciliationIssuesByType,
  detectReconciliationIssues,
  getEntityCandidates,
  getEntityReferenceCounts,
  isEntitiesInitialized,
} from '../../../lib/google/schema';
import { useI18n } from '../../../i18n';
import { useAppStore } from '../../../store/useAppStore';
import {
  findConflictingEntity,
  getEligibleMergeTargets,
  getEntitiesManagerSessionState,
  partitionEntityCandidateRows,
  resolveEntitiesProtectionNotice,
  resolveModalMergeTargets,
  setEntitiesManagerSessionState,
  type EntityModalState,
} from './entitiesManagerHelpers';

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

function useEntitiesPanelLocalState(workspaceId: string, props: EntitiesManagerPanelProps) {
  const persisted = workspaceId ? getEntitiesManagerSessionState(workspaceId) : undefined;
  const [activeCategory, setActiveCategory] = useState<EntityType>(
    () => props.initialCategory ?? persisted?.activeCategory ?? 'merchant',
  );
  const [archivedExpanded, setArchivedExpanded] = useState<Partial<Record<EntityType, boolean>>>(
    () => {
      const base = persisted?.archivedExpanded ? { ...persisted.archivedExpanded } : {};
      if (props.initialArchivedExpanded !== undefined) {
        const cat = props.initialCategory ?? persisted?.activeCategory ?? 'merchant';
        base[cat] = props.initialArchivedExpanded;
      }
      return base;
    },
  );

  const [modal, setModal] = useState<EntityModalState | null>(props.initialModal ?? null);
  const [nameInput, setNameInput] = useState(() =>
    props.initialNameInput !== undefined
      ? props.initialNameInput
      : props.initialModal?.kind === 'rename'
        ? props.initialModal.entity.name
        : '',
  );
  const [selectedMergeTargetId, setSelectedMergeTargetId] = useState<string>('');
  const [mobileMenuEntityId, setMobileMenuEntityId] = useState<string | null>(
    props.initialMobileActionEntityId ?? null,
  );

  const [trackedWorkspaceId, setTrackedWorkspaceId] = useState(workspaceId);
  if (workspaceId !== trackedWorkspaceId) {
    setTrackedWorkspaceId(workspaceId);
    const nextPersisted = workspaceId ? getEntitiesManagerSessionState(workspaceId) : undefined;
    setActiveCategory(props.initialCategory ?? nextPersisted?.activeCategory ?? 'merchant');
    setArchivedExpanded(
      nextPersisted?.archivedExpanded ? { ...nextPersisted.archivedExpanded } : {},
    );
    setModal(null);
    setNameInput('');
    setSelectedMergeTargetId('');
    setMobileMenuEntityId(null);
  }

  const closeModal = () => {
    setModal(null);
    setNameInput('');
    setSelectedMergeTargetId('');
  };

  return {
    activeCategory,
    setActiveCategory,
    archivedExpanded,
    setArchivedExpanded,
    modal,
    setModal,
    nameInput,
    setNameInput,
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
  activeCategory: EntityType;
  isArchivedExpanded: boolean;
  modal: EntityModalState | null;
  nameInput: string;
  modalConflictEntity: EntityRecord | null;
  effectiveMergeTargetId: string;
  categoryCandidates: readonly EntityCandidate[];
  state: ReturnType<typeof useEntitiesPanelLocalState>;
  store: ReturnType<typeof useAppStore.getState>;
}) {
  const {
    canManageEntities,
    workspaceId,
    activeCategory,
    isArchivedExpanded,
    modal,
    nameInput,
    modalConflictEntity,
    effectiveMergeTargetId,
    categoryCandidates,
    state,
    store,
  } = params;

  return {
    openRenameModal: (entity: EntityRecord) => {
      if (!canManageEntities) return;
      state.setMobileMenuEntityId(null);
      state.setNameInput(entity.name);
      state.setModal({ kind: 'rename', entity });
    },
    openMergeModal: (source: EntityRecord) => {
      if (!canManageEntities) return;
      state.setMobileMenuEntityId(null);
      const targets = getEligibleMergeTargets(source, categoryCandidates);
      state.setSelectedMergeTargetId(targets[0]?.entity_id ?? '');
      state.setModal({ kind: 'merge', source });
    },
    openUnlinkRemoveModal: (entity: EntityRecord) => {
      if (!canManageEntities) return;
      state.setMobileMenuEntityId(null);
      state.setModal({ kind: 'unlink_remove', entity });
    },
    openMergeUnlinkedModal: (issue: UnlinkedReconciliationIssue) => {
      if (!canManageEntities) return;
      const activeTargets = categoryCandidates.filter(
        (c) => c.status === 'active' && Boolean(c.entity_id),
      );
      state.setSelectedMergeTargetId(activeTargets[0]?.entity_id ?? '');
      state.setModal({ kind: 'merge_unlinked', issue });
    },
    handleSelectCategory: (cat: EntityType) => {
      state.setActiveCategory(cat);
      state.setMobileMenuEntityId(null);
      if (workspaceId) setEntitiesManagerSessionState(workspaceId, { activeCategory: cat });
    },
    handleToggleArchived: () => {
      const nextMap = { ...state.archivedExpanded, [activeCategory]: !isArchivedExpanded };
      state.setArchivedExpanded(nextMap);
      if (workspaceId) setEntitiesManagerSessionState(workspaceId, { archivedExpanded: nextMap });
    },
    handleSubmitAdd: (e: React.FormEvent) => {
      e.preventDefault();
      const trimmed = nameInput.trim();
      if (!canManageEntities || modal?.kind !== 'add' || !trimmed || modalConflictEntity) return;
      void store
        .createEntity({ entity_type: modal.entityType, name: trimmed })
        .then((created) => created && state.closeModal());
    },
    handleSubmitRename: (e: React.FormEvent) => {
      e.preventDefault();
      const trimmed = nameInput.trim();
      if (!canManageEntities || modal?.kind !== 'rename' || !trimmed || modalConflictEntity) return;
      void store
        .renameEntity(modal.entity.entity_id, trimmed)
        .then((updated) => updated && state.closeModal());
    },
    handleConfirmMerge: () => {
      if (!canManageEntities || modal?.kind !== 'merge' || !effectiveMergeTargetId) return;
      void store
        .mergeEntities(modal.source.entity_id, effectiveMergeTargetId)
        .then((ok) => ok && state.closeModal());
    },
    handleConfirmMergeUnlinked: () => {
      if (!canManageEntities || modal?.kind !== 'merge_unlinked' || !effectiveMergeTargetId) return;
      void store
        .resolveUnlinkedMerge(modal.issue, effectiveMergeTargetId)
        .then((ok) => ok && state.closeModal());
    },
    handleConfirmUnlinkRemove: () => {
      if (!canManageEntities || modal?.kind !== 'unlink_remove') return;
      void store
        .unlinkAndRemoveEntity(modal.entity.entity_id)
        .then((ok) => ok && state.closeModal());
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
    modal,
    nameInput,
    selectedMergeTargetId,
    mobileMenuEntityId,
    setSelectedMergeTargetId,
  } = state;

  const eDict = dict.entities;
  const entitiesReady = snapshot ? isEntitiesInitialized(snapshot) : false;
  const migrationStatus = snapshot?.schemaMigrationStatus?.status;
  const isReadOnly = !activeWorkspace?.canEdit;
  const isHeaderValidationFailed = migrationStatus === 'header_validation_failed';
  const isMigrationFailed = migrationStatus === 'migration_failed';
  const canManageEntities = Boolean(
    activeWorkspace?.canEdit && entitiesReady && !isHeaderValidationFailed && !isMigrationFailed,
  );

  const entityById = useMemo(
    () => new Map((snapshot?.entities ?? []).map((ent) => [ent.entity_id, ent])),
    [snapshot?.entities],
  );
  const refCounts = useMemo(() => (snapshot ? getEntityReferenceCounts(snapshot) : {}), [snapshot]);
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
  const { activeRows, archivedRows } = useMemo(
    () => partitionEntityCandidateRows(categoryCandidates, entityById),
    [categoryCandidates, entityById],
  );
  const mergeTargets = useMemo<EntityCandidate[]>(
    () => resolveModalMergeTargets(modal, snapshot),
    [modal, snapshot],
  );

  useEffect(() => {
    if (modal?.kind === 'merge' || modal?.kind === 'merge_unlinked') {
      setSelectedMergeTargetId((prev) =>
        mergeTargets.some((t) => t.entity_id === prev) ? prev : mergeTargets[0]?.entity_id ?? '',
      );
    }
  }, [modal, mergeTargets, setSelectedMergeTargetId]);

  const modalConflictEntity = useMemo(
    () => findConflictingEntity(snapshot, modal, nameInput),
    [modal, nameInput, snapshot],
  );

  if (!activeWorkspace || !snapshot) return null;

  const effectiveMergeTargetId =
    selectedMergeTargetId && mergeTargets.some((t) => t.entity_id === selectedMergeTargetId)
      ? selectedMergeTargetId
      : mergeTargets[0]?.entity_id ?? '';
  const isArchivedExpanded = Boolean(state.archivedExpanded[activeCategory]);
  const mobileMenuEntity = mobileMenuEntityId ? entityById.get(mobileMenuEntityId) ?? null : null;

  return {
    dict,
    fmt,
    eDict,
    store,
    snapshot,
    workspaceId,
    state,
    canManageEntities,
    isHeaderValidationFailed,
    protectionNotice: resolveEntitiesProtectionNotice({
      isHeaderValidationFailed,
      isMigrationFailed,
      isReadOnly,
      entitiesReady,
      eDict,
    }),
    refCounts,
    reconciliationCounts,
    categoryIssues,
    categoryCandidates,
    activeRows,
    archivedRows,
    mergeTargets,
    modalConflictEntity,
    effectiveMergeTargetId,
    isArchivedExpanded,
    isBusy: Boolean(busyMessage),
    mobileMenuEntity,
    mobileMenuRefCount: mobileMenuEntity ? refCounts[mobileMenuEntity.entity_id]?.total ?? 0 : 0,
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
      activeCategory,
      isArchivedExpanded,
      modal,
      nameInput,
      modalConflictEntity,
      effectiveMergeTargetId,
      categoryCandidates,
      state,
      store,
    }),
  };
}
