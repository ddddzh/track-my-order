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
  deleteMetaKeysRaw,
  ensureTrailingSchemaColumns,
  fetchCoreTabHeaders,
  fetchFullDatabase,
  getSpreadsheetStructure,
  hasAllCoreSchemaTabs,
  hasLegacySixCoreTabs,
  initializeDatabaseSpreadsheet,
  patchMetaKeysRaw,
} from '../lib/google/sheetsClient';
import {
  getCachedImagesFolderForWorkspace,
  isMissingDriveScopeError,
  isSessionExpiredError,
  mapToWorkspaceAccessError,
  WorkspaceAccessError,
} from './workspaceCore';
import { deduplicatePhysicalEntityIdRowsInSheet } from './entityCatalogService';
import {
  deriveWorkspaceCapabilities,
  isDedicatedWorkspaceRoot,
  rememberWorkspace,
} from './workspaceLifecycleService';

type SpreadsheetStructure = Awaited<ReturnType<typeof getSpreadsheetStructure>>;

interface OpenSchemaState {
  effectiveCanEdit: boolean;
  includeEntitiesTab: boolean;
  coreHeadersValid: boolean;
  schemaMigrationStatus: SchemaMigrationStatus;
}

const LEGACY_META_ARRAY_KEYS = [
  'saved_cards',
  'saved_merchants',
  'saved_carriers',
  'ignored_unlinked',
] as const;

function buildHeaderFailureStatus(
  mismatches: ReadonlyArray<{ tab: CoreSheetTabName; reason: string }>,
): SchemaMigrationStatus {
  return {
    status: 'header_validation_failed',
    reason: mismatches.map((m) => m.reason).join(' '),
    mismatches: mismatches.map((m) => ({ tab: m.tab, reason: m.reason })),
  };
}

function hasUnlinkedLegacyEntityRows(snapshot: DatabaseSnapshot): boolean {
  for (const order of snapshot.orders) {
    if (order.merchant.trim() && !(order.merchant_id ?? '').trim()) return true;
    if (order.card.trim() && !(order.payment_card_id ?? '').trim()) return true;
  }
  for (const shp of snapshot.shipments) {
    if (shp.carrier.trim() && !(shp.carrier_id ?? '').trim()) return true;
  }
  for (const ret of snapshot.returns) {
    if (ret.return_method === 'mail' && ret.carrier.trim() && !(ret.carrier_id ?? '').trim()) {
      return true;
    }
  }
  return false;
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
    includeEntitiesTab: true,
    coreHeadersValid: true,
    schemaMigrationStatus: { status: 'ok' },
  };

  if (!hasAllCoreSchemaTabs(structure)) {
    // B2: Never overwrite _Meta or initialize a legacy 6-tab sheet that lacks `Entities`.
    if (hasLegacySixCoreTabs(structure)) {
      state.effectiveCanEdit = false;
      state.includeEntitiesTab = false;
      state.schemaMigrationStatus = {
        status: 'read_only_legacy',
        reason: 'Legacy pre-v1.5 spreadsheet without Entities tab; opened in read-only mode.',
      };
      return state;
    }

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
      return state;
    } catch (err) {
      throw mapToWorkspaceAccessError(err, link);
    }
  }

  if (!driveCanEdit) {
    return state;
  }

  try {
    const coreHeaders = await fetchCoreTabHeaders(spreadsheetId);
    const colResult = await ensureTrailingSchemaColumns(spreadsheetId, structure, coreHeaders);
    if (!colResult.ok) {
      state.coreHeadersValid = false;
      state.effectiveCanEdit = false;
      state.schemaMigrationStatus = buildHeaderFailureStatus(colResult.validation.mismatches);
      return state;
    }
  } catch (err) {
    if (isSessionExpiredError(err) || isMissingDriveScopeError(err)) throw err;
    state.coreHeadersValid = false;
    state.effectiveCanEdit = false;
    state.schemaMigrationStatus = {
      status: 'migration_failed',
      reason: err instanceof Error ? err.message : String(err),
    };
  }
  return state;
}

async function finalizeSchemaV2AndDedupeOnOpen(
  spreadsheetId: string,
  snapshot: DatabaseSnapshot,
  rawEntitiesRows: unknown[][] | undefined,
  state: OpenSchemaState,
): Promise<DatabaseSnapshot> {
  let nextSnapshot = snapshot;

  if (state.effectiveCanEdit && state.coreHeadersValid && state.includeEntitiesTab) {
    try {
      const dupPlan = planEntityRowDeduplication(rawEntitiesRows);
      if (dupPlan.plannedDeletes.length > 0) {
        nextSnapshot = await deduplicatePhysicalEntityIdRowsInSheet(
          spreadsheetId,
          rawEntitiesRows,
          nextSnapshot,
          dupPlan,
        );
      }

      if (compareSchemaVersion(nextSnapshot.meta.schema_version, SCHEMA_VERSION) < 0) {
        if (hasUnlinkedLegacyEntityRows(nextSnapshot)) {
          state.effectiveCanEdit = false;
          state.schemaMigrationStatus = {
            status: 'migration_failed',
            reason:
              'Spreadsheet contains unlinked legacy merchant, card, or carrier values without entity IDs.',
          };
        } else {
          const now = nowIso();
          await patchMetaKeysRaw(spreadsheetId, {
            schema_version: SCHEMA_VERSION,
            updated_at: now,
          });
          await deleteMetaKeysRaw(spreadsheetId, LEGACY_META_ARRAY_KEYS);
          nextSnapshot = {
            ...nextSnapshot,
            meta: {
              ...nextSnapshot.meta,
              schema_version: SCHEMA_VERSION,
              updated_at: now,
            },
          };
        }
      }
    } catch (err) {
      if (isSessionExpiredError(err) || isMissingDriveScopeError(err)) throw err;
      state.effectiveCanEdit = false;
      state.schemaMigrationStatus = {
        status: 'migration_failed',
        reason: err instanceof Error ? err.message : String(err),
      };
    }
  }

  return {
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
      includeEntitiesTab: schemaState.includeEntitiesTab,
    });
  } catch (err) {
    throw mapToWorkspaceAccessError(err, link);
  }

  const snapshot = await finalizeSchemaV2AndDedupeOnOpen(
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
