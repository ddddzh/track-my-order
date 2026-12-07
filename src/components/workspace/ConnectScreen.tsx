import { useState } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  Database,
  FileSpreadsheet,
  FolderOpen,
  FolderPlus,
  KeyRound,
  LogIn,
  PlayCircle,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { getGoogleCredentials } from '../../lib/google/config';
import { isIosStandalonePwa } from '../../lib/google/auth';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';

export function ConnectScreen() {
  const { locale, dict, setLocale, fmt } = useI18n();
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
  const [createSubfolderInPicked, setCreateSubfolderInPicked] = useState(true);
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
    <div className="pt-safe pb-safe relative mx-auto flex min-h-screen max-w-xl flex-col justify-center px-4 py-10 sm:px-6">
      {/* Compact Language Switcher */}
      <div className="absolute right-4 top-4 sm:right-6 sm:top-6">
        <div
          role="group"
          aria-label={dict.app.language}
          className="inline-flex rounded-full bg-white p-0.5 shadow-sm ring-1 ring-black/[0.06]"
        >
          <button
            type="button"
            onClick={() => setLocale('en')}
            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
              locale === 'en' ? 'bg-[#007AFF] text-white' : 'text-[#6E6E73] hover:text-[#1C1C1E]'
            }`}
          >
            EN
          </button>
          <button
            type="button"
            onClick={() => setLocale('zh-CN')}
            className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
              locale === 'zh-CN' ? 'bg-[#007AFF] text-white' : 'text-[#6E6E73] hover:text-[#1C1C1E]'
            }`}
          >
            中文
          </button>
        </div>
      </div>

      {/* Minimal Apple-like Brand Header */}
      <div className="text-center">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-[20px] bg-[#007AFF] text-white shadow-lg shadow-[#007AFF]/20">
          <CheckCircle2 className="h-9 w-9" />
        </div>
        <h1 className="mt-5 text-[28px] font-bold tracking-tight text-[#1C1C1E]">
          {dict.app.name}
        </h1>
        <p className="mt-1.5 text-[15px] text-[#6E6E73]">{dict.app.tagline}</p>
        <div className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-[12px] font-medium text-[#34C759] shadow-sm ring-1 ring-black/[0.06]">
          <ShieldCheck className="h-3.5 w-3.5" />
          {dict.app.privacyPill}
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
              {hasGoogleConfig ? dict.connect.continueGoogle : dict.connect.configureGoogleFirst}
            </button>

            <button
              type="button"
              onClick={openDemoWorkspace}
              className="flex w-full items-center justify-center gap-2 rounded-[14px] bg-[#F2F2F7] px-4 py-3.5 text-[15px] font-semibold text-[#1C1C1E] transition hover:bg-[#E5E5EA] active:scale-[0.98]"
            >
              <PlayCircle className="h-4.5 w-4.5 text-[#007AFF]" />
              {dict.connect.tryDemo}
            </button>
          </div>

          <div className="flex items-center justify-between border-t border-black/[0.06] bg-[#FAFAFC] px-5 py-3 text-[12px] text-[#8E8E93]">
            <span>{iosPwa ? dict.connect.iosPwaDetected : dict.connect.supportsMobile}</span>
            <button
              type="button"
              onClick={() => setConfigModalOpen(true)}
              className="inline-flex items-center gap-1 font-semibold text-[#007AFF]"
            >
              <KeyRound className="h-3.5 w-3.5" />
              {dict.connect.apiConfig}
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-7 space-y-5">
          {/* Discovered / Recent Google Databases */}
          <section>
            <div className="mb-1.5 flex items-center justify-between px-1">
              <h2 className="text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
                {fmt(dict.connect.myDatabases, { email: userProfile?.email || '' })}
              </h2>
              <button
                type="button"
                onClick={refreshDiscoveredWorkspaces}
                className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#007AFF]"
              >
                <RefreshCw className="h-3 w-3" />
                {dict.connect.refresh}
              </button>
            </div>
            <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
              {mergedWorkspaces.length === 0 ? (
                <div className="px-4 py-6 text-center text-[13px] text-[#8E8E93]">
                  {dict.connect.noDatabases}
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
                          {ws.canEdit ? dict.app.readWrite : dict.app.readOnly}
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
              {dict.connect.createOrOpen}
            </h2>
            {(() => {
              const defaultFolderName = `OrderVault-${new Date().getFullYear()}`;
              const previewName = folderDbName.trim() || defaultFolderName;
              return (
                <div className="ios-card space-y-3.5 p-4">
                  <div>
                    <label
                      htmlFor="ordervault-db-name"
                      className="mb-1.5 block px-0.5 text-[12px] font-semibold text-[#48484A]"
                    >
                      {dict.connect.dbNameLabel}
                    </label>
                    <input
                      id="ordervault-db-name"
                      type="text"
                      value={folderDbName}
                      onChange={(e) => setFolderDbName(e.target.value)}
                      placeholder={fmt(dict.connect.dbNamePlaceholder, {
                        defaultName: defaultFolderName,
                      })}
                      className="w-full rounded-xl bg-[#F2F2F7] px-3.5 py-2.5 text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
                    />
                    <p className="mt-1.5 px-0.5 text-[12px] leading-relaxed text-[#8E8E93]">
                      {dict.connect.createHint}
                    </p>
                  </div>

                  <div className="space-y-2">
                    <button
                      type="button"
                      disabled={Boolean(busyMessage)}
                      onClick={() => createQuickWorkspaceFolder(folderDbName)}
                      className="flex w-full items-start gap-3 rounded-xl bg-[#007AFF] px-3.5 py-3 text-left text-white shadow-sm transition hover:bg-[#0066D6] active:scale-[0.99] disabled:opacity-50"
                    >
                      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/15">
                        <FolderPlus className="h-4.5 w-4.5" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-[14px] font-semibold leading-snug">
                          {dict.connect.quickCreate}
                        </div>
                        <div className="mt-0.5 text-[12px] leading-snug text-white/85">
                          {fmt(dict.connect.quickCreateDesc, { name: previewName })}
                        </div>
                      </div>
                    </button>

                    <div className="rounded-xl bg-[#F2F2F7] p-2.5">
                      <button
                        type="button"
                        disabled={Boolean(busyMessage)}
                        onClick={() =>
                          createWorkspaceInPickedFolder(folderDbName, createSubfolderInPicked)
                        }
                        className="flex w-full items-start gap-3 rounded-lg px-1 py-0.5 text-left text-[#1C1C1E] transition hover:opacity-80 disabled:opacity-50"
                      >
                        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white text-[#007AFF] shadow-sm ring-1 ring-black/[0.04]">
                          <FolderOpen className="h-4.5 w-4.5" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-[14px] font-semibold leading-snug">
                            {dict.connect.createInFolder}
                          </div>
                          <div className="mt-0.5 text-[12px] leading-snug text-[#6E6E73]">
                            {createSubfolderInPicked
                              ? fmt(dict.connect.createInFolderSubDesc, { name: previewName })
                              : dict.connect.createInFolderDirectDesc}
                          </div>
                        </div>
                      </button>

                      <label className="mt-2.5 flex cursor-pointer items-center gap-2 border-t border-black/[0.06] px-1 pt-2 text-[12px] text-[#6E6E73]">
                        <input
                          type="checkbox"
                          checked={createSubfolderInPicked}
                          onChange={(e) => setCreateSubfolderInPicked(e.target.checked)}
                          className="h-3.5 w-3.5 rounded border-black/20 text-[#007AFF] focus:ring-[#007AFF]"
                        />
                        <span>{fmt(dict.connect.createSubfolderOption, { name: previewName })}</span>
                      </label>
                    </div>
                  </div>

                  <div className="grid gap-2 border-t border-black/[0.06] pt-3 sm:grid-cols-2">
                    <button
                      type="button"
                      disabled={Boolean(busyMessage)}
                      onClick={openWorkspaceViaPicker}
                      className="flex items-center justify-center gap-1.5 rounded-xl bg-[#34C759]/12 px-3.5 py-2.5 text-[13px] font-semibold text-[#1E8739] hover:bg-[#34C759]/18 disabled:opacity-50"
                    >
                      <FileSpreadsheet className="h-4 w-4" />
                      {dict.connect.openSharedSheet}
                    </button>
                    <button
                      type="button"
                      onClick={openDemoWorkspace}
                      className="flex items-center justify-center gap-1.5 rounded-xl bg-[#F2F2F7] px-3.5 py-2.5 text-[13px] font-semibold text-[#48484A] hover:bg-[#E5E5EA]"
                    >
                      <PlayCircle className="h-4 w-4 text-[#007AFF]" />
                      {dict.connect.localDemo}
                    </button>
                  </div>
                </div>
              );
            })()}
          </section>
        </div>
      )}
    </div>
  );
}
