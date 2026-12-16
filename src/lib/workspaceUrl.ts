import type { DatabaseMeta, WorkspaceDescriptor } from '../types/domain';
import {
  buildWorkspaceAppUrl,
  buildWorkspaceHash,
  decodeWorkspaceToken,
  encodeWorkspaceToken,
  parseWorkspaceLinkFromLocation,
  type WorkspaceLinkParams,
} from './workspaceUrlCodec';
import {
  consumePendingWorkspaceLink,
  getLastWorkspaceLink,
  LAST_WORKSPACE_KEY,
  loadPendingWorkspaceLink,
  PENDING_LINK_KEY,
  PENDING_LINK_TTL_MS,
  saveLastWorkspaceLink,
  savePendingWorkspaceLink,
} from './workspaceLinkStorage';
import {
  buildPermissionRequestMessage,
  buildShareInviteMessage,
  buildWorkspaceReadmeContent,
} from './workspaceMessages';

export {
  buildPermissionRequestMessage,
  buildShareInviteMessage,
  buildWorkspaceAppUrl,
  buildWorkspaceHash,
  buildWorkspaceReadmeContent,
  consumePendingWorkspaceLink,
  decodeWorkspaceToken,
  encodeWorkspaceToken,
  getLastWorkspaceLink,
  LAST_WORKSPACE_KEY,
  loadPendingWorkspaceLink,
  parseWorkspaceLinkFromLocation,
  PENDING_LINK_KEY,
  PENDING_LINK_TTL_MS,
  saveLastWorkspaceLink,
  savePendingWorkspaceLink,
  type WorkspaceLinkParams,
};

export interface ShareTargetPlan {
  /** Primary Drive resource ID whose ACL is managed (dedicated folder OR database Sheet) */
  primaryTargetId: string;
  targetType: 'folder' | 'sheet';
  /** App-owned subfolders (`images/`, `attachments/`) to share alongside a non-dedicated Sheet */
  companionFolderIds: string[];
  /** Google Drive / Sheets web URL for the primary share target */
  driveUrl: string;
}

/**
 * Returns the accurate display name for a workspace:
 * - Dedicated folder DBs use the dedicated folder's name (`rootFolderName || name`).
 * - Standalone Sheet DBs strictly use the spreadsheet's own name (`name`), never the parent folder's name.
 */
export function getWorkspaceDisplayName(
  ws: Pick<WorkspaceDescriptor, 'name' | 'rootFolderName' | 'isDedicatedRootFolder'>,
): string {
  if (ws.isDedicatedRootFolder) {
    return (ws.rootFolderName?.trim() || ws.name.trim()) || 'Track-My-Order';
  }
  return ws.name.trim() || 'Track-My-Order';
}

/**
 * Returns a clean, non-geeky Google Drive storage path label for a workspace.
 */
export function getWorkspaceLocationText(
  ws: Pick<
    WorkspaceDescriptor,
    | 'rootFolderId'
    | 'rootFolderName'
    | 'parentFolderId'
    | 'parentFolderName'
    | 'isDedicatedRootFolder'
    | 'isOwner'
    | 'isShared'
  >,
  options: {
    applicationsFolder?: { id: string; name: string } | null;
    myDriveLabel: string;
    sharedWithMeLabel: string;
  },
): string {
  const { applicationsFolder, myDriveLabel, sharedWithMeLabel } = options;
  const isExternalShared = ws.isShared === true && ws.isOwner === false;
  const rootLabel = isExternalShared ? sharedWithMeLabel : myDriveLabel;

  if (ws.isDedicatedRootFolder) {
    if (applicationsFolder?.id && ws.parentFolderId === applicationsFolder.id) {
      return `${myDriveLabel} / ${applicationsFolder.name}`;
    }
    if (ws.parentFolderName?.trim()) {
      return `${rootLabel} / ${ws.parentFolderName.trim()}`;
    }
    return rootLabel;
  }

  // Standalone Sheet: `rootFolderId` / `rootFolderName` is the folder directly containing the Sheet
  if (applicationsFolder?.id && ws.rootFolderId === applicationsFolder.id) {
    return `${myDriveLabel} / ${applicationsFolder.name}`;
  }
  if (ws.rootFolderName?.trim()) {
    return `${rootLabel} / ${ws.rootFolderName.trim()}`;
  }
  return rootLabel;
}

