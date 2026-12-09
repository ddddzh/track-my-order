import { useState } from 'react';
import {
  CheckCircle2,
  ChevronRight,
  Database,
  FileSpreadsheet,
  FolderCheck,
  FolderCog,
  FolderOpen,
  FolderPlus,
  KeyRound,
  Link2,
  LogIn,
  LogOut,
  PlayCircle,
  RefreshCw,
  Share2,
  ShieldCheck,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import type { WorkspaceDescriptor } from '../../types/domain';
import {
  DEFAULT_APPLICATIONS_FOLDER_NAME,
  DEFAULT_DB_FOLDER_NAME,
  getGoogleCredentials,
} from '../../lib/google/config';
import { isIosStandalonePwa } from '../../lib/google/auth';
import { pickDriveFolder } from '../../lib/google/picker';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { AccessBlockedView } from './AccessBlockedView';
import { FolderStructurePreview } from './FolderStructurePreview';
import { WorkspaceManageModal } from './WorkspaceManageModal';

export function ConnectScreen() {
  const { locale, dict, setLocale, fmt } = useI18n();
  const {
    isAuthenticated,
    userProfile,
    discoveredWorkspaces,
    recentWorkspaces,
    applicationsFolder,
    pendingLink,
    accessBlocked,
    busyMessage,
    signInWithGoogle,
    signOut,
    openDemoWorkspace,
    createWorkspace,
    bindExistingApplicationsFolder,
    openWorkspaceViaPicker,
    openGoogleWorkspaceByLink,
    refreshDiscoveredWorkspaces,
    setConfigModalOpen,
    clearPendingLink,
    openShareModal,
  } = useAppStore();

  const [folderDbName, setFolderDbName] = useState(DEFAULT_DB_FOLDER_NAME);
  const [locationMode, setLocationMode] = useState<'applications' | 'custom'>('applications');
  const [customParent, setCustomParent] = useState<{ id: string; name: string } | null>(null);
  const [includeReadme, setIncludeReadme] = useState(true);
  const [pickingCustomParent, setPickingCustomParent] = useState(false);
  const [customParentError, setCustomParentError] = useState<string | null>(null);
  const [managingWorkspace, setManagingWorkspace] = useState<WorkspaceDescriptor | null>(null);

  const creds = getGoogleCredentials();
  const hasGoogleConfig = Boolean(creds.clientId && creds.apiKey);
  const iosPwa = isIosStandalonePwa();

  const mergedWorkspaces = (() => {
    const map = new Map<string, WorkspaceDescriptor>();
    for (const ws of discoveredWorkspaces) map.set(ws.id, ws);
    for (const ws of recentWorkspaces) {
      if (!map.has(ws.id)) map.set(ws.id, ws);
    }
    return Array.from(map.values());
  })();

  const effectiveFolderName = folderDbName.trim() || DEFAULT_DB_FOLDER_NAME;
  const appsFolderDisplayName = applicationsFolder?.name || DEFAULT_APPLICATIONS_FOLDER_NAME;
  const previewParentPath =
    locationMode === 'applications'
      ? `My Drive / ${appsFolderDisplayName}`
      : customParent
        ? `My Drive / ${customParent.name}`
        : locale === 'zh-CN'
          ? '我的云端硬盘 / (请先选择父目录)'
          : 'My Drive / (select parent folder)';

  const handlePickCustomParent = async () => {
    setCustomParentError(null);
    setPickingCustomParent(true);
    try {
      const picked = await pickDriveFolder();
      if (picked) {
        setCustomParent({ id: picked.id, name: picked.name });
      }
    } catch (err) {
      setCustomParentError(err instanceof Error ? err.message : String(err));
    } finally {
      setPickingCustomParent(false);
    }
  };

  const handleCreateDatabase = async () => {
    if (locationMode === 'custom' && !customParent) {
      setCustomParentError(dict.connect.customParentRequired);
      return;
    }
    setCustomParentError(null);
    await createWorkspace({
      locationMode,
      customParentFolder: locationMode === 'custom' ? customParent ?? undefined : undefined,
      folderName: effectiveFolderName,
      includeReadme,
    });
  };

  const handleOpenWorkspaceRow = (ws: WorkspaceDescriptor) => {
    void openGoogleWorkspaceByLink({
      sheetId: ws.id,
      folderId: ws.rootFolderId,
      imagesFolderId: ws.imagesFolderId,
      attachmentsFolderId: ws.attachmentsFolderId,
      name: ws.rootFolderName || ws.name,
    });
  };

  return (
    <div className="pt-safe pb-safe relative mx-auto flex min-h-screen max-w-2xl flex-col justify-center px-4 py-10 sm:px-6">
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

      {/* Step 1: Sign in with Google first */}
      {!isAuthenticated ? (
        <div className="mt-7 space-y-4">
          {pendingLink && (
            <div className="ios-card border border-[#007AFF]/25 bg-[#007AFF]/[0.05] p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#007AFF]/12 text-[#007AFF]">
                    <Link2 className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[14px] font-semibold text-[#1C1C1E]">
                      {dict.connect.pendingLinkBannerTitle}
                    </div>
                    <p className="mt-0.5 text-[13px] leading-relaxed text-[#48484A]">
                      {fmt(dict.connect.pendingLinkBannerDesc, {
                        name: pendingLink.name || dict.connect.pendingLinkUnnamed,
                      })}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={clearPendingLink}
                  title={dict.connect.pendingLinkCancel}
                  className="rounded-full p-1 text-[#8E8E93] hover:bg-black/[0.06] hover:text-[#1C1C1E]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          <div className="ios-card overflow-hidden">
            <div className="border-b border-black/[0.06] px-5 py-4 text-center">
              <h2 className="text-[16px] font-semibold text-[#1C1C1E]">
                {dict.connect.signInTitle}
              </h2>
              <p className="mt-0.5 text-[13px] text-[#6E6E73]">{dict.connect.signInSubtitle}</p>
            </div>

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
        </div>
      ) : (
        <div className="mt-7 space-y-6">
          {/* Signed-in Account Strip */}
          <div className="ios-card flex flex-wrap items-center justify-between gap-2 px-4 py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              {userProfile?.picture ? (
                <img
                  src={userProfile.picture}
                  alt={userProfile.name}
                  className="h-7 w-7 shrink-0 rounded-full ring-1 ring-black/[0.08]"
                />
              ) : (
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#34C759]/12 text-[#1E8739]">
                  <UserCheck className="h-4 w-4" />
                </div>
              )}
              <span className="truncate text-[13px] font-medium text-[#1C1C1E]">
                {fmt(dict.connect.signedInBanner, { email: userProfile?.email || 'Google' })}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                disabled={Boolean(busyMessage)}
                onClick={() => signInWithGoogle(false)}
                className="rounded-full bg-[#F2F2F7] px-2.5 py-1 text-[12px] font-semibold text-[#3A3A3C] hover:bg-[#E5E5EA] disabled:opacity-50"
              >
                {dict.connect.switchAccount}
              </button>
              <button
                type="button"
                onClick={signOut}
                className="inline-flex items-center gap-1 rounded-full bg-[#FF3B30]/10 px-2.5 py-1 text-[12px] font-semibold text-[#FF3B30] hover:bg-[#FF3B30]/15"
              >
                <LogOut className="h-3 w-3" />
                {dict.connect.signOutBtn}
              </button>
            </div>
          </div>

          {/* Dedicated No-Permission / Unlock Guided Screen */}
          {accessBlocked ? (
            <AccessBlockedView />
          ) : (
            <>
              {/* Existing Databases: Select, Share, Rename / Move / Delete */}
              <section>
                <div className="mb-1.5 flex items-center justify-between px-1">
                  <h2 className="text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
                    {fmt(dict.connect.myDatabases, { email: userProfile?.email || '' })}
                  </h2>
                  <button
                    type="button"
                    disabled={Boolean(busyMessage)}
                    onClick={refreshDiscoveredWorkspaces}
                    className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#007AFF] disabled:opacity-50"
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
                    mergedWorkspaces.map((ws) => {
                      const isInApps =
                        Boolean(
                          applicationsFolder?.id && ws.parentFolderId === applicationsFolder.id,
                        ) || ws.parentFolderName === DEFAULT_APPLICATIONS_FOLDER_NAME;

                      return (
                        <div
                          key={ws.id}
                          className="flex items-center justify-between gap-2 px-3.5 py-3 transition hover:bg-black/[0.02]"
                        >
                          <button
                            type="button"
                            disabled={Boolean(busyMessage)}
                            onClick={() => handleOpenWorkspaceRow(ws)}
                            className="flex min-w-0 flex-1 items-center gap-3 text-left disabled:opacity-50"
                          >
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#007AFF]/10 text-[#007AFF]">
                              <Database className="h-5 w-5" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-[15px] font-semibold text-[#1C1C1E]">
                                {ws.rootFolderName || ws.name}
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#8E8E93]">
                                <span>
                                  {ws.canEdit ? dict.app.readWrite : dict.app.readOnly}
                                </span>
                                {isInApps && (
                                  <span className="rounded-full bg-[#34C759]/12 px-1.5 py-0.5 font-medium text-[#1E8739]">
                                    {dict.connect.inApplicationsBadge}
                                  </span>
                                )}
                                {!isInApps && ws.parentFolderName && (
                                  <span className="truncate rounded-full bg-black/[0.05] px-1.5 py-0.5 font-medium text-[#6E6E73]">
                                    {ws.parentFolderName}
                                  </span>
                                )}
                                {ws.isShared && ws.isOwner === false && (
                                  <span className="rounded-full bg-[#FF9500]/12 px-1.5 py-0.5 font-medium text-[#B25E00]">
                                    {dict.connect.sharedBadge}
                                  </span>
                                )}
                              </div>
                            </div>
                          </button>

                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openShareModal(ws)}
                              title={dict.connect.shareDbTooltip}
                              aria-label={dict.connect.shareDbTooltip}
                              className="flex h-8 w-8 items-center justify-center rounded-full text-[#007AFF] transition hover:bg-[#007AFF]/10"
                            >
                              <Share2 className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setManagingWorkspace(ws)}
                              title={dict.connect.manageDbTooltip}
                              aria-label={dict.connect.manageDbTooltip}
                              className="flex h-8 w-8 items-center justify-center rounded-full text-[#6E6E73] transition hover:bg-black/[0.06]"
                            >
                              <FolderCog className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              disabled={Boolean(busyMessage)}
                              onClick={() => handleOpenWorkspaceRow(ws)}
                              aria-label={ws.name}
                              className="flex h-8 w-6 items-center justify-center text-[#C7C7CC] hover:text-[#8E8E93]"
                            >
                              <ChevronRight className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </section>

              {/* Create a New Database Wizard (always available) */}
              <section>
                <div className="mb-1.5 px-1">
                  <h2 className="text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
                    {dict.connect.newDbTitle}
                  </h2>
                  <p className="mt-0.5 text-[12px] text-[#8E8E93]">{dict.connect.newDbSubtitle}</p>
                </div>

                <div className="ios-card space-y-4 p-4 sm:p-5">
                  {/* Step A: Database / Folder Name */}
                  <div>
                    <label
                      htmlFor="trackmyorder-db-name"
                      className="mb-1.5 block px-0.5 text-[12px] font-semibold text-[#48484A]"
                    >
                      {dict.connect.dbNameLabel}
                    </label>
                    <input
                      id="trackmyorder-db-name"
                      type="text"
                      value={folderDbName}
                      onChange={(e) => setFolderDbName(e.target.value)}
                      placeholder={fmt(dict.connect.dbNamePlaceholder, {
                        defaultName: DEFAULT_DB_FOLDER_NAME,
                      })}
                      className="w-full rounded-xl bg-[#F2F2F7] px-3.5 py-2.5 text-[15px] text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30"
                    />
                  </div>

                  {/* Step B: Storage Location (Default ~/Applications/ vs Custom Parent Folder) */}
                  <div className="space-y-2.5">
                    <div className="px-0.5 text-[12px] font-semibold text-[#48484A]">
                      {dict.connect.locationLabel}
                    </div>

                    <div className="grid gap-2 sm:grid-cols-2">
                      <button
                        type="button"
                        onClick={() => {
                          setLocationMode('applications');
                          setCustomParentError(null);
                        }}
                        className={`flex flex-col rounded-xl border p-3 text-left transition ${
                          locationMode === 'applications'
                            ? 'border-[#007AFF] bg-[#007AFF]/[0.06] ring-1 ring-[#007AFF]'
                            : 'border-black/[0.08] bg-[#F7F7FA] hover:bg-[#F2F2F7]'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <Sparkles
                            className={`h-4 w-4 shrink-0 ${
                              locationMode === 'applications' ? 'text-[#007AFF]' : 'text-[#8E8E93]'
                            }`}
                          />
                          <span className="text-[13px] font-semibold text-[#1C1C1E]">
                            {dict.connect.locApplicationsTitle}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] leading-relaxed text-[#6E6E73]">
                          {dict.connect.locApplicationsSub}
                        </p>
                      </button>

                      <button
                        type="button"
                        onClick={() => setLocationMode('custom')}
                        className={`flex flex-col rounded-xl border p-3 text-left transition ${
                          locationMode === 'custom'
                            ? 'border-[#007AFF] bg-[#007AFF]/[0.06] ring-1 ring-[#007AFF]'
                            : 'border-black/[0.08] bg-[#F7F7FA] hover:bg-[#F2F2F7]'
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <FolderOpen
                            className={`h-4 w-4 shrink-0 ${
                              locationMode === 'custom' ? 'text-[#007AFF]' : 'text-[#8E8E93]'
                            }`}
                          />
                          <span className="text-[13px] font-semibold text-[#1C1C1E]">
                            {dict.connect.locCustomTitle}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] leading-relaxed text-[#6E6E73]">
                          {dict.connect.locCustomSub}
                        </p>
                      </button>
                    </div>

                    {locationMode === 'applications' ? (
                      <div className="rounded-xl bg-[#F2F2F7] p-3 text-[12px]">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 font-medium text-[#1C1C1E]">
                            <FolderCheck className="h-4 w-4 shrink-0 text-[#34C759]" />
                            <span>
                              {applicationsFolder
                                ? fmt(dict.connect.applicationsBound, {
                                    name: applicationsFolder.name,
                                  })
                                : dict.connect.applicationsAutoCreate}
                            </span>
                          </div>
                          <button
                            type="button"
                            disabled={Boolean(busyMessage)}
                            onClick={bindExistingApplicationsFolder}
                            className="font-semibold text-[#007AFF] hover:underline disabled:opacity-50"
                          >
                            {applicationsFolder
                              ? dict.connect.changeBoundAppsBtn
                              : dict.connect.bindExistingAppsBtn}
                          </button>
                        </div>
                        {!applicationsFolder && (
                          <p className="mt-1 text-[11px] leading-relaxed text-[#6E6E73]">
                            {dict.connect.bindExistingAppsHint}
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-2 rounded-xl bg-[#F2F2F7] p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          {customParent ? (
                            <div className="flex min-w-0 items-center gap-1.5 text-[12px] text-[#1C1C1E]">
                              <FolderCheck className="h-4 w-4 shrink-0 text-[#34C759]" />
                              <span className="text-[#6E6E73]">
                                {dict.connect.selectedParentLabel}
                              </span>
                              <span className="truncate font-semibold">{customParent.name}</span>
                            </div>
                          ) : (
                            <span className="text-[12px] text-[#6E6E73]">
                              {dict.connect.customParentRequired}
                            </span>
                          )}
                          <button
                            type="button"
                            disabled={Boolean(busyMessage) || pickingCustomParent}
                            onClick={handlePickCustomParent}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-[12px] font-semibold text-[#007AFF] shadow-sm ring-1 ring-black/[0.06] hover:bg-[#FAFAFC] disabled:opacity-50"
                          >
                            <FolderOpen className="h-3.5 w-3.5" />
                            {customParent
                              ? dict.connect.changeCustomParentBtn
                              : dict.connect.pickCustomParentBtn}
                          </button>
                        </div>
                        {customParentError && (
                          <p className="text-[12px] text-[#D70015]">{customParentError}</p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Step C: Live Folder Structure & Typical Layout Preview */}
                  <FolderStructurePreview
                    folderName={effectiveFolderName}
                    parentPathLabel={previewParentPath}
                    includeReadme={includeReadme}
                  />

                  {/* Optional README.txt checkbox */}
                  <label className="flex cursor-pointer items-center gap-2.5 px-0.5 text-[12px] text-[#48484A]">
                    <input
                      type="checkbox"
                      checked={includeReadme}
                      onChange={(e) => setIncludeReadme(e.target.checked)}
                      className="h-4 w-4 rounded border-black/20 text-[#007AFF] focus:ring-[#007AFF]"
                    />
                    <span>{dict.connect.includeReadmeLabel}</span>
                  </label>

                  {/* Step D: Create Directly */}
                  <button
                    type="button"
                    disabled={
                      Boolean(busyMessage) ||
                      pickingCustomParent ||
                      (locationMode === 'custom' && !customParent)
                    }
                    onClick={handleCreateDatabase}
                    className="flex w-full items-center justify-center gap-2 rounded-[14px] bg-[#007AFF] px-4 py-3.5 text-[15px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] active:scale-[0.99] disabled:opacity-45"
                  >
                    <FolderPlus className="h-4.5 w-4.5" />
                    {dict.connect.createDbSubmit}
                  </button>
                </div>
              </section>

              {/* Other Sources (Open Shared Sheet / Local Demo) */}
              <section>
                <h2 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
                  {dict.connect.otherActionsTitle}
                </h2>
                <div className="grid gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    disabled={Boolean(busyMessage)}
                    onClick={openWorkspaceViaPicker}
                    className="ios-card flex items-center justify-center gap-2 px-4 py-3 text-[13px] font-semibold text-[#1E8739] transition hover:bg-[#34C759]/[0.06] disabled:opacity-50"
                  >
                    <FileSpreadsheet className="h-4 w-4 text-[#34C759]" />
                    {dict.connect.openSharedSheet}
                  </button>
                  <button
                    type="button"
                    onClick={openDemoWorkspace}
                    className="ios-card flex items-center justify-center gap-2 px-4 py-3 text-[13px] font-semibold text-[#48484A] transition hover:bg-black/[0.03]"
                  >
                    <PlayCircle className="h-4 w-4 text-[#007AFF]" />
                    {dict.connect.localDemo}
                  </button>
                </div>
              </section>
            </>
          )}
        </div>
      )}

      {/* Database Management Modal (Rename / Move / Delete) */}
      <WorkspaceManageModal
        workspace={managingWorkspace}
        onClose={() => setManagingWorkspace(null)}
      />
    </div>
  );
}
