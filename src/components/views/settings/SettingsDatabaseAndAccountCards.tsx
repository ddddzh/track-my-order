import {
  ChevronRight,
  Database,
  ExternalLink,
  FolderInput,
  FolderOpen,
  Image as ImageIcon,
  Info,
  LogOut,
  Pencil,
  Share2,
  Trash2,
} from 'lucide-react';
import type {
  DatabaseMeta,
  GoogleUserProfile,
  WorkspaceDescriptor,
} from '../../../types/domain';
import type { WorkspaceSyncState } from '../../../store/storeTypes';
import { getTotalCachedUnsyncedCountForAccount } from '../../../lib/snapshotCache';
import {
  getDriveFolderUrl,
  getSpreadsheetEditUrl,
  getWorkspaceDisplayName,
} from '../../../lib/workspaceUrl';
import { useI18n } from '../../../i18n';

interface SettingsActiveDatabaseSectionProps {
  activeWorkspace: WorkspaceDescriptor;
  meta: DatabaseMeta;
  onCloseWorkspace: () => void;
  onOpenInfo: () => void;
  onOpenShare: () => void;
  onOpenRename: () => void;
  onOpenMove: () => void;
  onOpenTrash: () => void;
}

export function SettingsActiveDatabaseSection({
  activeWorkspace,
  meta,
  onCloseWorkspace,
  onOpenInfo,
  onOpenShare,
  onOpenRename,
  onOpenMove,
  onOpenTrash,
}: SettingsActiveDatabaseSectionProps) {
  const { dict } = useI18n();
  const displayName = getWorkspaceDisplayName(activeWorkspace);
  const isDedicatedFolder = Boolean(activeWorkspace.isDedicatedRootFolder);
  const dedicatedRootFolderId = isDedicatedFolder
    ? activeWorkspace.rootFolderId || meta.root_folder_id || ''
    : '';
  const imagesFolderId = activeWorkspace.imagesFolderId || meta.images_folder_id || '';
  const canRename = activeWorkspace.canRename ?? activeWorkspace.canEdit;
  const canMove = Boolean(
    isDedicatedFolder && (activeWorkspace.canMove ?? activeWorkspace.isOwner === true),
  );
  const canTrash = activeWorkspace.canTrash ?? activeWorkspace.isOwner === true;

  return (
    <section>
      <h2 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
        {dict.settings.secActiveDb}
      </h2>
      <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-4 py-3.5">
          <div className="min-w-0">
            <div className="truncate text-[15px] font-semibold text-[#1C1C1E]">{displayName}</div>
            <div className="mt-0.5 text-[12px] text-[#8E8E93]">
              {activeWorkspace.canEdit ? dict.settings.googleRw : dict.settings.googleRo}
            </div>
          </div>
          <button
            type="button"
            onClick={onCloseWorkspace}
            className="shrink-0 rounded-full bg-[#007AFF]/10 px-3 py-1.5 text-[13px] font-semibold text-[#007AFF]"
          >
            {dict.settings.switchDb}
          </button>
        </div>

        {activeWorkspace.mode === 'google' && (
          <>
            <button
              type="button"
              onClick={onOpenInfo}
              className="flex w-full items-center justify-between px-4 py-3.5 text-left text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
            >
              <span className="flex items-center gap-2.5">
                <Info className="h-4 w-4 text-[#007AFF]" />
                <span>{dict.settings.infoDbRow}</span>
              </span>
              <ChevronRight className="h-4 w-4 text-[#C7C7CC]" />
            </button>

            <button
              type="button"
              onClick={onOpenShare}
              className="flex w-full items-center justify-between px-4 py-3.5 text-left text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
            >
              <span className="flex items-center gap-2.5">
                <Share2 className="h-4 w-4 text-[#007AFF]" />
                <span>{dict.settings.shareDbRow}</span>
              </span>
              <ChevronRight className="h-4 w-4 text-[#C7C7CC]" />
            </button>

            {canRename && (
              <button
                type="button"
                onClick={onOpenRename}
                className="flex w-full items-center justify-between px-4 py-3.5 text-left text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
              >
                <span className="flex items-center gap-2.5">
                  <Pencil className="h-4 w-4 text-[#5856D6]" />
                  <span>{dict.settings.renameDbRow}</span>
                </span>
                <ChevronRight className="h-4 w-4 text-[#C7C7CC]" />
              </button>
            )}

            {canMove && (
              <button
                type="button"
                onClick={onOpenMove}
                className="flex w-full items-center justify-between px-4 py-3.5 text-left text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
              >
                <span className="flex items-center gap-2.5">
                  <FolderInput className="h-4 w-4 text-[#FF9500]" />
                  <span>{dict.settings.moveDbRow}</span>
                </span>
                <ChevronRight className="h-4 w-4 text-[#C7C7CC]" />
              </button>
            )}

            {dedicatedRootFolderId && (
              <a
                href={getDriveFolderUrl(dedicatedRootFolderId)}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between px-4 py-3.5 text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
              >
                <span className="flex items-center gap-2.5">
                  <FolderOpen className="h-4 w-4 text-[#FF9500]" />
                  <span>{dict.settings.openRootFolder}</span>
                </span>
                <ExternalLink className="h-4 w-4 text-[#C7C7CC]" />
              </a>
            )}

            <a
              href={getSpreadsheetEditUrl(activeWorkspace.id)}
              target="_blank"
              rel="noreferrer"
              className="flex items-center justify-between px-4 py-3.5 text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
            >
              <span className="flex items-center gap-2.5">
                <Database className="h-4 w-4 text-[#34C759]" />
                <span>{dict.settings.openSheetShare}</span>
              </span>
              <ExternalLink className="h-4 w-4 text-[#C7C7CC]" />
            </a>

            {imagesFolderId && (
              <a
                href={getDriveFolderUrl(imagesFolderId)}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between px-4 py-3.5 text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
              >
                <span className="flex items-center gap-2.5">
                  <ImageIcon className="h-4 w-4 text-[#30B0C7]" />
                  <span>{dict.settings.openImagesFolder}</span>
                </span>
                <ExternalLink className="h-4 w-4 text-[#C7C7CC]" />
              </a>
            )}

            {canTrash && (
              <button
                type="button"
                onClick={onOpenTrash}
                className="flex w-full items-center justify-between px-4 py-3.5 text-left text-[14px] font-medium text-[#FF3B30] hover:bg-[#FF3B30]/[0.04]"
              >
                <span className="flex items-center gap-2.5">
                  <Trash2 className="h-4 w-4" />
                  <span>{dict.settings.trashDbRow}</span>
                </span>
                <ChevronRight className="h-4 w-4 text-[#C7C7CC]" />
              </button>
            )}
          </>
        )}
      </div>
    </section>
  );
}

