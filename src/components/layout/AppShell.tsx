import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CloudUpload,
  Inbox,
  Lock,
  Package,
  Plus,
  RefreshCw,
  Settings,
  Share2,
} from 'lucide-react';
import { buildActionInbox } from '../../lib/statusEngine';
import { getWorkspaceDisplayName } from '../../lib/workspaceUrl';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';

export type ShellNavTab = 'inbox' | 'orders' | 'settings';

function formatRelativeSyncTime(
  lastSyncedAt: string | null | undefined,
  nowMs: number,
  dictSync: ReturnType<typeof useI18n>['dict']['sync'],
  fmtFn: ReturnType<typeof useI18n>['fmt'],
): string {
  if (!lastSyncedAt) return dictSync.cachedStatus;
  const parsed = Date.parse(lastSyncedAt);
  if (!Number.isFinite(parsed)) return dictSync.cachedStatus;
  const diffMin = Math.max(0, Math.floor((nowMs - parsed) / 60_000));
  let rel: string;
  if (diffMin < 1) {
    rel = dictSync.justNow;
  } else if (diffMin < 60) {
    rel = fmtFn(dictSync.minutesAgo, { count: diffMin });
  } else if (diffMin < 24 * 60) {
    rel = fmtFn(dictSync.hoursAgo, { count: Math.floor(diffMin / 60) });
  } else {
    rel = fmtFn(dictSync.daysAgo, { count: Math.floor(diffMin / (24 * 60)) });
  }
  return fmtFn(dictSync.cachedWithTime, { time: rel });
}

