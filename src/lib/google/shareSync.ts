import {
  APP_ROLE_ATTACHMENTS_ROOT,
  APP_ROLE_IMAGES_ROOT,
  APP_ROLE_KEY,
  DRIVE_FOLDER_MIME_TYPE,
} from './config';
import {
  createDrivePermission,
  deleteDrivePermission,
  getDriveFileMetadata,
  listDrivePermissions,
  updateDrivePermissionRole,
  type DriveFileMeta,
  type DrivePermission,
} from './driveClient';

const ALLOWED_COMPANION_ROLES = new Set<string>([
  APP_ROLE_IMAGES_ROOT,
  APP_ROLE_ATTACHMENTS_ROOT,
]);
const PROTECTED_ROLES = new Set<DrivePermission['role']>([
  'owner',
  'organizer',
  'fileOrganizer',
]);

export interface CompanionSyncDriveOps {
  getMetadata: (fileId: string) => Promise<DriveFileMeta>;
  listPermissions: (fileId: string) => Promise<DrivePermission[]>;
  createPermission: (
    fileId: string,
    options: {
      emailAddress: string;
      role: 'reader' | 'writer';
      sendNotificationEmail: boolean;
    },
  ) => Promise<DrivePermission>;
  updatePermissionRole: (
    fileId: string,
    permissionId: string,
    role: 'reader' | 'writer',
  ) => Promise<DrivePermission>;
  deletePermission: (fileId: string, permissionId: string) => Promise<void>;
}

const defaultDriveOps: CompanionSyncDriveOps = {
  getMetadata: getDriveFileMetadata,
  listPermissions: listDrivePermissions,
  createPermission: createDrivePermission,
  updatePermissionRole: updateDrivePermissionRole,
  deletePermission: deleteDrivePermission,
};

interface CompanionSyncFailure {
  folderId: string;
  reason: string;
}

interface CompanionSyncResult {
  syncedFolderIds: string[];
  failedFolders: CompanionSyncFailure[];
}

/**
 * S1 security check: verifies that a companion folder ID referenced in `_Meta` actually belongs
 * to Track My Order (`images_root` or `attachments_root`), is a non-trashed folder, and resides
 * under `expectedParentFolderId` (when known) so a tampered `_Meta` tab cannot trick the owner
 * into sharing an unrelated Google Drive folder.
 */
export async function verifyCompanionFolder(
  folderId: string,
  expectedParentFolderId?: string,
  getMetadata: CompanionSyncDriveOps['getMetadata'] = defaultDriveOps.getMetadata,
): Promise<{ ok: true; meta: DriveFileMeta } | { ok: false; reason: string }> {
  try {
    const meta = await getMetadata(folderId);
    if (meta.mimeType !== DRIVE_FOLDER_MIME_TYPE || meta.trashed) {
      return { ok: false, reason: 'Target is not an active folder' };
    }
    const role = meta.appProperties?.[APP_ROLE_KEY];
    if (!role || !ALLOWED_COMPANION_ROLES.has(role)) {
      return { ok: false, reason: 'Folder metadata role is not verified as images/attachments' };
    }
    if (
      expectedParentFolderId &&
      (!Array.isArray(meta.parents) || !meta.parents.includes(expectedParentFolderId))
    ) {
      return { ok: false, reason: 'Folder does not belong to this database root directory' };
    }
    return { ok: true, meta };
  } catch (err) {
    return {
      ok: false,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
}

async function applyCompanionFolderPermissionAction(params: {
  folderId: string;
  normalizedEmail: string;
  rawEmail: string;
  action: 'grant' | 'update' | 'remove';
  role?: 'reader' | 'writer';
  ops: CompanionSyncDriveOps;
}): Promise<void> {
  const { folderId, normalizedEmail, rawEmail, action, role, ops } = params;
  if (action === 'grant') {
    await ops.createPermission(folderId, {
      emailAddress: rawEmail,
      role: role ?? 'reader',
      sendNotificationEmail: false,
    });
    return;
  }

  const perms = await ops.listPermissions(folderId);
  const matching = perms.filter(
    (p) =>
      p.emailAddress?.trim().toLowerCase() === normalizedEmail &&
      !PROTECTED_ROLES.has(p.role) &&
      !p.permissionDetails?.some((d) => d.inherited === true),
  );

  if (action === 'update') {
    const nextRole = role ?? 'reader';
    for (const perm of matching) {
      if (perm.role !== nextRole) {
        await ops.updatePermissionRole(folderId, perm.id, nextRole);
      }
    }
    return;
  }

  for (const perm of matching) {
    await ops.deletePermission(folderId, perm.id);
  }
}

/**
 * R1 + S1 + S2: Synchronizes permissions on verified app-owned companion folders (`images/`, `attachments/`)
 * for flat/non-dedicated databases across grant, role update, and member removal.
 * Never swallows failures — callers must surface any `failedFolders` clearly to the user.
 */
export async function syncCompanionFolderPermissions(
  options: {
    action: 'grant' | 'update' | 'remove';
    companionFolderIds: string[];
    emailAddress: string;
    role?: 'reader' | 'writer';
    expectedParentFolderId?: string;
  },
  ops: CompanionSyncDriveOps = defaultDriveOps,
): Promise<CompanionSyncResult> {
  const syncedFolderIds: string[] = [];
  const failedFolders: CompanionSyncFailure[] = [];

  const rawEmail = options.emailAddress.trim();
  const normalizedEmail = rawEmail.toLowerCase();
  const uniqueIds = Array.from(
    new Set(options.companionFolderIds.map((id) => id.trim()).filter(Boolean)),
  );
  if (uniqueIds.length === 0 || !normalizedEmail) {
    return { syncedFolderIds, failedFolders };
  }

  for (const folderId of uniqueIds) {
    const check = await verifyCompanionFolder(
      folderId,
      options.expectedParentFolderId,
      ops.getMetadata,
    );
    if (!check.ok) {
      failedFolders.push({ folderId, reason: check.reason });
      continue;
    }

    try {
      await applyCompanionFolderPermissionAction({
        folderId,
        normalizedEmail,
        rawEmail,
        action: options.action,
        role: options.role,
        ops,
      });
      syncedFolderIds.push(folderId);
    } catch (err) {
      failedFolders.push({
        folderId,
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { syncedFolderIds, failedFolders };
}
