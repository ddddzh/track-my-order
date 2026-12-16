import type {
  CoreSheetTabName,
  DatabaseMeta,
  DatabaseSnapshot,
  SchemaMigrationStatus,
  WorkspaceDescriptor,
} from '../types/domain';
import { nowIso } from '../lib/id';
import type { WorkspaceLinkParams } from '../lib/workspaceUrl';
import { getSavedApplicationsFolder } from '../lib/google/config';
import {
  getDriveFileMetadata,
  tryGetDriveFileMetadata,
  type DriveFileMeta,
} from '../lib/google/driveClient';
import {
  compareSchemaVersion,
  planEntityRowDeduplication,
  SCHEMA_VERSION,
} from '../lib/google/schema';
import {
  ensureEntitiesTab,
  ensureTrailingSchemaColumns,
  fetchCoreTabHeaders,
  fetchFullDatabase,
  getSpreadsheetStructure,
  hasAllCoreSchemaTabs,
  hasEntitiesTab,
  initializeDatabaseSpreadsheet,
} from '../lib/google/sheetsClient';
import {
  getCachedImagesFolderForWorkspace,
  isSessionExpiredError,
  mapToWorkspaceAccessError,
  WorkspaceAccessError,
} from './workspaceCore';
import {
  deduplicateEntitiesInSheet,
  migrateLegacySnapshotToEntities,
} from './entityMigrationService';
import {
  deriveWorkspaceCapabilities,
  isDedicatedWorkspaceRoot,
  rememberWorkspace,
} from './workspaceLifecycleService';

type SpreadsheetStructure = Awaited<ReturnType<typeof getSpreadsheetStructure>>;

interface OpenSchemaState {
  effectiveCanEdit: boolean;
  entitiesTabAvailable: boolean;
  entitiesTabJustCreated: boolean;
  coreHeadersValid: boolean;
  schemaMigrationStatus: SchemaMigrationStatus;
}

function buildHeaderFailureStatus(
  mismatches: ReadonlyArray<{ tab: CoreSheetTabName; reason: string }>,
): SchemaMigrationStatus {
  return {
    status: 'header_validation_failed',
    reason: mismatches.map((m) => m.reason).join(' '),
    mismatches: mismatches.map((m) => ({ tab: m.tab, reason: m.reason })),
  };
}

async function prepareSpreadsheetSchemaOnOpen(
  spreadsheetId: string,
  link: WorkspaceLinkParams,
  linkHints: Partial<WorkspaceLinkParams> | undefined,
  driveCanEdit: boolean,
  rootFolderId: string,
  structure: SpreadsheetStructure,
): Promise<OpenSchemaState> {
  const state: OpenSchemaState = {
    effectiveCanEdit: driveCanEdit,
    entitiesTabAvailable: hasEntitiesTab(structure),
    entitiesTabJustCreated: false,
    coreHeadersValid: true,
    schemaMigrationStatus: { status: 'ok' },
  };

  if (!hasAllCoreSchemaTabs(structure)) {
    if (!driveCanEdit) {
      throw new WorkspaceAccessError(
        'READ_ONLY_UNINIT',
        403,
        link,
        'This Google Sheet has not been initialized for Track My Order and your account only has read-only access.',
      );
    }
    try {
      await initializeDatabaseSpreadsheet(spreadsheetId, {
        rootFolderId: rootFolderId || linkHints?.folderId || '',
        attachmentsFolderId: linkHints?.attachmentsFolderId || '',
        imagesFolderId: linkHints?.imagesFolderId || '',
      });
      state.entitiesTabAvailable = true;
      return state;
    } catch (err) {
      throw mapToWorkspaceAccessError(err, link);
    }
  }

  if (!driveCanEdit) {
    state.schemaMigrationStatus = state.entitiesTabAvailable
      ? { status: 'ok' }
      : { status: 'read_only_legacy' };
    return state;
  }

  try {
    const coreHeaders = await fetchCoreTabHeaders(spreadsheetId);
    const colResult = await ensureTrailingSchemaColumns(spreadsheetId, structure, coreHeaders);
    if (!colResult.ok) {
      state.coreHeadersValid = false;
      state.schemaMigrationStatus = buildHeaderFailureStatus(colResult.validation.mismatches);
      return state;
    }
    const entResult = await ensureEntitiesTab(spreadsheetId, structure, coreHeaders);
    if (!entResult.ok) {
      state.coreHeadersValid = false;
      state.schemaMigrationStatus = buildHeaderFailureStatus(entResult.validation.mismatches);
      return state;
    }
    state.entitiesTabAvailable = true;
    state.entitiesTabJustCreated = entResult.created;
  } catch (err) {
    if (isSessionExpiredError(err)) throw err;
    state.coreHeadersValid = false;
    state.effectiveCanEdit = false;
    state.schemaMigrationStatus = {
      status: 'migration_failed',
      reason: err instanceof Error ? err.message : String(err),
    };
  }
  return state;
}

