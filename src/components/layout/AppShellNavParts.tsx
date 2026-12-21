import {
  CloudUpload,
  Lock,
  Plus,
  RefreshCw,
  Share2,
  type LucideIcon,
} from 'lucide-react';
import type { WorkspaceDescriptor } from '../../types/domain';
import type { useAppStore } from '../../store/useAppStore';
import { useI18n } from '../../i18n';
import { AppBrandIcon } from '../ui/AppBrandIcon';

type SyncState = ReturnType<typeof useAppStore.getState>['syncState'];

export type ShellNavTab = 'inbox' | 'orders' | 'settings';

export interface ShellNavItem {
  id: ShellNavTab;
  label: string;
  mobileLabel: string;
  icon: LucideIcon;
  badge?: number;
  badgeUrgent?: boolean;
}

interface SidebarSyncStatusIndicatorProps {
  syncState: SyncState;
  missingDriveScope: boolean;
  isCachedTokenExpired: boolean;
  cachedLabel: string;
  onGrantDrivePermission: () => void;
  onSync: () => void;
}

function SidebarSyncStatusIndicator({
  syncState,
  missingDriveScope,
  isCachedTokenExpired,
  cachedLabel,
  onGrantDrivePermission,
  onSync,
}: SidebarSyncStatusIndicatorProps) {
  const { dict } = useI18n();

  if (syncState === 'syncing') {
    return (
      <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#6E6E73]">
        <span className="h-2 w-2 shrink-0 rounded-full bg-[#007AFF]" />
        <span className="truncate">{dict.sync.syncingStatus}</span>
      </div>
    );
  }
  if (missingDriveScope) {
    return (
      <button
        type="button"
        onClick={onGrantDrivePermission}
        className="flex max-w-full items-center gap-1.5 text-left text-[12px] font-medium text-[#EA580C] hover:underline"
      >
        <span className="h-2 w-2 shrink-0 rounded-full bg-[#FF9500]" />
        <span className="truncate">{dict.sync.missingDriveScopeStatus}</span>
      </button>
    );
  }
  if (syncState === 'error') {
    return (
      <button
        type="button"
        onClick={onSync}
        className="flex max-w-full items-center gap-1.5 text-left text-[12px] font-medium text-[#FF3B30] hover:underline"
      >
        <span className="h-2 w-2 shrink-0 rounded-full bg-[#FF3B30]" />
        <span className="truncate">{dict.sync.syncFailedStatus}</span>
      </button>
    );
  }
  if (syncState === 'permission_denied') {
    return (
      <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#EA580C]">
        <span className="h-2 w-2 shrink-0 rounded-full bg-[#EA580C]" />
        <span className="truncate">{dict.app.readOnly}</span>
      </div>
    );
  }
  if (isCachedTokenExpired) {
    return (
      <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#8E8E93]">
        <span className="h-2 w-2 shrink-0 rounded-full bg-[#8E8E93]" />
        <span className="truncate">{cachedLabel}</span>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#3A3A3C]">
      <span className="h-2 w-2 shrink-0 rounded-full bg-[#34C759]" />
      <span className="truncate">{dict.nav.googleConnected}</span>
    </div>
  );
}

interface AppShellDesktopSidebarProps {
  activeWorkspace: WorkspaceDescriptor;
  workspaceDisplayName: string;
  effectiveTab: ShellNavTab;
  navItems: readonly ShellNavItem[];
  syncState: SyncState;
  missingDriveScope: boolean;
  isCachedTokenExpired: boolean;
  isSyncSpinning: boolean;
  showPendingPushPill: boolean;
  unsyncedCount: number;
  cachedLabel: string;
  onCloseWorkspace: () => void;
  onNewOrder: () => void;
  onSelectTab: (tab: ShellNavTab) => void;
  onGrantDrivePermission: () => void;
  onSync: () => void;
  onOpenShare: () => void;
}

export function AppShellDesktopSidebar({
  activeWorkspace,
  workspaceDisplayName,
  effectiveTab,
  navItems,
  syncState,
  missingDriveScope,
  isCachedTokenExpired,
  isSyncSpinning,
  showPendingPushPill,
  unsyncedCount,
  cachedLabel,
  onCloseWorkspace,
  onNewOrder,
  onSelectTab,
  onGrantDrivePermission,
  onSync,
  onOpenShare,
}: AppShellDesktopSidebarProps) {
  const { dict, fmt } = useI18n();

  return (
    <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-20 lg:flex lg:w-[252px] lg:flex-col lg:border-r lg:border-black/[0.07] lg:bg-[#F7F7FA]">
      <div className="flex items-center justify-between px-5 pb-3 pt-5">
        <button
          type="button"
          onClick={onCloseWorkspace}
          className="group flex min-w-0 items-center gap-2.5 text-left"
        >
          <div className="h-8 w-8 shrink-0 overflow-hidden rounded-[9px] shadow-sm ring-1 ring-black/[0.06]">
            <AppBrandIcon className="h-full w-full" />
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
            onClick={onNewOrder}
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
              onClick={() => onSelectTab(id)}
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
            onClick={onSync}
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
            <SidebarSyncStatusIndicator
              syncState={syncState}
              missingDriveScope={missingDriveScope}
              isCachedTokenExpired={isCachedTokenExpired}
              cachedLabel={cachedLabel}
              onGrantDrivePermission={onGrantDrivePermission}
              onSync={onSync}
            />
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
                onClick={onOpenShare}
                title={dict.app.share}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#007AFF] hover:bg-[#007AFF]/10"
              >
                <Share2 className="h-4 w-4" />
              </button>
            )}
            <button
              type="button"
              disabled={isSyncSpinning}
              onClick={onSync}
              title={dict.app.sync}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#6E6E73] hover:bg-black/[0.05] disabled:opacity-40"
            >
              <RefreshCw className={`h-4 w-4 ${isSyncSpinning ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
}

interface AppShellMobileHeaderProps {
  pageTitle: string;
  activeWorkspace: WorkspaceDescriptor;
  syncState: SyncState;
  missingDriveScope: boolean;
  isCachedTokenExpired: boolean;
  isSyncSpinning: boolean;
  showPendingPushPill: boolean;
  unsyncedCount: number;
  onSync: () => void;
  onOpenShare: () => void;
  onNewOrder: () => void;
}

export function AppShellMobileHeader({
  pageTitle,
  activeWorkspace,
  syncState,
  missingDriveScope,
  isCachedTokenExpired,
  isSyncSpinning,
  showPendingPushPill,
  unsyncedCount,
  onSync,
  onOpenShare,
  onNewOrder,
}: AppShellMobileHeaderProps) {
  const { dict, fmt } = useI18n();
  const syncColorClass =
    syncState === 'error'
      ? 'text-[#FF3B30]'
      : missingDriveScope
        ? 'text-[#EA580C]'
        : isCachedTokenExpired
          ? 'text-[#8E8E93]'
          : 'text-[#007AFF]';

  return (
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
              onClick={onSync}
              className="inline-flex items-center gap-1 rounded-full bg-[#007AFF]/12 px-2.5 py-1 text-[11.5px] font-semibold text-[#007AFF] active:bg-[#007AFF]/20"
            >
              <CloudUpload className="h-3.5 w-3.5 shrink-0" />
              <span>{fmt(dict.sync.pendingSyncShort, { count: unsyncedCount })}</span>
            </button>
          )}
          {activeWorkspace.mode === 'google' && (
            <button
              type="button"
              onClick={onOpenShare}
              aria-label={dict.app.share}
              className="flex h-9 w-9 items-center justify-center rounded-full text-[#007AFF] active:bg-black/[0.06]"
            >
              <Share2 className="h-[18px] w-[18px]" />
            </button>
          )}
          <button
            type="button"
            disabled={isSyncSpinning}
            onClick={onSync}
            aria-label={dict.app.sync}
            className={`flex h-9 w-9 items-center justify-center rounded-full active:bg-black/[0.06] disabled:opacity-40 ${syncColorClass}`}
          >
            <RefreshCw className={`h-[18px] w-[18px] ${isSyncSpinning ? 'animate-spin' : ''}`} />
          </button>
          {activeWorkspace.canEdit && (
            <button
              type="button"
              onClick={onNewOrder}
              aria-label={dict.nav.newOrder}
              className="flex h-9 w-9 items-center justify-center rounded-full bg-[#007AFF] text-white shadow-sm active:scale-95"
            >
              <Plus className="h-5 w-5 stroke-[2.5]" />
            </button>
          )}
        </div>
      </div>
    </header>
  );
}

interface AppShellMobileTabBarProps {
  effectiveTab: ShellNavTab;
  navItems: readonly ShellNavItem[];
  onSelectTab: (tab: ShellNavTab) => void;
}

export function AppShellMobileTabBar({
  effectiveTab,
  navItems,
  onSelectTab,
}: AppShellMobileTabBarProps) {
  return (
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
              onClick={() => onSelectTab(id)}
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
  );
}
