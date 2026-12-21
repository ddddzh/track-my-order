import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Inbox, Package, Settings } from 'lucide-react';
import { buildActionInbox } from '../../lib/statusEngine';
import { getWorkspaceDisplayName } from '../../lib/workspaceUrl';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import {
  AppShellDesktopSidebar,
  AppShellMobileHeader,
  AppShellMobileTabBar,
  type ShellNavItem,
  type ShellNavTab,
} from './AppShellNavParts';
import { formatRelativeSyncAge } from './syncTimeFormat';
import { SyncPermissionBanners } from './SyncPermissionBanners';

function formatRelativeSyncTime(
  lastSyncedAt: string | null | undefined,
  nowMs: number,
  dictSync: ReturnType<typeof useI18n>['dict']['sync'],
  fmtFn: ReturnType<typeof useI18n>['fmt'],
): string {
  const rel = formatRelativeSyncAge(lastSyncedAt, dictSync, fmtFn, nowMs);
  return rel ? fmtFn(dictSync.cachedWithTime, { time: rel }) : dictSync.cachedStatus;
}

export function AppShell({ children, nowMs }: { children: ReactNode; nowMs?: number }) {
  const { locale, dict, fmt } = useI18n();
  const {
    activeTab,
    activeWorkspace,
    snapshot,
    sessionExpired,
    missingDriveScope,
    syncState,
    unsyncedCount,
    lastSyncedAt,
    busyMessage,
    setActiveTab,
    setNewOrderSheetOpen,
    grantDrivePermission,
    syncActiveWorkspace,
    closeWorkspace,
    openShareModal,
  } = useAppStore();

  const [minuteClockMs, setMinuteClockMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (nowMs !== undefined || typeof window === 'undefined') return;
    const id = window.setInterval(() => {
      setMinuteClockMs(Date.now());
    }, 60_000);
    return () => window.clearInterval(id);
  }, [nowMs]);

  const effectiveNowMs = nowMs ?? minuteClockMs;

  const counts = useMemo(() => {
    if (!snapshot) return { inbox: 0, hasUrgent: false, orders: 0 };
    const inbox = buildActionInbox(
      snapshot.orders,
      snapshot.items,
      snapshot.shipments,
      snapshot.returns,
      effectiveNowMs,
      locale,
      snapshot.entities,
    );
    return {
      inbox: inbox.badgeCount,
      hasUrgent: inbox.hasUrgent,
      orders: snapshot.orders.length,
    };
  }, [snapshot, locale, effectiveNowMs]);

  if (!activeWorkspace) {
    return <>{children}</>;
  }

  const effectiveTab: ShellNavTab =
    activeTab === 'orders' || activeTab === 'settings' ? activeTab : 'inbox';

  const navItems: ShellNavItem[] = [
    {
      id: 'inbox',
      label: dict.nav.inbox,
      mobileLabel: dict.nav.inboxShort,
      icon: Inbox,
      badge: counts.inbox,
      badgeUrgent: counts.hasUrgent,
    },
    {
      id: 'orders',
      label: dict.nav.orders,
      mobileLabel: dict.nav.ordersShort,
      icon: Package,
      badge: counts.orders,
    },
    {
      id: 'settings',
      label: dict.nav.settings,
      mobileLabel: dict.nav.settingsShort,
      icon: Settings,
    },
  ];

  const pageTitle = navItems.find((n) => n.id === effectiveTab)?.label ?? dict.app.name;
  const workspaceDisplayName = getWorkspaceDisplayName(activeWorkspace);
  const isSyncSpinning = syncState === 'syncing' || Boolean(busyMessage);
  const isCachedTokenExpired = Boolean(sessionExpired || syncState === 'cached_offline');
  const showPendingPushPill =
    unsyncedCount > 0 && syncState !== 'syncing' && syncState !== 'permission_denied';
  const cachedLabel = formatRelativeSyncTime(lastSyncedAt, effectiveNowMs, dict.sync, fmt);

  const triggerSync = () => void syncActiveWorkspace();
  const triggerNewOrder = () => setNewOrderSheetOpen(true);
  const triggerOpenShare = () => openShareModal(activeWorkspace);

  return (
    <div className="flex min-h-screen bg-[#F2F2F7] text-[#1C1C1E]">
      <AppShellDesktopSidebar
        activeWorkspace={activeWorkspace}
        workspaceDisplayName={workspaceDisplayName}
        effectiveTab={effectiveTab}
        navItems={navItems}
        syncState={syncState}
        missingDriveScope={missingDriveScope}
        isCachedTokenExpired={isCachedTokenExpired}
        isSyncSpinning={isSyncSpinning}
        showPendingPushPill={showPendingPushPill}
        unsyncedCount={unsyncedCount}
        cachedLabel={cachedLabel}
        onCloseWorkspace={closeWorkspace}
        onNewOrder={triggerNewOrder}
        onSelectTab={setActiveTab}
        onGrantDrivePermission={() => void grantDrivePermission()}
        onSync={triggerSync}
        onOpenShare={triggerOpenShare}
      />

      <div className="flex min-w-0 flex-1 flex-col lg:pl-[252px]">
        <SyncPermissionBanners />

        <AppShellMobileHeader
          pageTitle={pageTitle}
          activeWorkspace={activeWorkspace}
          syncState={syncState}
          missingDriveScope={missingDriveScope}
          isCachedTokenExpired={isCachedTokenExpired}
          isSyncSpinning={isSyncSpinning}
          showPendingPushPill={showPendingPushPill}
          unsyncedCount={unsyncedCount}
          onSync={triggerSync}
          onOpenShare={triggerOpenShare}
          onNewOrder={triggerNewOrder}
        />

        <main className="pb-tabbar mx-auto w-full max-w-4xl flex-1 px-4 pt-4 sm:px-6 lg:pb-14 lg:pt-8">
          {children}
        </main>

        <AppShellMobileTabBar
          effectiveTab={effectiveTab}
          navItems={navItems}
          onSelectTab={setActiveTab}
        />
      </div>
    </div>
  );
}