async function runEntityMigrationOrDedupeOnOpen(
  spreadsheetId: string,
  snapshot: DatabaseSnapshot,
  rawEntitiesRows: unknown[][] | undefined,
  state: OpenSchemaState,
): Promise<DatabaseSnapshot> {
  let nextSnapshot = snapshot;
  if (state.effectiveCanEdit && state.coreHeadersValid && state.entitiesTabAvailable) {
    const needsLegacyMigration =
      state.entitiesTabJustCreated ||
      compareSchemaVersion(nextSnapshot.meta.schema_version, SCHEMA_VERSION) < 0;
    try {
      if (needsLegacyMigration) {
        nextSnapshot = await migrateLegacySnapshotToEntities(spreadsheetId, nextSnapshot);
      } else {
        const dupPlan = planEntityRowDeduplication(rawEntitiesRows);
        if (dupPlan.plannedDeletes.length > 0 || Object.keys(dupPlan.remapEntityIds).length > 0) {
          nextSnapshot = await deduplicateEntitiesInSheet(
            spreadsheetId,
            rawEntitiesRows,
            nextSnapshot,
          );
        }
      }
    } catch (err) {
      if (isSessionExpiredError(err)) throw err;
      state.effectiveCanEdit = false;
      state.schemaMigrationStatus = {
        status: 'migration_failed',
        reason: err instanceof Error ? err.message : String(err),
      };
    }
  }

  const failedStatus =
    state.schemaMigrationStatus.status === 'header_validation_failed' ||
    state.schemaMigrationStatus.status === 'migration_failed';
  return failedStatus
    ? {
        ...nextSnapshot,
        hasEntitiesTab: false,
        schemaMigrationStatus: state.schemaMigrationStatus,
      }
    : {
        ...nextSnapshot,
        schemaMigrationStatus: state.schemaMigrationStatus,
      };
}

async function resolveOpenedParentFolderName(
  parentFolderId: string | undefined,
  accountEmail?: string | null,
): Promise<string | undefined> {
  if (!parentFolderId) return undefined;
  const savedApps = getSavedApplicationsFolder(accountEmail);
  if (savedApps && savedApps.id === parentFolderId) {
    return savedApps.name;
  }
  const parentMeta = await tryGetDriveFileMetadata(parentFolderId);
  return parentMeta?.name;
}

function resolveOpenedWorkspaceName(
  isDedicatedRoot: boolean,
  rootMeta: DriveFileMeta | null,
  driveMeta: DriveFileMeta,
  sheetTitle: string | undefined,
  hintName: string | undefined,
): string {
  if (isDedicatedRoot && rootMeta?.name) return rootMeta.name;
  return driveMeta.name || sheetTitle || hintName || 'Track My Order DB';
}

function resolveCompanionFolderIds(
  spreadsheetId: string,
  meta: DatabaseMeta,
  driveParentId: string,
  linkHints?: Partial<WorkspaceLinkParams>,
): {
  resolvedRootFolderId: string;
  imagesFolderId: string;
  attachmentsFolderId: string;
} {
  return {
    resolvedRootFolderId: meta.root_folder_id || driveParentId || linkHints?.folderId || '',
    imagesFolderId:
      meta.images_folder_id ||
      getCachedImagesFolderForWorkspace(spreadsheetId) ||
      linkHints?.imagesFolderId ||
      '',
    attachmentsFolderId: meta.attachments_folder_id || linkHints?.attachmentsFolderId || '',
  };
}

