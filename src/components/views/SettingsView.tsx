import { useMemo, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import type { EntityRecord, EntityType, GoogleUserProfile } from '../../types/domain';
import type { WorkspaceSyncState } from '../../store/storeTypes';
import {
  getSettingsViewSessionState,
  resetSettingsViewSessionState,
  setSettingsViewSessionState,
  type SettingsSubPage,
} from '../../lib/viewSessionState';
import { deriveWorkspaceAccessSummary } from '../../lib/workspaceAccessState';
import {
  computeWorkspaceStats,
  resolveDefaultStatsPeriod,
} from '../../lib/workspaceStats';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { lazyComponent } from '../ui/LazyBoundary';
import {
  SettingsAboutRowSection,
  SettingsAccountAndLanguageSection,
  SettingsActiveDbSection,
  SettingsAnalyticsAndDirectoriesSection,
} from './settings/SettingsHomeSections';

export {
  getSettingsViewSessionState,
  resetSettingsViewSessionState,
  setSettingsViewSessionState,
  type SettingsSubPage,
};

const subPageFallback = (
  <div className="space-y-3 pt-2" aria-busy="true">
    <div className="h-20 animate-pulse rounded-2xl bg-white/75" />
    <div className="h-32 animate-pulse rounded-2xl bg-white/75" />
  </div>
);

const EntitiesManagerPanel = lazyComponent(
  () => import('./EntitiesManagerPanel').then((m) => m.EntitiesManagerPanel),
  { fallback: subPageFallback },
);
const StatsPanel = lazyComponent(
  () => import('./StatsPanel').then((m) => m.StatsPanel),
  { fallback: subPageFallback },
);
const DatabaseManagePanel = lazyComponent(
  () => import('./settings/DatabaseManagePanel').then((m) => m.DatabaseManagePanel),
  { fallback: subPageFallback },
);
const AccountSyncPanel = lazyComponent(
  () => import('./settings/AccountSyncPanel').then((m) => m.AccountSyncPanel),
  { fallback: subPageFallback },
);
const AboutStatusPanel = lazyComponent(
  () => import('./settings/AboutStatusPanel').then((m) => m.AboutStatusPanel),
  { fallback: subPageFallback },
);
const DatabaseInspector = lazyComponent(
  () => import('../workspace/DatabaseInspector').then((m) => m.DatabaseInspector),
  { fallback: subPageFallback },
);
const SwitchDatabaseSheet = lazyComponent(() =>
  import('./settings/SwitchDatabaseSheet').then((m) => m.SwitchDatabaseSheet),
);

export interface SettingsViewProps {
  initialSubPage?: SettingsSubPage;
  initialEntitiesCategory?: EntityType;
}

function countActiveEntitiesByType(entities: readonly EntityRecord[]): Record<EntityType, number> {
  const counts: Record<EntityType, number> = {
    payment_card: 0,
    merchant: 0,
    carrier: 0,
  };
  for (const ent of entities) {
    if (ent.status === 'active' && ent.entity_type in counts) {
      counts[ent.entity_type] += 1;
    }
  }
  return counts;
}

function resolveAccountRowSummary(params: {
  userProfile: GoogleUserProfile | null;
  syncState: WorkspaceSyncState;
  sessionExpired: boolean;
  missingDriveScope: boolean;
  unsyncedCount: number;
  sDict: ReturnType<typeof useI18n>['dict']['settings'];
  fmt: ReturnType<typeof useI18n>['fmt'];
}) {
  const { userProfile, syncState, sessionExpired, missingDriveScope, unsyncedCount, sDict, fmt } =
    params;
  const accountLabel =
    (userProfile?.email || userProfile?.name || '').trim() || sDict.accountRowFallback;
  const accountInitial = (
    (userProfile?.name || userProfile?.email || 'G').trim()[0] || 'G'
  ).toUpperCase();

  let status = { dot: 'bg-[#34C759]', text: sDict.accountSyncedShort };
  if (missingDriveScope) {
    status = { dot: 'bg-[#FF9500]', text: sDict.accountMissingScopeShort };
  } else if (syncState === 'error') {
    status = { dot: 'bg-[#FF3B30]', text: sDict.accountErrorShort };
  } else if (sessionExpired || syncState === 'cached_offline') {
    status = { dot: 'bg-[#8E8E93]', text: sDict.accountExpiredShort };
  } else if (unsyncedCount > 0) {
    status = { dot: 'bg-[#FF9500]', text: fmt(sDict.accountPendingShort, { count: unsyncedCount }) };
  }

  return { accountLabel, accountInitial, status };
}

function SettingsSubPageRouter({
  subPage,
  initialEntitiesCategory,
  onBack,
}: {
  subPage: Exclude<SettingsSubPage, 'main'>;
  initialEntitiesCategory?: EntityType;
  onBack: () => void;
}) {
  const { dict } = useI18n();
  return (
    <div data-settings-subpage={subPage} className="space-y-3.5">
      <button
        type="button"
        data-settings-back-btn="true"
        onClick={onBack}
        className="-ml-1 inline-flex items-center gap-0.5 rounded-lg px-1 py-0.5 text-[14px] font-semibold text-[#007AFF] hover:opacity-80"
      >
        <ChevronLeft className="h-4 w-4" strokeWidth={2.4} aria-hidden="true" />
        <span>{dict.settings.backToSettings}</span>
      </button>

      {subPage === 'dbManage' ? (
        <DatabaseManagePanel />
      ) : subPage === 'stats' ? (
        <StatsPanel />
      ) : subPage === 'cards' ? (
        <EntitiesManagerPanel fixedCategory="payment_card" />
      ) : subPage === 'merchants' ? (
        <EntitiesManagerPanel fixedCategory="merchant" />
      ) : subPage === 'carriers' ? (
        <EntitiesManagerPanel fixedCategory="carrier" />
      ) : subPage === 'account' ? (
        <AccountSyncPanel />
      ) : subPage === 'about' ? (
        <AboutStatusPanel />
      ) : subPage === 'entities' ? (
        <EntitiesManagerPanel initialCategory={initialEntitiesCategory} />
      ) : (
        <DatabaseInspector />
      )}
    </div>
  );
}

export function SettingsView({ initialSubPage, initialEntitiesCategory }: SettingsViewProps) {
  const { locale, dict, fmt, setLocale } = useI18n();
  const {
    activeWorkspace,
    snapshot,
    discoveredWorkspaces,
    isAuthenticated,
    userProfile,
    sessionExpired,
    missingDriveScope,
    syncState,
    unsyncedCount,
    settingsResetNonce,
    openShareModal,
  } = useAppStore();

  const workspaceId = activeWorkspace?.id ?? '';
  const persisted = workspaceId ? getSettingsViewSessionState(workspaceId) : undefined;

  const [subPage, setSubPageState] = useState<SettingsSubPage>(
    () => initialSubPage ?? persisted?.subPage ?? 'main',
  );
  const [switchDbOpen, setSwitchDbOpen] = useState(false);

  const [trackedWorkspaceId, setTrackedWorkspaceId] = useState(workspaceId);
  if (workspaceId !== trackedWorkspaceId) {
    setTrackedWorkspaceId(workspaceId);
    const nextPersisted = workspaceId ? getSettingsViewSessionState(workspaceId) : undefined;
    setSubPageState(initialSubPage ?? nextPersisted?.subPage ?? 'main');
    setSwitchDbOpen(false);
  }

  const [trackedResetNonce, setTrackedResetNonce] = useState(settingsResetNonce);
  if (settingsResetNonce !== trackedResetNonce) {
    setTrackedResetNonce(settingsResetNonce);
    setSubPageState('main');
    setSwitchDbOpen(false);
  }

  const setSubPage = (next: SettingsSubPage) => {
    setSubPageState(next);
    if (workspaceId) {
      setSettingsViewSessionState(workspaceId, { subPage: next });
    }
  };

  const activeEntityCounts = useMemo(
    () => countActiveEntitiesByType(snapshot?.entities ?? []),
    [snapshot?.entities],
  );

  const quickNetSpend = useMemo(() => {
    if (!snapshot) return 0;
    return computeWorkspaceStats(snapshot, {
      unknownCard: dict.app.unknownCard,
      unknownMerchant: dict.app.unknownMerchant,
      period: resolveDefaultStatsPeriod(snapshot),
    }).netSpend;
  }, [snapshot, dict.app.unknownCard, dict.app.unknownMerchant]);

  if (!activeWorkspace || !snapshot) return null;

  if (subPage !== 'main') {
    return (
      <SettingsSubPageRouter
        subPage={subPage}
        initialEntitiesCategory={initialEntitiesCategory}
        onBack={() => setSubPage('main')}
      />
    );
  }

  const access = deriveWorkspaceAccessSummary(
    activeWorkspace,
    snapshot.schemaMigrationStatus,
    {
      isActiveWorkspace: true,
      discoveredWorkspaces,
    },
  );
  const accountSummary = resolveAccountRowSummary({
    userProfile,
    syncState,
    sessionExpired,
    missingDriveScope,
    unsyncedCount,
    sDict: dict.settings,
    fmt,
  });

  return (
    <div data-testid="settings-main-view" className="space-y-4">
      <div className="hidden lg:block">
        <h1 className="text-[28px] font-bold tracking-tight text-[#1C1C1E]">{dict.nav.settings}</h1>
        <p className="mt-0.5 text-[14px] text-[#8E8E93]">{dict.settings.subtitle}</p>
      </div>

      <SettingsActiveDbSection
        activeWorkspace={activeWorkspace}
        access={access}
        onOpenSwitchDb={() => setSwitchDbOpen(true)}
        onOpenShare={() => openShareModal(activeWorkspace)}
        onOpenSubPage={setSubPage}
      />

      <SettingsAnalyticsAndDirectoriesSection
        quickNetSpend={quickNetSpend}
        activeEntityCounts={activeEntityCounts}
        onOpenSubPage={setSubPage}
      />

      <SettingsAccountAndLanguageSection
        showAccountRow={isAuthenticated || activeWorkspace.mode === 'google'}
        accountInitial={accountSummary.accountInitial}
        accountLabel={accountSummary.accountLabel}
        accountStatus={accountSummary.status}
        locale={locale}
        onSetLocale={setLocale}
        onOpenAccount={() => setSubPage('account')}
      />

      <SettingsAboutRowSection onOpenAbout={() => setSubPage('about')} />

      {switchDbOpen && (
        <SwitchDatabaseSheet open={switchDbOpen} onClose={() => setSwitchDbOpen(false)} />
      )}
    </div>
  );
}
