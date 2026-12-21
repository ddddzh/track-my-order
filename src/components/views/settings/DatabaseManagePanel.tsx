import { useState } from 'react';
import {
  AlertTriangle,
  ChevronRight,
  FolderInput,
  Lock,
  Pencil,
  Trash2,
} from 'lucide-react';
import type { DatabaseMeta, SchemaMigrationStatus, WorkspaceDescriptor } from '../../../types/domain';
import {
  deriveWorkspaceAccessSummary,
  type WorkspaceAccessSummary,
} from '../../../lib/workspaceAccessState';
import {
  getWorkspaceDisplayName,
  getWorkspaceLocationText,
} from '../../../lib/workspaceUrl';
import { useI18n } from '../../../i18n';
import { useAppStore } from '../../../store/useAppStore';
import { lazyComponent } from '../../ui/LazyBoundary';
import {
  resolveWorkspaceDriveUrls,
  WorkspaceDriveSimpleList,
} from '../../workspace/WorkspaceDriveLinks';

const WorkspaceRenameModal = lazyComponent(() =>
  import('../../workspace/WorkspaceActionModals').then((m) => m.WorkspaceRenameModal),
);
const WorkspaceMoveModal = lazyComponent(() =>
  import('../../workspace/WorkspaceActionModals').then((m) => m.WorkspaceMoveModal),
);
const WorkspaceDeleteModal = lazyComponent(() =>
  import('../../workspace/WorkspaceActionModals').then((m) => m.WorkspaceDeleteModal),
);

function DatabaseProtectionBanner({
  access,
  mismatches,
}: {
  access: WorkspaceAccessSummary;
  mismatches?: SchemaMigrationStatus['mismatches'];
}) {
  const { dict } = useI18n();
  const dDict = dict.settings.dbManage;

  if (access.isSchemaLocked) {
    return (
      <div
        data-db-protection-banner="schema"
        className="flex items-start gap-2.5 rounded-2xl bg-[#FEF3C7] px-3.5 py-3 text-[12.5px] leading-relaxed text-[#92400E]"
      >
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706]" aria-hidden="true" />
        <div className="min-w-0 space-y-0.5">
          <div className="font-semibold">{dDict.bannerSchemaTitle}</div>
          <p>
            {access.isHeaderValidationFailed ? dDict.bannerSchemaHeader : dDict.bannerSchemaLegacy}
          </p>
          {access.isHeaderValidationFailed && mismatches?.length ? (
            <p className="text-[11.5px] opacity-85">
              {mismatches.map((m) => `${m.tab}: ${m.reason}`).join(' · ')}
            </p>
          ) : null}
        </div>
      </div>
    );
  }

  if (!access.isEffectiveWritable) {
    return (
      <div
        data-db-protection-banner="readonly"
        className="flex items-center gap-2.5 rounded-2xl bg-[#F2F3F6] px-3.5 py-3 text-[12.5px] font-medium text-[#52525B]"
      >
        <Lock className="h-4 w-4 shrink-0 text-[#71717A]" aria-hidden="true" />
        <span>{dDict.bannerSharedRo}</span>
      </div>
    );
  }

  return null;
}

