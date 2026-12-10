import { useState } from 'react';
import {
  BarChart3,
  BookOpen,
  ChevronRight,
  Database,
  ExternalLink,
  FileDown,
  FolderInput,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Info,
  KeyRound,
  LogOut,
  Pencil,
  Share2,
  Smartphone,
  Table2,
  Trash2,
} from 'lucide-react';
import { isIosStandalonePwa } from '../../lib/google/auth';
import { getDriveFolderUrl, getSpreadsheetEditUrl } from '../../lib/google/driveClient';
import { getWorkspaceDisplayName } from '../../lib/workspaceUrl';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { DatabaseInspector } from '../workspace/DatabaseInspector';
import { SetupGuidePanel } from '../workspace/SetupGuidePanel';
import {
  WorkspaceDeleteModal,
  WorkspaceMoveModal,
  WorkspaceRenameModal,
} from '../workspace/WorkspaceActionModals';
import { WorkspaceInfoModal } from '../workspace/WorkspaceInfoModal';
import { StatsPanel } from './StatsPanel';

export function SettingsView() {
  const { locale, dict, setLocale } = useI18n();
  const {
    activeWorkspace,
    snapshot,
    isAuthenticated,
    userProfile,
    staySignedIn,
    sessionExpired,
    busyMessage,
    setConfigModalOpen,
    setImportSheetOpen,
    setStaySignedIn,
    reconnectGoogle,
    closeWorkspace,
    signOut,
    openShareModal,
  } = useAppStore();

  const [subPage, setSubPage] = useState<'main' | 'stats' | 'inspector' | 'guide'>('main');
  const [infoOpen, setInfoOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);

  if (!activeWorkspace || !snapshot) return null;

  if (subPage === 'stats') {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => setSubPage('main')}
          className="text-[14px] font-semibold text-[#007AFF]"
        >
          {dict.stats.back}
        </button>
        <StatsPanel />
      </div>
    );
  }

  if (subPage === 'inspector') {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => setSubPage('main')}
          className="text-[14px] font-semibold text-[#007AFF]"
        >
          {dict.stats.back}
        </button>
        <DatabaseInspector />
      </div>
    );
  }

  if (subPage === 'guide') {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => setSubPage('main')}
          className="text-[14px] font-semibold text-[#007AFF]"
        >
          {dict.stats.back}
        </button>
        <SetupGuidePanel onOpenConfig={() => setConfigModalOpen(true)} />
      </div>
    );
  }

  const iosPwa = isIosStandalonePwa();
  const displayName = getWorkspaceDisplayName(activeWorkspace);
  const isDedicatedFolder = Boolean(activeWorkspace.isDedicatedRootFolder);
  const dedicatedRootFolderId = isDedicatedFolder
    ? activeWorkspace.rootFolderId || snapshot.meta.root_folder_id || ''
    : '';
  const imagesFolderId = activeWorkspace.imagesFolderId || snapshot.meta.images_folder_id || '';
  const canRename = activeWorkspace.canRename ?? activeWorkspace.canEdit;
  const canMove = Boolean(
    isDedicatedFolder && (activeWorkspace.canMove ?? activeWorkspace.isOwner === true),
  );
  const canTrash = activeWorkspace.canTrash ?? activeWorkspace.isOwner === true;

  return (
    <div className="space-y-6">
      <div className="hidden lg:block">
        <h1 className="text-[28px] font-bold tracking-tight text-[#1C1C1E]">{dict.nav.settings}</h1>
        <p className="mt-0.5 text-[14px] text-[#8E8E93]">{dict.settings.subtitle}</p>
      </div>

      {/* Active Database Card — Split Direct Quick Entries */}
      <section>
        <h2 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
          {dict.settings.secActiveDb}
        </h2>
        <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-4 py-3.5">
            <div className="min-w-0">
              <div className="truncate text-[15px] font-semibold text-[#1C1C1E]">
                {displayName}
              </div>
              <div className="mt-0.5 text-[12px] text-[#8E8E93]">
                {activeWorkspace.canEdit ? dict.settings.googleRw : dict.settings.googleRo}
              </div>
            </div>
            <button
              type="button"
              onClick={closeWorkspace}
              className="shrink-0 rounded-full bg-[#007AFF]/10 px-3 py-1.5 text-[13px] font-semibold text-[#007AFF]"
            >
              {dict.settings.switchDb}
            </button>
          </div>

          {activeWorkspace.mode === 'google' && (
            <>
              <button
                type="button"
                onClick={() => setInfoOpen(true)}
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
                onClick={() => openShareModal(activeWorkspace)}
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
                  onClick={() => setRenameOpen(true)}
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
                  onClick={() => setMoveOpen(true)}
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
                  onClick={() => setTrashOpen(true)}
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

      {/* Language Switcher */}
      <section>
        <h2 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
          {dict.settings.secLanguage}
        </h2>
        <div className="ios-card flex items-center justify-between gap-3 px-4 py-3">
          <span className="flex items-center gap-2.5 text-[14px] font-medium text-[#1C1C1E]">
            <Globe className="h-4 w-4 text-[#007AFF]" />
            <span>{dict.app.language}</span>
          </span>
          <div className="grid grid-cols-2 rounded-[10px] bg-[#E5E5EA]/70 p-0.5 text-[13px] font-medium">
            <button
              type="button"
              onClick={() => setLocale('en')}
              className={`rounded-[8px] px-3 py-1 transition ${
                locale === 'en' ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm' : 'text-[#6E6E73]'
              }`}
            >
              English
            </button>
            <button
              type="button"
              onClick={() => setLocale('zh-CN')}
              className={`rounded-[8px] px-3 py-1 transition ${
                locale === 'zh-CN'
                  ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
                  : 'text-[#6E6E73]'
              }`}
            >
              简体中文
            </button>
          </div>
        </div>
      </section>

      {/* Tools, Import & Stats */}
      <section>
        <h2 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
          {dict.settings.secTools}
        </h2>
        <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
          {activeWorkspace.canEdit && (
            <button
              type="button"
              onClick={() => setImportSheetOpen(true)}
              className="flex w-full items-center justify-between px-4 py-3.5 text-left text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
            >
              <span className="flex items-center gap-2.5">
                <FileDown className="h-4 w-4 text-[#007AFF]" />
                <span>{dict.settings.importMarkdownRow}</span>
              </span>
              <ChevronRight className="h-4 w-4 text-[#C7C7CC]" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setSubPage('stats')}
            className="flex w-full items-center justify-between px-4 py-3.5 text-left text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
          >
            <span className="flex items-center gap-2.5">
              <BarChart3 className="h-4 w-4 text-[#5856D6]" />
              <span>{dict.settings.statsRow}</span>
            </span>
            <ChevronRight className="h-4 w-4 text-[#C7C7CC]" />
          </button>

          <button
            type="button"
            onClick={() => setSubPage('inspector')}
            className="flex w-full items-center justify-between px-4 py-3.5 text-left text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
          >
            <span className="flex items-center gap-2.5">
              <Table2 className="h-4 w-4 text-[#FF9500]" />
              <span>{dict.settings.inspectorRow}</span>
            </span>
            <ChevronRight className="h-4 w-4 text-[#C7C7CC]" />
          </button>

          <button
            type="button"
            onClick={() => setConfigModalOpen(true)}
            className="flex w-full items-center justify-between px-4 py-3.5 text-left text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
          >
            <span className="flex items-center gap-2.5">
              <KeyRound className="h-4 w-4 text-[#5856D6]" />
              <span>{dict.settings.gcpConfigRow}</span>
            </span>
            <ChevronRight className="h-4 w-4 text-[#C7C7CC]" />
          </button>

          <button
            type="button"
            onClick={() => setSubPage('guide')}
            className="flex w-full items-center justify-between px-4 py-3.5 text-left text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
          >
            <span className="flex items-center gap-2.5">
              <BookOpen className="h-4 w-4 text-[#34C759]" />
              <span>{dict.settings.gcpGuideRow}</span>
            </span>
            <ChevronRight className="h-4 w-4 text-[#C7C7CC]" />
          </button>
        </div>
      </section>

      {/* iOS Safari PWA Info */}
      <section>
        <h2 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
          {dict.settings.secPwa}
        </h2>
        <div className="ios-card p-4 text-[13px] leading-relaxed text-[#6E6E73]">
          <div className="flex items-start gap-2.5">
            <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-[#007AFF]" />
            <div>
              <p className="font-semibold text-[#1C1C1E]">
                {iosPwa ? dict.settings.pwaActive : dict.settings.pwaHintTitle}
              </p>
              <p className="mt-1">{dict.settings.pwaHintBody}</p>
            </div>
          </div>
        </div>
      </section>

      {/* Account & Session */}
      {isAuthenticated && (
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
                {sessionExpired && (
                  <button
                    type="button"
                    disabled={Boolean(busyMessage)}
                    onClick={() => void reconnectGoogle()}
                    className="rounded-full bg-[#FF9500]/15 px-3 py-1.5 text-[13px] font-semibold text-[#B25E00] disabled:opacity-50"
                  >
                    {dict.app.reconnect}
                  </button>
                )}
                <button
                  type="button"
                  onClick={signOut}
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
                onClick={() => setStaySignedIn(!staySignedIn)}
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
      )}

      {/* Split Focused Modals */}
      <WorkspaceInfoModal
        workspace={infoOpen ? activeWorkspace : null}
        onClose={() => setInfoOpen(false)}
      />
      <WorkspaceRenameModal
        workspace={renameOpen ? activeWorkspace : null}
        onClose={() => setRenameOpen(false)}
      />
      <WorkspaceMoveModal
        workspace={moveOpen ? activeWorkspace : null}
        onClose={() => setMoveOpen(false)}
      />
      <WorkspaceDeleteModal
        workspace={trashOpen ? activeWorkspace : null}
        mode="trash"
        onClose={() => setTrashOpen(false)}
      />
    </div>
  );
}