interface SettingsAccountSectionProps {
  workspaceId: string;
  userProfile: GoogleUserProfile | null;
  staySignedIn: boolean;
  sessionExpired: boolean;
  syncState: WorkspaceSyncState;
  unsyncedCount: number;
  busyMessage: string | null;
  onSyncActiveWorkspace: () => Promise<void>;
  onSignOut: () => void;
  onSetStaySignedIn: (value: boolean) => void;
}

export function SettingsAccountSection({
  workspaceId,
  userProfile,
  staySignedIn,
  sessionExpired,
  syncState,
  unsyncedCount,
  busyMessage,
  onSyncActiveWorkspace,
  onSignOut,
  onSetStaySignedIn,
}: SettingsAccountSectionProps) {
  const { dict, fmt } = useI18n();

  const handleSignOutClick = () => {
    const totalUnsynced = getTotalCachedUnsyncedCountForAccount(userProfile?.email, {
      workspaceId,
      unsyncedCount,
    });
    if (
      totalUnsynced > 0 &&
      typeof window !== 'undefined' &&
      typeof window.confirm === 'function' &&
      !window.confirm(fmt(dict.sync.unsyncedSignOutConfirm, { count: totalUnsynced }))
    ) {
      return;
    }
    onSignOut();
  };

  const handleStaySignedInToggle = () => {
    const totalUnsynced = getTotalCachedUnsyncedCountForAccount(userProfile?.email, {
      workspaceId,
      unsyncedCount,
    });
    if (
      staySignedIn &&
      totalUnsynced > 0 &&
      typeof window !== 'undefined' &&
      typeof window.confirm === 'function' &&
      !window.confirm(fmt(dict.sync.unsyncedStaySignedInOffConfirm, { count: totalUnsynced }))
    ) {
      return;
    }
    onSetStaySignedIn(!staySignedIn);
  };

  return (
    <section>
      <h2 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
        {dict.settings.secAccount}
      </h2>
      <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-4 py-3.5">
          <div className="min-w-0">
            <div className="truncate text-[14px] font-semibold text-[#1C1C1E]">
              {userProfile?.name || 'Google'}
            </div>
            <div className="truncate text-[12px] text-[#8E8E93]">{userProfile?.email}</div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {(sessionExpired || unsyncedCount > 0 || syncState === 'error') && (
              <button
                type="button"
                disabled={Boolean(busyMessage) || syncState === 'syncing'}
                onClick={() => void onSyncActiveWorkspace()}
                className="rounded-full bg-[#007AFF]/12 px-3 py-1.5 text-[13px] font-semibold text-[#007AFF] disabled:opacity-50"
              >
                {unsyncedCount > 0
                  ? fmt(dict.sync.pendingSyncShort, { count: unsyncedCount })
                  : dict.app.sync}
              </button>
            )}
            <button
              type="button"
              onClick={handleSignOutClick}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#FF3B30]/10 px-3 py-1.5 text-[13px] font-semibold text-[#FF3B30]"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>{dict.settings.signOut}</span>
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div className="min-w-0">
            <div className="text-[14px] font-medium text-[#1C1C1E]">
              {dict.settings.staySignedInTitle}
            </div>
            <p className="mt-0.5 text-[12px] leading-relaxed text-[#8E8E93]">
              {dict.settings.staySignedInDesc}
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={staySignedIn}
            aria-label={dict.settings.staySignedInTitle}
            onClick={handleStaySignedInToggle}
            className={`relative inline-flex h-[28px] w-[46px] shrink-0 items-center rounded-full transition-colors ${
              staySignedIn ? 'bg-[#34C759]' : 'bg-[#E5E5EA]'
            }`}
          >
            <span
              className={`inline-block h-[24px] w-[24px] transform rounded-full bg-white shadow-sm transition-transform ${
                staySignedIn ? 'translate-x-[20px]' : 'translate-x-[2px]'
              }`}
            />
          </button>
        </div>
      </div>
    </section>
  );
}
