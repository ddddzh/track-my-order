import { useEffect, useRef, useState } from 'react';
import {
  Database,
  FileSpreadsheet,
  Folder,
  FolderInput,
  Info,
  Lock,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import type { WorkspaceDescriptor } from '../../../types/domain';
import { getWorkspaceDisplayName, getWorkspaceLocationText } from '../../../lib/workspaceUrl';
import { useI18n } from '../../../i18n';

interface WorkspaceRowActionsMenuProps {
  ws: WorkspaceDescriptor;
  menuOpen: boolean;
  isAutoDiscovered: boolean;
  canRename: boolean;
  canMove: boolean;
  canTrash: boolean;
  onToggleMenu: () => void;
  onCloseMenu: () => void;
  onInspectInfo: (ws: WorkspaceDescriptor) => void;
  onShare: (ws: WorkspaceDescriptor) => void;
  onRename: (ws: WorkspaceDescriptor) => void;
  onMove: (ws: WorkspaceDescriptor) => void;
  onRequestDelete: (ws: WorkspaceDescriptor, mode: 'trash' | 'remove-recent') => void;
}

function WorkspaceRowActionsMenu({
  ws,
  menuOpen,
  isAutoDiscovered,
  canRename,
  canMove,
  canTrash,
  onToggleMenu,
  onCloseMenu,
  onInspectInfo,
  onShare,
  onRename,
  onMove,
  onRequestDelete,
}: WorkspaceRowActionsMenuProps) {
  const { dict } = useI18n();

  return (
    <div className="relative shrink-0">
      <button
        type="button"
        aria-label={dict.app.moreActions}
        aria-expanded={menuOpen}
        onClick={(e) => {
          e.stopPropagation();
          onToggleMenu();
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
              onCloseMenu();
              onInspectInfo(ws);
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
              onCloseMenu();
              onShare(ws);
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
                onCloseMenu();
                onRename(ws);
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
                onCloseMenu();
                onMove(ws);
              }}
              className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-[13.5px] text-[#1C1C1E] hover:bg-black/[0.04]"
            >
              <FolderInput className="h-4 w-4 text-[#6E6E73]" />
              <span>{dict.connect.menuMove}</span>
            </button>
          )}

          {(!isAutoDiscovered || canTrash) && <div className="my-1 border-t border-black/[0.07]" />}

          {!isAutoDiscovered && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onCloseMenu();
                onRequestDelete(ws, 'remove-recent');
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
                onCloseMenu();
                onRequestDelete(ws, 'trash');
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
  );
}

interface WorkspaceSelectorRowProps {
  ws: WorkspaceDescriptor;
  isFirst: boolean;
  isLast: boolean;
  isAutoDiscovered: boolean;
  applicationsFolder: { id: string; name: string } | null;
  menuOpen: boolean;
  busy: boolean;
  onOpenWorkspace: (ws: WorkspaceDescriptor) => void;
  onToggleMenu: () => void;
  onCloseMenu: () => void;
  onInspectInfo: (ws: WorkspaceDescriptor) => void;
  onShare: (ws: WorkspaceDescriptor) => void;
  onRename: (ws: WorkspaceDescriptor) => void;
  onMove: (ws: WorkspaceDescriptor) => void;
  onRequestDelete: (ws: WorkspaceDescriptor, mode: 'trash' | 'remove-recent') => void;
}

function WorkspaceSelectorRow({
  ws,
  isFirst,
  isLast,
  isAutoDiscovered,
  applicationsFolder,
  menuOpen,
  busy,
  onOpenWorkspace,
  onToggleMenu,
  onCloseMenu,
  onInspectInfo,
  onShare,
  onRename,
  onMove,
  onRequestDelete,
}: WorkspaceSelectorRowProps) {
  const { dict } = useI18n();
  const displayName = getWorkspaceDisplayName(ws);
  const locationText = getWorkspaceLocationText(ws, {
    applicationsFolder,
    myDriveLabel: dict.connect.myDriveLabel,
    sharedWithMeLabel: dict.connect.sharedWithMeLabel,
  });
  const isFolderDb = Boolean(ws.isDedicatedRootFolder);
  const canRename = ws.canRename ?? ws.canEdit;
  const canMove = Boolean(isFolderDb && (ws.canMove ?? ws.isOwner === true));
  const canTrash = ws.canTrash ?? ws.isOwner === true;

  return (
    <div
      className={`relative flex items-center justify-between gap-2 px-3.5 py-3 transition hover:bg-black/[0.02] ${
        isFirst ? 'rounded-t-[16px]' : ''
      } ${isLast ? 'rounded-b-[16px]' : ''}`}
    >
      <button
        type="button"
        disabled={busy}
        onClick={() => onOpenWorkspace(ws)}
        className="flex min-w-0 flex-1 items-center gap-3 text-left disabled:opacity-50"
      >
        <div
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
            isFolderDb ? 'bg-[#007AFF]/10 text-[#007AFF]' : 'bg-[#34C759]/12 text-[#1E8739]'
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
            <span className="truncate text-[15px] font-semibold text-[#1C1C1E]">{displayName}</span>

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

      <WorkspaceRowActionsMenu
        ws={ws}
        menuOpen={menuOpen}
        isAutoDiscovered={isAutoDiscovered}
        canRename={canRename}
        canMove={canMove}
        canTrash={canTrash}
        onToggleMenu={onToggleMenu}
        onCloseMenu={onCloseMenu}
        onInspectInfo={onInspectInfo}
        onShare={onShare}
        onRename={onRename}
        onMove={onMove}
        onRequestDelete={onRequestDelete}
      />
    </div>
  );
}

interface ConnectExistingDbsViewProps {
  mergedWorkspaces: readonly WorkspaceDescriptor[];
  discoveredIds: ReadonlySet<string>;
  applicationsFolder: { id: string; name: string } | null;
  busy: boolean;
  onRefresh: () => void;
  onOpenWorkspace: (ws: WorkspaceDescriptor) => void;
  onStartNewDbFlow: () => void;
  onOpenViaPicker: () => void;
  onInspectInfo: (ws: WorkspaceDescriptor) => void;
  onShare: (ws: WorkspaceDescriptor) => void;
  onRename: (ws: WorkspaceDescriptor) => void;
  onMove: (ws: WorkspaceDescriptor) => void;
  onRequestDelete: (ws: WorkspaceDescriptor, mode: 'trash' | 'remove-recent') => void;
}

export function ConnectExistingDbsView({
  mergedWorkspaces,
  discoveredIds,
  applicationsFolder,
  busy,
  onRefresh,
  onOpenWorkspace,
  onStartNewDbFlow,
  onOpenViaPicker,
  onInspectInfo,
  onShare,
  onRename,
  onMove,
  onRequestDelete,
}: ConnectExistingDbsViewProps) {
  const { dict } = useI18n();
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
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

  return (
    <div className="space-y-4">
      <section>
        <div className="mb-2 flex items-center justify-between px-1">
          <h2 className="text-[13px] font-semibold text-[#6E6E73]">
            {dict.connect.myDatabasesTitle}
          </h2>
          <button
            type="button"
            disabled={busy}
            onClick={onRefresh}
            className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#007AFF] disabled:opacity-50"
          >
            <RefreshCw className="h-3 w-3" />
            <span>{dict.connect.refresh}</span>
          </button>
        </div>

        <div ref={menuContainerRef} className="ios-card divide-y divide-black/[0.06]">
          {mergedWorkspaces.map((ws, idx) => (
            <WorkspaceSelectorRow
              key={ws.id}
              ws={ws}
              isFirst={idx === 0}
              isLast={idx === mergedWorkspaces.length - 1}
              isAutoDiscovered={discoveredIds.has(ws.id)}
              applicationsFolder={applicationsFolder}
              menuOpen={openMenuId === ws.id}
              busy={busy}
              onOpenWorkspace={(target) => {
                setOpenMenuId(null);
                onOpenWorkspace(target);
              }}
              onToggleMenu={() => setOpenMenuId(openMenuId === ws.id ? null : ws.id)}
              onCloseMenu={() => setOpenMenuId(null)}
              onInspectInfo={onInspectInfo}
              onShare={onShare}
              onRename={onRename}
              onMove={onMove}
              onRequestDelete={onRequestDelete}
            />
          ))}
        </div>
      </section>

      <div className="space-y-2.5 pt-1">
        <button
          type="button"
          disabled={busy}
          onClick={onStartNewDbFlow}
          className="flex w-full items-center justify-center gap-2 rounded-[14px] bg-[#007AFF] px-4 py-3.5 text-[15px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] active:scale-[0.99] disabled:opacity-50"
        >
          <Plus className="h-4.5 w-4.5 stroke-[2.4]" />
          <span>{dict.connect.newDbBtn}</span>
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={onOpenViaPicker}
          className="ios-card flex w-full items-center justify-center gap-2 px-4 py-3 text-[13.5px] font-medium text-[#3A3A3C] transition hover:bg-black/[0.02] disabled:opacity-50"
        >
          <FileSpreadsheet className="h-4 w-4 text-[#34C759]" />
          <span>{dict.connect.openSharedSheet}</span>
        </button>
      </div>
    </div>
  );
}
