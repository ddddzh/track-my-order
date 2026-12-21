import { useEffect, useMemo, useState } from 'react';
import type { WorkspaceDescriptor } from '../../types/domain';
import { DEFAULT_DB_FOLDER_NAME, getGoogleCredentials } from '../../lib/google/config';
import { isIosStandalonePwa } from '../../lib/platform';
import { syncDynamicWebAppManifest } from '../../lib/pwaManifest';
import { getTotalCachedUnsyncedCountForAccount } from '../../lib/snapshotCache';
import { buildWorkspaceLinkParams } from '../../lib/workspaceUrl';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { lazyComponent } from '../ui/LazyBoundary';
import { mergeAvailableWorkspaces } from '../views/settings/SwitchDatabaseSheetParts';
import {
  ConnectBrandHeader,
  ConnectOpeningDirectDbCard,
  ConnectSignedInAccountBar,
  ConnectUnauthSection,
} from './connect/ConnectAuthSection';
import { ConnectExistingDbsView } from './connect/ConnectExistingDbsView';

const AccessBlockedView = lazyComponent(() =>
  import('./AccessBlockedView').then((m) => m.AccessBlockedView),
);
const DrivePermissionRequiredView = lazyComponent(() =>
  import('./DrivePermissionRequiredView').then((m) => m.DrivePermissionRequiredView),
);
const ConnectCreateDbView = lazyComponent(() =>
  import('./connect/ConnectCreateDbView').then((m) => m.ConnectCreateDbView),
);
const WorkspaceInfoModal = lazyComponent(() =>
  import('./WorkspaceInfoModal').then((m) => m.WorkspaceInfoModal),
);
const WorkspaceRenameModal = lazyComponent(() =>
  import('./WorkspaceActionModals').then((m) => m.WorkspaceRenameModal),
);
const WorkspaceMoveModal = lazyComponent(() =>
  import('./WorkspaceActionModals').then((m) => m.WorkspaceMoveModal),
);
const WorkspaceDeleteModal = lazyComponent(() =>
  import('./WorkspaceActionModals').then((m) => m.WorkspaceDeleteModal),
);

function useConnectWorkspaceModals(activeAuthIdentity: string) {
  const [infoWorkspace, setInfoWorkspace] = useState<WorkspaceDescriptor | null>(null);
  const [renamingWorkspace, setRenamingWorkspace] = useState<WorkspaceDescriptor | null>(null);
  const [movingWorkspace, setMovingWorkspace] = useState<WorkspaceDescriptor | null>(null);
  const [deletingState, setDeletingState] = useState<{
    workspace: WorkspaceDescriptor;
    mode: 'trash' | 'remove-recent';
  } | null>(null);

  useEffect(() => {
    setInfoWorkspace(null);
    setRenamingWorkspace(null);
    setMovingWorkspace(null);
    setDeletingState(null);
  }, [activeAuthIdentity]);

  return {
    infoWorkspace,
    setInfoWorkspace,
    renamingWorkspace,
    setRenamingWorkspace,
    movingWorkspace,
    setMovingWorkspace,
    deletingState,
    setDeletingState,
  };
}

function useConnectCreateFlowState(activeAuthIdentity: string) {
  const [showCreateView, setShowCreateView] = useState(false);
  const [createMode, setCreateMode] = useState<'guided' | 'advanced'>('guided');
  const [guidedStep, setGuidedStep] = useState<1 | 2 | 3>(1);
  const [folderDbName, setFolderDbName] = useState(DEFAULT_DB_FOLDER_NAME);
  const [locationMode, setLocationMode] = useState<'applications' | 'custom'>('applications');
  const [customParent, setCustomParent] = useState<{ id: string; name: string } | null>(null);
  const [includeReadme, setIncludeReadme] = useState(true);

  useEffect(() => {
    setShowCreateView(false);
    setGuidedStep(1);
    setFolderDbName(DEFAULT_DB_FOLDER_NAME);
    setLocationMode('applications');
    setCustomParent(null);
  }, [activeAuthIdentity]);

  return {
    showCreateView,
    setShowCreateView,
    createMode,
    setCreateMode,
    guidedStep,
    setGuidedStep,
    folderDbName,
    setFolderDbName,
    locationMode,
    setLocationMode,
    customParent,
    setCustomParent,
    includeReadme,
    setIncludeReadme,
  };
}

function ConnectWorkspaceModals({
  modals,
  onOpenWorkspace,
}: {
  modals: ReturnType<typeof useConnectWorkspaceModals>;
  onOpenWorkspace: (ws: WorkspaceDescriptor) => void;
}) {
  return (
    <>
      {modals.infoWorkspace && (
        <WorkspaceInfoModal
          workspace={modals.infoWorkspace}
          onClose={() => modals.setInfoWorkspace(null)}
          onOpenWorkspace={onOpenWorkspace}
        />
      )}
      {modals.renamingWorkspace && (
        <WorkspaceRenameModal
          workspace={modals.renamingWorkspace}
          onClose={() => modals.setRenamingWorkspace(null)}
        />
      )}
      {modals.movingWorkspace && (
        <WorkspaceMoveModal
          workspace={modals.movingWorkspace}
          onClose={() => modals.setMovingWorkspace(null)}
        />
      )}
      {modals.deletingState && (
        <WorkspaceDeleteModal
          workspace={modals.deletingState.workspace}
          mode={modals.deletingState.mode}
          onClose={() => modals.setDeletingState(null)}
        />
      )}
    </>
  );
}

