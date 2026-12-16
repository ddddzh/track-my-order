import {
  createDrivePermission,
  deleteDrivePermission,
  DriveApiError,
  listDrivePermissions,
  updateDrivePermissionRole,
  type DrivePermission,
} from '../lib/google/driveClient';
import { syncCompanionFolderPermissions } from '../lib/google/shareSync';
import type { ShareTargetPlan } from '../lib/workspaceUrl';

export type { DrivePermission };

/**
 * Lists Drive permissions for a workspace share target (dedicated folder or database Sheet).
 */
export async function listWorkspacePermissions(
  shareTargetId: string,
): Promise<DrivePermission[]> {
  return listDrivePermissions(shareTargetId);
}

/**
 * Detects whether a Drive permission mutation error was caused by inherited folder ACLs.
 */
export function isInheritedWorkspacePermissionError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err);
  return (
    (err instanceof DriveApiError && err.status === 403) ||
    /inherited|cannotModifyInherited/i.test(raw)
  );
}

/**
 * Grants Drive access to one or more recipient emails on the primary workspace target and
 * synchronizes app-owned companion folders (`images/`, `attachments/`) for flat databases.
 */
export async function grantWorkspaceAccessBatch(options: {
  sharePlan: ShareTargetPlan;
  emails: string[];
  role: 'reader' | 'writer';
  sendNotificationEmail: boolean;
  emailMessage: string;
  expectedParentFolderId?: string;
}): Promise<{
  succeeded: string[];
  failedEmails: string[];
  errorMessages: string[];
  companionFailedEmails: string[];
}> {
  const {
    sharePlan,
    emails,
    role,
    sendNotificationEmail,
    emailMessage,
    expectedParentFolderId,
  } = options;
  const succeeded: string[] = [];
  const failedEmails: string[] = [];
  const errorMessages: string[] = [];
  const companionFailedEmails: string[] = [];

  for (const email of emails) {
    try {
      await createDrivePermission(sharePlan.primaryTargetId, {
        emailAddress: email,
        role,
        sendNotificationEmail,
        emailMessage,
      });
      if (sharePlan.targetType === 'sheet' && sharePlan.companionFolderIds.length > 0) {
        const syncRes = await syncCompanionFolderPermissions({
          action: 'grant',
          companionFolderIds: sharePlan.companionFolderIds,
          emailAddress: email,
          role,
          expectedParentFolderId,
        });
        if (syncRes.failedFolders.length > 0) {
          companionFailedEmails.push(email);
        }
      }
      succeeded.push(email);
    } catch (err) {
      failedEmails.push(email);
      const msg = err instanceof Error ? err.message : String(err);
      errorMessages.push(`${email}: ${msg}`);
    }
  }

  return {
    succeeded,
    failedEmails,
    errorMessages,
    companionFailedEmails,
  };
}

/**
 * Updates an existing collaborator's role on the primary workspace target and synchronizes
 * verified companion folders (`images/`, `attachments/`) on flat databases.
 */
export async function updateWorkspaceMemberRole(options: {
  sharePlan: ShareTargetPlan;
  permissionId: string;
  emailAddress?: string;
  nextRole: 'reader' | 'writer';
  expectedParentFolderId?: string;
}): Promise<{
  updatedPermission: DrivePermission;
  companionSyncFailed: boolean;
}> {
  const { sharePlan, permissionId, emailAddress, nextRole, expectedParentFolderId } = options;
  const updatedPermission = await updateDrivePermissionRole(
    sharePlan.primaryTargetId,
    permissionId,
    nextRole,
  );

  let companionSyncFailed = false;
  if (
    sharePlan.targetType === 'sheet' &&
    sharePlan.companionFolderIds.length > 0 &&
    emailAddress
  ) {
    const syncRes = await syncCompanionFolderPermissions({
      action: 'update',
      companionFolderIds: sharePlan.companionFolderIds,
      emailAddress,
      role: nextRole,
      expectedParentFolderId,
    });
    companionSyncFailed = syncRes.failedFolders.length > 0;
  }

  return { updatedPermission, companionSyncFailed };
}

/**
 * Revokes an existing collaborator's permission on the primary workspace target and revokes
 * matching permissions on verified companion folders (`images/`, `attachments/`) on flat databases.
 */
export async function revokeWorkspaceMemberAccess(options: {
  sharePlan: ShareTargetPlan;
  permissionId: string;
  emailAddress?: string;
  expectedParentFolderId?: string;
}): Promise<{ companionSyncFailed: boolean }> {
  const { sharePlan, permissionId, emailAddress, expectedParentFolderId } = options;
  await deleteDrivePermission(sharePlan.primaryTargetId, permissionId);

  let companionSyncFailed = false;
  if (
    sharePlan.targetType === 'sheet' &&
    sharePlan.companionFolderIds.length > 0 &&
    emailAddress
  ) {
    const syncRes = await syncCompanionFolderPermissions({
      action: 'remove',
      companionFolderIds: sharePlan.companionFolderIds,
      emailAddress,
      expectedParentFolderId,
    });
    companionSyncFailed = syncRes.failedFolders.length > 0;
  }

  return { companionSyncFailed };
}
