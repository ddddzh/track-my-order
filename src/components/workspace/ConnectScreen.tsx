import { useState } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  Database,
  FileSpreadsheet,
  FolderPlus,
  KeyRound,
  LogIn,
  PlayCircle,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import { getGoogleCredentials } from '../../lib/google/config';
import { isIosStandalonePwa } from '../../lib/google/auth';
import { useAppStore } from '../../store/useAppStore';

export function ConnectScreen() {
  const {
    isAuthenticated,
    userProfile,
    discoveredWorkspaces,
    recentWorkspaces,
    busyMessage,
    signInWithGoogle,
    openDemoWorkspace,
    createWorkspaceInPickedFolder,
    createQuickWorkspaceFolder,
    openWorkspaceViaPicker,
    openGoogleWorkspaceById,
    refreshDiscoveredWorkspaces,
    setConfigModalOpen,
  } = useAppStore();

  const [folderDbName, setFolderDbName] = useState('');
  const creds = getGoogleCredentials();
  const hasGoogleConfig = Boolean(creds.clientId && creds.apiKey);
  const iosPwa = isIosStandalonePwa();

  const mergedWorkspaces = (() => {
    const map = new Map<string, (typeof discoveredWorkspaces)[number]>();
    for (const ws of discoveredWorkspaces) map.set(ws.id, ws);
    for (const ws of recentWorkspaces) {
      if (!map.has(ws.id)) map.set(ws.id, ws);
    }
    return Array.from(map.values());
  })();

  return (
    <div className="pt-safe pb-safe mx-auto flex min-h-screen max-w-xl flex-col justify-center px-4 py-10 sm:px-6">
      {/* Minimal Apple-like Brand Header */}
      <div className="text-center">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-[20px] bg-[#007AFF] text-white shadow-lg shadow-[#007AFF]/20">
          <CheckCircle2 className="h-9 w-9" />
        </div>
        <h1 className="mt-5 text-[28px] font-bold tracking-tight text-[#1C1C1E]">OrderVault</h1>
        <p className="mt-1.5 text-[15px] text-[#6E6E73]">
          个人订单、多包裹物流与信用卡退货退款追踪
        </p>
        <div className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-[12px] font-medium text-[#34C759] shadow-sm ring-1 ring-black/[0.06]">
          <ShieldCheck className="h-3.5 w-3.5" />
          无后端 · Google Drive 文件夹私有存储（drive.file）
        </div>
      </div>

      {/* Main Action Card */}
      {!isAuthenticated ? (
        <div className="ios-card mt-8 overflow-hidden">
          <div className="space-y-3 p-5">
            <button
              type="button"
              disabled={Boolean(busyMessage)}
              onClick={() => (hasGoogleConfig ? signInWithGoogle(false) : setConfigModalOpen(true))}
              className="flex w-full items-center justify-center gap-2 rounded-[14px] bg-[#007AFF] px-4 py-3.5 text-[15px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] active:scale-[0.98] disabled:opacity-50"
            >
              <LogIn className="h-4.5 w-4.5" />
              {hasGoogleConfig ? '使用 Google 账号继续' : '配置 Google Client ID / API Key'}
            </button>

            <button
              type="button"
              onClick={openDemoWorkspace}
              className="flex w-full items-center justify-center gap-2 rounded-[14px] bg-[#F2F2F7] px-4 py-3.5 text-[15px] font-semibold text-[#1C1C1E] transition hover:bg-[#E5E5EA] active:scale-[0.98]"
            >
              <PlayCircle className="h-4.5 w-4.5 text-[#007AFF]" />
              进入本地演示库（含 Nike / Marine Layer / Soccer 示例）
            </button>
          </div>

          <div className="flex items-center justify-between border-t border-black/[0.06] bg-[#FAFAFC] px-5 py-3 text-[12px] text-[#8E8E93]">
            <span>{iosPwa ? '已检测到 iOS PWA 模式（自动启用跳转登录）' : '支持电脑端与 iPhone Safari PWA'}</span>
            <button
              type="button"
              onClick={() => setConfigModalOpen(true)}
              className="inline-flex items-center gap-1 font-semibold text-[#007AFF]"
            >
              <KeyRound className="h-3.5 w-3.5" />
              API 配置
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-7 space-y-5">
          {/* Discovered / Recent Google Databases */}
          <section>
            <div className="mb-1.5 flex items-center justify-between px-1">
              <h2 className="text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
                我的订单数据库（{userProfile?.email}）
              </h2>
              <button
                type="button"
                onClick={refreshDiscoveredWorkspaces}
                className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#007AFF]"
              >
                <RefreshCw className="h-3 w-3" />
                刷新
              </button>
            </div>
            <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
              {mergedWorkspaces.length === 0 ? (
                <div className="px-4 py-6 text-center text-[13px] text-[#8E8E93]">
                  尚无已发现的数据库，请在下方新建或选择共享 Sheet
                </div>
              ) : (
                mergedWorkspaces.map((ws) => (
                  <button
                    key={ws.id}
                    type="button"
                    onClick={() => openGoogleWorkspaceById(ws.id)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition hover:bg-black/[0.02]"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#007AFF]/10 text-[#007AFF]">
                        <Database className="h-4.5 w-4.5" />
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-[15px] font-semibold text-[#1C1C1E]">
                          {ws.name}
                        </div>
                        <div className="text-[12px] text-[#8E8E93]">
                          {ws.canEdit ? '可读写' : '只读共享'}
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 shrink-0 text-[#C7C7CC]" />
                  </button>
                ))
              )}
            </div>
          </section>

          {/* Create / Open Actions */}
          <section>
            <h2 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
              新建或打开数据库
            </h2>
            <div className="ios-card space-y-3 p-4">
              <input
                type="text"
                value={folderDbName}
                onChange={(e) => setFolderDbName(e.target.value)}
                placeholder="数据库名称，如 2026-个人购物订单"
                className="w-full rounded-xl bg-[#F2F2F7] px-3.5 py-2.5 text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
              />

              <div className="grid gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={Boolean(busyMessage)}
                  onClick={() => createWorkspaceInPickedFolder(folderDbName)}
                  className="flex items-center justify-center gap-1.5 rounded-xl bg-[#007AFF] px-3.5 py-2.5 text-[14px] font-semibold text-white transition hover:bg-[#0066D6] disabled:opacity-50"
                >
                  <FolderPlus className="h-4 w-4" />
                  选定文件夹建库
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyMessage)}
                  onClick={() => createQuickWorkspaceFolder(folderDbName)}
                  className="flex items-center justify-center gap-1.5 rounded-xl bg-[#F2F2F7] px-3.5 py-2.5 text-[14px] font-semibold text-[#1C1C1E] transition hover:bg-[#E5E5EA] disabled:opacity-50"
                >
                  <Smartphone className="h-4 w-4 text-[#007AFF]" />
                  云盘一键建库（免 Picker）
                </button>
              </div>

              <div className="grid gap-2 border-t border-black/[0.06] pt-3 sm:grid-cols-2">
                <button
                  type="button"
                  disabled={Boolean(busyMessage)}
                  onClick={openWorkspaceViaPicker}
                  className="flex items-center justify-center gap-1.5 rounded-xl bg-[#34C759]/12 px-3.5 py-2.5 text-[13px] font-semibold text-[#1E8739] hover:bg-[#34C759]/18 disabled:opacity-50"
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  打开已有 / 共享 Sheet
                </button>
                <button
                  type="button"
                  onClick={openDemoWorkspace}
                  className="flex items-center justify-center gap-1.5 rounded-xl bg-[#F2F2F7] px-3.5 py-2.5 text-[13px] font-semibold text-[#48484A] hover:bg-[#E5E5EA]"
                >
                  <PlayCircle className="h-4 w-4 text-[#007AFF]" />
                  本地演示库
                </button>
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
