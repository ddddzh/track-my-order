import { useMemo, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  ChevronRight,
  Database,
  ExternalLink,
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
  Tags,
  Trash2,
} from 'lucide-react';
import type { EntityType } from '../../types/domain';
import { isIosStandalonePwa } from '../../lib/google/auth';
import { getDriveFolderUrl, getSpreadsheetEditUrl } from '../../lib/google/driveClient';
import { countReconciliationIssuesByType } from '../../lib/google/schema';
import { getTotalCachedUnsyncedCountForAccount } from '../../lib/snapshotCache';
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
import { EntitiesManagerPanel } from './EntitiesManagerPanel';
import { StatsPanel } from './StatsPanel';

export type SettingsSubPage = 'main' | 'entities' | 'stats' | 'inspector' | 'guide';

export interface SettingsViewSessionState {
  subPage: SettingsSubPage;
}

const settingsSessionByWorkspace = new Map<string, SettingsViewSessionState>();

/** Reads persisted SettingsView sub-page state for a workspace across tab switches. */
export function getSettingsViewSessionState(
  workspaceId: string,
): SettingsViewSessionState | undefined {
  return settingsSessionByWorkspace.get(workspaceId);
}

/** Persists a SettingsView session state patch for a workspace. */
export function setSettingsViewSessionState(
  workspaceId: string,
  patch: Partial<SettingsViewSessionState>,
): SettingsViewSessionState {
  const prev = settingsSessionByWorkspace.get(workspaceId) ?? { subPage: 'main' };
  const next: SettingsViewSessionState = { ...prev, ...patch };
  settingsSessionByWorkspace.set(workspaceId, next);
  return next;
}

/** Resets persisted SettingsView session state for one workspace (or all workspaces). */
export function resetSettingsViewSessionState(workspaceId?: string): void {
  if (workspaceId) {
    settingsSessionByWorkspace.delete(workspaceId);
  } else {
    settingsSessionByWorkspace.clear();
  }
}

export interface SettingsViewProps {
  /** Optional initial sub-page (overrides persisted session state when explicitly provided). */
  initialSubPage?: SettingsSubPage;
  /** Optional initial category when opening the Entities sub-page. */
  initialEntitiesCategory?: EntityType;
}

