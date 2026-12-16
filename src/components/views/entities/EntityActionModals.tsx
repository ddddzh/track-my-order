import { AlertTriangle } from 'lucide-react';
import type {
  EntityCandidate,
  EntityRecord,
  EntityReferenceBreakdown,
  EntityType,
} from '../../../types/domain';
import { useI18n } from '../../../i18n';
import { SheetModal } from '../../ui/SheetModal';
import { EntityMergeModal, EntityMobileActionSheet } from './EntityMergeAndMobileSheets';
import type { EntityModalState } from './entitiesManagerHelpers';

function EntityNameConflictBanner({ conflictEntity }: { conflictEntity: EntityRecord }) {
  const { locale, dict, fmt } = useI18n();
  const message =
    conflictEntity.status === 'archived'
      ? fmt(dict.entities.combobox.archivedMatchNote, { name: conflictEntity.name })
      : locale === 'zh-CN'
        ? `「${conflictEntity.name}」已存在。`
        : `"${conflictEntity.name}" already exists.`;

  return (
    <div
      data-entity-conflict-banner="true"
      className="flex items-center gap-2 rounded-xl bg-[#FEF3C7] px-3 py-2 text-[12px] text-[#92400E]"
    >
      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#D97706]" aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

function EntityAddOrRenameModal({
  mode,
  modal,
  nameInput,
  setNameInput,
  modalConflictEntity,
  refCounts,
  categorySingularLabels,
  isBusy,
  onClose,
  onSubmit,
}: {
  mode: 'add' | 'rename';
  modal: EntityModalState | null;
  nameInput: string;
  setNameInput: (value: string) => void;
  modalConflictEntity: EntityRecord | null;
  refCounts: Record<string, EntityReferenceBreakdown>;
  categorySingularLabels: Record<EntityType, string>;
  isBusy: boolean;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}) {
  const { dict, fmt } = useI18n();
  const eDict = dict.entities;
  const isOpen = modal?.kind === mode;
  const formId = mode === 'add' ? 'entity-add-form' : 'entity-rename-form';

  const title =
    mode === 'add' && modal?.kind === 'add'
      ? fmt(eDict.addTitle, { type: categorySingularLabels[modal.entityType] })
      : mode === 'rename' && modal?.kind === 'rename'
        ? fmt(eDict.renameTitle, { type: categorySingularLabels[modal.entity.entity_type] })
        : '';

  const subtitle = mode === 'rename' && modal?.kind === 'rename' ? modal.entity.name : undefined;

  return (
    <SheetModal
      open={isOpen}
      onClose={onClose}
      title={title}
      subtitle={subtitle}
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
            type="submit"
            form={formId}
            disabled={!nameInput.trim() || Boolean(modalConflictEntity) || isBusy}
            className="rounded-xl bg-[#007AFF] px-5 py-2.5 text-[14px] font-semibold text-white shadow-sm disabled:opacity-40"
          >
            {mode === 'add' ? dict.app.save : dict.app.saveChanges}
          </button>
        </div>
      }
    >
      {isOpen && modal && (
        <form id={formId} data-entity-modal={mode} onSubmit={onSubmit} className="space-y-3">
          {modal.kind === 'rename' && (
            <p className="px-1 text-[13px] text-[#6E6E73]">
              {fmt(eDict.renameDesc, { count: refCounts[modal.entity.entity_id]?.total ?? 0 })}
            </p>
          )}
          <div className="ios-card p-3.5">
            {modal.kind === 'add' && (
              <label className="block text-[12px] font-medium text-[#8E8E93]">
                {categorySingularLabels[modal.entityType]}
              </label>
            )}
            <input
              type="text"
              autoFocus
              required
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder={
                modal.kind === 'add'
                  ? fmt(eDict.addPlaceholder, { type: categorySingularLabels[modal.entityType] })
                  : eDict.renamePlaceholder
              }
              className={`${
                modal.kind === 'add' ? 'mt-1.5 ' : ''
              }w-full bg-transparent text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:outline-none`}
            />
          </div>
          {modalConflictEntity && <EntityNameConflictBanner conflictEntity={modalConflictEntity} />}
        </form>
      )}
    </SheetModal>
  );
}

function EntityUnlinkRemoveModal({
  modal,
  refCounts,
  isBusy,
  onClose,
  onConfirmUnlinkRemove,
}: {
  modal: EntityModalState | null;
  refCounts: Record<string, EntityReferenceBreakdown>;
  isBusy: boolean;
  onClose: () => void;
  onConfirmUnlinkRemove: () => void;
}) {
  const { dict, fmt } = useI18n();
  const eDict = dict.entities;

  return (
    <SheetModal
      open={modal?.kind === 'unlink_remove'}
      onClose={onClose}
      title={
        modal?.kind === 'unlink_remove'
          ? fmt(eDict.unlinkRemoveTitle, { name: modal.entity.name })
          : ''
      }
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
            data-entity-unlink-confirm="true"
            disabled={isBusy}
            onClick={onConfirmUnlinkRemove}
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
  );
}

interface EntityActionModalsProps {
  modal: EntityModalState | null;
  nameInput: string;
  setNameInput: (value: string) => void;
  modalConflictEntity: EntityRecord | null;
  refCounts: Record<string, EntityReferenceBreakdown>;
  mergeTargets: readonly EntityCandidate[];
  effectiveMergeTargetId: string;
  setSelectedMergeTargetId: (targetId: string) => void;
  mobileMenuEntity: EntityRecord | null;
  mobileMenuRefCount: number;
  categoryTabLabels: Record<EntityType, string>;
  categorySingularLabels: Record<EntityType, string>;
  canManageEntities: boolean;
  isBusy: boolean;
  onCloseMobileMenu: () => void;
  onCloseModal: () => void;
  onOpenRename: (entity: EntityRecord) => void;
  onOpenMerge: (entity: EntityRecord) => void;
  onArchiveEntity: (entity: EntityRecord) => void;
  onOpenUnlinkRemove: (entity: EntityRecord) => void;
  onSubmitAdd: (e: React.FormEvent) => void;
  onSubmitRename: (e: React.FormEvent) => void;
  onConfirmMerge: () => void;
  onConfirmMergeUnlinked: () => void;
  onConfirmUnlinkRemove: () => void;
}

export function EntityActionModals(props: EntityActionModalsProps) {
  return (
    <>
      <EntityMobileActionSheet
        mobileMenuEntity={props.mobileMenuEntity}
        mobileMenuRefCount={props.mobileMenuRefCount}
        categorySingularLabels={props.categorySingularLabels}
        canManageEntities={props.canManageEntities}
        isBusy={props.isBusy}
        onClose={props.onCloseMobileMenu}
        onRename={props.onOpenRename}
        onMerge={props.onOpenMerge}
        onArchive={props.onArchiveEntity}
        onUnlinkRemove={props.onOpenUnlinkRemove}
      />

      <EntityAddOrRenameModal
        mode="add"
        modal={props.modal}
        nameInput={props.nameInput}
        setNameInput={props.setNameInput}
        modalConflictEntity={props.modalConflictEntity}
        refCounts={props.refCounts}
        categorySingularLabels={props.categorySingularLabels}
        isBusy={props.isBusy}
        onClose={props.onCloseModal}
        onSubmit={props.onSubmitAdd}
      />

      <EntityAddOrRenameModal
        mode="rename"
        modal={props.modal}
        nameInput={props.nameInput}
        setNameInput={props.setNameInput}
        modalConflictEntity={props.modalConflictEntity}
        refCounts={props.refCounts}
        categorySingularLabels={props.categorySingularLabels}
        isBusy={props.isBusy}
        onClose={props.onCloseModal}
        onSubmit={props.onSubmitRename}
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
        onConfirmMergeUnlinked={props.onConfirmMergeUnlinked}
      />

      <EntityUnlinkRemoveModal
        modal={props.modal}
        refCounts={props.refCounts}
        isBusy={props.isBusy}
        onClose={props.onCloseModal}
        onConfirmUnlinkRemove={props.onConfirmUnlinkRemove}
      />
    </>
  );
}