function DatabaseGoogleActionsAndLinks({
  activeWorkspace,
  meta,
  access,
  onOpenRename,
  onOpenMove,
  onOpenTrash,
}: {
  activeWorkspace: WorkspaceDescriptor;
  meta: DatabaseMeta;
  access: WorkspaceAccessSummary;
  onOpenRename: () => void;
  onOpenMove: () => void;
  onOpenTrash: () => void;
}) {
  const { dict } = useI18n();
  const dDict = dict.settings.dbManage;
  if (activeWorkspace.mode !== 'google') return null;
  const driveUrls = resolveWorkspaceDriveUrls(activeWorkspace, meta, access.isDedicatedFolder);

  return (
    <>
      {(access.canRename || access.canMove) && (
        <section>
          <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
            {dDict.secOrganize}
          </h3>
          <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
            {access.canRename && (
              <button
                type="button"
                data-db-rename-btn="true"
                onClick={onOpenRename}
                className="flex w-full items-center justify-between px-4 py-3.5 text-left text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
              >
                <span className="flex items-center gap-2.5">
                  <Pencil className="h-4 w-4 text-[#5856D6]" aria-hidden="true" />
                  <span>{dDict.renameRow}</span>
                </span>
                <ChevronRight className="h-4 w-4 text-[#C7C7CC]" aria-hidden="true" />
              </button>
            )}
            {access.canMove && (
              <button
                type="button"
                data-db-move-btn="true"
                onClick={onOpenMove}
                className="flex w-full items-center justify-between px-4 py-3.5 text-left text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
              >
                <span className="flex items-center gap-2.5">
                  <FolderInput className="h-4 w-4 text-[#FF9500]" aria-hidden="true" />
                  <span>{dDict.moveRow}</span>
                </span>
                <ChevronRight className="h-4 w-4 text-[#C7C7CC]" aria-hidden="true" />
              </button>
            )}
          </div>
        </section>
      )}

      <section>
        <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
          {dDict.secDriveLinks}
        </h3>
        <WorkspaceDriveSimpleList
          urls={driveUrls}
          labels={{
            sheet: dDict.openSheetRow,
            root: dDict.openRootRow,
            attachments: dDict.openAttachmentsRow,
            images: dDict.openImagesRow,
          }}
        />
      </section>

      {access.canTrash && (
        <div className="ios-card overflow-hidden">
          <button
            type="button"
            data-db-trash-btn="true"
            onClick={onOpenTrash}
            className="flex w-full items-center justify-between px-4 py-3.5 text-left text-[14px] font-semibold text-[#FF3B30] hover:bg-[#FF3B30]/[0.04]"
          >
            <span className="flex items-center gap-2.5">
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              <span>{dDict.trashRow}</span>
            </span>
            <ChevronRight className="h-4 w-4 text-[#C7C7CC]" aria-hidden="true" />
          </button>
        </div>
      )}
    </>
  );
}

