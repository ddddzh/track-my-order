import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  FileSpreadsheet,
  Folder,
  FolderCheck,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Info,
  KeyRound,
  Link2,
  Lock,
  LogIn,
  LogOut,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Share2,
  ShieldCheck,
  Sparkles,
  Trash2,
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
import { syncDynamicWebAppManifest } from '../../lib/pwaManifest';
import { getTotalCachedUnsyncedCountForAccount } from '../../lib/snapshotCache';
import {
  buildWorkspaceLinkParams,
  getWorkspaceDisplayName,
  getWorkspaceLocationText,
} from '../../lib/workspaceUrl';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { AccessBlockedView } from './AccessBlockedView';
import { FolderStructurePreview } from './FolderStructurePreview';
import { FolderBundlePreviewSvg, PickerFolderGuideSvg } from './OnboardingSvgGuides';
import {
  WorkspaceDeleteModal,
  WorkspaceMoveModal,
  WorkspaceRenameModal,
} from './WorkspaceActionModals';
import { WorkspaceInfoModal } from './WorkspaceInfoModal';

export function ConnectScreen() {
  const { locale, dict, setLocale, fmt } = useI18n();
  const {
    isAuthenticated,
    userProfile,
    rememberedAccount,
    sessionExpired,
    discoveredWorkspaces,
    recentWorkspaces,
    applicationsFolder,
    pendingLink,
    accessBlocked,
    unsyncedCount,
    busyMessage,
    signInWithGoogle,
    reconnectGoogle,
    signOut,
    createWorkspace,
    bindExistingApplicationsFolder,
    openWorkspaceViaPicker,
    openGoogleWorkspaceByLink,
    refreshDiscoveredWorkspaces,
    setConfigModalOpen,
    clearPendingLink,
    openShareModal,
  } = useAppStore();

  // View & Create Flow State
  const [showCreateView, setShowCreateView] = useState(false);
  const [createMode, setCreateMode] = useState<'guided' | 'advanced'>('guided');
  const [guidedStep, setGuidedStep] = useState<1 | 2 | 3>(1);
  const [showManualAppsGuide, setShowManualAppsGuide] = useState(false);
  const [showAdvPreview, setShowAdvPreview] = useState(false);

  const [folderDbName, setFolderDbName] = useState(DEFAULT_DB_FOLDER_NAME);
  const [locationMode, setLocationMode] = useState<'applications' | 'custom'>('applications');
  const [customParent, setCustomParent] = useState<{ id: string; name: string } | null>(null);
  const [includeReadme, setIncludeReadme] = useState(true);
  const [pickingCustomParent, setPickingCustomParent] = useState(false);
  const [customParentError, setCustomParentError] = useState<string | null>(null);

  // Per-row `...` menu & dedicated single-purpose modals
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [infoWorkspace, setInfoWorkspace] = useState<WorkspaceDescriptor | null>(null);
  const [renamingWorkspace, setRenamingWorkspace] = useState<WorkspaceDescriptor | null>(null);
  const [movingWorkspace, setMovingWorkspace] = useState<WorkspaceDescriptor | null>(null);
  const [deletingState, setDeletingState] = useState<{
    workspace: WorkspaceDescriptor;
    mode: 'trash' | 'remove-recent';
  } | null>(null);

  const menuContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openMenuId) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setOpenMenuId(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuId(null);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenuId]);

  const creds = getGoogleCredentials();
  const hasGoogleConfig = Boolean(creds.clientId && creds.apiKey);
  const iosPwa = isIosStandalonePwa();

  useEffect(() => {
    if (pendingLink) {
      syncDynamicWebAppManifest(pendingLink, pendingLink.name);
    }
  }, [pendingLink]);

  const confirmAccountDiscardIfNeeded = (): boolean => {
    const email = userProfile?.email || rememberedAccount?.email;
    const totalUnsynced = getTotalCachedUnsyncedCountForAccount(email, {
      unsyncedCount,
    });
    if (
      totalUnsynced > 0 &&
      typeof window !== 'undefined' &&
      typeof window.confirm === 'function'
    ) {
      return window.confirm(fmt(dict.sync.unsyncedSignOutConfirm, { count: totalUnsynced }));
    }
    return true;
  };

  const discoveredIds = new Set(discoveredWorkspaces.map((ws) => ws.id));
  const mergedWorkspaces = (() => {
    const map = new Map<string, WorkspaceDescriptor>();
    for (const ws of discoveredWorkspaces) map.set(ws.id, ws);
    for (const ws of recentWorkspaces) {
      if (!map.has(ws.id)) map.set(ws.id, ws);
    }
    return Array.from(map.values());
  })();

  const hasExistingDbs = mergedWorkspaces.length > 0;
  const isShowingCreate = !hasExistingDbs || showCreateView;

  const effectiveFolderName = folderDbName.trim() || DEFAULT_DB_FOLDER_NAME;
  const appsFolderDisplayName = applicationsFolder?.name || DEFAULT_APPLICATIONS_FOLDER_NAME;
  const previewParentPath =
    locationMode === 'applications'
      ? `${dict.connect.myDriveLabel} / ${appsFolderDisplayName}`
      : customParent
        ? `${dict.connect.myDriveLabel} / ${customParent.name}`
        : `${dict.connect.myDriveLabel} / …`;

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
    setOpenMenuId(null);
    void openGoogleWorkspaceByLink(buildWorkspaceLinkParams(ws));
  };

  const startNewDbFlow = () => {
    setGuidedStep(1);
    setShowCreateView(true);
  };

  const presets = [
    dict.connect.guidedPreset1,
    dict.connect.guidedPreset2,
    dict.connect.guidedPreset3,
  ];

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

      {/* Brand Header */}
      <div className="text-center">
        <div className="mx-auto flex h-15 w-15 items-center justify-center rounded-[18px] bg-[#007AFF] p-3.5 text-white shadow-lg shadow-[#007AFF]/20">
          <CheckCircle2 className="h-8 w-8" />
        </div>
        <h1 className="mt-4 text-[26px] font-bold tracking-tight text-[#1C1C1E]">
          {dict.app.name}
        </h1>
        <p className="mt-1 text-[14px] text-[#6E6E73]">{dict.app.tagline}</p>
        <div className="mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-[12px] font-medium text-[#1E8739] shadow-sm ring-1 ring-black/[0.06]">
          <ShieldCheck className="h-3.5 w-3.5 text-[#34C759]" />
          <span>{dict.app.privacyPill}</span>
        </div>
      </div>

      {/* Stage 1: Unauthenticated Sign-In */}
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
            <div className="px-6 pb-5 pt-6 text-center">
              <h2 className="text-[17px] font-semibold text-[#1C1C1E]">
                {dict.connect.signInTitle}
              </h2>
              <p className="mx-auto mt-1.5 max-w-md text-[13px] leading-relaxed text-[#6E6E73]">
                {dict.connect.signInSubtitle}
              </p>

              <button
                type="button"
                disabled={Boolean(busyMessage)}
                onClick={() =>
                  hasGoogleConfig
                    ? void signInWithGoogle({ switchAccount: false })
                    : setConfigModalOpen(true)
                }
                className="mt-5 flex w-full items-center justify-center gap-2 rounded-[14px] bg-[#007AFF] px-4 py-3.5 text-[15px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] active:scale-[0.98] disabled:opacity-50"
              >
                {hasGoogleConfig ? (
                  <LogIn className="h-4.5 w-4.5 shrink-0" />
                ) : (
                  <KeyRound className="h-4.5 w-4.5 shrink-0" />
                )}
                <span className="truncate">
                  {hasGoogleConfig
                    ? rememberedAccount
                      ? fmt(dict.connect.continueAsEmail, { email: rememberedAccount.email })
                      : dict.connect.continueGoogle
                    : dict.connect.configureGoogleFirst}
                </span>
              </button>

              {hasGoogleConfig && rememberedAccount && (
                <button
                  type="button"
                  disabled={Boolean(busyMessage)}
                  onClick={() => {
                    if (!confirmAccountDiscardIfNeeded()) return;
                    void signInWithGoogle({ switchAccount: true });
                  }}
                  className="mt-2.5 text-[12.5px] font-medium text-[#6E6E73] transition hover:text-[#1C1C1E] disabled:opacity-50"
                >
                  {dict.connect.useAnotherAccount}
                </button>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-black/[0.06] bg-[#FAFAFC] px-5 py-2.5 text-[12px] text-[#8E8E93]">
              <span>{iosPwa ? dict.connect.iosPwaDetected : dict.connect.supportsMobile}</span>
              <button
                type="button"
                onClick={() => setConfigModalOpen(true)}
                className="font-medium text-[#8E8E93] underline decoration-dotted hover:text-[#1C1C1E]"
              >
                {dict.connect.apiConfig}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="mt-6 space-y-5">
          {/* Quiet Signed-In Account Bar */}
          <div className="ios-card flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              {userProfile?.picture ? (
                <img
                  src={userProfile.picture}
                  alt={userProfile.name}
                  className="h-6.5 w-6.5 shrink-0 rounded-full ring-1 ring-black/[0.08]"
                />
              ) : (
                <div className="flex h-6.5 w-6.5 shrink-0 items-center justify-center rounded-full bg-[#34C759]/12 p-1 text-[#1E8739]">
                  <UserCheck className="h-3.5 w-3.5" />
                </div>
              )}
              <span className="truncate text-[13px] font-medium text-[#1C1C1E]">
                {fmt(dict.connect.signedInBanner, { email: userProfile?.email || 'Google' })}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                disabled={Boolean(busyMessage)}
                onClick={() => {
                  if (!confirmAccountDiscardIfNeeded()) return;
                  void signInWithGoogle({ switchAccount: true });
                }}
                className="rounded-full bg-[#F2F2F7] px-2.5 py-1 text-[12px] font-medium text-[#3A3A3C] hover:bg-[#E5E5EA] disabled:opacity-50"
              >
                {dict.connect.switchAccount}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!confirmAccountDiscardIfNeeded()) return;
                  signOut();
                }}
                className="inline-flex items-center gap-1 rounded-full bg-[#FF3B30]/10 px-2.5 py-1 text-[12px] font-medium text-[#FF3B30] hover:bg-[#FF3B30]/15"
              >
                <LogOut className="h-3 w-3" />
                <span>{dict.connect.signOutBtn}</span>
              </button>
            </div>
          </div>

          {sessionExpired && (
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl bg-[#FF9500]/14 px-4 py-2.5 text-[12.5px] font-medium text-[#9A5200] ring-1 ring-[#FF9500]/25">
              <span>{dict.app.sessionExpired}</span>
              <button
                type="button"
                disabled={Boolean(busyMessage)}
                onClick={() => void reconnectGoogle()}
                className="shrink-0 rounded-full bg-[#FF9500] px-3 py-1 text-[12px] font-semibold text-white shadow-sm transition hover:bg-[#E08600] disabled:opacity-50"
              >
                {dict.app.reconnect}
              </button>
            </div>
          )}

          {/* Dedicated No-Permission / Unlock Guided Screen */}
          {accessBlocked ? (
            <AccessBlockedView />
          ) : pendingLink && busyMessage ? (
            <div className="ios-card px-6 py-10 text-center">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-[#007AFF]/10 text-[#007AFF]">
                <RefreshCw className="h-5 w-5 animate-spin" />
              </div>
              <div className="mt-3.5 text-[15px] font-semibold text-[#1C1C1E]">
                {pendingLink.name
                  ? fmt(dict.sync.openingDirectDb, { name: pendingLink.name })
                  : dict.sync.openingDirectDbUnnamed}
              </div>
            </div>
          ) : !isShowingCreate ? (
            /* ================================================================
             * VIEW A: Existing Databases Selector (Single Clear Focus)
             * ================================================================ */
            <div className="space-y-4">
              <section>
                <div className="mb-2 flex items-center justify-between px-1">
                  <h2 className="text-[13px] font-semibold text-[#6E6E73]">
                    {dict.connect.myDatabasesTitle}
                  </h2>
                  <button
                    type="button"
                    disabled={Boolean(busyMessage)}
                    onClick={() => void refreshDiscoveredWorkspaces()}
                    className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#007AFF] disabled:opacity-50"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>{dict.connect.refresh}</span>
                  </button>
                </div>

                {/* Note: avoid overflow-hidden here so the `...` popover menu never clips */}
                <div
                  ref={menuContainerRef}
                  className="ios-card divide-y divide-black/[0.06]"
                >
                  {mergedWorkspaces.map((ws, idx) => {
                    const displayName = getWorkspaceDisplayName(ws);
                    const locationText = getWorkspaceLocationText(ws, {
                      applicationsFolder,
                      myDriveLabel: dict.connect.myDriveLabel,
                      sharedWithMeLabel: dict.connect.sharedWithMeLabel,
                    });
                    const isFolderDb = Boolean(ws.isDedicatedRootFolder);
                    const isAutoDiscovered = discoveredIds.has(ws.id);
                    const canRename = ws.canRename ?? ws.canEdit;
                    const canMove = Boolean(isFolderDb && (ws.canMove ?? ws.isOwner === true));
                    const canTrash = ws.canTrash ?? ws.isOwner === true;
                    const menuOpen = openMenuId === ws.id;
                    const isFirst = idx === 0;
                    const isLast = idx === mergedWorkspaces.length - 1;

                    return (
                      <div
                        key={ws.id}
                        className={`relative flex items-center justify-between gap-2 px-3.5 py-3 transition hover:bg-black/[0.02] ${
                          isFirst ? 'rounded-t-[16px]' : ''
                        } ${isLast ? 'rounded-b-[16px]' : ''}`}
                      >
                        {/* Primary Single Focus: Tap Row to Open & Use Database */}
                        <button
                          type="button"
                          disabled={Boolean(busyMessage)}
                          onClick={() => handleOpenWorkspaceRow(ws)}
                          className="flex min-w-0 flex-1 items-center gap-3 text-left disabled:opacity-50"
                        >
                          <div
                            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                              isFolderDb
                                ? 'bg-[#007AFF]/10 text-[#007AFF]'
                                : 'bg-[#34C759]/12 text-[#1E8739]'
                            }`}
                          >
                            {isFolderDb ? (
                              <Database className="h-5 w-5" />
                            ) : (
                              <FileSpreadsheet className="h-5 w-5" />
                            )}
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-[15px] font-semibold text-[#1C1C1E]">
                                {displayName}
                              </span>

                              {/* Exception-only badges: zero clutter on standard owned RW folder DBs */}
                              {!ws.canEdit && (
                                <span className="inline-flex items-center gap-0.5 rounded-full bg-[#FF9500]/14 px-2 py-0.5 text-[10.5px] font-semibold text-[#B25E00]">
                                  <Lock className="h-2.5 w-2.5" />
                                  <span>{dict.app.readOnly}</span>
                                </span>
                              )}
                              {ws.isShared && (
                                <span className="rounded-full bg-[#007AFF]/10 px-2 py-0.5 text-[10.5px] font-medium text-[#007AFF]">
                                  {dict.connect.sharedBadge}
                                </span>
                              )}
                              {ws.isDedicatedRootFolder === false && (
                                <span className="rounded-full bg-black/[0.05] px-2 py-0.5 text-[10.5px] font-medium text-[#6E6E73]">
                                  {dict.connect.sheetOnlyBadge}
                                </span>
                              )}
                              {!isAutoDiscovered && (
                                <span className="rounded-full bg-black/[0.05] px-2 py-0.5 text-[10.5px] font-medium text-[#8E8E93]">
                                  {dict.connect.recentLocalBadge}
                                </span>
                              )}
                            </div>

                            <div className="mt-0.5 flex items-center gap-1 text-[12px] text-[#8E8E93]">
                              <Folder className="h-3 w-3 shrink-0 text-[#AEAEB2]" />
                              <span className="truncate">{locationText}</span>
                            </div>
                          </div>
                        </button>

                        {/* Clean `...` More Actions Trigger */}
                        <div className="relative shrink-0">
                          <button
                            type="button"
                            aria-label={dict.app.moreActions}
                            aria-expanded={menuOpen}
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenMenuId(menuOpen ? null : ws.id);
                            }}
                            className={`flex h-8 w-8 items-center justify-center rounded-full transition ${
                              menuOpen
                                ? 'bg-[#007AFF]/12 text-[#007AFF]'
                                : 'text-[#6E6E73] hover:bg-black/[0.06] hover:text-[#1C1C1E]'
                            }`}
                          >
                            <MoreHorizontal className="h-4.5 w-4.5" />
                          </button>

                          {menuOpen && (
                            <div
                              role="menu"
                              className="absolute right-0 top-9 z-30 w-48 overflow-hidden rounded-2xl bg-white py-1 shadow-xl ring-1 ring-black/[0.08]"
                            >
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setOpenMenuId(null);
                                  setInfoWorkspace(ws);
                                }}
                                className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-[13.5px] text-[#1C1C1E] hover:bg-black/[0.04]"
                              >
                                <Info className="h-4 w-4 text-[#007AFF]" />
                                <span>{dict.connect.menuInfo}</span>
                              </button>

                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setOpenMenuId(null);
                                  openShareModal(ws);
                                }}
                                className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-[13.5px] text-[#1C1C1E] hover:bg-black/[0.04]"
                              >
                                <Share2 className="h-4 w-4 text-[#007AFF]" />
                                <span>{dict.connect.menuShare}</span>
                              </button>

                              {canRename && (
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setOpenMenuId(null);
                                    setRenamingWorkspace(ws);
                                  }}
                                  className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-[13.5px] text-[#1C1C1E] hover:bg-black/[0.04]"
                                >
                                  <Pencil className="h-4 w-4 text-[#6E6E73]" />
                                  <span>{dict.connect.menuRename}</span>
                                </button>
                              )}

                              {canMove && (
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setOpenMenuId(null);
                                    setMovingWorkspace(ws);
                                  }}
                                  className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-[13.5px] text-[#1C1C1E] hover:bg-black/[0.04]"
                                >
                                  <FolderInput className="h-4 w-4 text-[#6E6E73]" />
                                  <span>{dict.connect.menuMove}</span>
                                </button>
                              )}

                              {(!isAutoDiscovered || canTrash) && (
                                <div className="my-1 border-t border-black/[0.07]" />
                              )}

                              {!isAutoDiscovered && (
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setOpenMenuId(null);
                                    setDeletingState({ workspace: ws, mode: 'remove-recent' });
                                  }}
                                  className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-[13.5px] text-[#48484A] hover:bg-black/[0.04]"
                                >
                                  <X className="h-4 w-4 text-[#8E8E93]" />
                                  <span>{dict.connect.menuRemoveRecent}</span>
                                </button>
                              )}

                              {canTrash && (
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setOpenMenuId(null);
                                    setDeletingState({ workspace: ws, mode: 'trash' });
                                  }}
                                  className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-[13.5px] font-medium text-[#FF3B30] hover:bg-[#FF3B30]/[0.06]"
                                >
                                  <Trash2 className="h-4 w-4" />
                                  <span>{dict.connect.menuTrash}</span>
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Clean Footer Actions: Create New DB + Open Existing/Shared Sheet */}
              <div className="space-y-2.5 pt-1">
                <button
                  type="button"
                  disabled={Boolean(busyMessage)}
                  onClick={startNewDbFlow}
                  className="flex w-full items-center justify-center gap-2 rounded-[14px] bg-[#007AFF] px-4 py-3.5 text-[15px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] active:scale-[0.99] disabled:opacity-50"
                >
                  <Plus className="h-4.5 w-4.5 stroke-[2.4]" />
                  <span>{dict.connect.newDbBtn}</span>
                </button>

                <button
                  type="button"
                  disabled={Boolean(busyMessage)}
                  onClick={() => void openWorkspaceViaPicker()}
                  className="ios-card flex w-full items-center justify-center gap-2 px-4 py-3 text-[13.5px] font-medium text-[#3A3A3C] transition hover:bg-black/[0.02] disabled:opacity-50"
                >
                  <FileSpreadsheet className="h-4 w-4 text-[#34C759]" />
                  <span>{dict.connect.openSharedSheet}</span>
                </button>
              </div>
            </div>
          ) : (
            /* ================================================================
             * VIEW B: Create a New Database (Guided Mode vs Advanced Mode)
             * ================================================================ */
            <div className="space-y-3.5">
              {/* Header Bar: Back (if user has existing DBs) + Guided/Advanced Segmented Toggle */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
                {hasExistingDbs ? (
                  <button
                    type="button"
                    onClick={() => setShowCreateView(false)}
                    className="inline-flex items-center gap-1 text-[13.5px] font-semibold text-[#007AFF]"
                  >
                    <ArrowLeft className="h-4 w-4" />
                    <span>{dict.connect.backToDatabases}</span>
                  </button>
                ) : (
                  <div>
                    <h2 className="text-[15px] font-bold text-[#1C1C1E]">
                      {dict.connect.firstTimeTitle}
                    </h2>
                    <p className="text-[12px] text-[#6E6E73]">{dict.connect.firstTimeSubtitle}</p>
                  </div>
                )}

                <div
                  role="tablist"
                  className="inline-flex rounded-[10px] bg-[#E5E5EA]/85 p-0.5 text-[12px] font-medium"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={createMode === 'guided'}
                    onClick={() => setCreateMode('guided')}
                    className={`rounded-[8px] px-3 py-1 transition ${
                      createMode === 'guided'
                        ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
                        : 'text-[#6E6E73] hover:text-[#1C1C1E]'
                    }`}
                  >
                    {dict.connect.modeGuided}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={createMode === 'advanced'}
                    onClick={() => setCreateMode('advanced')}
                    className={`rounded-[8px] px-3 py-1 transition ${
                      createMode === 'advanced'
                        ? 'bg-white font-semibold text-[#1C1C1E] shadow-sm'
                        : 'text-[#6E6E73] hover:text-[#1C1C1E]'
                    }`}
                  >
                    {dict.connect.modeAdvanced}
                  </button>
                </div>
              </div>

              {createMode === 'guided' ? (
                /* ------------------------------------------------------------
                 * GUIDED MODE: 3 Calm, Single-Decision Steps + SVG Guides
                 * ------------------------------------------------------------ */
                <div className="ios-card overflow-hidden">
                  {/* Compact 3-Step Progress Header */}
                  <div className="flex items-center gap-2 border-b border-black/[0.06] bg-[#FAFAFC] px-5 py-3">
                    {(
                      [
                        { step: 1 as const, label: dict.connect.step1Label },
                        { step: 2 as const, label: dict.connect.step2Label },
                        { step: 3 as const, label: dict.connect.step3Label },
                      ]
                    ).map((item, idx) => {
                      const active = guidedStep === item.step;
                      const completed = guidedStep > item.step;
                      const canJump =
                        item.step < guidedStep ||
                        item.step === 2 ||
                        (item.step === 3 && (locationMode !== 'custom' || Boolean(customParent)));

                      return (
                        <div key={item.step} className="contents">
                          <button
                            type="button"
                            disabled={!canJump}
                            onClick={() => canJump && setGuidedStep(item.step)}
                            className={`flex items-center gap-1.5 text-[12.5px] transition disabled:cursor-default ${
                              active
                                ? 'font-semibold text-[#007AFF]'
                                : completed
                                  ? 'font-medium text-[#1E8739]'
                                  : 'text-[#8E8E93]'
                            }`}
                          >
                            <span
                              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${
                                active
                                  ? 'bg-[#007AFF] text-white'
                                  : completed
                                    ? 'bg-[#34C759]/15 text-[#1E8739]'
                                    : 'bg-black/[0.06] text-[#8E8E93]'
                              }`}
                            >
                              {completed ? <Check className="h-3 w-3 stroke-[2.5]" /> : item.step}
                            </span>
                            <span>{item.label}</span>
                          </button>
                          {idx < 2 && <div className="h-px flex-1 bg-black/[0.08]" />}
                        </div>
                      );
                    })}
                  </div>

                  {/* Step 1: Name Your Database */}
                  {guidedStep === 1 && (
                    <div className="space-y-5 p-5 sm:p-6">
                      <div>
                        <h3 className="text-[17px] font-bold text-[#1C1C1E]">
                          {dict.connect.guidedStep1Title}
                        </h3>
                        <p className="mt-1 text-[13px] leading-relaxed text-[#6E6E73]">
                          {dict.connect.guidedStep1Desc}
                        </p>
                      </div>

                      <div className="space-y-2.5">
                        <input
                          id="guided-db-name"
                          type="text"
                          value={folderDbName}
                          onChange={(e) => setFolderDbName(e.target.value)}
                          placeholder={DEFAULT_DB_FOLDER_NAME}
                          className="w-full rounded-xl bg-[#F2F2F7] px-3.5 py-3 text-[15px] font-medium text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/35"
                        />

                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[12px] text-[#8E8E93]">
                            {dict.connect.guidedPresetsLabel}
                          </span>
                          {presets.map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => setFolderDbName(preset)}
                              className={`rounded-full px-2.5 py-1 text-[12px] font-medium transition ${
                                folderDbName.trim() === preset
                                  ? 'bg-[#007AFF]/12 text-[#007AFF]'
                                  : 'bg-[#F2F2F7] text-[#48484A] hover:bg-[#E5E5EA]'
                              }`}
                            >
                              {preset}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="flex justify-end pt-1">
                        <button
                          type="button"
                          onClick={() => setGuidedStep(2)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#007AFF] px-5 py-2.5 text-[14px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6]"
                        >
                          <span>{dict.connect.nextStepBtn}</span>
                          <ArrowRight className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Step 2: Storage Location + SVG Picker Animation when picking folder */}
                  {guidedStep === 2 && (
                    <div className="space-y-4 p-5 sm:p-6">
                      <div>
                        <h3 className="text-[17px] font-bold text-[#1C1C1E]">
                          {dict.connect.guidedStep2Title}
                        </h3>
                        <p className="mt-1 text-[13px] leading-relaxed text-[#6E6E73]">
                          {dict.connect.guidedStep2Desc}
                        </p>
                      </div>

                      <div className="grid gap-2.5 sm:grid-cols-2">
                        <button
                          type="button"
                          onClick={() => {
                            setLocationMode('applications');
                            setCustomParentError(null);
                          }}
                          className={`flex flex-col rounded-2xl border p-3.5 text-left transition ${
                            locationMode === 'applications'
                              ? 'border-[#007AFF] bg-[#007AFF]/[0.06] ring-1 ring-[#007AFF]'
                              : 'border-black/[0.08] bg-[#F7F7FA] hover:bg-[#F2F2F7]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-[#1C1C1E]">
                              <Sparkles
                                className={`h-4 w-4 shrink-0 ${
                                  locationMode === 'applications'
                                    ? 'text-[#007AFF]'
                                    : 'text-[#8E8E93]'
                                }`}
                              />
                              <span>{dict.connect.guidedLocRecommendedTitle}</span>
                            </span>
                            <span className="shrink-0 whitespace-nowrap rounded-full bg-[#34C759]/14 px-2 py-0.5 text-[10.5px] font-semibold text-[#1E8739]">
                              {dict.connect.guidedLocRecommendedBadge}
                            </span>
                          </div>
                          <p className="mt-1.5 text-[12px] leading-relaxed text-[#6E6E73]">
                            {dict.connect.guidedLocRecommendedDesc}
                          </p>
                        </button>

                        <button
                          type="button"
                          onClick={() => setLocationMode('custom')}
                          className={`flex flex-col rounded-2xl border p-3.5 text-left transition ${
                            locationMode === 'custom'
                              ? 'border-[#007AFF] bg-[#007AFF]/[0.06] ring-1 ring-[#007AFF]'
                              : 'border-black/[0.08] bg-[#F7F7FA] hover:bg-[#F2F2F7]'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 text-[13.5px] font-semibold text-[#1C1C1E]">
                            <FolderOpen
                              className={`h-4 w-4 shrink-0 ${
                                locationMode === 'custom' ? 'text-[#007AFF]' : 'text-[#8E8E93]'
                              }`}
                            />
                            <span>{dict.connect.guidedLocCustomTitle}</span>
                          </div>
                          <p className="mt-1.5 text-[12px] leading-relaxed text-[#6E6E73]">
                            {dict.connect.guidedLocCustomDesc}
                          </p>
                        </button>
                      </div>

                      {locationMode === 'applications' ? (
                        applicationsFolder ? (
                          <div className="flex items-center justify-between gap-2 rounded-xl bg-[#F2F2F7] px-3.5 py-2.5 text-[12.5px]">
                            <span className="flex items-center gap-1.5 font-medium text-[#1C1C1E]">
                              <FolderCheck className="h-4 w-4 shrink-0 text-[#34C759]" />
                              <span>
                                {fmt(dict.connect.applicationsBound, {
                                  name: applicationsFolder.name,
                                })}
                              </span>
                            </span>
                            <button
                              type="button"
                              disabled={Boolean(busyMessage)}
                              onClick={() => void bindExistingApplicationsFolder()}
                              className="font-semibold text-[#007AFF] hover:underline disabled:opacity-50"
                            >
                              {dict.connect.changeBoundAppsBtn}
                            </button>
                          </div>
                        ) : (
                          <div className="space-y-2.5">
                            <button
                              type="button"
                              onClick={() => setShowManualAppsGuide((v) => !v)}
                              className="inline-flex items-center gap-1 text-[12px] font-medium text-[#6E6E73] hover:text-[#007AFF]"
                            >
                              <span>{dict.connect.guidedManualAppsToggle}</span>
                              {showManualAppsGuide ? (
                                <ChevronUp className="h-3.5 w-3.5" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5" />
                              )}
                            </button>

                            {showManualAppsGuide && (
                              <div className="space-y-2.5 rounded-2xl bg-[#FAFAFC] p-3 ring-1 ring-black/[0.06]">
                                <p className="text-[12px] leading-relaxed text-[#6E6E73]">
                                  {dict.connect.guidedManualAppsExplain}
                                </p>
                                <PickerFolderGuideSvg folderName="Applications" />
                                <button
                                  type="button"
                                  disabled={Boolean(busyMessage)}
                                  onClick={() => void bindExistingApplicationsFolder()}
                                  className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3.5 py-2 text-[12.5px] font-semibold text-[#007AFF] shadow-sm ring-1 ring-black/[0.07] hover:bg-[#F2F2F7] disabled:opacity-50"
                                >
                                  <FolderOpen className="h-3.5 w-3.5" />
                                  <span>{dict.connect.bindExistingAppsBtn}</span>
                                </button>
                              </div>
                            )}
                          </div>
                        )
                      ) : (
                        <div className="space-y-3">
                          <PickerFolderGuideSvg
                            folderName={customParent?.name || 'Shopping'}
                          />

                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F2F2F7] p-3">
                            {customParent ? (
                              <div className="flex min-w-0 items-center gap-1.5 text-[12.5px] text-[#1C1C1E]">
                                <FolderCheck className="h-4 w-4 shrink-0 text-[#34C759]" />
                                <span className="text-[#6E6E73]">
                                  {dict.connect.selectedParentLabel}
                                </span>
                                <span className="truncate font-semibold">{customParent.name}</span>
                              </div>
                            ) : (
                              <span className="text-[12.5px] text-[#6E6E73]">
                                {dict.connect.customParentRequired}
                              </span>
                            )}
                            <button
                              type="button"
                              disabled={Boolean(busyMessage) || pickingCustomParent}
                              onClick={() => void handlePickCustomParent()}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-[#007AFF] px-3.5 py-2 text-[12.5px] font-semibold text-white shadow-sm hover:bg-[#0066D6] disabled:opacity-50"
                            >
                              <FolderOpen className="h-3.5 w-3.5" />
                              <span>
                                {customParent
                                  ? dict.connect.changeCustomParentBtn
                                  : dict.connect.pickCustomParentBtn}
                              </span>
                            </button>
                          </div>

                          {customParentError && (
                            <p className="text-[12px] text-[#D70015]">{customParentError}</p>
                          )}
                        </div>
                      )}

                      <div className="flex items-center justify-between pt-2">
                        <button
                          type="button"
                          onClick={() => setGuidedStep(1)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#F2F2F7] px-4 py-2.5 text-[13.5px] font-semibold text-[#3A3A3C] hover:bg-[#E5E5EA]"
                        >
                          <ArrowLeft className="h-4 w-4" />
                          <span>{dict.connect.prevStepBtn}</span>
                        </button>

                        <button
                          type="button"
                          disabled={locationMode === 'custom' && !customParent}
                          onClick={() => setGuidedStep(3)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#007AFF] px-5 py-2.5 text-[14px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] disabled:opacity-40"
                        >
                          <span>{dict.connect.nextStepBtn}</span>
                          <ArrowRight className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Step 3: Review & Create + Animated Folder Bundle SVG */}
                  {guidedStep === 3 && (
                    <div className="space-y-4 p-5 sm:p-6">
                      <div>
                        <h3 className="text-[17px] font-bold text-[#1C1C1E]">
                          {dict.connect.guidedStep3Title}
                        </h3>
                        <p className="mt-1 text-[13px] leading-relaxed text-[#6E6E73]">
                          {dict.connect.guidedStep3Desc}
                        </p>
                      </div>

                      <FolderBundlePreviewSvg
                        folderName={effectiveFolderName}
                        parentPath={previewParentPath}
                      />

                      <div className="divide-y divide-black/[0.06] rounded-2xl bg-[#F7F7FA] text-[13px] ring-1 ring-black/[0.05]">
                        <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                          <span className="text-[#8E8E93]">{dict.connect.summaryNameLabel}</span>
                          <span className="font-semibold text-[#1C1C1E]">
                            {effectiveFolderName}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                          <span className="shrink-0 text-[#8E8E93]">
                            {dict.connect.summaryPathLabel}
                          </span>
                          <span className="truncate font-medium text-[#007AFF]">
                            {previewParentPath} / {effectiveFolderName}/
                          </span>
                        </div>
                      </div>

                      <label className="flex cursor-pointer items-center gap-2.5 px-0.5 text-[12.5px] text-[#48484A]">
                        <input
                          type="checkbox"
                          checked={includeReadme}
                          onChange={(e) => setIncludeReadme(e.target.checked)}
                          className="h-4 w-4 rounded border-black/20 text-[#007AFF] focus:ring-[#007AFF]"
                        />
                        <span>{dict.connect.guidedReadmeLabel}</span>
                      </label>

                      <div className="flex items-center justify-between pt-2">
                        <button
                          type="button"
                          disabled={Boolean(busyMessage)}
                          onClick={() => setGuidedStep(2)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-[#F2F2F7] px-4 py-2.5 text-[13.5px] font-semibold text-[#3A3A3C] hover:bg-[#E5E5EA] disabled:opacity-50"
                        >
                          <ArrowLeft className="h-4 w-4" />
                          <span>{dict.connect.prevStepBtn}</span>
                        </button>

                        <button
                          type="button"
                          disabled={
                            Boolean(busyMessage) ||
                            pickingCustomParent ||
                            (locationMode === 'custom' && !customParent)
                          }
                          onClick={() => void handleCreateDatabase()}
                          className="inline-flex items-center gap-2 rounded-xl bg-[#007AFF] px-5 py-3 text-[14.5px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] active:scale-[0.99] disabled:opacity-45"
                        >
                          <FolderPlus className="h-4.5 w-4.5" />
                          <span>{dict.connect.createDbSubmit}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                /* ------------------------------------------------------------
                 * ADVANCED MODE: Single-Screen Accurate Parameter Form
                 * ------------------------------------------------------------ */
                <div className="ios-card space-y-4 p-5">
                  <div>
                    <h3 className="text-[16px] font-bold text-[#1C1C1E]">
                      {dict.connect.newDbTitle}
                    </h3>
                    <p className="mt-0.5 text-[12.5px] text-[#6E6E73]">
                      {dict.connect.advSubtitle}
                    </p>
                  </div>

                  {/* Parameter 1: Folder Name */}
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

                  {/* Parameter 2: Parent Directory */}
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
                        <span className="text-[13px] font-semibold text-[#1C1C1E]">
                          {dict.connect.locApplicationsTitle}
                        </span>
                        <p className="mt-1 text-[11.5px] leading-relaxed text-[#6E6E73]">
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
                        <span className="text-[13px] font-semibold text-[#1C1C1E]">
                          {dict.connect.locCustomTitle}
                        </span>
                        <p className="mt-1 text-[11.5px] leading-relaxed text-[#6E6E73]">
                          {dict.connect.locCustomSub}
                        </p>
                      </button>
                    </div>

                    {locationMode === 'applications' ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F2F2F7] px-3.5 py-2.5 text-[12px]">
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
                          onClick={() => void bindExistingApplicationsFolder()}
                          className="font-semibold text-[#007AFF] hover:underline disabled:opacity-50"
                        >
                          {applicationsFolder
                            ? dict.connect.changeBoundAppsBtn
                            : dict.connect.bindExistingAppsBtn}
                        </button>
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
                            onClick={() => void handlePickCustomParent()}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-[12px] font-semibold text-[#007AFF] shadow-sm ring-1 ring-black/[0.06] hover:bg-[#FAFAFC] disabled:opacity-50"
                          >
                            <FolderOpen className="h-3.5 w-3.5" />
                            <span>
                              {customParent
                                ? dict.connect.changeCustomParentBtn
                                : dict.connect.pickCustomParentBtn}
                            </span>
                          </button>
                        </div>
                        {customParentError && (
                          <p className="text-[12px] text-[#D70015]">{customParentError}</p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Parameter 3: Options & Collapsible Folder Tree Preview */}
                  <div className="space-y-2.5">
                    <label className="flex cursor-pointer items-center gap-2.5 px-0.5 text-[12.5px] text-[#48484A]">
                      <input
                        type="checkbox"
                        checked={includeReadme}
                        onChange={(e) => setIncludeReadme(e.target.checked)}
                        className="h-4 w-4 rounded border-black/20 text-[#007AFF] focus:ring-[#007AFF]"
                      />
                      <span>{dict.connect.includeReadmeLabel}</span>
                    </label>

                    <div>
                      <button
                        type="button"
                        onClick={() => setShowAdvPreview((v) => !v)}
                        className="inline-flex items-center gap-1 px-0.5 text-[12px] font-semibold text-[#007AFF]"
                      >
                        <span>
                          {showAdvPreview
                            ? dict.connect.advPreviewToggleHide
                            : dict.connect.advPreviewToggleShow}
                        </span>
                        {showAdvPreview ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>

                      {showAdvPreview && (
                        <div className="mt-2">
                          <FolderStructurePreview
                            folderName={effectiveFolderName}
                            parentPathLabel={previewParentPath}
                            includeReadme={includeReadme}
                          />
                        </div>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={
                      Boolean(busyMessage) ||
                      pickingCustomParent ||
                      (locationMode === 'custom' && !customParent)
                    }
                    onClick={() => void handleCreateDatabase()}
                    className="flex w-full items-center justify-center gap-2 rounded-[14px] bg-[#007AFF] px-4 py-3.5 text-[15px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] active:scale-[0.99] disabled:opacity-45"
                  >
                    <FolderPlus className="h-4.5 w-4.5" />
                    <span>{dict.connect.createDbSubmit}</span>
                  </button>
                </div>
              )}

              {/* First-time user escape hatch: open an existing / shared Sheet */}
              {!hasExistingDbs && (
                <button
                  type="button"
                  disabled={Boolean(busyMessage)}
                  onClick={() => void openWorkspaceViaPicker()}
                  className="ios-card flex w-full items-center justify-center gap-2 px-4 py-3 text-[13px] font-medium text-[#3A3A3C] transition hover:bg-black/[0.02] disabled:opacity-50"
                >
                  <FileSpreadsheet className="h-4 w-4 text-[#34C759]" />
                  <span>{dict.connect.openSharedSheet}</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Focused Single-Purpose Database Modals */}
      <WorkspaceInfoModal
        workspace={infoWorkspace}
        onClose={() => setInfoWorkspace(null)}
        onOpenWorkspace={handleOpenWorkspaceRow}
      />
      <WorkspaceRenameModal
        workspace={renamingWorkspace}
        onClose={() => setRenamingWorkspace(null)}
      />
      <WorkspaceMoveModal
        workspace={movingWorkspace}
        onClose={() => setMovingWorkspace(null)}
      />
      <WorkspaceDeleteModal
        workspace={deletingState?.workspace ?? null}
        mode={deletingState?.mode ?? 'trash'}
        onClose={() => setDeletingState(null)}
      />
    </div>
  );
}
