import type { SchemaMigrationStatus, WorkspaceDescriptor } from '../types/domain';

export type WorkspaceAccessMode =
  | 'owner_rw'
  | 'shared_rw'
  | 'shared_ro'
  | 'schema_locked_ro';

export interface WorkspaceAccessSummary {
  accessMode: WorkspaceAccessMode;
  isSchemaLocked: boolean;
  isReadOnlyLegacy: boolean;
  isHeaderValidationFailed: boolean;
  isMigrationFailed: boolean;
  isEffectiveWritable: boolean;
  isDedicatedFolder: boolean;
  canShare: boolean;
  canRename: boolean;
  canMove: boolean;
  canTrash: boolean;
  isCloudVerified: boolean;
}

/**
 * Single source of truth for workspace editability, schema-lock protection, Drive capabilities,
 * and discovery provenance across Settings Home, DatabaseManagePanel, WorkspaceInfoModal, and Directories.
 */
export function deriveWorkspaceAccessSummary(
  workspace: WorkspaceDescriptor | null | undefined,
  migrationStatus?: SchemaMigrationStatus | null,
  options?: {
    isActiveWorkspace?: boolean;
    discoveredWorkspaces?: readonly WorkspaceDescriptor[];
  },
): WorkspaceAccessSummary {
  const status = migrationStatus?.status;
  const isReadOnlyLegacy = status === 'read_only_legacy';
  const isHeaderValidationFailed = status === 'header_validation_failed';
  const isMigrationFailed = status === 'migration_failed';
  const isSchemaLocked = isReadOnlyLegacy || isHeaderValidationFailed || isMigrationFailed;

  if (!workspace) {
    return {
      accessMode: 'shared_ro',
      isSchemaLocked,
      isReadOnlyLegacy,
      isHeaderValidationFailed,
      isMigrationFailed,
      isEffectiveWritable: false,
      isDedicatedFolder: false,
      canShare: false,
      canRename: false,
      canMove: false,
      canTrash: false,
      isCloudVerified: false,
    };
  }

  const isDedicatedFolder = Boolean(workspace.isDedicatedRootFolder);
  const isEffectiveWritable = Boolean(workspace.canEdit && !isSchemaLocked);
  const canShare = Boolean(workspace.canShare ?? workspace.canEdit);
  const canRename = Boolean(workspace.canRename ?? workspace.canEdit);
  const canMove = Boolean(
    isDedicatedFolder && (workspace.canMove ?? workspace.isOwner === true),
  );
  const canTrash = Boolean(workspace.canTrash ?? workspace.isOwner === true);

  let accessMode: WorkspaceAccessMode;
  if (isSchemaLocked) {
    accessMode = 'schema_locked_ro';
  } else if (!workspace.canEdit) {
    accessMode = 'shared_ro';
  } else if (workspace.isOwner === false || (workspace.isShared && workspace.isOwner !== true)) {
    accessMode = 'shared_rw';
  } else {
    accessMode = 'owner_rw';
  }

  const inDiscovered = Boolean(
    options?.discoveredWorkspaces?.some((item) => item.id === workspace.id),
  );
  const isCloudVerified = Boolean(
    inDiscovered || (options?.isActiveWorkspace && workspace.mode === 'google'),
  );

  return {
    accessMode,
    isSchemaLocked,
    isReadOnlyLegacy,
    isHeaderValidationFailed,
    isMigrationFailed,
    isEffectiveWritable,
    isDedicatedFolder,
    canShare,
    canRename,
    canMove,
    canTrash,
    isCloudVerified,
  };
}
