import { afterEach, describe, expect, it, vi } from 'vitest';
import * as auth from '../google/auth';
import {
  APP_ROLE_ATTACHMENTS_ROOT,
  APP_ROLE_IMAGES_ROOT,
  APP_ROLE_KEY,
} from '../google/config';
import { DriveApiError, type DriveFileMeta, type DrivePermission } from '../google/driveClient';
import {
  syncCompanionFolderPermissions,
  verifyCompanionFolder,
  type CompanionSyncDriveOps,
} from '../google/shareSync';
import {
  grantWorkspaceAccessBatch,
  isInheritedWorkspacePermissionError,
  listWorkspacePermissions,
  revokeWorkspaceMemberAccess,
  updateWorkspaceMemberRole,
} from '../../services/workspaceShareService';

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

describe('workspaceShareService thin service boundary', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('classifies inherited Drive permission errors accurately', () => {
    expect(isInheritedWorkspacePermissionError(new DriveApiError('Forbidden', 403))).toBe(true);
    expect(
      isInheritedWorkspacePermissionError(new Error('cannotModifyInheritedPermission on resource')),
    ).toBe(true);
    expect(isInheritedWorkspacePermissionError(new DriveApiError('Not found', 404))).toBe(false);
    expect(isInheritedWorkspacePermissionError(new Error('Network offline'))).toBe(false);
  });

  it('orchestrates list, batch grant, role update, and revoke with companion folder sync', async () => {
    vi.spyOn(auth, 'getValidAccessToken').mockResolvedValue('tok_test');
    const calls: Array<{ method: string; url: string }> = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? 'GET').toUpperCase();
      calls.push({ method, url });

      const jsonRes = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
          status,
          headers: { 'Content-Type': 'application/json' },
        });

      if (method === 'GET' && url.includes('/files/fld_img?') && !url.includes('/permissions')) {
        return jsonRes(makeMeta('fld_img', APP_ROLE_IMAGES_ROOT, ['parent_root']));
      }
      if (method === 'GET' && url.includes('/files/sheet_1/permissions')) {
        return jsonRes({
          permissions: [
            { id: 'p_alice', type: 'user', role: 'writer', emailAddress: 'alice@gmail.com' },
          ],
        });
      }
      if (method === 'GET' && url.includes('/files/fld_img/permissions')) {
        return jsonRes({
          permissions: [
            { id: 'p_comp_alice', type: 'user', role: 'writer', emailAddress: 'alice@gmail.com' },
          ],
        });
      }
      if (method === 'POST' && url.includes('/permissions')) {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as {
          emailAddress?: string;
          role?: 'reader' | 'writer';
        };
        if (parsed.emailAddress === 'bad@gmail.com') {
          return jsonRes({ error: { message: 'Invalid recipient' } }, 400);
        }
        return jsonRes({
          id: 'p_new',
          type: 'user',
          role: parsed.role ?? 'reader',
          emailAddress: parsed.emailAddress,
        });
      }
      if (method === 'PATCH' && url.includes('/permissions/')) {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { role: 'reader' | 'writer' };
        return jsonRes({
          id: 'p_alice',
          type: 'user',
          role: parsed.role,
          emailAddress: 'alice@gmail.com',
        });
      }
      if (method === 'DELETE' && url.includes('/permissions/')) {
        return new Response(null, { status: 204 });
      }

      return jsonRes({ error: { message: `Unhandled URL: ${method} ${url}` } }, 500);
    });

    const flatPlan = {
      primaryTargetId: 'sheet_1',
      targetType: 'sheet' as const,
      companionFolderIds: ['fld_img'],
      driveUrl: 'https://docs.google.com/spreadsheets/d/sheet_1/edit',
    };

    const listed = await listWorkspacePermissions('sheet_1');
    expect(listed).toHaveLength(1);
    expect(listed[0].emailAddress).toBe('alice@gmail.com');

    const grantRes = await grantWorkspaceAccessBatch({
      sharePlan: flatPlan,
      emails: ['alice@gmail.com', 'bad@gmail.com'],
      role: 'writer',
      sendNotificationEmail: true,
      emailMessage: 'Welcome!',
      expectedParentFolderId: 'parent_root',
    });
    expect(grantRes.succeeded).toEqual(['alice@gmail.com']);
    expect(grantRes.failedEmails).toEqual(['bad@gmail.com']);
    expect(grantRes.companionFailedEmails).toEqual([]);

    const updateRes = await updateWorkspaceMemberRole({
      sharePlan: flatPlan,
      permissionId: 'p_alice',
      emailAddress: 'alice@gmail.com',
      nextRole: 'reader',
      expectedParentFolderId: 'parent_root',
    });
    expect(updateRes.updatedPermission.role).toBe('reader');
    expect(updateRes.companionSyncFailed).toBe(false);
    expect(
      calls.some(
        (c) => c.method === 'PATCH' && c.url.includes('/files/fld_img/permissions/p_comp_alice'),
      ),
    ).toBe(true);

    const revokeRes = await revokeWorkspaceMemberAccess({
      sharePlan: flatPlan,
      permissionId: 'p_alice',
      emailAddress: 'alice@gmail.com',
      expectedParentFolderId: 'parent_root',
    });
    expect(revokeRes.companionSyncFailed).toBe(false);
    expect(
      calls.some(
        (c) => c.method === 'DELETE' && c.url.includes('/files/sheet_1/permissions/p_alice'),
      ),
    ).toBe(true);
    expect(
      calls.some(
        (c) => c.method === 'DELETE' && c.url.includes('/files/fld_img/permissions/p_comp_alice'),
      ),
    ).toBe(true);
  });
});
