import { describe, expect, it, vi } from 'vitest';
import {
  APP_ROLE_ATTACHMENTS_ROOT,
  APP_ROLE_IMAGES_ROOT,
  APP_ROLE_KEY,
} from '../google/config';
import type { DriveFileMeta, DrivePermission } from '../google/driveClient';
import {
  syncCompanionFolderPermissions,
  verifyCompanionFolder,
  type CompanionSyncDriveOps,
} from '../google/shareSync';

const FOLDER_MIME = 'application/vnd.google-apps.folder';

function makeMeta(
  id: string,
  role: string | undefined,
  parents: string[] = ['parent_root'],
  trashed = false,
): DriveFileMeta {
  return {
    id,
    name: id,
    mimeType: FOLDER_MIME,
    parents,
    trashed,
    appProperties: role ? { [APP_ROLE_KEY]: role } : {},
  };
}

describe('shareSync (R1 companion permission sync & S1 folder verification)', () => {
  it('rejects companion folders missing verified app role or belonging to another parent (S1)', async () => {
    const ops: CompanionSyncDriveOps = {
      getMetadata: vi.fn(async (id: string) => {
        if (id === 'fld_tampered_role') return makeMeta(id, undefined, ['parent_root']);
        if (id === 'fld_wrong_parent') return makeMeta(id, APP_ROLE_IMAGES_ROOT, ['other_parent']);
        return makeMeta(id, APP_ROLE_ATTACHMENTS_ROOT, ['parent_root']);
      }),
      listPermissions: vi.fn(async () => []),
      createPermission: vi.fn(
        async (): Promise<DrivePermission> => ({ id: 'p1', type: 'user', role: 'reader' }),
      ),
      updatePermissionRole: vi.fn(
        async (): Promise<DrivePermission> => ({ id: 'p1', type: 'user', role: 'reader' }),
      ),
      deletePermission: vi.fn(async () => undefined),
    };

    const badRole = await verifyCompanionFolder('fld_tampered_role', 'parent_root', ops.getMetadata);
    expect(badRole.ok).toBe(false);

    const badParent = await verifyCompanionFolder('fld_wrong_parent', 'parent_root', ops.getMetadata);
    expect(badParent.ok).toBe(false);

    const good = await verifyCompanionFolder('fld_ok_att', 'parent_root', ops.getMetadata);
    expect(good.ok).toBe(true);

    // Grant must skip unverified folders and report them in failedFolders
    const res = await syncCompanionFolderPermissions(
      {
        action: 'grant',
        companionFolderIds: ['fld_tampered_role', 'fld_wrong_parent', 'fld_ok_att'],
        emailAddress: 'friend@gmail.com',
        role: 'writer',
        expectedParentFolderId: 'parent_root',
      },
      ops,
    );

    expect(res.syncedFolderIds).toEqual(['fld_ok_att']);
    expect(res.failedFolders.map((f) => f.folderId)).toEqual([
      'fld_tampered_role',
      'fld_wrong_parent',
    ]);
    expect(ops.createPermission).toHaveBeenCalledTimes(1);
    expect(ops.createPermission).toHaveBeenCalledWith('fld_ok_att', {
      emailAddress: 'friend@gmail.com',
      role: 'writer',
      sendNotificationEmail: false,
    });
  });

  it('synchronizes role downgrades and removals across images/ and attachments/ case-insensitively (R1)', async () => {
    const permsByFolder: Record<string, DrivePermission[]> = {
      fld_img: [
        { id: 'perm_owner', type: 'user', role: 'owner', emailAddress: 'owner@gmail.com' },
        { id: 'perm_img_friend', type: 'user', role: 'writer', emailAddress: 'Friend@Gmail.com' },
      ],
      fld_att: [
        { id: 'perm_att_friend', type: 'user', role: 'writer', emailAddress: 'friend@gmail.com' },
        {
          id: 'perm_att_inherited',
          type: 'user',
          role: 'writer',
          emailAddress: 'friend@gmail.com',
          permissionDetails: [{ inherited: true }],
        },
      ],
    };

    const ops: CompanionSyncDriveOps = {
      getMetadata: vi.fn(async (id: string) =>
        makeMeta(
          id,
          id === 'fld_img' ? APP_ROLE_IMAGES_ROOT : APP_ROLE_ATTACHMENTS_ROOT,
          ['parent_root'],
        ),
      ),
      listPermissions: vi.fn(async (id: string) => permsByFolder[id] ?? []),
      createPermission: vi.fn(
        async (): Promise<DrivePermission> => ({ id: 'p', type: 'user', role: 'reader' }),
      ),
      updatePermissionRole: vi.fn(
        async (_fid: string, pid: string, role: 'reader' | 'writer'): Promise<DrivePermission> => ({
          id: pid,
          type: 'user',
          role,
        }),
      ),
      deletePermission: vi.fn(async () => undefined),
    };

    // Downgrade friend from writer -> reader
    const updateRes = await syncCompanionFolderPermissions(
      {
        action: 'update',
        companionFolderIds: ['fld_img', 'fld_att'],
        emailAddress: 'FRIEND@gmail.com',
        role: 'reader',
        expectedParentFolderId: 'parent_root',
      },
      ops,
    );

    expect(updateRes.syncedFolderIds).toEqual(['fld_img', 'fld_att']);
    expect(updateRes.failedFolders).toEqual([]);
    expect(ops.updatePermissionRole).toHaveBeenCalledWith('fld_img', 'perm_img_friend', 'reader');
    expect(ops.updatePermissionRole).toHaveBeenCalledWith('fld_att', 'perm_att_friend', 'reader');
    // Inherited permission must NOT be touched
    expect(ops.updatePermissionRole).toHaveBeenCalledTimes(2);

    // Remove friend from both companion folders
    const removeRes = await syncCompanionFolderPermissions(
      {
        action: 'remove',
        companionFolderIds: ['fld_img', 'fld_att'],
        emailAddress: 'friend@gmail.com',
        expectedParentFolderId: 'parent_root',
      },
      ops,
    );

    expect(removeRes.syncedFolderIds).toEqual(['fld_img', 'fld_att']);
    expect(removeRes.failedFolders).toEqual([]);
    expect(ops.deletePermission).toHaveBeenCalledWith('fld_img', 'perm_img_friend');
    expect(ops.deletePermission).toHaveBeenCalledWith('fld_att', 'perm_att_friend');
    expect(ops.deletePermission).toHaveBeenCalledTimes(2);
  });

  it('surfaces partial failures explicitly when one companion folder fails during removal (R1)', async () => {
    const ops: CompanionSyncDriveOps = {
      getMetadata: vi.fn(async (id: string) =>
        makeMeta(
          id,
          id === 'fld_img' ? APP_ROLE_IMAGES_ROOT : APP_ROLE_ATTACHMENTS_ROOT,
          ['parent_root'],
        ),
      ),
      listPermissions: vi.fn(async (id: string): Promise<DrivePermission[]> => {
        if (id === 'fld_att') throw new Error('Drive API (403): Insufficient permissions');
        return [{ id: 'perm_img_1', type: 'user', role: 'writer', emailAddress: 'bob@gmail.com' }];
      }),
      createPermission: vi.fn(
        async (): Promise<DrivePermission> => ({ id: 'p', type: 'user', role: 'reader' }),
      ),
      updatePermissionRole: vi.fn(
        async (): Promise<DrivePermission> => ({ id: 'p', type: 'user', role: 'reader' }),
      ),
      deletePermission: vi.fn(async () => undefined),
    };

    const res = await syncCompanionFolderPermissions(
      {
        action: 'remove',
        companionFolderIds: ['fld_img', 'fld_att'],
        emailAddress: 'bob@gmail.com',
        expectedParentFolderId: 'parent_root',
      },
      ops,
    );

    expect(res.syncedFolderIds).toEqual(['fld_img']);
    expect(res.failedFolders).toHaveLength(1);
    expect(res.failedFolders[0].folderId).toBe('fld_att');
    expect(res.failedFolders[0].reason).toContain('403');
  });
});