export function ConnectScreen() {
  const { dict, fmt } = useI18n();
  const {
    isAuthenticated,
    userProfile,
    rememberedAccount,
    sessionExpired,
    missingDriveScope,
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
    clearPendingLink,
    openShareModal,
  } = useAppStore();

  const activeAuthIdentity = isAuthenticated ? (userProfile?.email ?? '__auth__') : '__unauth__';
  const modals = useConnectWorkspaceModals(activeAuthIdentity);
  const createFlow = useConnectCreateFlowState(activeAuthIdentity);

  const creds = getGoogleCredentials();
  const hasGoogleConfig = Boolean(creds.clientId && creds.apiKey);
  const iosPwa = isIosStandalonePwa();
  const busy = Boolean(busyMessage);

  useEffect(() => {
    if (pendingLink) syncDynamicWebAppManifest(pendingLink, pendingLink.name);
  }, [pendingLink]);

  const confirmAccountDiscardIfNeeded = (): boolean => {
    const email = userProfile?.email || rememberedAccount?.email;
    const totalUnsynced = getTotalCachedUnsyncedCountForAccount(email, { unsyncedCount });
    if (
      totalUnsynced > 0 &&
      typeof window !== 'undefined' &&
      typeof window.confirm === 'function'
    ) {
      return window.confirm(fmt(dict.sync.unsyncedSignOutConfirm, { count: totalUnsynced }));
    }
    return true;
  };

  const discoveredIds = useMemo(
    () => new Set(discoveredWorkspaces.map((ws) => ws.id)),
    [discoveredWorkspaces],
  );
  const mergedWorkspaces = useMemo(
    () => mergeAvailableWorkspaces(null, discoveredWorkspaces, recentWorkspaces),
    [discoveredWorkspaces, recentWorkspaces],
  );
  const hasExistingDbs = mergedWorkspaces.length > 0;
  const isShowingCreate = !hasExistingDbs || createFlow.showCreateView;
  const handleOpenWorkspaceRow = (ws: WorkspaceDescriptor) =>
    void openGoogleWorkspaceByLink(buildWorkspaceLinkParams(ws));

  return (
    <div className="pt-safe pb-safe relative mx-auto flex min-h-screen max-w-xl flex-col justify-center px-4 py-10 sm:px-6">
      <ConnectBrandHeader />

      {!isAuthenticated ? (
        <ConnectUnauthSection
          pendingLinkName={pendingLink?.name}
          hasPendingLink={Boolean(pendingLink)}
          hasGoogleConfig={hasGoogleConfig}
          rememberedEmail={rememberedAccount?.email}
          iosPwa={iosPwa}
          busy={busy}
          onClearPendingLink={clearPendingLink}
          onPrimarySignIn={() => {
            if (hasGoogleConfig) void signInWithGoogle({ switchAccount: false });
          }}
          onSwitchAccountSignIn={() => {
            if (hasGoogleConfig && confirmAccountDiscardIfNeeded()) {
              void signInWithGoogle({ switchAccount: true });
            }
          }}
        />
      ) : (
        <div className="mt-6 space-y-5">
          <ConnectSignedInAccountBar
            userProfile={userProfile}
            sessionExpired={sessionExpired && !missingDriveScope}
            busy={busy}
            onSwitchAccount={() => {
              if (confirmAccountDiscardIfNeeded()) void signInWithGoogle({ switchAccount: true });
            }}
            onSignOut={() => {
              if (confirmAccountDiscardIfNeeded()) signOut();
            }}
            onReconnect={() => void reconnectGoogle()}
          />

          {missingDriveScope ? (
            <DrivePermissionRequiredView />
          ) : accessBlocked ? (
            <AccessBlockedView />
          ) : pendingLink && busyMessage ? (
            <ConnectOpeningDirectDbCard pendingName={pendingLink.name} />
          ) : !isShowingCreate ? (
            <ConnectExistingDbsView
              mergedWorkspaces={mergedWorkspaces}
              discoveredIds={discoveredIds}
              applicationsFolder={applicationsFolder}
              busy={busy}
              onRefresh={() => void refreshDiscoveredWorkspaces()}
              onOpenWorkspace={handleOpenWorkspaceRow}
              onStartNewDbFlow={() => {
                createFlow.setGuidedStep(1);
                createFlow.setShowCreateView(true);
              }}
              onOpenViaPicker={() => void openWorkspaceViaPicker()}
              onInspectInfo={modals.setInfoWorkspace}
              onShare={openShareModal}
              onRename={modals.setRenamingWorkspace}
              onMove={modals.setMovingWorkspace}
              onRequestDelete={(workspace, mode) => modals.setDeletingState({ workspace, mode })}
            />
          ) : (
            <ConnectCreateDbView
              hasExistingDbs={hasExistingDbs}
              guidedStep={createFlow.guidedStep}
              setGuidedStep={createFlow.setGuidedStep}
              createMode={createFlow.createMode}
              setCreateMode={createFlow.setCreateMode}
              folderDbName={createFlow.folderDbName}
              setFolderDbName={createFlow.setFolderDbName}
              locationMode={createFlow.locationMode}
              setLocationMode={createFlow.setLocationMode}
              customParent={createFlow.customParent}
              setCustomParent={createFlow.setCustomParent}
              includeReadme={createFlow.includeReadme}
              setIncludeReadme={createFlow.setIncludeReadme}
              applicationsFolder={applicationsFolder}
              busy={busy}
              onBackToDatabases={() => createFlow.setShowCreateView(false)}
              onBindExistingAppsFolder={() => void bindExistingApplicationsFolder()}
              onCreateWorkspace={createWorkspace}
              onOpenViaPicker={() => void openWorkspaceViaPicker()}
            />
          )}
        </div>
      )}

      {isAuthenticated && (
        <ConnectWorkspaceModals modals={modals} onOpenWorkspace={handleOpenWorkspaceRow} />
      )}
    </div>
  );
}
