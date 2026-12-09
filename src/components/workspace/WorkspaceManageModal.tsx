import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ExternalLink,
  FolderInput,
  FolderOpen,
  Info,
  Lock,
  Pencil,
  Trash2,
} from 'lucide-react';
import type { WorkspaceDescriptor } from '../../types/domain';
import { getDriveFolderUrl, getSpreadsheetEditUrl } from '../../lib/google/driveClient';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { SheetModal } from '../ui/SheetModal';

export interface WorkspaceManageModalProps {
  workspace: WorkspaceDescriptor | null;
  onClose: () => void;
}

export function WorkspaceManageModal({ workspace, onClose }: WorkspaceManageModalProps) {
  const { dict } = useI18n();
  const {
    applicationsFolder,
    discoveredWorkspaces,
    busyMessage,
    renameWorkspace,
    moveWorkspaceToApplications,
    moveWorkspaceToPickedFolder,
    trashWorkspace,
    removeRecentWorkspaceById,
  } = useAppStore();

  const isOpen = Boolean(workspace && workspace.mode === 'google');
  const initialName = workspace ? workspace.rootFolderName || workspace.name : '';

  const [nameInput, setNameInput] = useState(initialName);
  const [confirmTrash, setConfirmTrash] = useState(false);

  useEffect(() => {
    if (!workspace) return;
    setNameInput(workspace.rootFolderName || workspace.name);
    setConfirmTrash(false);
  }, [workspace?.id, workspace?.rootFolderName, workspace?.name]);

  if (!isOpen || !workspace) return null;

  const isBusy = Boolean(busyMessage);
  const trimmedName = nameInput.trim();
  const canRename = workspace.canRename ?? workspace.canEdit;
  const canMove = Boolean(
    workspace.isDedicatedRootFolder && (workspace.canMove ?? workspace.isOwner === true),
  );
  const canTrash = workspace.canTrash ?? workspace.isOwner === true;
  const isAutoDiscovered = discoveredWorkspaces.some((w) => w.id === workspace.id);
  const isAlreadyInApps = Boolean(
    applicationsFolder?.id && workspace.parentFolderId === applicationsFolder.id,
  );
  const driveUrl =
    workspace.isDedicatedRootFolder && workspace.rootFolderId
      ? getDriveFolderUrl(workspace.rootFolderId)
      : getSpreadsheetEditUrl(workspace.id);

  const handleRenameSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canRename || isBusy || !trimmedName || trimmedName === initialName) return;
    const ok = await renameWorkspace(workspace, trimmedName);
    if (ok) {
      onClose();
    }
  };

  const handleMoveToApps = async () => {
    if (isBusy) return;
    const ok = await moveWorkspaceToApplications(workspace);
    if (ok) {
      onClose();
    }
  };

  const handleMoveToPicked = async () => {
    if (isBusy) return;
    const ok = await moveWorkspaceToPickedFolder(workspace);
    if (ok) {
      onClose();
    }
  };

  const handleConfirmTrash = async () => {
    if (isBusy) return;
    const ok = await trashWorkspace(workspace);
    if (ok) {
      onClose();
    }
  };

  const handleRemoveRecent = () => {
    removeRecentWorkspaceById(workspace.id);
    onClose();
  };

  return (
    <SheetModal
      open={isOpen}
      onClose={onClose}
      title={dict.manageModal.title}
      subtitle={initialName}
      variant="sheet"
      footer={
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-[#E5E5EA] px-4 py-2 text-[14px] font-semibold text-[#1C1C1E] transition hover:bg-[#D1D1D6] active:scale-[0.98]"
          >
            {dict.app.close}
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        {/* Section 1: Rename Folder & Database */}
        <section>
          <h3 className="mb-1.5 flex items-center gap-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
            <Pencil className="h-3.5 w-3.5 text-[#007AFF]" />
            <span>{dict.manageModal.secRename}</span>
          </h3>

          <form onSubmit={(e) => void handleRenameSubmit(e)} className="ios-card space-y-3 p-4">
            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label
                  htmlFor="manage-workspace-name"
                  className="text-[12px] font-semibold text-[#48484A]"
                >
                  {dict.manageModal.nameLabel}
                </label>
                {!canRename && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-black/[0.06] px-2 py-0.5 text-[10.5px] font-semibold text-[#6E6E73]">
                    <Lock className="h-3 w-3" />
                    <span>{dict.app.readOnly}</span>
                  </span>
                )}
              </div>

              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  id="manage-workspace-name"
                  type="text"
                  value={nameInput}
                  disabled={!canRename || isBusy}
                  onChange={(e) => setNameInput(e.target.value)}
                  className="min-w-0 flex-1 rounded-xl bg-[#F2F2F7] px-3.5 py-2.5 text-[#1C1C1E] placeholder:text-[#AEAEB2] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#007AFF]/30 disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={!canRename || isBusy || !trimmedName || trimmedName === initialName}
                  className="shrink-0 rounded-xl bg-[#007AFF] px-4 py-2.5 text-[13.5px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] active:scale-[0.98] disabled:opacity-45"
                >
                  {dict.manageModal.renameBtn}
                </button>
              </div>
            </div>

            <p className="text-[12px] leading-relaxed text-[#8E8E93]">
              {dict.manageModal.renameHint}
            </p>
          </form>
        </section>

        {/* Section 2: Move Folder */}
        <section>
          <h3 className="mb-1.5 flex items-center gap-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
            <FolderInput className="h-3.5 w-3.5 text-[#FF9500]" />
            <span>{dict.manageModal.secMove}</span>
          </h3>

          <div className="ios-card space-y-3 p-4">
            {canMove ? (
              <div className="space-y-2">
                {!isAlreadyInApps && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleMoveToApps()}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#007AFF] px-4 py-3 text-[13.5px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] active:scale-[0.99] disabled:opacity-50"
                  >
                    <FolderInput className="h-4 w-4 shrink-0" />
                    <span>{dict.manageModal.moveToAppsBtn}</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleMoveToPicked()}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#F2F2F7] px-4 py-2.5 text-[13.5px] font-semibold text-[#1C1C1E] transition hover:bg-[#E5E5EA] active:scale-[0.99] disabled:opacity-50"
                >
                  <FolderOpen className="h-4 w-4 shrink-0 text-[#007AFF]" />
                  <span>{dict.manageModal.movePickBtn}</span>
                </button>
              </div>
            ) : (
              <div className="flex items-start gap-2 rounded-xl bg-[#FF9500]/10 p-3 text-[12.5px] leading-relaxed text-[#9A5B00]">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#FF9500]" />
                <span>{dict.manageModal.moveFlatNotice}</span>
              </div>
            )}

            <div className="space-y-2 border-t border-black/[0.06] pt-3">
              <a
                href={driveUrl}
                target="_blank"
                rel="noreferrer"
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#F2F2F7] px-3.5 py-2.5 text-[13px] font-semibold text-[#007AFF] transition hover:bg-[#E5E5EA] active:scale-[0.99]"
              >
                <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                <span>{dict.app.openInDrive}</span>
              </a>
              <p className="text-[12px] leading-relaxed text-[#8E8E93]">
                {dict.manageModal.moveManualHint}
              </p>
            </div>
          </div>
        </section>

        {/* Section 3: Delete / Remove */}
        {(canTrash || !isAutoDiscovered) && (
          <section>
            <h3 className="mb-1.5 flex items-center gap-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
              <AlertTriangle className="h-3.5 w-3.5 text-[#FF3B30]" />
              <span>{dict.manageModal.secDanger}</span>
            </h3>

            <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
              {canTrash && (
                <div className="space-y-3 p-4">
                  <p className="text-[12.5px] leading-relaxed text-[#6E6E73]">
                    {workspace.isDedicatedRootFolder
                      ? dict.manageModal.trashDbWarn
                      : dict.manageModal.trashFlatWarn}
                  </p>

                  {!confirmTrash ? (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setConfirmTrash(true)}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#FF3B30]/10 px-4 py-2.5 text-[13.5px] font-semibold text-[#FF3B30] transition hover:bg-[#FF3B30]/15 active:scale-[0.99] disabled:opacity-50"
                    >
                      <Trash2 className="h-4 w-4 shrink-0" />
                      <span>{dict.manageModal.trashDbBtn}</span>
                    </button>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setConfirmTrash(false)}
                        className="rounded-xl bg-[#F2F2F7] px-3.5 py-2.5 text-[13.5px] font-semibold text-[#48484A] transition hover:bg-[#E5E5EA] disabled:opacity-50"
                      >
                        {dict.app.cancel}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleConfirmTrash()}
                        className="flex items-center justify-center gap-1.5 rounded-xl bg-[#FF3B30] px-3.5 py-2.5 text-[13.5px] font-semibold text-white shadow-sm transition hover:bg-[#E02E24] active:scale-[0.98] disabled:opacity-50"
                      >
                        <Trash2 className="h-4 w-4 shrink-0" />
                        <span>{dict.app.confirmDelete}</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {!isAutoDiscovered && (
                <div className="space-y-2 p-4">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleRemoveRecent}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#F2F2F7] px-4 py-2.5 text-[13.5px] font-semibold text-[#48484A] transition hover:bg-[#E5E5EA] active:scale-[0.99] disabled:opacity-50"
                  >
                    <span>{dict.manageModal.removeRecentBtn}</span>
                  </button>
                  <p className="text-[12px] leading-relaxed text-[#8E8E93]">
                    {dict.manageModal.removeRecentDesc}
                  </p>
                </div>
              )}
            </div>
          </section>
        )}
      </div>
    </SheetModal>
  );
}
