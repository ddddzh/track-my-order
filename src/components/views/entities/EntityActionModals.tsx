import type {
  EntityCandidate,
  EntityRecord,
  EntityReferenceBreakdown,
  EntityType,
} from '../../../types/domain';
import { useI18n } from '../../../i18n';
import { SheetModal } from '../../ui/SheetModal';
import { EntityFormModal } from './EntityFormModal';
import { EntityMergeModal, EntityMobileActionSheet } from './EntityMergeAndMobileSheets';
import type { EntityFormDraft, EntityModalState } from './entitiesManagerHelpers';

function EntityDeleteModal({
  modal,
  isBusy,
  onClose,
  onConfirmDelete,
}: {
  modal: EntityModalState | null;
  isBusy: boolean;
  onClose: () => void;
  onConfirmDelete: () => void;
}) {
  const { dict, fmt } = useI18n();
  const eDict = dict.entities;

  return (
    <SheetModal
      open={modal?.kind === 'delete'}
      onClose={onClose}
      title={modal?.kind === 'delete' ? fmt(eDict.deleteTitle, { name: modal.entity.name }) : ''}
      footer={
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2.5 text-[14px] font-medium text-[#6E6E73]"
          >
            {dict.app.cancel}
          </button>
          <button
            type="button"
            data-entity-delete-confirm="true"
            disabled={isBusy}
            onClick={onConfirmDelete}
            className="rounded-xl bg-[#DC2626] px-5 py-2.5 text-[14px] font-semibold text-white shadow-sm hover:bg-[#B91C1C] disabled:opacity-40"
          >
            {eDict.deleteConfirmBtn}
          </button>
        </div>
      }
    >
      {modal?.kind === 'delete' && (
        <div data-entity-modal="delete" className="space-y-3">
          <div className="rounded-2xl border border-black/[0.06] bg-white p-4 text-[13px] leading-relaxed text-[#3A3A3C]">
            {fmt(eDict.deleteDesc, { name: modal.entity.name })}
          </div>
        </div>
      )}
    </SheetModal>
  );
}

interface EntityActionModalsProps {
  modal: EntityModalState | null;
  draft: EntityFormDraft;
  onChangeDraft: (patch: Partial<EntityFormDraft>) => void;
  modalConflictEntity: EntityRecord | null;
  refCounts: Record<string, EntityReferenceBreakdown>;
  mergeTargets: readonly EntityCandidate[];
  effectiveMergeTargetId: string;
  setSelectedMergeTargetId: (targetId: string) => void;
  mobileMenuEntity: EntityRecord | null;
  mobileMenuRefCount: number;
  canMergeMobileEntity: boolean;
  categoryTabLabels: Record<EntityType, string>;
  categorySingularLabels: Record<EntityType, string>;
  canManageEntities: boolean;
  isBusy: boolean;
  onCloseMobileMenu: () => void;
  onCloseModal: () => void;
  onOpenEdit: (entity: EntityRecord) => void;
  onOpenMerge: (entity: EntityRecord) => void;
  onArchiveEntity: (entity: EntityRecord) => void;
  onOpenDelete: (entity: EntityRecord) => void;
  onSubmitForm: (e: React.FormEvent) => void;
  onConfirmMerge: () => void;
  onConfirmDelete: () => void;
}

export function EntityActionModals(props: EntityActionModalsProps) {
  return (
    <>
      <EntityMobileActionSheet
        mobileMenuEntity={props.mobileMenuEntity}
        mobileMenuRefCount={props.mobileMenuRefCount}
        canMergeEntity={props.canMergeMobileEntity}
        categorySingularLabels={props.categorySingularLabels}
        canManageEntities={props.canManageEntities}
        isBusy={props.isBusy}
        onClose={props.onCloseMobileMenu}
        onEdit={props.onOpenEdit}
        onMerge={props.onOpenMerge}
        onArchive={props.onArchiveEntity}
        onDelete={props.onOpenDelete}
      />

      <EntityFormModal
        modal={props.modal}
        draft={props.draft}
        onChangeDraft={props.onChangeDraft}
        modalConflictEntity={props.modalConflictEntity}
        refCounts={props.refCounts}
        categorySingularLabels={props.categorySingularLabels}
        isBusy={props.isBusy}
        onClose={props.onCloseModal}
        onSubmit={props.onSubmitForm}
      />

      <EntityMergeModal
        modal={props.modal}
        refCounts={props.refCounts}
        mergeTargets={props.mergeTargets}
        effectiveMergeTargetId={props.effectiveMergeTargetId}
        categoryTabLabels={props.categoryTabLabels}
        categorySingularLabels={props.categorySingularLabels}
        isBusy={props.isBusy}
        onSelectMergeTarget={props.setSelectedMergeTargetId}
        onClose={props.onCloseModal}
        onConfirmMerge={props.onConfirmMerge}
      />

      <EntityDeleteModal
        modal={props.modal}
        isBusy={props.isBusy}
        onClose={props.onCloseModal}
        onConfirmDelete={props.onConfirmDelete}
      />
    </>
  );
}
