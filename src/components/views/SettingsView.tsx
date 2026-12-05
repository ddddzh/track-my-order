import { useState } from 'react';
import {
  BarChart3,
  BookOpen,
  ChevronRight,
  Database,
  ExternalLink,
  FileDown,
  FolderOpen,
  KeyRound,
  LogOut,
  RotateCcw,
  Smartphone,
  Table2,
} from 'lucide-react';
import { isIosStandalonePwa } from '../../lib/google/auth';
import { getDriveFolderUrl, getSpreadsheetEditUrl } from '../../lib/google/driveClient';
import { useAppStore } from '../../store/useAppStore';
import { DatabaseInspector } from '../workspace/DatabaseInspector';
import { SetupGuidePanel } from '../workspace/SetupGuidePanel';
import { StatsPanel } from './StatsPanel';

export function SettingsView() {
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
  } = useAppStore();

  const [subPage, setSubPage] = useState<'main' | 'stats' | 'inspector' | 'guide'>('main');

  if (!activeWorkspace || !snapshot) return null;

  if (subPage === 'stats') {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => setSubPage('main')}
          className="text-[14px] font-semibold text-[#007AFF]"
        >
          ← 返回数据库与设置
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
          ← 返回数据库与设置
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
          ← 返回数据库与设置
        </button>
        <SetupGuidePanel onOpenConfig={() => setConfigModalOpen(true)} />
      </div>
    );
  }

  const iosPwa = isIosStandalonePwa();

  return (
    <div className="space-y-6">
      <div className="hidden lg:block">
        <h1 className="text-[28px] font-bold tracking-tight text-[#1C1C1E]">数据库与设置</h1>
        <p className="mt-0.5 text-[14px] text-[#8E8E93]">
          切换订单数据库、导入历史 Markdown 笔记、查看用卡统计与 6 表底层数据
        </p>
      </div>

      {/* Active Database Card */}
      <section>
        <h2 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
          当前数据库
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
                    ? 'Google Sheets · 可读写 (Editor/Owner)'
                    : 'Google Sheets · 只读共享 (Viewer)'
                  : '本地演示数据库 (localStorage)'}
              </div>
            </div>
            <button
              type="button"
              onClick={closeWorkspace}
              className="shrink-0 rounded-full bg-[#007AFF]/10 px-3 py-1.5 text-[13px] font-semibold text-[#007AFF]"
            >
              切换库
            </button>
          </div>

          {activeWorkspace.mode === 'google' && (
            <>
              <a
                href={getSpreadsheetEditUrl(activeWorkspace.id)}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between px-4 py-3.5 text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
              >
                <span className="flex items-center gap-2.5">
                  <Database className="h-4 w-4 text-[#34C759]" />
                  在 Google Sheets 打开 / 管理分享权限
                </span>
                <ExternalLink className="h-4 w-4 text-[#C7C7CC]" />
              </a>
              {snapshot.meta.root_folder_id && (
                <a
                  href={getDriveFolderUrl(snapshot.meta.root_folder_id)}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-between px-4 py-3.5 text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
                >
                  <span className="flex items-center gap-2.5">
                    <FolderOpen className="h-4 w-4 text-[#FF9500]" />
                    打开数据库根文件夹（含 attachments/）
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
                重置演示库为初始 4 个示例订单
              </span>
              <ChevronRight className="h-4 w-4 text-[#C7C7CC]" />
            </button>
          )}
        </div>
      </section>

      {/* Tools, Import & Stats */}
      <section>
        <h2 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
          数据导入、统计与配置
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
                批量导入现有 Markdown 订单笔记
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
              消费、退货率与用卡统计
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
              6 表底层数据检查器（_Meta / Orders / Items / ...）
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
              Google Cloud Client ID / API Key 配置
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
              Google Cloud Console 5 步配置清单
            </span>
            <ChevronRight className="h-4 w-4 text-[#C7C7CC]" />
          </button>
        </div>
      </section>

      {/* iOS Safari PWA Info */}
      <section>
        <h2 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
          iPhone Safari PWA 提示
        </h2>
        <div className="ios-card p-4 text-[13px] leading-relaxed text-[#6E6E73]">
          <div className="flex items-start gap-2.5">
            <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-[#007AFF]" />
            <div>
              <p className="font-semibold text-[#1C1C1E]">
                {iosPwa ? '当前正运行于 iOS 主屏幕 PWA 独立模式' : '支持添加到 iPhone 主屏幕'}
              </p>
              <p className="mt-1">
                在 iPhone Safari 点击底部分享按钮 → <strong>添加到主屏幕</strong>，即可获得原生毛玻璃底栏与全屏沉浸体验。
                PWA 模式下 Google 登录自动切换为全页重定向流以规避 Safari 弹窗拦截。
              </p>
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
                {userProfile?.name || 'Google 账号'}
              </div>
              <div className="truncate text-[12px] text-[#8E8E93]">{userProfile?.email}</div>
            </div>
            <button
              type="button"
              onClick={signOut}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#FF3B30]/10 px-3 py-1.5 text-[13px] font-semibold text-[#FF3B30]"
            >
              <LogOut className="h-3.5 w-3.5" />
              退出登录
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
