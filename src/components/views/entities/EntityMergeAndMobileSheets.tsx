import { Archive, Check, GitMerge, Pencil, Trash2 } from 'lucide-react';
import type {
  EntityCandidate,
  EntityRecord,
  EntityReferenceBreakdown,
  EntityType,
} from '../../../types/domain';
import { useI18n } from '../../../i18n';
import { SheetModal } from '../../ui/SheetModal';
import { EntityTypeIcon } from '../../ui/MetadataCombobox';
import type { EntityModalState } from './entitiesManagerHelpers';

export function EntityMobileActionSheet({
  mobileMenuEntity,
  mobileMenuRefCount,
  categorySingularLabels,
  canManageEntities,
  isBusy,
  onClose,
  onRename,
  onMerge,
  onArchive,
  onUnlinkRemove,
}: {
  mobileMenuEntity: EntityRecord | null;
  mobileMenuRefCount: number;
  categorySingularLabels: Record<EntityType, string>;
  canManageEntities: boolean;
  isBusy: boolean;
  onClose: () => void;
  onRename: (entity: EntityRecord) => void;
  onMerge: (entity: EntityRecord) => void;
  onArchive: (entity: EntityRecord) => void;
  onUnlinkRemove: (entity: EntityRecord) => void;
}) {
  const { dict, fmt } = useI18n();
  const eDict = dict.entities;
  const disabled = !canManageEntities || isBusy;

  return (
    <SheetModal
      open={Boolean(mobileMenuEntity)}
      onClose={onClose}
      title={mobileMenuEntity?.name ?? ''}
      subtitle={
        mobileMenuEntity
          ? `${categorySingularLabels[mobileMenuEntity.entity_type]} · ${fmt(eDict.usageCountFull, {
              count: mobileMenuRefCount,
            })}`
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
            disabled={disabled}
            data-emm1-sheet-action="rename"
            onClick={() => onRename(mobileMenuEntity)}
            className="flex min-h-[48px] w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-medium text-[#1C1C1E] hover:bg-black/[0.02] disabled:opacity-40"
          >
            <Pencil className="h-4 w-4 text-[#6E6E73]" strokeWidth={2} aria-hidden="true" />
            <span>{eDict.actionRename}</span>
          </button>
          <button
            type="button"
            disabled={disabled}
            data-emm1-sheet-action="merge"
            onClick={() => onMerge(mobileMenuEntity)}
            className="flex min-h-[48px] w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-medium text-[#1C1C1E] hover:bg-black/[0.02] disabled:opacity-40"
          >
            <GitMerge className="h-4 w-4 text-[#6E6E73]" strokeWidth={2} aria-hidden="true" />
            <span>{eDict.actionMerge}</span>
          </button>
          <button
            type="button"
            disabled={disabled}
            data-emm1-sheet-action="archive"
            onClick={() => onArchive(mobileMenuEntity)}
            className="flex min-h-[48px] w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-medium text-[#1C1C1E] hover:bg-black/[0.02] disabled:opacity-40"
          >
            <Archive className="h-4 w-4 text-[#6E6E73]" strokeWidth={2} aria-hidden="true" />
            <span>{eDict.actionArchive}</span>
          </button>
          <button
            type="button"
            disabled={disabled}
            data-emm1-sheet-action="unlink_remove"
            onClick={() => onUnlinkRemove(mobileMenuEntity)}
            className="flex min-h-[48px] w-full items-center gap-3 px-4 py-3 text-left text-[15px] font-medium text-[#DC2626] hover:bg-[#FEE2E2]/40 disabled:opacity-40"
          >
            <Trash2 className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
            <span>{eDict.actionUnlinkRemove}</span>
          </button>
        </div>
      )}
    </SheetModal>
  );
}

export function EntityMergeModal({
  modal,
  refCounts,
  mergeTargets,
  effectiveMergeTargetId,
  categoryTabLabels,
  categorySingularLabels,
  isBusy,
  onSelectMergeTarget,
  onClose,
  onConfirmMerge,
  onConfirmMergeUnlinked,
}: {
  modal: EntityModalState | null;
  refCounts: Record<string, EntityReferenceBreakdown>;
  mergeTargets: readonly EntityCandidate[];
  effectiveMergeTargetId: string;
  categoryTabLabels: Record<EntityType, string>;
  categorySingularLabels: Record<EntityType, string>;
  isBusy: boolean;
  onSelectMergeTarget: (targetId: string) => void;
  onClose: () => void;
  onConfirmMerge: () => void;
  onConfirmMergeUnlinked: () => void;
}) {
  const { dict, fmt } = useI18n();
  const eDict = dict.entities;
  const rDict = dict.entities.reconcile;
  const isMergeModal = modal?.kind === 'merge' || modal?.kind === 'merge_unlinked';
  const title =
    modal?.kind === 'merge'
      ? fmt(eDict.mergeTitle, { name: modal.source.name })
      : modal?.kind === 'merge_unlinked'
        ? fmt(eDict.mergeTitle, { name: modal.issue.rawText })
        : '';
  const entityType =
    modal?.kind === 'merge'
      ? modal.source.entity_type
      : modal?.kind === 'merge_unlinked'
        ? modal.issue.entityType
        : 'merchant';

  return (
    <SheetModal
      open={isMergeModal}
      onClose={onClose}
      title={title}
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
            data-entity-merge-confirm="true"
            disabled={!effectiveMergeTargetId || mergeTargets.length === 0 || isBusy}
            onClick={() => (modal?.kind === 'merge' ? onConfirmMerge() : onConfirmMergeUnlinked())}
            className="rounded-xl bg-[#007AFF] px-5 py-2.5 text-[14px] font-semibold text-white shadow-sm disabled:opacity-40"
          >
            {modal?.kind === 'merge' ? eDict.mergeConfirmBtn : rDict.selectMergeTarget}
          </button>
        </div>
      }
    >
      {isMergeModal && modal && (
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
              {fmt(eDict.mergeTargetLabel, { type: categorySingularLabels[entityType] })}
            </div>

            {mergeTargets.length === 0 ? (
              <div className="ios-card px-4 py-6 text-center text-[13px] text-[#8E8E93]">
                {fmt(eDict.mergeNoTargets, { category: categoryTabLabels[entityType] })}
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
                      onClick={() => onSelectMergeTarget(target.entity_id)}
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
  );
}
