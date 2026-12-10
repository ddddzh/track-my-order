import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  FileSpreadsheet,
  Folder,
  Image as ImageIcon,
  Link2,
  Paperclip,
} from 'lucide-react';
import type { WorkspaceDescriptor } from '../../types/domain';
import { getDriveFolderUrl, getSpreadsheetEditUrl } from '../../lib/google/driveClient';
import {
  buildWorkspaceAppUrl,
  buildWorkspaceLinkParams,
  getWorkspaceDisplayName,
  getWorkspaceLocationText,
} from '../../lib/workspaceUrl';
import { useI18n } from '../../i18n';
import { useAppStore } from '../../store/useAppStore';
import { SheetModal } from '../ui/SheetModal';

export interface WorkspaceInfoModalProps {
  workspace: WorkspaceDescriptor | null;
  onClose: () => void;
  onOpenWorkspace?: (ws: WorkspaceDescriptor) => void;
}

async function copyTextSafely(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    if (typeof document === 'undefined') return false;
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function WorkspaceInfoModal({
  workspace,
  onClose,
  onOpenWorkspace,
}: WorkspaceInfoModalProps) {
  const { dict } = useI18n();
  const { activeWorkspace, snapshot, discoveredWorkspaces, applicationsFolder, busyMessage } =
    useAppStore();

  const [copiedAppUrl, setCopiedAppUrl] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setCopiedAppUrl(false);
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, [workspace?.id]);

  if (!workspace || workspace.mode !== 'google') return null;

  const isActive = activeWorkspace?.id === workspace.id;
  const activeMeta = isActive ? snapshot?.meta ?? null : null;
  const displayName = getWorkspaceDisplayName(workspace);
  const locationText = getWorkspaceLocationText(workspace, {
    applicationsFolder,
    myDriveLabel: dict.connect.myDriveLabel,
    sharedWithMeLabel: dict.connect.sharedWithMeLabel,
  });

  const isAutoDiscovered = discoveredWorkspaces.some((w) => w.id === workspace.id);
  const isDedicatedFolder = Boolean(workspace.isDedicatedRootFolder);
  const dedicatedFolderId = isDedicatedFolder
    ? workspace.rootFolderId || activeMeta?.root_folder_id || ''
    : '';
  const imagesFolderId = workspace.imagesFolderId || activeMeta?.images_folder_id || '';
  const attachmentsFolderId =
    workspace.attachmentsFolderId || activeMeta?.attachments_folder_id || '';

  const appUrl = buildWorkspaceAppUrl(buildWorkspaceLinkParams(workspace, activeMeta));
  const sheetUrl = getSpreadsheetEditUrl(workspace.id);
  const folderUrl = dedicatedFolderId ? getDriveFolderUrl(dedicatedFolderId) : null;
  const imagesUrl = imagesFolderId ? getDriveFolderUrl(imagesFolderId) : null;
  const attachmentsUrl = attachmentsFolderId ? getDriveFolderUrl(attachmentsFolderId) : null;

  const canRename = workspace.canRename ?? workspace.canEdit;
  const canMove = Boolean(isDedicatedFolder && (workspace.canMove ?? workspace.isOwner === true));
  const canShare = workspace.canShare ?? workspace.canEdit;
  const canTrash = workspace.canTrash ?? workspace.isOwner === true;

  const accessText =
    workspace.isOwner !== false && !workspace.isShared
      ? dict.dbInfoModal.accessOwnerRw
      : workspace.isOwner === true
        ? dict.dbInfoModal.accessOwnerRw
        : workspace.canEdit
          ? dict.dbInfoModal.accessSharedRw
          : dict.dbInfoModal.accessSharedRo;

  const capabilities = [
    { label: dict.dbInfoModal.capEditOrders, allowed: workspace.canEdit },
    { label: dict.dbInfoModal.capRename, allowed: canRename },
    { label: dict.dbInfoModal.capMove, allowed: canMove },
    { label: dict.dbInfoModal.capShare, allowed: canShare },
    { label: dict.dbInfoModal.capTrash, allowed: canTrash },
  ];

  const handleCopyAppUrl = async () => {
    const ok = await copyTextSafely(appUrl);
    if (!ok) return;
    setCopiedAppUrl(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedAppUrl(false);
      copyTimerRef.current = null;
    }, 1800);
  };

  return (
    <SheetModal
      open={Boolean(workspace)}
      onClose={onClose}
      title={dict.dbInfoModal.title}
      subtitle={displayName}
      variant="sheet"
      footer={
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-[#E5E5EA] px-4 py-2 text-[14px] font-semibold text-[#1C1C1E] transition hover:bg-[#D1D1D6]"
          >
            {dict.app.close}
          </button>
          {!isActive && onOpenWorkspace && (
            <button
              type="button"
              disabled={Boolean(busyMessage)}
              onClick={() => {
                onClose();
                onOpenWorkspace(workspace);
              }}
              className="rounded-xl bg-[#007AFF] px-4 py-2 text-[14px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6] disabled:opacity-50"
            >
              {dict.dbInfoModal.openDbBtn}
            </button>
          )}
        </div>
      }
    >
      <div className="space-y-5">
        {/* 1. Storage Structure & Location */}
        <section>
          <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
            {dict.dbInfoModal.secOverview}
          </h3>
          <div className="ios-card divide-y divide-black/[0.06] overflow-hidden text-[13px]">
            <div className="flex items-start justify-between gap-3 px-4 py-3">
              <span className="shrink-0 text-[#8E8E93]">{dict.dbInfoModal.typeLabel}</span>
              <span className="text-right font-medium text-[#1C1C1E]">
                {isDedicatedFolder ? dict.dbInfoModal.typeFolder : dict.dbInfoModal.typeSheet}
              </span>
            </div>
            <div className="flex items-start justify-between gap-3 px-4 py-3">
              <span className="shrink-0 text-[#8E8E93]">{dict.dbInfoModal.locationLabel}</span>
              <span className="text-right font-medium text-[#1C1C1E]">{locationText}</span>
            </div>
            <div className="flex items-start justify-between gap-3 px-4 py-3">
              <span className="shrink-0 text-[#8E8E93]">{dict.dbInfoModal.accessLabel}</span>
              <span className="text-right font-medium text-[#1C1C1E]">{accessText}</span>
            </div>
            <div className="flex items-start justify-between gap-3 px-4 py-3">
              <span className="shrink-0 text-[#8E8E93]">{dict.dbInfoModal.sourceLabel}</span>
              <span className="text-right text-[#48484A]">
                {isAutoDiscovered ? dict.dbInfoModal.sourceCloud : dict.dbInfoModal.sourceRecent}
              </span>
            </div>
          </div>
        </section>

        {/* 2. Exact Direct Links (Strictly Distinguishing App URL vs Drive Folder vs Google Sheet) */}
        <section>
          <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
            {dict.dbInfoModal.secLinks}
          </h3>
          <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
            {/* App Direct Link (#/open/<token>) */}
            <div className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#007AFF]/10 text-[#007AFF]">
                  <Link2 className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold text-[#1C1C1E]">
                    {dict.dbInfoModal.appLinkTitle}
                  </div>
                  <div className="truncate font-mono text-[11.5px] text-[#8E8E93]">{appUrl}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyAppUrl()}
                className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-3 py-1.5 text-[12px] font-semibold transition ${
                  copiedAppUrl
                    ? 'bg-[#34C759] text-white'
                    : 'bg-[#007AFF]/10 text-[#007AFF] hover:bg-[#007AFF]/15'
                }`}
              >
                {copiedAppUrl ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                <span>{copiedAppUrl ? dict.app.copied : dict.app.copy}</span>
              </button>
            </div>

            {/* Google Drive Dedicated Folder Link (ONLY when truly a dedicated folder DB!) */}
            {folderUrl && (
              <a
                href={folderUrl}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between gap-3 px-4 py-3 transition hover:bg-black/[0.02]"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#FF9500]/12 text-[#FF9500]">
                    <Folder className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-semibold text-[#1C1C1E]">
                      {dict.dbInfoModal.driveFolderLinkTitle}
                    </div>
                    <div className="truncate text-[11.5px] text-[#8E8E93]">
                      {dict.dbInfoModal.driveFolderLinkSub}
                    </div>
                  </div>
                </div>
                <ExternalLink className="h-4 w-4 shrink-0 text-[#C7C7CC]" />
              </a>
            )}

            {/* Google Sheets Spreadsheet Link */}
            <a
              href={sheetUrl}
              target="_blank"
              rel="noreferrer"
              className="flex items-center justify-between gap-3 px-4 py-3 transition hover:bg-black/[0.02]"
            >
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#34C759]/12 text-[#34C759]">
                  <FileSpreadsheet className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold text-[#1C1C1E]">
                    {dict.dbInfoModal.sheetLinkTitle}
                  </div>
                  <div className="truncate text-[11.5px] text-[#8E8E93]">
                    {dict.dbInfoModal.sheetLinkSub}
                  </div>
                </div>
              </div>
              <ExternalLink className="h-4 w-4 shrink-0 text-[#C7C7CC]" />
            </a>

            {/* Subfolders (images/ & attachments/) when available */}
            {imagesUrl && (
              <a
                href={imagesUrl}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between gap-3 px-4 py-3 transition hover:bg-black/[0.02]"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#5856D6]/12 text-[#5856D6]">
                    <ImageIcon className="h-4 w-4" />
                  </div>
                  <span className="truncate text-[13.5px] font-medium text-[#1C1C1E]">
                    {dict.dbInfoModal.imagesLinkTitle}
                  </span>
                </div>
                <ExternalLink className="h-4 w-4 shrink-0 text-[#C7C7CC]" />
              </a>
            )}

            {attachmentsUrl && (
              <a
                href={attachmentsUrl}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between gap-3 px-4 py-3 transition hover:bg-black/[0.02]"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#30B0C7]/12 text-[#30B0C7]">
                    <Paperclip className="h-4 w-4" />
                  </div>
                  <span className="truncate text-[13.5px] font-medium text-[#1C1C1E]">
                    {dict.dbInfoModal.attachmentsLinkTitle}
                  </span>
                </div>
                <ExternalLink className="h-4 w-4 shrink-0 text-[#C7C7CC]" />
              </a>
            )}
          </div>
        </section>

        {/* 3. Account Permissions Matrix */}
        <section>
          <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
            {dict.dbInfoModal.secCapabilities}
          </h3>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {capabilities.map((cap) => (
              <div
                key={cap.label}
                className="flex items-center justify-between rounded-xl bg-white px-3 py-2.5 text-[12.5px] ring-1 ring-black/[0.06]"
              >
                <span className="text-[#3A3A3C]">{cap.label}</span>
                <span
                  className={`font-bold ${cap.allowed ? 'text-[#34C759]' : 'text-[#C7C7CC]'}`}
                >
                  {cap.allowed ? '✓' : '—'}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* 4. Data Counts (shown when this workspace is currently open) */}
        {isActive && snapshot && (
          <section>
            <h3 className="mb-1.5 px-1 text-[12px] font-semibold uppercase tracking-wide text-[#8E8E93]">
              {dict.dbInfoModal.secStats}
            </h3>
            <div className="grid grid-cols-5 gap-1.5 text-center">
              {[
                { label: dict.dbInfoModal.statOrders, value: snapshot.orders.length },
                { label: dict.dbInfoModal.statItems, value: snapshot.items.length },
                { label: dict.dbInfoModal.statShipments, value: snapshot.shipments.length },
                { label: dict.dbInfoModal.statReturns, value: snapshot.returns.length },
                { label: dict.dbInfoModal.statAttachments, value: snapshot.attachments.length },
              ].map((stat) => (
                <div
                  key={stat.label}
                  className="rounded-xl bg-white px-2 py-2.5 ring-1 ring-black/[0.06]"
                >
                  <div className="text-[15px] font-bold tabular-nums text-[#1C1C1E]">
                    {stat.value}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#8E8E93]">{stat.label}</div>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </SheetModal>
  );
}