export function DatabaseManagePanel() {
  const { dict, fmt } = useI18n();
  const dDict = dict.settings.dbManage;
  const { activeWorkspace, snapshot, applicationsFolder, discoveredWorkspaces, syncMeta } =
    useAppStore();

  const [renameOpen, setRenameOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);

  if (!activeWorkspace || !snapshot) return null;

  const { meta } = snapshot;
  const displayName = getWorkspaceDisplayName(activeWorkspace);
  const access = deriveWorkspaceAccessSummary(activeWorkspace, snapshot.schemaMigrationStatus, {
    isActiveWorkspace: true,
    discoveredWorkspaces,
  });

  const locationText =
    activeWorkspace.mode === 'google'
      ? getWorkspaceLocationText(activeWorkspace, {
          applicationsFolder,
          myDriveLabel: dict.connect.myDriveLabel,
          sharedWithMeLabel: dict.connect.sharedWithMeLabel,
        })
      : 'Memory';

  let accessValueText = dDict.accessSharedRo;
  if (access.accessMode === 'schema_locked_ro') accessValueText = dDict.accessSchemaRo;
  else if (access.accessMode === 'owner_rw') accessValueText = dDict.accessOwnerRw;
  else if (access.accessMode === 'shared_rw') accessValueText = dDict.accessSharedRw;

  const pendingAttCount = syncMeta.pendingAttachmentCount ?? 0;

  const tableCounts = [
    { key: 'orders', label: dDict.countOrders, value: String(snapshot.orders.length) },
    { key: 'items', label: dDict.countItems, value: String(snapshot.items.length) },
    { key: 'parcels', label: dDict.countParcels, value: String(snapshot.shipments.length) },
    { key: 'returns', label: dDict.countReturns, value: String(snapshot.returns.length) },
    {
      key: 'attachments',
      label: dDict.countAttachments,
      value: `${snapshot.attachments.length}${
        pendingAttCount > 0 ? fmt(dDict.countPendingSuffix, { count: pendingAttCount }) : ''
      }`,
    },
    {
      key: 'entities',
      label: dDict.countEntities,
      value: String((snapshot.entities ?? []).length),
    },
  ];

  return (
    <div data-testid="database-manage-panel" className="space-y-5">
      <h2 className="text-[20px] font-bold tracking-tight text-[#1C1C1E]">{dDict.title}</h2>

      <DatabaseProtectionBanner
        access={access}
        mismatches={snapshot.schemaMigrationStatus?.mismatches}
      />

      <section>
        <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
          {dDict.secOverview}
        </h3>
        <div className="ios-card divide-y divide-black/[0.06] overflow-hidden text-[13.5px]">
          <div className="flex items-start justify-between gap-3 px-4 py-3">
            <span className="shrink-0 text-[#8E8E93]">{dDict.nameLabel}</span>
            <span className="text-right font-semibold text-[#1C1C1E]">{displayName}</span>
          </div>
          <div className="flex items-start justify-between gap-3 px-4 py-3">
            <span className="shrink-0 text-[#8E8E93]">{dDict.structureLabel}</span>
            <span className="text-right font-medium text-[#1C1C1E]">
              {access.isDedicatedFolder ? dDict.structureFolder : dDict.structureSheet}
            </span>
          </div>
          <div className="flex items-start justify-between gap-3 px-4 py-3">
            <span className="shrink-0 text-[#8E8E93]">{dDict.locationLabel}</span>
            <span className="text-right font-medium text-[#1C1C1E]">{locationText}</span>
          </div>
          <div className="flex items-start justify-between gap-3 px-4 py-3">
            <span className="shrink-0 text-[#8E8E93]">{dDict.accessLabel}</span>
            <span
              data-db-manage-access-level="true"
              className={`text-right font-semibold ${
                access.isSchemaLocked ? 'text-[#B45309]' : 'text-[#1C1C1E]'
              }`}
            >
              {accessValueText}
            </span>
          </div>
          <div className="flex items-start justify-between gap-3 px-4 py-3">
            <span className="shrink-0 text-[#8E8E93]">{dDict.schemaVerLabel}</span>
            <span className="font-mono text-[12.5px] font-medium text-[#52525B]">
              v{meta.schema_version}
            </span>
          </div>
        </div>
      </section>

      <section>
        <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
          {dDict.secCounts}
        </h3>
        <div
          data-db-table-counts="true"
          className="ios-card grid grid-cols-3 divide-x divide-y divide-black/[0.06] overflow-hidden"
        >
          {tableCounts.map((item) => (
            <div key={item.key} className="px-3 py-3 text-center">
              <div className="text-[11.5px] text-[#8E8E93]">{item.label}</div>
              <div className="mt-0.5 text-[16px] font-bold tabular-nums text-[#1C1C1E]">
                {item.value}
              </div>
            </div>
          ))}
        </div>
      </section>

      <DatabaseGoogleActionsAndLinks
        activeWorkspace={activeWorkspace}
        meta={meta}
        access={access}
        onOpenRename={() => setRenameOpen(true)}
        onOpenMove={() => setMoveOpen(true)}
        onOpenTrash={() => setTrashOpen(true)}
      />

      {renameOpen && (
        <WorkspaceRenameModal workspace={activeWorkspace} onClose={() => setRenameOpen(false)} />
      )}
      {moveOpen && (
        <WorkspaceMoveModal workspace={activeWorkspace} onClose={() => setMoveOpen(false)} />
      )}
      {trashOpen && (
        <WorkspaceDeleteModal
          workspace={activeWorkspace}
          mode="trash"
          onClose={() => setTrashOpen(false)}
        />
      )}
    </div>
  );
}
