import { useMemo, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  ChevronRight,
  Globe,
  KeyRound,
  Smartphone,
  Table2,
  Tags,
} from 'lucide-react';
import type { EntityType } from '../../types/domain';
import { countReconciliationIssuesByType } from '../../lib/google/schema';
import { isIosStandalonePwa } from '../../lib/platform';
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
import {
  SettingsAccountSection,
  SettingsActiveDatabaseSection,
} from './settings/SettingsDatabaseAndAccountCards';
import {
  getSettingsViewSessionState,
  resetSettingsViewSessionState,
  setSettingsViewSessionState,
  type SettingsSubPage,
} from './settings/settingsSessionState';

export {
  getSettingsViewSessionState,
  resetSettingsViewSessionState,
  setSettingsViewSessionState,
};

interface SettingsViewProps {
  initialSubPage?: SettingsSubPage;
  initialEntitiesCategory?: EntityType;
}

function SettingsSubPageView({
  subPage,
  initialEntitiesCategory,
  entitiesBackLabel,
  defaultBackLabel,
  onBack,
  onOpenConfig,
}: {
  subPage: Exclude<SettingsSubPage, 'main'>;
  initialEntitiesCategory?: EntityType;
  entitiesBackLabel: string;
  defaultBackLabel: string;
  onBack: () => void;
  onOpenConfig: () => void;
}) {
  const backLabel = subPage === 'entities' ? entitiesBackLabel : defaultBackLabel;
  return (
    <div className="space-y-4">
      <button
        type="button"
        onClick={onBack}
        className="text-[14px] font-semibold text-[#007AFF]"
      >
        {backLabel}
      </button>
      {subPage === 'entities' ? (
        <EntitiesManagerPanel initialCategory={initialEntitiesCategory} />
      ) : subPage === 'stats' ? (
        <StatsPanel />
      ) : subPage === 'inspector' ? (
        <DatabaseInspector />
      ) : (
        <SetupGuidePanel onOpenConfig={onOpenConfig} />
      )}
    </div>
  );
}

export function SettingsView({
  initialSubPage,
  initialEntitiesCategory,
}: SettingsViewProps = {}) {
  const { locale, dict, setLocale } = useI18n();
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

  if (subPage !== 'main') {
    return (
      <SettingsSubPageView
        subPage={subPage}
        initialEntitiesCategory={initialEntitiesCategory}
        entitiesBackLabel={dict.entities.back}
        defaultBackLabel={dict.stats.back}
        onBack={() => setSubPage('main')}
        onOpenConfig={() => setConfigModalOpen(true)}
      />
    );
  }

  const iosPwa = isIosStandalonePwa();

  return (
    <div className="space-y-6">
      <div className="hidden lg:block">
        <h1 className="text-[28px] font-bold tracking-tight text-[#1C1C1E]">{dict.nav.settings}</h1>
        <p className="mt-0.5 text-[14px] text-[#8E8E93]">{dict.settings.subtitle}</p>
      </div>

      <SettingsActiveDatabaseSection
        activeWorkspace={activeWorkspace}
        meta={snapshot.meta}
        onCloseWorkspace={closeWorkspace}
        onOpenInfo={() => setInfoOpen(true)}
        onOpenShare={() => openShareModal(activeWorkspace)}
        onOpenRename={() => setRenameOpen(true)}
        onOpenMove={() => setMoveOpen(true)}
        onOpenTrash={() => setTrashOpen(true)}
      />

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

      {isAuthenticated && (
        <SettingsAccountSection
          workspaceId={activeWorkspace.id}
          userProfile={userProfile}
          staySignedIn={staySignedIn}
          sessionExpired={sessionExpired}
          syncState={syncState}
          unsyncedCount={unsyncedCount}
          busyMessage={busyMessage}
          onSyncActiveWorkspace={syncActiveWorkspace}
          onSignOut={signOut}
          onSetStaySignedIn={setStaySignedIn}
        />
      )}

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