export function AppShell({ children, nowMs }: { children: ReactNode; nowMs?: number }) {
  const { locale, dict, fmt } = useI18n();
  const {
    activeTab,
    activeWorkspace,
    snapshot,
    sessionExpired,
    syncState,
    unsyncedCount,
    lastSyncedAt,
    busyMessage,
    setActiveTab,
    setNewOrderSheetOpen,
    syncActiveWorkspace,
    discardLocalChangesAndLoadRemote,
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

  const navItems: Array<{
    id: ShellNavTab;
    label: string;
    mobileLabel: string;
    icon: typeof Inbox;
    badge?: number;
    badgeUrgent?: boolean;
  }> = [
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
  const showPendingPushPill = unsyncedCount > 0 && syncState !== 'syncing' && syncState !== 'permission_denied';

  const cachedLabel = formatRelativeSyncTime(lastSyncedAt, effectiveNowMs, dict.sync, fmt);

  return (
    <div className="flex min-h-screen bg-[#F2F2F7] text-[#1C1C1E]">
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-20 lg:flex lg:w-[252px] lg:flex-col lg:border-r lg:border-black/[0.07] lg:bg-[#F7F7FA]">
        <div className="flex items-center justify-between px-5 pb-3 pt-5">
          <button
            type="button"
            onClick={closeWorkspace}
            className="group flex min-w-0 items-center gap-2.5 text-left"
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-[#007AFF] text-white shadow-sm">
              <CheckCircle2 className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <div className="text-[15px] font-bold tracking-tight text-[#1C1C1E] transition group-hover:text-[#007AFF]">
                {dict.app.name}
              </div>
              <div className="truncate text-[11px] text-[#8E8E93]">{workspaceDisplayName}</div>
            </div>
          </button>
        </div>

        {activeWorkspace.canEdit && (
          <div className="px-4 pb-3 pt-1">
            <button
              type="button"
              onClick={() => setNewOrderSheetOpen(true)}
              className="flex w-full items-center justify-center gap-1.5 rounded-[12px] bg-[#007AFF] px-3.5 py-2.5 text-[14px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] active:scale-[0.98]"
            >
              <Plus className="h-4 w-4 stroke-[2.5]" />
              {dict.nav.newOrder}
            </button>
          </div>
        )}

        <nav aria-label="Primary" className="flex-1 space-y-0.5 px-3 py-2">
          {navItems.map(({ id, label, icon: Icon, badge, badgeUrgent }) => {
            const active = effectiveTab === id;
            return (
              <button
                key={id}
                type="button"
                data-nav-tab={id}
                aria-current={active ? 'page' : undefined}
                onClick={() => setActiveTab(id)}
                className={`flex w-full items-center justify-between rounded-[11px] px-3 py-2.5 text-[14px] font-medium transition ${
                  active
                    ? 'bg-[#007AFF]/12 font-semibold text-[#007AFF]'
                    : 'text-[#3A3A3C] hover:bg-black/[0.04]'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon
                    className={`h-[18px] w-[18px] ${active ? 'text-[#007AFF]' : 'text-[#8E8E93]'}`}
                    aria-hidden="true"
                  />
                  {label}
                </span>
                {badge !== undefined && badge > 0 && (
                  <span
                    data-nav-badge={id}
                    data-nav-badge-urgent={badgeUrgent ? 'true' : 'false'}
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                      badgeUrgent
                        ? 'bg-[#FF3B30] text-white'
                        : active
                          ? 'bg-[#007AFF]/15 text-[#007AFF]'
                          : 'bg-black/[0.06] text-[#6E6E73]'
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-black/[0.06] p-3.5">
          {showPendingPushPill && (
            <button
              type="button"
              onClick={() => void syncActiveWorkspace()}
              className="mb-2.5 flex w-full items-center justify-center gap-1.5 rounded-full bg-[#007AFF]/12 px-3 py-1.5 text-[12px] font-semibold text-[#007AFF] transition hover:bg-[#007AFF]/18"
            >
              <CloudUpload className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {fmt(dict.sync.pendingSyncPill, { count: unsyncedCount })}
              </span>
            </button>
          )}

          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              {syncState === 'syncing' ? (
                <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#6E6E73]">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-[#007AFF]" />
                  <span className="truncate">{dict.sync.syncingStatus}</span>
                </div>
              ) : syncState === 'error' ? (
                <button
                  type="button"
                  onClick={() => void syncActiveWorkspace()}
                  className="flex max-w-full items-center gap-1.5 text-left text-[12px] font-medium text-[#FF3B30] hover:underline"
                >
                  <span className="h-2 w-2 shrink-0 rounded-full bg-[#FF3B30]" />
                  <span className="truncate">{dict.sync.syncFailedStatus}</span>
                </button>
              ) : syncState === 'permission_denied' ? (
                <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#EA580C]">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-[#EA580C]" />
                  <span className="truncate">{dict.app.readOnly}</span>
                </div>
              ) : isCachedTokenExpired ? (
                <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#8E8E93]">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-[#8E8E93]" />
                  <span className="truncate">{cachedLabel}</span>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#3A3A3C]">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-[#34C759]" />
                  <span className="truncate">{dict.nav.googleConnected}</span>
                </div>
              )}
              {!activeWorkspace.canEdit && (
                <div className="mt-0.5 flex items-center gap-1 text-[11px] text-[#B25E00]">
                  <Lock className="h-3 w-3" /> {dict.nav.readOnlyShared}
                </div>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {activeWorkspace.mode === 'google' && (
                <button
                  type="button"
                  onClick={() => openShareModal(activeWorkspace)}
                  title={dict.app.share}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#007AFF] hover:bg-[#007AFF]/10"
                >
                  <Share2 className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                disabled={isSyncSpinning}
                onClick={() => void syncActiveWorkspace()}
                title={dict.app.sync}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#6E6E73] hover:bg-black/[0.05] disabled:opacity-40"
              >
                <RefreshCw className={`h-4 w-4 ${isSyncSpinning ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col lg:pl-[252px]">
        {/* Collaborator Read-Only Demotion Protection Bar (only shown when local edits cannot push due to 403/Viewer demotion) */}
        {syncState === 'permission_denied' && unsyncedCount > 0 && (
          <div className="pt-safe sticky top-0 z-40 flex flex-wrap items-center justify-between gap-2.5 border-b border-[#FF9500]/25 bg-[#FFF7ED] px-4 py-2.5 text-[12.5px] font-medium text-[#9A3412]">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 text-[#EA580C]" />
              <span>{fmt(dict.sync.permissionDeniedTitle, { count: unsyncedCount })}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void syncActiveWorkspace()}
                className="rounded-full bg-[#EA580C] px-3 py-1 text-[12px] font-semibold text-white shadow-sm"
              >
                {dict.sync.permissionDeniedRetry}
              </button>
              <button
                type="button"
                onClick={() => void discardLocalChangesAndLoadRemote()}
                className="rounded-full bg-black/[0.06] px-3 py-1 text-[12px] font-semibold text-[#7C2D12]"
              >
                {dict.sync.permissionDeniedDiscard}
              </button>
            </div>
          </div>
        )}

        <header className="ios-glass pt-safe sticky top-0 z-30 border-b border-black/[0.07] lg:hidden">
          <div className="flex h-12 items-center justify-between px-4">
            <div className="flex min-w-0 items-center gap-2">
              <h1 className="truncate text-[18px] font-bold tracking-tight text-[#1C1C1E]">
                {pageTitle}
              </h1>
              {!activeWorkspace.canEdit && (
                <span className="inline-flex items-center gap-0.5 rounded-full bg-[#FF9500]/15 px-2 py-0.5 text-[10px] font-semibold text-[#B25E00]">
                  <Lock className="h-2.5 w-2.5" />
                  {dict.app.readOnly}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {showPendingPushPill && (
                <button
                  type="button"
                  onClick={() => void syncActiveWorkspace()}
                  className="inline-flex items-center gap-1 rounded-full bg-[#007AFF]/12 px-2.5 py-1 text-[11.5px] font-semibold text-[#007AFF] active:bg-[#007AFF]/20"
                >
                  <CloudUpload className="h-3.5 w-3.5 shrink-0" />
                  <span>{fmt(dict.sync.pendingSyncShort, { count: unsyncedCount })}</span>
                </button>
              )}
              {activeWorkspace.mode === 'google' && (
                <button
                  type="button"
                  onClick={() => openShareModal(activeWorkspace)}
                  aria-label={dict.app.share}
                  className="flex h-9 w-9 items-center justify-center rounded-full text-[#007AFF] active:bg-black/[0.06]"
                >
                  <Share2 className="h-[18px] w-[18px]" />
                </button>
              )}
              <button
                type="button"
                disabled={isSyncSpinning}
                onClick={() => void syncActiveWorkspace()}
                aria-label={dict.app.sync}
                className={`flex h-9 w-9 items-center justify-center rounded-full active:bg-black/[0.06] disabled:opacity-40 ${
                  syncState === 'error'
                    ? 'text-[#FF3B30]'
                    : isCachedTokenExpired
                      ? 'text-[#8E8E93]'
                      : 'text-[#007AFF]'
                }`}
              >
                <RefreshCw className={`h-[18px] w-[18px] ${isSyncSpinning ? 'animate-spin' : ''}`} />
              </button>
              {activeWorkspace.canEdit && (
                <button
                  type="button"
                  onClick={() => setNewOrderSheetOpen(true)}
                  aria-label={dict.nav.newOrder}
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-[#007AFF] text-white shadow-sm active:scale-95"
                >
                  <Plus className="h-5 w-5 stroke-[2.5]" />
                </button>
              )}
            </div>
          </div>
        </header>

        <main className="pb-tabbar mx-auto w-full max-w-4xl flex-1 px-4 pt-4 sm:px-6 lg:pb-14 lg:pt-8">
          {children}
        </main>

        <nav
          aria-label="Mobile navigation"
          className="ios-glass pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-black/[0.08] lg:hidden"
        >
          <div className="grid h-[54px] grid-cols-3">
            {navItems.map(({ id, mobileLabel, icon: Icon, badge, badgeUrgent }) => {
              const active = effectiveTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  data-mobile-nav-tab={id}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setActiveTab(id)}
                  className={`relative flex flex-col items-center justify-center gap-0.5 transition active:opacity-70 ${
                    active ? 'text-[#007AFF]' : 'text-[#8E8E93]'
                  }`}
                >
                  <div className="relative">
                    <Icon
                      className="h-[22px] w-[22px]"
                      strokeWidth={active ? 2.2 : 1.8}
                      aria-hidden="true"
                    />
                    {badge !== undefined && badge > 0 && id !== 'orders' && (
                      <span
                        data-mobile-nav-badge={id}
                        data-mobile-nav-badge-urgent={badgeUrgent ? 'true' : 'false'}
                        className={`absolute -right-2.5 -top-1 flex h-[16px] min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-bold tabular-nums text-white ${
                          badgeUrgent ? 'bg-[#FF3B30]' : 'bg-[#007AFF]'
                        }`}
                      >
                        {badge > 99 ? '99+' : badge}
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] font-medium leading-none">{mobileLabel}</span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>
    </div>
  );
}
