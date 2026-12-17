import { QuickActionButtonB54 } from '../ui/QuickActionButtonB54';
import {
  getEligibleMergeTargets,
  getEntitiesManagerSessionState,
  resetEntitiesManagerSessionState,
  setEntitiesManagerSessionState,
} from './entities/entitiesManagerHelpers';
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
  getEligibleMergeTargets,
  getEntitiesManagerSessionState,
  resetEntitiesManagerSessionState,
  setEntitiesManagerSessionState,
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
    openAddModal,
    openEditModal,
    openMergeModal,
    openDeleteModal,
    handleSelectCategory,
    handleToggleArchived,
    handleSubmitForm,
    handleConfirmMerge,
    handleConfirmDelete,
    handleArchiveEntity,
  } = ctrl;

  const { activeCategory, modal, draft } = state;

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
          onClick={openAddModal}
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
        onSelectCategory={handleSelectCategory}
      />

      <ActiveEntitiesCatalogSection
        activeCategory={activeCategory}
        categoryTabLabel={categoryTabLabels[activeCategory]}
        activeRows={activeRows}
        canManageEntities={canManageEntities}
        isBusy={isBusy}
        onEdit={openEditModal}
        onMerge={openMergeModal}
        onArchive={handleArchiveEntity}
        onDelete={openDeleteModal}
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
        onDelete={openDeleteModal}
      />

      <EntityActionModals
        modal={modal}
        draft={draft}
        onChangeDraft={state.updateDraft}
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
        onOpenEdit={openEditModal}
        onOpenMerge={openMergeModal}
        onArchiveEntity={handleArchiveEntity}
        onOpenDelete={openDeleteModal}
        onSubmitForm={handleSubmitForm}
        onConfirmMerge={handleConfirmMerge}
        onConfirmDelete={handleConfirmDelete}
      />
    </div>
  );
}