async function buildOpenedWorkspaceDescriptor(params: {
  spreadsheetId: string;
  driveMeta: DriveFileMeta;
  structure: SpreadsheetStructure;
  snapshot: DatabaseSnapshot;
  linkHints?: Partial<WorkspaceLinkParams>;
  accountEmail?: string | null;
  effectiveCanEdit: boolean;
}): Promise<WorkspaceDescriptor> {
  const { spreadsheetId, driveMeta, structure, snapshot, linkHints, accountEmail, effectiveCanEdit } =
    params;
  const folderIds = resolveCompanionFolderIds(
    spreadsheetId,
    snapshot.meta,
    driveMeta.parents?.[0] ?? '',
    linkHints,
  );
  const rootMeta = folderIds.resolvedRootFolderId
    ? await tryGetDriveFileMetadata(folderIds.resolvedRootFolderId)
    : null;
  const isDedicatedRoot = isDedicatedWorkspaceRoot(rootMeta);
  const parentFolderId = rootMeta?.parents?.[0];
  const parentFolderName = await resolveOpenedParentFolderName(parentFolderId, accountEmail);

  return {
    id: spreadsheetId,
    name: resolveOpenedWorkspaceName(
      isDedicatedRoot,
      rootMeta,
      driveMeta,
      structure.properties?.title,
      linkHints?.name,
    ),
    mode: 'google',
    rootFolderId: folderIds.resolvedRootFolderId,
    rootFolderName: rootMeta?.name,
    imagesFolderId: folderIds.imagesFolderId,
    attachmentsFolderId: folderIds.attachmentsFolderId,
    isDedicatedRootFolder: isDedicatedRoot,
    parentFolderId,
    parentFolderName,
    webViewLink: driveMeta.webViewLink,
    canEdit: effectiveCanEdit,
    ...deriveWorkspaceCapabilities(driveMeta, rootMeta, isDedicatedRoot),
    lastOpenedAt: nowIso(),
  };
}

export async function openGoogleWorkspace(
  spreadsheetId: string,
  linkHints?: Partial<WorkspaceLinkParams>,
  accountEmail?: string | null,
): Promise<{ workspace: WorkspaceDescriptor; snapshot: DatabaseSnapshot }> {
  const link: WorkspaceLinkParams = {
    sheetId: spreadsheetId,
    folderId: linkHints?.folderId,
    imagesFolderId: linkHints?.imagesFolderId,
    attachmentsFolderId: linkHints?.attachmentsFolderId,
    name: linkHints?.name,
  };

  let driveMeta: DriveFileMeta;
  let structure: SpreadsheetStructure;
  try {
    [driveMeta, structure] = await Promise.all([
      getDriveFileMetadata(spreadsheetId),
      getSpreadsheetStructure(spreadsheetId),
    ]);
  } catch (err) {
    throw mapToWorkspaceAccessError(err, link);
  }

  const schemaState = await prepareSpreadsheetSchemaOnOpen(
    spreadsheetId,
    link,
    linkHints,
    driveMeta.capabilities?.canEdit ?? false,
    driveMeta.parents?.[0] ?? '',
    structure,
  );

  let fetched: Awaited<ReturnType<typeof fetchFullDatabase>>;
  try {
    fetched = await fetchFullDatabase(spreadsheetId, {
      hasEntitiesTab: schemaState.entitiesTabAvailable,
    });
  } catch (err) {
    throw mapToWorkspaceAccessError(err, link);
  }

  const snapshot = await runEntityMigrationOrDedupeOnOpen(
    spreadsheetId,
    fetched.snapshot,
    fetched.rawEntitiesRows,
    schemaState,
  );

  const workspace = await buildOpenedWorkspaceDescriptor({
    spreadsheetId,
    driveMeta,
    structure,
    snapshot,
    linkHints,
    accountEmail,
    effectiveCanEdit: schemaState.effectiveCanEdit,
  });

  rememberWorkspace(workspace);
  return { workspace, snapshot };
}
