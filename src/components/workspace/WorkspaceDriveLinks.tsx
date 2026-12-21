import type { ReactNode } from 'react';
import { ExternalLink, FileSpreadsheet, FolderOpen, Image as ImageIcon, Paperclip } from 'lucide-react';
import type { DatabaseMeta, WorkspaceDescriptor } from '../../types/domain';
import { getDriveFolderUrl, getSpreadsheetEditUrl } from '../../lib/workspaceUrl';

interface WorkspaceDriveUrls {
  sheetUrl: string;
  folderUrl: string | null;
  imagesUrl: string | null;
  attachmentsUrl: string | null;
}

export function resolveWorkspaceDriveUrls(
  workspace: WorkspaceDescriptor,
  meta: DatabaseMeta | null | undefined,
  isDedicatedFolder: boolean,
): WorkspaceDriveUrls {
  const dedicatedFolderId = isDedicatedFolder
    ? workspace.rootFolderId || meta?.root_folder_id || ''
    : '';
  const imagesFolderId = workspace.imagesFolderId || meta?.images_folder_id || '';
  const attachmentsFolderId = workspace.attachmentsFolderId || meta?.attachments_folder_id || '';

  return {
    sheetUrl: getSpreadsheetEditUrl(workspace.id),
    folderUrl: dedicatedFolderId ? getDriveFolderUrl(dedicatedFolderId) : null,
    imagesUrl: imagesFolderId ? getDriveFolderUrl(imagesFolderId) : null,
    attachmentsUrl: attachmentsFolderId ? getDriveFolderUrl(attachmentsFolderId) : null,
  };
}

export function WorkspaceDriveSimpleList({
  urls,
  labels,
}: {
  urls: WorkspaceDriveUrls;
  labels: {
    sheet: string;
    root: string;
    attachments: string;
    images: string;
  };
}) {
  const rows: Array<{ key: string; url: string | null; icon: ReactNode; label: string }> = [
    {
      key: 'sheet',
      url: urls.sheetUrl,
      icon: <FileSpreadsheet className="h-4 w-4 text-[#34C759]" aria-hidden="true" />,
      label: labels.sheet,
    },
    {
      key: 'root',
      url: urls.folderUrl,
      icon: <FolderOpen className="h-4 w-4 text-[#FF9500]" aria-hidden="true" />,
      label: labels.root,
    },
    {
      key: 'attachments',
      url: urls.attachmentsUrl,
      icon: <Paperclip className="h-4 w-4 text-[#007AFF]" aria-hidden="true" />,
      label: labels.attachments,
    },
    {
      key: 'images',
      url: urls.imagesUrl,
      icon: <ImageIcon className="h-4 w-4 text-[#30B0C7]" aria-hidden="true" />,
      label: labels.images,
    },
  ];

  return (
    <div className="ios-card divide-y divide-black/[0.06] overflow-hidden">
      {rows
        .filter((row): row is typeof row & { url: string } => Boolean(row.url))
        .map((row) => (
          <a
            key={row.key}
            href={row.url}
            target="_blank"
            rel="noreferrer"
            className="flex items-center justify-between px-4 py-3.5 text-[14px] text-[#1C1C1E] hover:bg-black/[0.02]"
          >
            <span className="flex items-center gap-2.5">
              {row.icon}
              <span>{row.label}</span>
            </span>
            <ExternalLink className="h-4 w-4 text-[#C7C7CC]" aria-hidden="true" />
          </a>
        ))}
    </div>
  );
}

export function WorkspaceDriveActionPills({
  urls,
  labels,
}: {
  urls: WorkspaceDriveUrls;
  labels: {
    sheet: string;
    root: string;
    images: string;
    attachments: string;
  };
}) {
  const folderLinks: Array<{ key: string; url: string | null; color: string; label: string }> = [
    { key: 'root', url: urls.folderUrl, color: 'text-amber-600', label: labels.root },
    { key: 'images', url: urls.imagesUrl, color: 'text-teal-600', label: labels.images },
    { key: 'attachments', url: urls.attachmentsUrl, color: 'text-sky-600', label: labels.attachments },
  ];

  return (
    <>
      <a
        href={urls.sheetUrl}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
      >
        {labels.sheet}
        <ExternalLink className="h-3.5 w-3.5" />
      </a>
      {folderLinks
        .filter((item): item is typeof item & { url: string } => Boolean(item.url))
        .map((item) => (
          <a
            key={item.key}
            href={item.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <FolderOpen className={`h-3.5 w-3.5 ${item.color}`} />
            {item.label}
          </a>
        ))}
    </>
  );
}