/**
 * Builds canonical `WorkspaceLinkParams` from a workspace descriptor and optional DB metadata.
 * Security (H1): ONLY emits `folderId` when the workspace owns a dedicated app root folder
 * (`isDedicatedRootFolder === true`), preventing accidental over-sharing of general parent folders.
 */
export function buildWorkspaceLinkParams(
  ws: Pick<
    WorkspaceDescriptor,
    | 'id'
    | 'name'
    | 'rootFolderId'
    | 'rootFolderName'
    | 'imagesFolderId'
    | 'attachmentsFolderId'
    | 'isDedicatedRootFolder'
  >,
  meta?: Pick<DatabaseMeta, 'root_folder_id' | 'images_folder_id' | 'attachments_folder_id'> | null,
): WorkspaceLinkParams {
  const dedicatedFolderId =
    ws.isDedicatedRootFolder === true ? ws.rootFolderId || meta?.root_folder_id || '' : '';
  const imagesFolderId = ws.imagesFolderId || meta?.images_folder_id || '';
  const attachmentsFolderId = ws.attachmentsFolderId || meta?.attachments_folder_id || '';
  const name = getWorkspaceDisplayName(ws);

  return {
    sheetId: ws.id,
    folderId: dedicatedFolderId || undefined,
    imagesFolderId: imagesFolderId || undefined,
    attachmentsFolderId: attachmentsFolderId || undefined,
    name: name || undefined,
  };
}

export function getDriveFolderUrl(folderId: string): string {
  return `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`;
}

export function getSpreadsheetEditUrl(spreadsheetId: string): string {
  return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/edit`;
}

/**
 * Determines the safe Drive ACL target(s) for sharing a workspace:
 * - Dedicated root folder DBs share the dedicated folder (inheriting to Sheet, images/, attachments/, README.txt).
 * - Non-dedicated / flat DBs share ONLY the database Sheet (plus app-owned images/ and attachments/ subfolders
 *   if present), never exposing unrelated files in the parent directory.
 */
export function getShareTargetPlan(
  ws: Pick<
    WorkspaceDescriptor,
    | 'id'
    | 'rootFolderId'
    | 'imagesFolderId'
    | 'attachmentsFolderId'
    | 'isDedicatedRootFolder'
  >,
  meta?: Pick<DatabaseMeta, 'root_folder_id' | 'images_folder_id' | 'attachments_folder_id'> | null,
): ShareTargetPlan {
  const dedicatedFolderId =
    ws.isDedicatedRootFolder === true ? ws.rootFolderId || meta?.root_folder_id || '' : '';
  if (dedicatedFolderId) {
    return {
      primaryTargetId: dedicatedFolderId,
      targetType: 'folder',
      companionFolderIds: [],
      driveUrl: getDriveFolderUrl(dedicatedFolderId),
    };
  }

  const companionFolderIds = Array.from(
    new Set(
      [
        ws.imagesFolderId || meta?.images_folder_id || '',
        ws.attachmentsFolderId || meta?.attachments_folder_id || '',
      ].filter(Boolean),
    ),
  );
  return {
    primaryTargetId: ws.id,
    targetType: 'sheet',
    companionFolderIds,
    driveUrl: getSpreadsheetEditUrl(ws.id),
  };
}

/**
 * Returns the primary Google Drive resource URL to share or request access on:
 * prefers the dedicated database folder when `folderId` is present, falling back to the Sheet.
 */
export function getPrimaryResourceInfo(params: WorkspaceLinkParams): {
  url: string;
  resourceType: 'folder' | 'sheet';
  resourceId: string;
} {
  const folderId = params.folderId?.trim();
  if (folderId) {
    return {
      url: getDriveFolderUrl(folderId),
      resourceType: 'folder',
      resourceId: folderId,
    };
  }
  const sheetId = params.sheetId.trim();
  return {
    url: getSpreadsheetEditUrl(sheetId),
    resourceType: 'sheet',
    resourceId: sheetId,
  };
}

/**
 * Returns both the dedicated folder URL (if present) and the Sheet URL so AccessBlockedView
 * can present complete resource links when requesting access.
 */
export function getWorkspaceResourceLinks(params: WorkspaceLinkParams): {
  folderUrl: string | null;
  sheetUrl: string;
} {
  const folderId = params.folderId?.trim();
  const sheetId = params.sheetId.trim();
  return {
    folderUrl: folderId ? getDriveFolderUrl(folderId) : null,
    sheetUrl: getSpreadsheetEditUrl(sheetId),
  };
}
