import { QuickActionButtonB54 } from '../ui/QuickActionButtonB54';
import {
  dispatchReconciliationAction,
  getEligibleMergeTargets,
  getEntitiesManagerSessionState,
  resetEntitiesManagerSessionState,
  setEntitiesManagerSessionState,
  type ReconciliationActionHandlers,
} from './entities/entitiesManagerHelpers';
import { ReconciliationNeedsReviewSection } from './entities/ReconciliationNeedsReviewSection';
import {
  ActiveEntitiesCatalogSection,
  ArchivedEntitiesSection,
  EntitiesProtectionBanner,
  EntityCategoryTabs,
} from './entities/EntityCatalogSections';
import { EntityActionModals } from './entities/EntityActionModals';
import {
  useEntitiesManagerController,
  type EntitiesManagerPanelProps,
} from './entities/useEntitiesManagerController';

export {
  dispatchReconciliationAction,
  getEligibleMergeTargets,
  getEntitiesManagerSessionState,
  resetEntitiesManagerSessionState,
  setEntitiesManagerSessionState,
  type ReconciliationActionHandlers,
};

export function EntitiesManagerPanel(props: EntitiesManagerPanelProps) {
  const ctrl = useEntitiesManagerController(props);
  if (!ctrl) return null;

  const {
    fmt,
    eDict,
    store,
    snapshot,
    state,
    canManageEntities,
    isHeaderValidationFailed,
    protectionNotice,
    refCounts,
    reconciliationCounts,
    categoryIssues,
    activeRows,
    archivedRows,
    mergeTargets,
    modalConflictEntity,
    effectiveMergeTargetId,
    isArchivedExpanded,
    isBusy,
    mobileMenuEntity,
    mobileMenuRefCount,
    categoryTabLabels,
    categorySingularLabels,
    openRenameModal,
    openMergeModal,
    openUnlinkRemoveModal,
    openMergeUnlinkedModal,
    handleSelectCategory,
    handleToggleArchived,
    handleSubmitAdd,
    handleSubmitRename,
    handleConfirmMerge,
    handleConfirmMergeUnlinked,
    handleConfirmUnlinkRemove,
    handleArchiveEntity,
  } = ctrl;

  const { activeCategory, modal, nameInput } = state;

  return (
    <div data-testid="entities-manager-panel" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[20px] font-bold tracking-tight text-[#1C1C1E]">
          {eDict.sectionTitle}
        </h2>
        <QuickActionButtonB54
          label={eDict.addBtn}
          tone="blue"
          disabled={!canManageEntities || isBusy}
          ariaLabel={fmt(eDict.addTitle, { type: categorySingularLabels[activeCategory] })}
          onClick={() => {
            if (!canManageEntities) return;
            state.setNameInput('');
            state.setModal({ kind: 'add', entityType: activeCategory });
          }}
        />
      </div>

      <EntitiesProtectionBanner
        notice={protectionNotice}
        isHeaderValidationFailed={isHeaderValidationFailed}
        mismatches={snapshot.schemaMigrationStatus?.mismatches}
      />

      <EntityCategoryTabs
        activeCategory={activeCategory}
        categoryTabLabels={categoryTabLabels}
        reconciliationCounts={reconciliationCounts}
        onSelectCategory={handleSelectCategory}
      />

      <ReconciliationNeedsReviewSection
        categoryIssues={categoryIssues}
        hasManualMergeTargets={activeRows.some((r) => Boolean(r.entity))}
        categorySingularLabels={categorySingularLabels}
        canManageEntities={canManageEntities}
        isBusy={isBusy}
        reconcileHandlers={{
          resolveUnlinkedMerge: store.resolveUnlinkedMerge,
          resolveUnlinkedCreate: store.resolveUnlinkedCreate,
          dismissUnlinkedIssue: store.dismissUnlinkedIssue,
          resolveMismatchAdopt: store.resolveMismatchAdopt,
          resolveMismatchRevert: store.resolveMismatchRevert,
        }}
        onOpenMergeUnlinkedModal={openMergeUnlinkedModal}
      />

      <ActiveEntitiesCatalogSection
        activeCategory={activeCategory}
        categoryTabLabel={categoryTabLabels[activeCategory]}
        activeRows={activeRows}
        canManageEntities={canManageEntities}
        isBusy={isBusy}
        onRename={openRenameModal}
        onMerge={openMergeModal}
        onArchive={handleArchiveEntity}
        onUnlinkRemove={openUnlinkRemoveModal}
        onOpenMobileActions={state.setMobileMenuEntityId}
      />

      <ArchivedEntitiesSection
        activeCategory={activeCategory}
        archivedRows={archivedRows}
        isArchivedExpanded={isArchivedExpanded}
        canManageEntities={canManageEntities}
        isBusy={isBusy}
        onToggleArchived={handleToggleArchived}
        onRestore={(entity) => {
          if (canManageEntities) void store.restoreEntity(entity.entity_id);
        }}
        onUnlinkRemove={openUnlinkRemoveModal}
      />

      <EntityActionModals
        modal={modal}
        nameInput={nameInput}
        setNameInput={state.setNameInput}
        modalConflictEntity={modalConflictEntity}
        refCounts={refCounts}
        mergeTargets={mergeTargets}
        effectiveMergeTargetId={effectiveMergeTargetId}
        setSelectedMergeTargetId={state.setSelectedMergeTargetId}
        mobileMenuEntity={mobileMenuEntity}
        mobileMenuRefCount={mobileMenuRefCount}
        categoryTabLabels={categoryTabLabels}
        categorySingularLabels={categorySingularLabels}
        canManageEntities={canManageEntities}
        isBusy={isBusy}
        onCloseMobileMenu={() => state.setMobileMenuEntityId(null)}
        onCloseModal={state.closeModal}
        onOpenRename={openRenameModal}
        onOpenMerge={openMergeModal}
        onArchiveEntity={handleArchiveEntity}
        onOpenUnlinkRemove={openUnlinkRemoveModal}
        onSubmitAdd={handleSubmitAdd}
        onSubmitRename={handleSubmitRename}
        onConfirmMerge={handleConfirmMerge}
        onConfirmMergeUnlinked={handleConfirmMergeUnlinked}
        onConfirmUnlinkRemove={handleConfirmUnlinkRemove}
      />
    </div>
  );
}
