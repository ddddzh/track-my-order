import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, FolderInput, FolderOpen, Trash2 } from 'lucide-react';
import type { WorkspaceDescriptor } from '../../types/domain';
import {
  normalizeCacheAccountEmail,
  readCachedWorkspacesIndex,
} from '../../lib/snapshotCache';
import { getWorkspaceDisplayName, getWorkspaceLocationText } from '../../lib/workspaceUrl';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { SheetModal } from '../ui/SheetModal';
import { useAsyncModalGuard } from '../ui/useAsyncModalGuard';

/* ============================================================================
 * 1. Focused Single-Purpose Rename Modal
 * ============================================================================ */
export function WorkspaceRenameModal({
  workspace,
  onClose,
}: {
  workspace: WorkspaceDescriptor | null;
  onClose: () => void;
}) {
  const { dict } = useI18n();
  const { busyMessage, renameWorkspace } = useAppStore();

  const initialName = workspace ? getWorkspaceDisplayName(workspace) : '';
  const [nameInput, setNameInput] = useState(initialName);
  const modalGuard = useAsyncModalGuard(Boolean(workspace), workspace?.id ?? '');
  const guardedClose = modalGuard.createGuardedClose(onClose);

  useEffect(() => {
    if (!workspace) return;
    setNameInput(getWorkspaceDisplayName(workspace));
  }, [workspace]);

  if (!workspace || workspace.mode !== 'google') return null;

  const isBusy = Boolean(busyMessage) || modalGuard.submitting;
  const trimmed = nameInput.trim();
  const canRename = workspace.canRename ?? workspace.canEdit;
  const canSave = canRename && !isBusy && Boolean(trimmed) && trimmed !== initialName;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    await modalGuard.runGuardedAsync(async (isCurrent) => {
      const ok = await renameWorkspace(workspace, trimmed);
      if (ok && isCurrent()) onClose();
    });
  };

  return (
    <SheetModal
      open={Boolean(workspace)}
      onClose={guardedClose}
      dismissDisabled={modalGuard.submitting}
      title={dict.manageModal.renameTitle}
      subtitle={initialName}
      variant="sheet"
      footer={
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={modalGuard.submitting}
            onClick={guardedClose}
            className="rounded-xl px-3.5 py-2 text-[14px] font-medium text-[#6E6E73] disabled:opacity-50"
          >
            {dict.app.cancel}
          </button>
          <button
            type="submit"
            form="workspace-rename-form"
            disabled={!canSave}
            className="rounded-xl bg-[#007AFF] px-4 py-2 text-[14px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] disabled:opacity-45"
          >
            {dict.manageModal.renameBtn}
          </button>
        </div>
      }
    >
      <form id="workspace-rename-form" onSubmit={(e) => void handleSubmit(e)} className="space-y-3">
        <div>
          <label
            htmlFor="workspace-rename-input"
            className="mb-1.5 block px-0.5 text-[12px] font-semibold text-[#48484A]"
          >
            {dict.manageModal.nameLabel}
          </label>
          <input
            id="workspace-rename-input"
            type="text"
            autoFocus
            value={nameInput}
            disabled={!canRename || isBusy}
            onChange={(e) => setNameInput(e.target.value)}
            className="w-full rounded-xl bg-white px-3.5 py-2.5 text-[#1C1C1E] ring-1 ring-black/[0.08] focus:outline-none focus:ring-2 focus:ring-[#007AFF]/35 disabled:opacity-60"
          />
        </div>
        <p className="px-0.5 text-[12.5px] leading-relaxed text-[#6E6E73]">
          {workspace.isDedicatedRootFolder
            ? dict.manageModal.renameFolderHint
            : dict.manageModal.renameSheetHint}
        </p>
      </form>
    </SheetModal>
  );
}

/* ============================================================================
 * 2. Focused Single-Purpose Move Location Modal
 * ============================================================================ */
