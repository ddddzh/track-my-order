import { useEffect, useMemo, useState } from 'react';
import type { WorkspaceDescriptor } from '../../../types/domain';
import { buildWorkspaceLinkParams } from '../../../lib/workspaceUrl';
import { useI18n } from '../../../i18n';
import { useAppStore } from '../../../store/useAppStore';
import { SheetModal } from '../../ui/SheetModal';
import {
  mergeAvailableWorkspaces,
  SwitchDatabaseCreateBody,
  SwitchDatabaseListBody,
  SwitchDatabaseSheetFooter,
  SwitchDatabaseUnsyncedWarning,
} from './SwitchDatabaseSheetParts';

interface SwitchDatabaseSheetProps {
  open: boolean;
  onClose: () => void;
}

type PendingProtectedSwitchAction =
  | { kind: 'switch'; workspace: WorkspaceDescriptor }
  | { kind: 'create'; folderName: string }
  | { kind: 'picker' };

export function SwitchDatabaseSheet({ open, onClose }: SwitchDatabaseSheetProps) {
  const { dict } = useI18n();
  const sDict = dict.settings.switchSheet;
  const store = useAppStore();
  const {
    activeWorkspace,
    snapshot,
    discoveredWorkspaces,
    recentWorkspaces,
    applicationsFolder,
    isAuthenticated,
    sessionExpired,
    staySignedIn,
    unsyncedCount,
    syncState,
    busyMessage,
    refreshApplicationsFolder,
    refreshDiscoveredWorkspaces,
  } = store;

  const [mode, setMode] = useState<'list' | 'create'>('list');
  const [newDbName, setNewDbName] = useState('');
  const [discovering, setDiscovering] = useState(false);
  const [confirmAction, setConfirmAction] = useState<PendingProtectedSwitchAction | null>(null);

  useEffect(() => {
    if (!open) {
      setMode('list');
      setNewDbName('');
      setConfirmAction(null);
      return;
    }
    if (!isAuthenticated || sessionExpired || discoveredWorkspaces.length > 0) return;
    let cancelled = false;
    setDiscovering(true);
    void refreshApplicationsFolder()
      .then((folder) => refreshDiscoveredWorkspaces(folder))
      .finally(() => {
        if (!cancelled) setDiscovering(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    open,
    isAuthenticated,
    sessionExpired,
    discoveredWorkspaces.length,
    refreshApplicationsFolder,
    refreshDiscoveredWorkspaces,
  ]);

  const allWorkspaces = useMemo(
    () =>
      activeWorkspace
        ? mergeAvailableWorkspaces(activeWorkspace, discoveredWorkspaces, recentWorkspaces)
        : [],
    [activeWorkspace, discoveredWorkspaces, recentWorkspaces],
  );

  if (!activeWorkspace) return null;

  const isBusy = Boolean(busyMessage) || syncState === 'syncing';
  const hasUnprotectedUnsynced = !staySignedIn && unsyncedCount > 0;
  const defaultYearPreset = `${new Date().getFullYear()}-Orders`;

  const executeSwitchAction = async (action: PendingProtectedSwitchAction) => {
    setConfirmAction(null);
    const prevId = useAppStore.getState().activeWorkspace?.id;
    if (action.kind === 'switch') {
      const link = buildWorkspaceLinkParams(
        action.workspace,
        action.workspace.id === activeWorkspace.id ? snapshot?.meta : null,
      );
      await store.openGoogleWorkspaceByLink(link);
      if (useAppStore.getState().activeWorkspace?.id === action.workspace.id) onClose();
      return;
    }
    if (action.kind === 'create') {
      await store.createWorkspace({
        locationMode: 'applications',
        folderName: action.folderName,
        includeReadme: true,
      });
    } else {
      await store.openWorkspaceViaPicker();
    }
    if (useAppStore.getState().activeWorkspace?.id !== prevId) onClose();
  };

  const requestAction = (action: PendingProtectedSwitchAction) => {
    if (isBusy) return;
    if (hasUnprotectedUnsynced) {
      setConfirmAction(action);
      return;
    }
    void executeSwitchAction(action);
  };

  const handleRefreshList = async () => {
    if (isBusy || discovering) return;
    setDiscovering(true);
    try {
      const folder = await refreshApplicationsFolder();
      await refreshDiscoveredWorkspaces(folder);
    } finally {
      setDiscovering(false);
    }
  };

  return (
    <SheetModal
      open={open}
      onClose={onClose}
      title={mode === 'create' ? sDict.createSheetTitle : sDict.title}
      variant="sheet"
      footer={
        <SwitchDatabaseSheetFooter
          mode={mode}
          isGoogleMode={activeWorkspace.mode === 'google'}
          isBusy={isBusy}
          discovering={discovering}
          onBackToList={() => setMode('list')}
          onConfirmCreate={() =>
            requestAction({
              kind: 'create',
              folderName: newDbName.trim() || defaultYearPreset,
            })
          }
          onRefreshList={() => void handleRefreshList()}
          onClose={onClose}
        />
      }
    >
      <div data-testid="switch-database-sheet" className="space-y-3.5">
        {hasUnprotectedUnsynced && (
          <SwitchDatabaseUnsyncedWarning
            unsyncedCount={unsyncedCount}
            isBusy={isBusy}
            hasConfirmPending={confirmAction !== null}
            onSyncFirst={() => void store.syncActiveWorkspace()}
            onDiscardConfirm={() => {
              if (confirmAction) void executeSwitchAction(confirmAction);
            }}
          />
        )}

        {mode === 'create' ? (
          <SwitchDatabaseCreateBody
            newDbName={newDbName}
            defaultYearPreset={defaultYearPreset}
            onChangeName={setNewDbName}
          />
        ) : (
          <SwitchDatabaseListBody
            activeWorkspace={activeWorkspace}
            allWorkspaces={allWorkspaces}
            applicationsFolder={applicationsFolder}
            discovering={discovering}
            isBusy={isBusy}
            onSelectSwitch={(ws) => requestAction({ kind: 'switch', workspace: ws })}
            onEnterCreate={() => setMode('create')}
            onSelectPicker={() => requestAction({ kind: 'picker' })}
          />
        )}
      </div>
    </SheetModal>
  );
}
