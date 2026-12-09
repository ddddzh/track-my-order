import { useState } from 'react';
import {
  BarChart3,
  BookOpen,
  ChevronRight,
  Database,
  ExternalLink,
  FileDown,
  FolderCog,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  KeyRound,
  LogOut,
  RotateCcw,
  Share2,
  Smartphone,
  Table2,
} from 'lucide-react';
import { isIosStandalonePwa } from '../../lib/google/auth';
import { getDriveFolderUrl, getSpreadsheetEditUrl } from '../../lib/google/driveClient';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { DatabaseInspector } from '../workspace/DatabaseInspector';
import { SetupGuidePanel } from '../workspace/SetupGuidePanel';
import { WorkspaceManageModal } from '../workspace/WorkspaceManageModal';
import { StatsPanel } from './StatsPanel';

export function SettingsView() {
  const { locale, dict, setLocale } = useI18n();
  const {
    activeWorkspace,
    snapshot,
    isAuthenticated,
    userProfile,
    setConfigModalOpen,
    setImportSheetOpen,
    closeWorkspace,
    resetDemoWorkspace,
    signOut,
    openShareModal,
  } = useAppStore();

  const [subPage, setSubPage] = useState<'main' | 'stats' | 'inspector' | 'guide'>('main');
  const [manageOpen, setManageOpen] = useState(false);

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

  return (
    <div className="space-y-6">
      <div className="hidden lg:block">
        <h1 className="text-[28px] font-bold tracking-tight text-[#1C1C1E]">{dict.nav.settings}</h1>
        <p className="mt-0.5 text-[14px] text-[#8E8E93]">{dict.settings.subtitle}</p>
      </div>

      {/* Active Database Card */}
      <section>
        <h2 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
          {dict.settings.secActiveDb}
        </h2>
        <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-4 py-3.5">
            <div className="min-w-0">
              <div className="truncate text-[15px] font-semibold text-[#1C1C1E]">
                {activeWorkspace.name}
              </div>
              <div className="mt-0.5 text-[12px] text-[#8E8E93]">
                {activeWorkspace.mode === 'google'
                  ? activeWorkspace.canEdit
                    ? dict.settings.googleRw
                    : dict.settings.googleRo
                  : dict.settings.demoDesc}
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
                onClick={() => openShareModal(activeWorkspace)}
                className="flex w-full items-center justify-between px-4 py-3.5 text-left text-[14px] font-medium text-[#007AFF] hover:bg-black/[0.02]"
              >
                <span className="flex items-center gap-2.5">
                  <Share2 className="h-4 w-4 text-[#007AFF]" />
                  {dict.settings.shareDbRow}
                </span>
                <ChevronRight className="h-4 w-4 text-[#C7C7CC]" />
              </button>
              <button
                type="button"
                onClick={() => setManageOpen(true)}
                className="flex w-full items-center justify-between px-4 py-3.5 text-left text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
              >
                <span className="flex items-center gap-2.5">
                  <FolderCog className="h-4 w-4 text-[#5856D6]" />
                  {dict.settings.manageDbRow}
                </span>
                <ChevronRight className="h-4 w-4 text-[#C7C7CC]" />
              </button>
              <a
                href={getSpreadsheetEditUrl(activeWorkspace.id)}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between px-4 py-3.5 text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
              >
                <span className="flex items-center gap-2.5">
                  <Database className="h-4 w-4 text-[#34C759]" />
                  {dict.settings.openSheetShare}
                </span>
                <ExternalLink className="h-4 w-4 text-[#C7C7CC]" />
              </a>
              {(snapshot.meta.root_folder_id || activeWorkspace.rootFolderId) && (
                <a
                  href={getDriveFolderUrl(
                    snapshot.meta.root_folder_id || activeWorkspace.rootFolderId || '',
                  )}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-between px-4 py-3.5 text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
                >
                  <span className="flex items-center gap-2.5">
                    <FolderOpen className="h-4 w-4 text-[#FF9500]" />
                    {dict.settings.openRootFolder}
                  </span>
                  <ExternalLink className="h-4 w-4 text-[#C7C7CC]" />
                </a>
              )}
              {(snapshot.meta.images_folder_id || activeWorkspace.imagesFolderId) && (
                <a
                  href={getDriveFolderUrl(
                    snapshot.meta.images_folder_id || activeWorkspace.imagesFolderId || '',
                  )}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-between px-4 py-3.5 text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
                >
                  <span className="flex items-center gap-2.5">
                    <ImageIcon className="h-4 w-4 text-[#30B0C7]" />
                    {dict.settings.openImagesFolder}
                  </span>
                  <ExternalLink className="h-4 w-4 text-[#C7C7CC]" />
                </a>
              )}
            </>
          )}

          {activeWorkspace.mode === 'demo' && (
            <button
              type="button"
              onClick={resetDemoWorkspace}
              className="flex w-full items-center justify-between px-4 py-3.5 text-left text-[14px] text-[#007AFF] hover:bg-black/[0.02]"
            >
              <span className="flex items-center gap-2.5">
                <RotateCcw className="h-4 w-4" />
                {dict.settings.resetDemo}
              </span>
              <ChevronRight className="h-4 w-4 text-[#C7C7CC]" />
            </button>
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
            {dict.app.language}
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
                {dict.settings.importMarkdownRow}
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
              {dict.settings.statsRow}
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
              {dict.settings.inspectorRow}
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
              {dict.settings.gcpConfigRow}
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
              {dict.settings.gcpGuideRow}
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

      {/* Account */}
      {isAuthenticated && (
        <section className="ios-card overflow-hidden">
          <div className="flex items-center justify-between px-4 py-3.5">
            <div className="min-w-0">
              <div className="truncate text-[14px] font-semibold text-[#1C1C1E]">
                {userProfile?.name || 'Google'}
              </div>
              <div className="truncate text-[12px] text-[#8E8E93]">{userProfile?.email}</div>
            </div>
            <button
              type="button"
              onClick={signOut}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#FF3B30]/10 px-3 py-1.5 text-[13px] font-semibold text-[#FF3B30]"
            >
              <LogOut className="h-3.5 w-3.5" />
              {dict.settings.signOut}
            </button>
          </div>
        </section>
      )}
      <WorkspaceManageModal
        workspace={manageOpen ? activeWorkspace : null}
        onClose={() => setManageOpen(false)}
      />
    </div>
  );
}