export function WorkspaceMoveModal({
  workspace,
  onClose,
}: {
  workspace: WorkspaceDescriptor | null;
  onClose: () => void;
}) {
  const { dict } = useI18n();
  const {
    applicationsFolder,
    busyMessage,
    moveWorkspaceToApplications,
    moveWorkspaceToPickedFolder,
  } = useAppStore();
  const modalGuard = useAsyncModalGuard(Boolean(workspace), workspace?.id ?? '');
  const guardedClose = modalGuard.createGuardedClose(onClose);

  if (!workspace || workspace.mode !== 'google') return null;

  const isBusy = Boolean(busyMessage) || modalGuard.submitting;
  const displayName = getWorkspaceDisplayName(workspace);
  const currentLocation = getWorkspaceLocationText(workspace, {
    applicationsFolder,
    myDriveLabel: dict.connect.myDriveLabel,
    sharedWithMeLabel: dict.connect.sharedWithMeLabel,
  });
  const isAlreadyInApps = Boolean(
    applicationsFolder?.id && workspace.parentFolderId === applicationsFolder.id,
  );

  const handleMoveToApps = async () => {
    if (isBusy) return;
    await modalGuard.runGuardedAsync(async (isCurrent) => {
      const ok = await moveWorkspaceToApplications(workspace);
      if (ok && isCurrent()) onClose();
    });
  };

  const handleMoveToPicked = async () => {
    if (isBusy) return;
    await modalGuard.runGuardedAsync(async (isCurrent) => {
      const ok = await moveWorkspaceToPickedFolder(workspace);
      if (ok && isCurrent()) onClose();
    });
  };

  return (
    <SheetModal
      open={Boolean(workspace)}
      onClose={guardedClose}
      dismissDisabled={modalGuard.submitting}
      title={dict.manageModal.moveTitle}
      subtitle={displayName}
      variant="sheet"
      footer={
        <div className="flex justify-end">
          <button
            type="button"
            disabled={modalGuard.submitting}
            onClick={guardedClose}
            className="rounded-xl bg-[#E5E5EA] px-4 py-2 text-[14px] font-semibold text-[#1C1C1E] transition hover:bg-[#D1D1D6] disabled:opacity-50"
          >
            {dict.app.close}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="ios-card flex items-center justify-between gap-3 px-4 py-3 text-[13px]">
          <span className="shrink-0 text-[#8E8E93]">{dict.manageModal.currentLocationLabel}</span>
          <span className="truncate font-semibold text-[#1C1C1E]">{currentLocation}</span>
        </div>

        <div className="space-y-2.5">
          {isAlreadyInApps ? (
            <div className="flex items-center gap-2 rounded-xl bg-[#34C759]/12 px-3.5 py-2.5 text-[12.5px] font-medium text-[#146C2E]">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#34C759]" />
              <span>{dict.manageModal.alreadyInAppsBadge}</span>
            </div>
          ) : (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleMoveToApps()}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#007AFF] px-4 py-3 text-[14px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] active:scale-[0.99] disabled:opacity-50"
            >
              <FolderInput className="h-4 w-4 shrink-0" />
              <span>{dict.manageModal.moveToAppsBtn}</span>
            </button>
          )}

          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleMoveToPicked()}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-white px-4 py-3 text-[14px] font-semibold text-[#1C1C1E] ring-1 ring-black/[0.08] transition hover:bg-black/[0.02] active:scale-[0.99] disabled:opacity-50"
          >
            <FolderOpen className="h-4 w-4 shrink-0 text-[#007AFF]" />
            <span>{dict.manageModal.movePickBtn}</span>
          </button>
        </div>

        <p className="px-0.5 text-[12px] leading-relaxed text-[#6E6E73]">
          {dict.manageModal.movePickerHint}
        </p>
        <p className="px-0.5 text-[12px] leading-relaxed text-[#8E8E93]">
          {dict.manageModal.moveManualHint}
        </p>
      </div>
    </SheetModal>
  );
}

/* ============================================================================
 * 3. Focused Single-Purpose Delete / Remove Confirmation Modal
 * ============================================================================ */
