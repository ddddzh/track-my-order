import {
  AlertTriangle,
  Archive,
  ChevronDown,
  ChevronRight,
  GitMerge,
  Lock,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type { EntityRecord, EntityType, SchemaMigrationStatus } from '../../../types/domain';
import { useI18n } from '../../../i18n';
import { EntityTypeIcon } from '../../ui/MetadataCombobox';
import { EntityMetadataBadges } from './EntityMetadataBadges';
import {
  ENTITY_CATEGORY_ORDER,
  type EntitiesProtectionNotice,
  type EntityDisplayRow,
} from './entitiesManagerHelpers';

export function EntitiesProtectionBanner({
  notice,
  isHeaderValidationFailed,
  mismatches,
}: {
  notice: EntitiesProtectionNotice | null;
  isHeaderValidationFailed: boolean;
  mismatches?: SchemaMigrationStatus['mismatches'];
}) {
  if (!notice) return null;

  return (
    <div
      data-entities-protection-banner="true"
      data-protection-tone={notice.tone}
      className={`flex items-start gap-2.5 rounded-2xl px-3.5 py-3 text-[13px] ${
        notice.tone === 'amber' ? 'bg-[#FEF3C7] text-[#92400E]' : 'bg-[#F2F3F6] text-[#52525B]'
      }`}
    >
      {notice.tone === 'amber' ? (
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
        <p className="font-medium leading-snug">{notice.text}</p>
        {isHeaderValidationFailed && mismatches?.length ? (
          <p className="mt-1 text-[12px] opacity-85">
            {mismatches.map((m) => `${m.tab}: ${m.reason}`).join(' · ')}
          </p>
        ) : null}
      </div>
    </div>
  );
}

export function EntityCategoryTabs({
  activeCategory,
  categoryTabLabels,
  onSelectCategory,
}: {
  activeCategory: EntityType;
  categoryTabLabels: Record<EntityType, string>;
  onSelectCategory: (category: EntityType) => void;
}) {
  const { dict } = useI18n();
  const eDict = dict.entities;

  return (
    <div
      role="tablist"
      aria-label={eDict.sectionTitle}
      data-entities-category-tabs="true"
      className="grid grid-cols-3 rounded-[12px] bg-[#E5E5EA]/75 p-1 text-[13px] font-medium"
    >
      {ENTITY_CATEGORY_ORDER.map((cat) => {
        const isSelected = activeCategory === cat;
        return (
          <button
            key={cat}
            type="button"
            role="tab"
            aria-selected={isSelected}
            data-entity-tab={cat}
            onClick={() => onSelectCategory(cat)}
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
          </button>
        );
      })}
    </div>
  );
}

interface ActiveEntitiesCatalogSectionProps {
  activeCategory: EntityType;
  categoryTabLabel: string;
  activeRows: readonly EntityDisplayRow[];
  canManageEntities: boolean;
  isBusy: boolean;
  onEdit: (entity: EntityRecord) => void;
  onMerge: (entity: EntityRecord) => void;
  onArchive: (entity: EntityRecord) => void;
  onDelete: (entity: EntityRecord) => void;
  onOpenMobileActions: (entityId: string) => void;
}

export function ActiveEntitiesCatalogSection({
  activeCategory,
  categoryTabLabel,
  activeRows,
  canManageEntities,
  isBusy,
  onEdit,
  onMerge,
  onArchive,
  onDelete,
  onOpenMobileActions,
}: ActiveEntitiesCatalogSectionProps) {
  const { dict, fmt } = useI18n();
  const eDict = dict.entities;

  return (
    <section data-testid="active-entities-section">
      {activeRows.length === 0 ? (
        <div className="ios-card px-4 py-8 text-center text-[13px] text-[#8E8E93]">
          {fmt(eDict.emptyCategory, { category: categoryTabLabel })}
        </div>
      ) : (
        <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
          {activeRows.map((row) => {
            const { entity } = row;
            const rowActionable = canManageEntities && !isBusy;
            const canDeleteRow = rowActionable && row.usageCount === 0;
            const deleteTitle =
              row.usageCount > 0
                ? fmt(eDict.deleteInUseHint, { count: row.usageCount })
                : eDict.actionDelete;
            const usageTitle = fmt(eDict.usageCountFull, { count: row.usageCount });
            const cleanNotes = (entity.notes ?? '').trim();

            return (
              <div key={row.key} data-entity-row={row.key}>
                <div
                  data-emd1-desktop-row="true"
                  className="hidden md:flex items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-2">
                      <EntityTypeIcon
                        entityType={activeCategory}
                        className="h-4 w-4 shrink-0 text-[#6E6E73]"
                      />
                      <span className="truncate text-[14px] font-medium text-[#1C1C1E]">
                        {row.name}
                      </span>
                      <EntityMetadataBadges entity={entity} />
                      <span
                        title={usageTitle}
                        data-entity-usage-pill="true"
                        className="inline-flex h-[20px] shrink-0 items-center rounded-full bg-[#F2F3F6] px-2 text-[11px] font-semibold tabular-nums text-[#52525B]"
                      >
                        {row.usageCount}
                      </span>
                    </div>
                    {cleanNotes && (
                      <p className="mt-0.5 truncate pl-6 text-[12px] text-[#8E8E93]">
                        {cleanNotes}
                      </p>
                    )}
                  </div>

                  <div
                    data-emd1-inline-actions="true"
                    className="flex shrink-0 items-center gap-1"
                  >
                    <button
                      type="button"
                      disabled={!rowActionable}
                      title={eDict.actionEdit}
                      aria-label={`${eDict.actionEdit} ${row.name}`}
                      data-emd1-action="edit"
                      onClick={() => onEdit(entity)}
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
                      onClick={() => onMerge(entity)}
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
                      onClick={() => onArchive(entity)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#6E6E73] transition hover:bg-[#F2F3F6] hover:text-[#1C1C1E] disabled:cursor-not-allowed disabled:opacity-35"
                    >
                      <Archive className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={!canDeleteRow}
                      title={deleteTitle}
                      aria-label={`${eDict.actionDelete} ${row.name}`}
                      data-emd1-action="delete"
                      onClick={() => onDelete(entity)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#6E6E73] transition hover:bg-[#FEE2E2] hover:text-[#DC2626] disabled:cursor-not-allowed disabled:opacity-30"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div
                  data-emm1-mobile-row="true"
                  className="flex md:hidden items-center justify-between gap-2 px-3.5 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <EntityTypeIcon
                        entityType={activeCategory}
                        className="h-4 w-4 shrink-0 text-[#6E6E73]"
                      />
                      <span className="truncate text-[14px] font-medium text-[#1C1C1E]">
                        {row.name}
                      </span>
                      <EntityMetadataBadges entity={entity} />
                      <span
                        title={usageTitle}
                        data-entity-usage-pill="true"
                        className="inline-flex h-[20px] shrink-0 items-center rounded-full bg-[#F2F3F6] px-2 text-[11px] font-semibold tabular-nums text-[#52525B]"
                      >
                        {row.usageCount}
                      </span>
                    </div>
                    {cleanNotes && (
                      <p className="mt-0.5 truncate pl-5.5 text-[12px] text-[#8E8E93]">
                        {cleanNotes}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={!rowActionable}
                    aria-label={`${dict.app.moreActions}: ${row.name}`}
                    aria-haspopup="dialog"
                    data-emm1-more-trigger="true"
                    onClick={() => onOpenMobileActions(entity.entity_id)}
                    className="-mr-1.5 inline-flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl text-[#6E6E73] transition hover:bg-[#F2F3F6] hover:text-[#1C1C1E] disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <MoreHorizontal className="h-4 w-4" strokeWidth={2.2} aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

interface ArchivedEntitiesSectionProps {
  activeCategory: EntityType;
  archivedRows: readonly EntityDisplayRow[];
  isArchivedExpanded: boolean;
  canManageEntities: boolean;
  isBusy: boolean;
  onToggleArchived: () => void;
  onRestore: (entity: EntityRecord) => void;
  onDelete: (entity: EntityRecord) => void;
}

export function ArchivedEntitiesSection({
  activeCategory,
  archivedRows,
  isArchivedExpanded,
  canManageEntities,
  isBusy,
  onToggleArchived,
  onRestore,
  onDelete,
}: ArchivedEntitiesSectionProps) {
  const { dict, fmt } = useI18n();
  const eDict = dict.entities;
  if (archivedRows.length === 0) return null;

  return (
    <section data-testid="archived-entities-section" className="space-y-2">
      <button
        type="button"
        data-archived-toggle="true"
        aria-expanded={isArchivedExpanded}
        onClick={onToggleArchived}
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
            const { entity } = row;
            const rowActionable = canManageEntities && !isBusy;
            const canDeleteRow = rowActionable && row.usageCount === 0;
            const deleteTitle =
              row.usageCount > 0
                ? fmt(eDict.deleteInUseHint, { count: row.usageCount })
                : eDict.actionDelete;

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
                  <EntityMetadataBadges entity={entity} />
                  <span className="inline-flex h-[20px] shrink-0 items-center rounded-full bg-[#F2F3F6] px-2 text-[11px] font-semibold tabular-nums text-[#71717A]">
                    {row.usageCount}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!rowActionable}
                    data-entity-restore-btn={entity.entity_id}
                    onClick={() => onRestore(entity)}
                    className="inline-flex min-h-[40px] md:min-h-[30px] items-center gap-1 rounded-[8px] border border-black/[0.08] bg-[#F2F3F6] px-2.5 py-1 text-[12px] font-semibold text-[#1C1C1E] transition hover:bg-[#E5E5EA] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <RotateCcw className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                    <span>{eDict.actionRestore}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!canDeleteRow}
                    title={deleteTitle}
                    aria-label={`${eDict.actionDelete} ${row.name}`}
                    data-archived-delete-btn={entity.entity_id}
                    onClick={() => onDelete(entity)}
                    className="inline-flex min-h-[40px] min-w-[40px] md:min-h-[30px] md:min-w-[30px] items-center justify-center rounded-[8px] text-[#8E8E93] transition hover:bg-[#FEE2E2] hover:text-[#DC2626] disabled:cursor-not-allowed disabled:opacity-30"
                  >
                    <Trash2 className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