export function SettingsView({
  initialSubPage,
  initialEntitiesCategory,
}: SettingsViewProps = {}) {
  const { locale, dict, setLocale, fmt } = useI18n();
  const {
    activeWorkspace,
    snapshot,
    isAuthenticated,
    userProfile,
    staySignedIn,
    sessionExpired,
    syncState,
    unsyncedCount,
    busyMessage,
    setConfigModalOpen,
    setStaySignedIn,
    syncActiveWorkspace,
    closeWorkspace,
    signOut,
    openShareModal,
  } = useAppStore();

  const workspaceId = activeWorkspace?.id ?? '';
  const persisted = workspaceId ? getSettingsViewSessionState(workspaceId) : undefined;

  const [subPage, setSubPageState] = useState<SettingsSubPage>(
    () => initialSubPage ?? persisted?.subPage ?? 'main',
  );
  const [trackedWorkspaceId, setTrackedWorkspaceId] = useState(workspaceId);
  if (workspaceId !== trackedWorkspaceId) {
    setTrackedWorkspaceId(workspaceId);
    const nextPersisted = workspaceId ? getSettingsViewSessionState(workspaceId) : undefined;
    setSubPageState(initialSubPage ?? nextPersisted?.subPage ?? 'main');
  }

  const [infoOpen, setInfoOpen] = useState(false);
  const [renameOpen, setRenameOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [trashOpen, setTrashOpen] = useState(false);

  const totalReconcileCount = useMemo(() => {
    if (!snapshot) return 0;
    const counts = countReconciliationIssuesByType(snapshot);
    return counts.merchant + counts.carrier + counts.payment_card;
  }, [snapshot]);

  const setSubPage = (next: SettingsSubPage) => {
    setSubPageState(next);
    if (workspaceId) {
      setSettingsViewSessionState(workspaceId, { subPage: next });
    }
  };

  if (!activeWorkspace || !snapshot) return null;

  if (subPage === 'entities') {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => setSubPage('main')}
          className="text-[14px] font-semibold text-[#007AFF]"
        >
          {dict.entities.back}
        </button>
        <EntitiesManagerPanel initialCategory={initialEntitiesCategory} />
      </div>
    );
  }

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

      {/* Tools, Analytics & Config */}
      <section>
        <h2 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
          {dict.settings.secTools}
        </h2>
        <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
          <button
            type="button"
            data-settings-entities-entry="true"
            onClick={() => setSubPage('entities')}
            className="flex w-full items-center justify-between gap-2 px-4 py-3.5 text-left text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <Tags className="h-4 w-4 shrink-0 text-[#007AFF]" aria-hidden="true" />
              <span className="truncate">{dict.settings.entitiesRow}</span>
            </span>
            <span className="flex shrink-0 items-center gap-1.5">
              {totalReconcileCount > 0 && (
                <span
                  data-settings-reconcile-badge="true"
                  className="inline-flex h-[20px] min-w-[20px] items-center justify-center rounded-full bg-[#FEF3C7] px-1.5 text-[11px] font-semibold tabular-nums text-[#B45309]"
                >
                  {totalReconcileCount}
                </span>
              )}
              <ChevronRight className="h-4 w-4 text-[#C7C7CC]" aria-hidden="true" />
            </span>
          </button>

          <button
            type="button"
            data-settings-stats-entry="true"
            onClick={() => setSubPage('stats')}
            className="flex w-full items-center justify-between px-4 py-3.5 text-left text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
          >
            <span className="flex items-center gap-2.5">
              <BarChart3 className="h-4 w-4 text-[#5856D6]" aria-hidden="true" />
              <span>{dict.settings.statsRow}</span>
            </span>
            <ChevronRight className="h-4 w-4 text-[#C7C7CC]" aria-hidden="true" />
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
                {(sessionExpired || unsyncedCount > 0 || syncState === 'error') && (
                  <button
                    type="button"
                    disabled={Boolean(busyMessage) || syncState === 'syncing'}
                    onClick={() => void syncActiveWorkspace()}
                    className="rounded-full bg-[#007AFF]/12 px-3 py-1.5 text-[13px] font-semibold text-[#007AFF] disabled:opacity-50"
                  >
                    {unsyncedCount > 0
                      ? fmt(dict.sync.pendingSyncShort, { count: unsyncedCount })
                      : dict.app.sync}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    const totalUnsynced = getTotalCachedUnsyncedCountForAccount(
                      userProfile?.email,
                      { workspaceId: activeWorkspace?.id, unsyncedCount },
                    );
                    if (
                      totalUnsynced > 0 &&
                      typeof window !== 'undefined' &&
                      typeof window.confirm === 'function' &&
                      !window.confirm(
                        fmt(dict.sync.unsyncedSignOutConfirm, { count: totalUnsynced }),
                      )
                    ) {
                      return;
                    }
                    signOut();
                  }}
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
                onClick={() => {
                  const totalUnsynced = getTotalCachedUnsyncedCountForAccount(
                    userProfile?.email,
                    { workspaceId: activeWorkspace?.id, unsyncedCount },
                  );
                  if (
                    staySignedIn &&
                    totalUnsynced > 0 &&
                    typeof window !== 'undefined' &&
                    typeof window.confirm === 'function' &&
                    !window.confirm(
                      fmt(dict.sync.unsyncedStaySignedInOffConfirm, { count: totalUnsynced }),
                    )
                  ) {
                    return;
                  }
                  setStaySignedIn(!staySignedIn);
                }}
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
