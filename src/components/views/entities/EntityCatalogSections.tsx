import {
  Archive,
  ChevronDown,
  ChevronRight,
  GitMerge,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type { EntityRecord, EntityType } from '../../../types/domain';
import { useI18n } from '../../../i18n';
import { EntityTypeIcon } from '../../ui/MetadataCombobox';
import { EntityMetadataBadges } from './EntityMetadataBadges';
import type { EntityDisplayRow } from './entitiesManagerHelpers';

function DesktopInlineEntityActions({
  entity,
  entityName,
  rowActionable,
  canMergeRow,
  canDeleteRow,
  deleteTitle,
  onEdit,
  onMerge,
  onArchive,
  onDelete,
}: {
  entity: EntityRecord;
  entityName: string;
  rowActionable: boolean;
  canMergeRow: boolean;
  canDeleteRow: boolean;
  deleteTitle: string;
  onEdit: (entity: EntityRecord) => void;
  onMerge: (entity: EntityRecord) => void;
  onArchive: (entity: EntityRecord) => void;
  onDelete: (entity: EntityRecord) => void;
}) {
  const { dict } = useI18n();
  const eDict = dict.entities;

  return (
    <div data-emd1-inline-actions="true" className="flex shrink-0 items-center gap-1">
      <button
        type="button"
        disabled={!rowActionable}
        title={eDict.actionEdit}
        aria-label={`${eDict.actionEdit} ${entityName}`}
        data-emd1-action="edit"
        onClick={() => onEdit(entity)}
        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#6E6E73] transition hover:bg-[#F2F3F6] hover:text-[#1C1C1E] disabled:cursor-not-allowed disabled:opacity-35"
      >
        <Pencil className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
      </button>
      <button
        type="button"
        disabled={!canMergeRow}
        title={eDict.actionMerge}
        aria-label={`${eDict.actionMerge} ${entityName}`}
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
        aria-label={`${eDict.actionArchive} ${entityName}`}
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
        aria-label={`${eDict.actionDelete} ${entityName}`}
        data-emd1-action="delete"
        onClick={() => onDelete(entity)}
        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#6E6E73] transition hover:bg-[#FEE2E2] hover:text-[#DC2626] disabled:cursor-not-allowed disabled:opacity-30"
      >
        <Trash2 className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
      </button>
    </div>
  );
}

function ActiveEntityCatalogRow({
  row,
  activeCategory,
  canMergeActive,
  canManageEntities,
  isBusy,
  onEdit,
  onMerge,
  onArchive,
  onDelete,
  onOpenMobileActions,
}: {
  row: EntityDisplayRow;
  activeCategory: EntityType;
  canMergeActive: boolean;
  canManageEntities: boolean;
  isBusy: boolean;
  onEdit: (entity: EntityRecord) => void;
  onMerge: (entity: EntityRecord) => void;
  onArchive: (entity: EntityRecord) => void;
  onDelete: (entity: EntityRecord) => void;
  onOpenMobileActions: (entityId: string) => void;
}) {
  const { dict, fmt } = useI18n();
  const eDict = dict.entities;
  const { entity, breakdown } = row;
  const rowActionable = canManageEntities && !isBusy;
  const deleteTitle =
    row.usageCount > 0 ? fmt(eDict.deleteInUseHint, { count: row.usageCount }) : eDict.actionDelete;
  const usageTitle = fmt(eDict.usageCountFull, { count: row.usageCount });
  const usagePillText =
    activeCategory === 'carrier'
      ? fmt(eDict.parcelsUsageBadge, { count: row.usageCount })
      : fmt(eDict.ordersUsageBadge, { count: row.usageCount });
  const cleanNotes = (entity.notes ?? '').trim();
  const carrierSub =
    activeCategory === 'carrier'
      ? row.usageCount > 0
        ? fmt(eDict.carrierUsageBreakdown, {
            shipments: breakdown.shipments,
            returns: breakdown.returns,
          })
        : eDict.carrierZeroBreakdown
      : '';
  const secondaryLine = [carrierSub, cleanNotes].filter(Boolean).join(' · ');

  return (
    <div data-entity-row={row.key}>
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
              {row.primaryLabel}
            </span>
            <EntityMetadataBadges entity={entity} />
            <span
              title={usageTitle}
              data-entity-usage-pill="true"
              className="inline-flex h-[20px] shrink-0 items-center rounded-full bg-[#F2F3F6] px-2 text-[11px] font-semibold tabular-nums text-[#52525B]"
            >
              {usagePillText}
            </span>
          </div>
          {secondaryLine && (
            <p className="mt-0.5 truncate pl-6 text-[12px] text-[#8E8E93]">{secondaryLine}</p>
          )}
        </div>

        <DesktopInlineEntityActions
          entity={entity}
          entityName={row.name}
          rowActionable={rowActionable}
          canMergeRow={rowActionable && canMergeActive}
          canDeleteRow={rowActionable && row.usageCount === 0}
          deleteTitle={deleteTitle}
          onEdit={onEdit}
          onMerge={onMerge}
          onArchive={onArchive}
          onDelete={onDelete}
        />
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
              {row.primaryLabel}
            </span>
            <EntityMetadataBadges entity={entity} />
            <span
              title={usageTitle}
              data-entity-usage-pill="true"
              className="inline-flex h-[20px] shrink-0 items-center rounded-full bg-[#F2F3F6] px-2 text-[11px] font-semibold tabular-nums text-[#52525B]"
            >
              {usagePillText}
            </span>
          </div>
          {secondaryLine && (
            <p className="mt-0.5 truncate pl-5.5 text-[12px] text-[#8E8E93]">{secondaryLine}</p>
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
}

interface ActiveEntitiesCatalogSectionProps {
  activeCategory: EntityType;
  categoryTabLabel: string;
  activeRows: readonly EntityDisplayRow[];
  totalActiveCount: number;
  hasActiveFilter: boolean;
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
  totalActiveCount,
  hasActiveFilter,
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
  const canMergeActive = totalActiveCount >= 2;

  return (
    <section data-testid="active-entities-section">
      {activeRows.length === 0 ? (
        <div className="ios-card px-4 py-8 text-center text-[13px] text-[#8E8E93]">
          {hasActiveFilter && totalActiveCount > 0
            ? fmt(eDict.noMatchingEntities, { category: categoryTabLabel })
            : fmt(eDict.emptyCategory, { category: categoryTabLabel })}
        </div>
      ) : (
        <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
          {activeRows.map((row) => (
            <ActiveEntityCatalogRow
              key={row.key}
              row={row}
              activeCategory={activeCategory}
              canMergeActive={canMergeActive}
              canManageEntities={canManageEntities}
              isBusy={isBusy}
              onEdit={onEdit}
              onMerge={onMerge}
              onArchive={onArchive}
              onDelete={onDelete}
              onOpenMobileActions={onOpenMobileActions}
            />
          ))}
        </div>
      )}
    </section>
  );
}

interface ArchivedEntitiesSectionProps {
  activeCategory: EntityType;
  archivedRows: readonly EntityDisplayRow[];
  totalActiveCount: number;
  isArchivedExpanded: boolean;
  canManageEntities: boolean;
  isBusy: boolean;
  onToggleArchived: () => void;
  onRestore: (entity: EntityRecord) => void;
  onMerge: (entity: EntityRecord) => void;
  onDelete: (entity: EntityRecord) => void;
}

export function ArchivedEntitiesSection({
  activeCategory,
  archivedRows,
  totalActiveCount,
  isArchivedExpanded,
  canManageEntities,
  isBusy,
  onToggleArchived,
  onRestore,
  onMerge,
  onDelete,
}: ArchivedEntitiesSectionProps) {
  const { dict, fmt } = useI18n();
  const eDict = dict.entities;
  if (archivedRows.length === 0) return null;

  const canMergeArchived = totalActiveCount >= 1;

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
            const canMergeRow = rowActionable && canMergeArchived;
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
                <div className="flex min-w-0 flex-wrap items-center gap-2 opacity-75">
                  <EntityTypeIcon
                    entityType={activeCategory}
                    className="h-4 w-4 shrink-0 text-[#8E8E93]"
                  />
                  <span className="truncate text-[14px] font-medium text-[#52525B]">
                    {row.primaryLabel}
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
                    className="inline-flex min-h-[36px] md:min-h-[30px] items-center gap-1 rounded-[8px] border border-black/[0.08] bg-[#F2F3F6] px-2.5 py-1 text-[12px] font-semibold text-[#1C1C1E] transition hover:bg-[#E5E5EA] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <RotateCcw className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                    <span>{eDict.actionRestore}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!canMergeRow}
                    title={eDict.actionMerge}
                    aria-label={`${eDict.actionMerge} ${row.name}`}
                    data-archived-merge-btn={entity.entity_id}
                    onClick={() => onMerge(entity)}
                    className="inline-flex min-h-[36px] md:min-h-[30px] items-center gap-1 rounded-[8px] border border-black/[0.08] bg-white px-2.5 py-1 text-[12px] font-semibold text-[#007AFF] transition hover:bg-[#007AFF]/10 disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <GitMerge className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                    <span>{eDict.actionMerge}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!canDeleteRow}
                    title={deleteTitle}
                    aria-label={`${eDict.actionDelete} ${row.name}`}
                    data-archived-delete-btn={entity.entity_id}
                    onClick={() => onDelete(entity)}
                    className="inline-flex min-h-[36px] min-w-[36px] md:min-h-[30px] md:min-w-[30px] items-center justify-center rounded-[8px] text-[#8E8E93] transition hover:bg-[#FEE2E2] hover:text-[#DC2626] disabled:cursor-not-allowed disabled:opacity-30"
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
