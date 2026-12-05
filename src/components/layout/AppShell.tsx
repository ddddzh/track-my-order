import { useMemo, type ReactNode } from 'react';
import {
  CheckCircle2,
  CreditCard,
  FileDown,
  Inbox,
  Lock,
  Package,
  Plus,
  RefreshCw,
  Settings,
} from 'lucide-react';
import { buildActionInbox } from '../../lib/statusEngine';
import { useAppStore, type ActiveTab } from '../../store/useAppStore';

export function AppShell({ children }: { children: ReactNode }) {
  const {
    activeTab,
    activeWorkspace,
    snapshot,
    sessionExpired,
    busyMessage,
    setActiveTab,
    setNewOrderSheetOpen,
    setImportSheetOpen,
    syncActiveWorkspace,
    reconnectGoogle,
    closeWorkspace,
  } = useAppStore();

  const counts = useMemo(() => {
    if (!snapshot) return { inbox: 0, urgent: 0, orders: 0, refunds: 0 };
    const inbox = buildActionInbox(
      snapshot.orders,
      snapshot.items,
      snapshot.shipments,
      snapshot.returns,
    );
    const totalInbox =
      inbox.returnWindowAlerts.length +
      inbox.pendingDecisionOrders.length +
      inbox.inTransitShipments.length +
      inbox.pendingDropoffReturns.length +
      inbox.awaitingRefundReturns.length;
    return {
      inbox: totalInbox,
      urgent: inbox.returnWindowAlerts.length,
      orders: snapshot.orders.length,
      refunds: inbox.awaitingRefundReturns.length + inbox.pendingDropoffReturns.length,
    };
  }, [snapshot]);

  if (!activeWorkspace) {
    return <>{children}</>;
  }

  const navItems: Array<{
    id: ActiveTab;
    label: string;
    mobileLabel: string;
    icon: typeof Inbox;
    badge?: number;
    badgeUrgent?: boolean;
  }> = [
    {
      id: 'inbox',
      label: '待办清单',
      mobileLabel: '待办',
      icon: Inbox,
      badge: counts.inbox,
      badgeUrgent: counts.urgent > 0,
    },
    {
      id: 'orders',
      label: '全部订单',
      mobileLabel: '订单',
      icon: Package,
      badge: counts.orders,
    },
    {
      id: 'refunds',
      label: '退货与退款',
      mobileLabel: '退款',
      icon: CreditCard,
      badge: counts.refunds,
    },
    {
      id: 'settings',
      label: '数据库与设置',
      mobileLabel: '设置',
      icon: Settings,
    },
  ];

  const pageTitle = navItems.find((n) => n.id === activeTab)?.label ?? 'OrderVault';

  return (
    <div className="flex min-h-screen bg-[#F2F2F7] text-[#1C1C1E]">
      {/* Desktop Sidebar (Things 3 / macOS native frosted light sidebar) */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-20 lg:flex lg:w-[252px] lg:flex-col lg:border-r lg:border-black/[0.07] lg:bg-[#F7F7FA]">
        <div className="flex items-center justify-between px-5 pb-3 pt-5">
          <button
            type="button"
            onClick={closeWorkspace}
            className="flex min-w-0 items-center gap-2.5 text-left group"
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-[#007AFF] text-white shadow-sm">
              <CheckCircle2 className="h-4.5 w-4.5" />
            </div>
            <div className="min-w-0">
              <div className="text-[15px] font-bold tracking-tight text-[#1C1C1E] group-hover:text-[#007AFF] transition">
                OrderVault
              </div>
              <div className="truncate text-[11px] text-[#8E8E93]">{activeWorkspace.name}</div>
            </div>
          </button>
        </div>

        {/* Primary New Order & Markdown Import CTAs */}
        {activeWorkspace.canEdit && (
          <div className="space-y-2 px-4 pb-3 pt-1">
            <button
              type="button"
              onClick={() => setNewOrderSheetOpen(true)}
              className="flex w-full items-center justify-center gap-1.5 rounded-[12px] bg-[#007AFF] px-3.5 py-2.5 text-[14px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] active:scale-[0.98]"
            >
              <Plus className="h-4 w-4 stroke-[2.5]" />
              新建订单
            </button>
            <button
              type="button"
              onClick={() => setImportSheetOpen(true)}
              className="flex w-full items-center justify-center gap-1.5 rounded-[11px] bg-white px-3 py-2 text-[13px] font-medium text-[#3A3A3C] shadow-sm ring-1 ring-black/[0.06] transition hover:bg-[#F2F2F7]"
            >
              <FileDown className="h-3.5 w-3.5 text-[#007AFF]" />
              导入 Markdown 笔记
            </button>
          </div>
        )}

        {/* Sidebar Nav */}
        <nav className="flex-1 space-y-0.5 px-3 py-2">
          {navItems.map(({ id, label, icon: Icon, badge, badgeUrgent }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`flex w-full items-center justify-between rounded-[11px] px-3 py-2.5 text-[14px] font-medium transition ${
                  active
                    ? 'bg-[#007AFF]/12 text-[#007AFF] font-semibold'
                    : 'text-[#3A3A3C] hover:bg-black/[0.04]'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className={`h-[18px] w-[18px] ${active ? 'text-[#007AFF]' : 'text-[#8E8E93]'}`} />
                  {label}
                </span>
                {badge !== undefined && badge > 0 && (
                  <span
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

        {/* Bottom Workspace Status */}
        <div className="border-t border-black/[0.06] p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[12px] font-medium text-[#3A3A3C]">
                <span
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    activeWorkspace.mode === 'google' ? 'bg-[#34C759]' : 'bg-[#FF9500]'
                  }`}
                />
                <span className="truncate">
                  {activeWorkspace.mode === 'google' ? 'Google Sheets 已连接' : '本地演示模式'}
                </span>
              </div>
              {!activeWorkspace.canEdit && (
                <div className="mt-0.5 flex items-center gap-1 text-[11px] text-[#B25E00]">
                  <Lock className="h-3 w-3" /> 只读共享视图
                </div>
              )}
            </div>
            <button
              type="button"
              disabled={Boolean(busyMessage)}
              onClick={syncActiveWorkspace}
              title="重新同步数据库"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#6E6E73] hover:bg-black/[0.05] disabled:opacity-40"
            >
              <RefreshCw className={`h-4 w-4 ${busyMessage ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-[252px]">
        {/* Session Expired Banner */}
        {sessionExpired && (
          <div className="pt-safe sticky top-0 z-40 flex flex-wrap items-center justify-center gap-2.5 bg-[#FF9500] px-4 py-2 text-[12px] font-medium text-white">
            <span>Google 登录已过期，当前编辑内容已保留</span>
            <button
              type="button"
              onClick={reconnectGoogle}
              className="rounded-full bg-white px-3 py-1 text-[12px] font-semibold text-[#B25E00]"
            >
              重新连接
            </button>
          </div>
        )}

        {/* Mobile iOS Translucent Top Navigation Bar */}
        <header className="ios-glass pt-safe sticky top-0 z-30 border-b border-black/[0.07] lg:hidden">
          <div className="flex h-12 items-center justify-between px-4">
            <div className="flex min-w-0 items-center gap-2">
              <h1 className="truncate text-[18px] font-bold tracking-tight text-[#1C1C1E]">
                {pageTitle}
              </h1>
              {!activeWorkspace.canEdit && (
                <span className="inline-flex items-center gap-0.5 rounded-full bg-[#FF9500]/15 px-2 py-0.5 text-[10px] font-semibold text-[#B25E00]">
                  <Lock className="h-2.5 w-2.5" />
                  只读
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={Boolean(busyMessage)}
                onClick={syncActiveWorkspace}
                aria-label="同步"
                className="flex h-9 w-9 items-center justify-center rounded-full text-[#007AFF] active:bg-black/[0.06] disabled:opacity-40"
              >
                <RefreshCw className={`h-[18px] w-[18px] ${busyMessage ? 'animate-spin' : ''}`} />
              </button>
              {activeWorkspace.canEdit && (
                <button
                  type="button"
                  onClick={() => setNewOrderSheetOpen(true)}
                  aria-label="新建订单"
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-[#007AFF] text-white shadow-sm active:scale-95"
                >
                  <Plus className="h-5 w-5 stroke-[2.5]" />
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Scrollable Content */}
        <main className="pb-tabbar mx-auto w-full max-w-4xl flex-1 px-4 pt-4 sm:px-6 lg:pb-14 lg:pt-8">
          {children}
        </main>

        {/* Mobile iOS Frosted Bottom Tab Bar */}
        <nav className="ios-glass pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-black/[0.08] lg:hidden">
          <div className="grid h-[54px] grid-cols-4">
            {navItems.map(({ id, mobileLabel, icon: Icon, badge, badgeUrgent }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`relative flex flex-col items-center justify-center gap-0.5 transition active:opacity-70 ${
                    active ? 'text-[#007AFF]' : 'text-[#8E8E93]'
                  }`}
                >
                  <div className="relative">
                    <Icon className="h-[22px] w-[22px]" strokeWidth={active ? 2.2 : 1.8} />
                    {badge !== undefined && badge > 0 && id !== 'orders' && (
                      <span
                        className={`absolute -right-2.5 -top-1 flex h-[16px] min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-bold text-white tabular-nums ${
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
