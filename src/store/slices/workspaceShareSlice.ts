import type { ShareTargetPlan } from '../../lib/workspaceUrl';
import {
  grantWorkspaceAccessBatch,
  isInheritedWorkspacePermissionError,
  listWorkspacePermissions,
  revokeWorkspaceMemberAccess,
  updateWorkspaceMemberRole,
  type DrivePermission,
} from '../../services/workspaceShareService';
import { storeRuntime } from '../storeRuntime';
import type { AppState, StoreGet } from '../storeTypes';

export function createWorkspaceShareSlice(
  get: StoreGet,
): Pick<
  AppState,
  | 'listSharePermissions'
  | 'grantWorkspaceShareAccess'
  | 'updateWorkspaceShareRole'
  | 'removeWorkspaceShareAccess'
  | 'isInheritedSharePermissionError'
> {
  return {
    listSharePermissions: async (shareTargetId) => {
      const startEpoch = storeRuntime.syncEpoch;
      const list = await listWorkspacePermissions(shareTargetId);
      if (storeRuntime.syncEpoch !== startEpoch) return null;
      return list;
    },

    grantWorkspaceShareAccess: async (params: {
      workspaceId: string;
      sharePlan: ShareTargetPlan;
      emails: string[];
      role: 'reader' | 'writer';
      sendNotificationEmail: boolean;
      emailMessage: string;
      expectedParentFolderId?: string;
    }) => {
      const startEpoch = storeRuntime.syncEpoch;
      const out = await grantWorkspaceAccessBatch(params);
      if (storeRuntime.syncEpoch !== startEpoch) return null;
      if (out.succeeded.length > 0) {
        get().markWorkspaceShared(params.workspaceId);
      }
      return out;
    },

    updateWorkspaceShareRole: async (params: {
      sharePlan: ShareTargetPlan;
      permissionId: string;
      emailAddress?: string;
      nextRole: 'reader' | 'writer';
      expectedParentFolderId?: string;
    }): Promise<{ updatedPermission: DrivePermission; companionSyncFailed: boolean } | null> => {
      const startEpoch = storeRuntime.syncEpoch;
      const out = await updateWorkspaceMemberRole(params);
      if (storeRuntime.syncEpoch !== startEpoch) return null;
      return out;
    },

    removeWorkspaceShareAccess: async (params: {
      sharePlan: ShareTargetPlan;
      permissionId: string;
      emailAddress?: string;
      expectedParentFolderId?: string;
    }) => {
      const startEpoch = storeRuntime.syncEpoch;
      const out = await revokeWorkspaceMemberAccess(params);
      if (storeRuntime.syncEpoch !== startEpoch) return null;
      return out;
    },

    isInheritedSharePermissionError: (err) => isInheritedWorkspacePermissionError(err),
  };
}