export function WorkspaceDeleteModal({
  workspace,
  mode,
  onClose,
}: {
  workspace: WorkspaceDescriptor | null;
  mode: 'trash' | 'remove-recent';
  onClose: () => void;
}) {
  const { dict, fmt } = useI18n();
  const {
    activeWorkspace,
    unsyncedCount,
    userProfile,
    rememberedAccount,
    busyMessage,
    trashWorkspace,
    removeRecentWorkspaceById,
  } = useAppStore();
  const modalGuard = useAsyncModalGuard(Boolean(workspace), `${mode}:${workspace?.id ?? ''}`);
  const guardedClose = modalGuard.createGuardedClose(onClose);

  if (!workspace || workspace.mode !== 'google') return null;

  const isBusy = Boolean(busyMessage) || modalGuard.submitting;
  const displayName = getWorkspaceDisplayName(workspace);
  const isTrash = mode === 'trash';
  const normAccount = normalizeCacheAccountEmail(
    userProfile?.email || rememberedAccount?.email,
  );
  const cachedDirtyEntry =
    isTrash && activeWorkspace?.id !== workspace.id
      ? readCachedWorkspacesIndex().find(
          (entry) =>
            entry.workspace.id === workspace.id &&
            (!normAccount || entry.accountEmail === normAccount) &&
            (entry.hasUnsyncedChanges || (entry.unsyncedCount ?? 0) > 0),
        )
      : undefined;
  const activeUnsyncedCount = !isTrash
    ? 0
    : activeWorkspace?.id === workspace.id
      ? unsyncedCount
      : cachedDirtyEntry
        ? Math.max(1, cachedDirtyEntry.unsyncedCount ?? 1)
        : 0;

  const handleConfirm = async () => {
    if (isBusy) return;
    if (isTrash) {
      await modalGuard.runGuardedAsync(async (isCurrent) => {
        const ok = await trashWorkspace(workspace);
        if (ok && isCurrent()) onClose();
      });
    } else {
      removeRecentWorkspaceById(workspace.id);
      onClose();
    }
  };

  return (
    <SheetModal
      open={Boolean(workspace)}
      onClose={guardedClose}
      dismissDisabled={modalGuard.submitting}
      title={isTrash ? dict.manageModal.trashTitle : dict.manageModal.removeRecentTitle}
      subtitle={displayName}
      variant="sheet"
      footer={
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={isBusy}
            onClick={guardedClose}
            className="rounded-xl px-3.5 py-2 text-[14px] font-medium text-[#6E6E73] disabled:opacity-50"
          >
            {dict.app.cancel}
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleConfirm()}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-[14px] font-semibold text-white shadow-sm transition disabled:opacity-50 ${
              isTrash ? 'bg-[#FF3B30] hover:bg-[#E02E24]' : 'bg-[#007AFF] hover:bg-[#0066D6]'
            }`}
          >
            {isTrash && <Trash2 className="h-4 w-4 shrink-0" />}
            <span>
              {isTrash ? dict.manageModal.trashDbBtn : dict.manageModal.removeRecentBtn}
            </span>
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        {activeUnsyncedCount > 0 && (
          <div
            data-trash-unsynced-warning="true"
            className="flex items-start gap-2.5 rounded-2xl bg-[#FF3B30]/10 px-3.5 py-3 text-[12.5px] leading-relaxed text-[#B91C1C]"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#FF3B30]" aria-hidden="true" />
            <span>{fmt(dict.manageModal.trashUnsyncedWarn, { count: activeUnsyncedCount })}</span>
          </div>
        )}
        <div className="ios-card p-4 text-[13px] leading-relaxed text-[#3A3A3C]">
          {isTrash
            ? fmt(
                workspace.isDedicatedRootFolder
                  ? dict.manageModal.trashDbWarn
                  : dict.manageModal.trashFlatWarn,
                { name: displayName },
              )
            : fmt(dict.manageModal.removeRecentDesc, { name: displayName })}
        </div>
      </div>
    </SheetModal>
  );
}
