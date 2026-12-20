import type {
  DatabaseSnapshot,
  ItemRecord,
  OrderRecord,
  ReturnRecord,
  ShipmentRecord,
  WorkspaceDescriptor,
} from '../types/domain';
import { buildOrderAttachmentsFolderName } from '../lib/attachmentNaming';
import { nowIso } from '../lib/id';
import { buildWorkspaceLinkParams } from '../lib/workspaceUrl';
import {
  ensureApplicationsFolder,
  findApplicationsFolder,
  getDriveFileMetadata,
  renameDriveFile,
  tagApplicationsFolder,
  trashDriveFile,
  untagApplicationsFolder,
  type DriveFileMeta,
} from '../lib/google/driveClient';
import {
  compareSchemaVersion,
  CORE_SHEET_TABS,
  entityRecordToMap,
  itemRecordToMap,
  orderRecordToMap,
  planEntityRowDeduplication,
  returnRecordToMap,
  SCHEMA_VERSION,
  SHEET_HEADERS,
  shipmentRecordToMap,
  validateCoreSheetHeaderPrefixes,
} from '../lib/google/schema';
import {
  appendRecordsRaw,
  deleteRowsById,
  fetchFullDatabase,
  patchMetaKeysRaw,
  SheetsApiError,
  updateCellsByIdRaw,
  type CellPatchById,
  type CoreDataTabName,
  type DataTabName,
} from '../lib/google/sheetsClient';
import type { PendingDriveOp } from '../lib/snapshotCache';
import { buildRemoteWritePlan, type RemoteWritePlan } from '../lib/syncMerge';
import {
  getCachedImagesFolderForWorkspace,
  isMissingDriveScopeError,
  isSessionExpiredError,
  mapToWorkspaceAccessError,
  resolveCanonicalMerchantForFolder,
  WorkspaceAccessError,
} from './workspaceCore';
import { deduplicatePhysicalEntityIdRowsInSheet } from './entityCatalogService';
import { syncSingleOrderDriveFolderOnUpdate } from './orderItemPersistenceService';
import { rememberWorkspace } from './workspaceLifecycleService';
import { openGoogleWorkspace } from './workspaceOpenService';

function resolveDedicatedWorkspaceNames(
  cachedWorkspace: WorkspaceDescriptor,
  driveMeta: DriveFileMeta,
): { resolvedName: string; resolvedRootFolderName?: string } {
  const isDedicatedRoot = Boolean(cachedWorkspace.isDedicatedRootFolder);
  let resolvedName = cachedWorkspace.name;
  let resolvedRootFolderName = cachedWorkspace.rootFolderName;

  if (isDedicatedRoot) {
    const rawSheetName = (driveMeta.name ?? '').trim();
    if (rawSheetName.endsWith(' (DB)')) {
      const stripped = rawSheetName.slice(0, -' (DB)'.length).trim();
      if (stripped) {
        resolvedName = stripped;
        resolvedRootFolderName = stripped;
      }
    } else {
      resolvedName =
        (cachedWorkspace.rootFolderName || cachedWorkspace.name).trim() || resolvedName;
    }
  } else if (driveMeta.name?.trim()) {
    resolvedName = driveMeta.name.trim();
  }

  return { resolvedName, resolvedRootFolderName };
}

function resolveRevalidatedCapabilities(
  cachedWorkspace: WorkspaceDescriptor,
  driveMeta: DriveFileMeta,
  driveCanEdit: boolean,
  isDedicatedRoot: boolean,
): Pick<WorkspaceDescriptor, 'canEdit' | 'canRename' | 'canTrash' | 'canShare'> {
  if (!driveCanEdit) {
    return { canEdit: false, canRename: false, canTrash: false, canShare: false };
  }
  if (isDedicatedRoot) {
    return {
      canEdit: true,
      canRename: cachedWorkspace.canRename ?? true,
      canTrash: cachedWorkspace.canTrash,
      canShare: cachedWorkspace.canShare,
    };
  }
  return {
    canEdit: true,
    canRename: driveMeta.capabilities?.canRename ?? true,
    canTrash: driveMeta.capabilities?.canTrash ?? cachedWorkspace.canTrash,
    canShare: driveMeta.capabilities?.canShare ?? cachedWorkspace.canShare,
  };
}

function resolveRevalidatedFolderIds(
  cachedWorkspace: WorkspaceDescriptor,
  driveMeta: DriveFileMeta,
  snapshot: DatabaseSnapshot,
): Pick<WorkspaceDescriptor, 'rootFolderId' | 'imagesFolderId' | 'attachmentsFolderId'> {
  const spreadsheetId = cachedWorkspace.id;
  return {
    rootFolderId:
      snapshot.meta.root_folder_id || cachedWorkspace.rootFolderId || driveMeta.parents?.[0] || '',
    imagesFolderId:
      snapshot.meta.images_folder_id ||
      getCachedImagesFolderForWorkspace(spreadsheetId) ||
      cachedWorkspace.imagesFolderId ||
      '',
    attachmentsFolderId:
      snapshot.meta.attachments_folder_id || cachedWorkspace.attachmentsFolderId || '',
  };
}

function buildRevalidatedWorkspaceDescriptor(
  cachedWorkspace: WorkspaceDescriptor,
  driveMeta: DriveFileMeta,
  snapshot: DatabaseSnapshot,
): WorkspaceDescriptor {
  const driveCanEdit = driveMeta.capabilities?.canEdit ?? false;
  const isDedicatedRoot = Boolean(cachedWorkspace.isDedicatedRootFolder);
  const { resolvedName, resolvedRootFolderName } = resolveDedicatedWorkspaceNames(
    cachedWorkspace,
    driveMeta,
  );

  return {
    ...cachedWorkspace,
    id: cachedWorkspace.id,
    name: resolvedName,
    mode: 'google',
    ...resolveRevalidatedFolderIds(cachedWorkspace, driveMeta, snapshot),
    rootFolderName: resolvedRootFolderName,
    isDedicatedRootFolder: isDedicatedRoot,
    isOwner: cachedWorkspace.isOwner ?? driveMeta.ownedByMe,
    isShared: Boolean(driveMeta.shared || cachedWorkspace.isShared),
    webViewLink: driveMeta.webViewLink || cachedWorkspace.webViewLink,
    ...resolveRevalidatedCapabilities(cachedWorkspace, driveMeta, driveCanEdit, isDedicatedRoot),
    lastOpenedAt: nowIso(),
  };
}

/**
 * 1-RTT Fast-Path background revalidation for an already-cached Schema v1.5 workspace.
 */
export async function revalidateGoogleWorkspaceFast(
  cachedWorkspace: WorkspaceDescriptor,
  accountEmail?: string | null,
): Promise<{ workspace: WorkspaceDescriptor; snapshot: DatabaseSnapshot }> {
  const spreadsheetId = cachedWorkspace.id;
  const link = buildWorkspaceLinkParams(cachedWorkspace);

  let fullDb: Awaited<ReturnType<typeof fetchFullDatabase>>;
  let driveMeta: DriveFileMeta;

  try {
    [fullDb, driveMeta] = await Promise.all([
      fetchFullDatabase(spreadsheetId),
      getDriveFileMetadata(spreadsheetId),
    ]);
  } catch (err) {
    if (err instanceof SheetsApiError && err.status === 400) {
      return openGoogleWorkspace(spreadsheetId, link, accountEmail);
    }
    throw mapToWorkspaceAccessError(err, link);
  }

  if (driveMeta.trashed) {
    throw new WorkspaceAccessError(
      'NOT_FOUND',
      404,
      link,
      'This Google Sheet database has been moved to Google Drive Trash.',
    );
  }

  const headerValidation = validateCoreSheetHeaderPrefixes(fullDb.rawHeaders);
  const coreDataTabs = CORE_SHEET_TABS.filter((t): t is CoreDataTabName => t !== '_Meta');
  const hasMissingTrailingColumns = coreDataTabs.some((tab) => {
    const present = new Set(fullDb.rawHeaders[tab] ?? []);
    return SHEET_HEADERS[tab].some((expectedCol) => !present.has(expectedCol));
  });
  const entitiesHeadersPresent = (fullDb.rawHeaders.Entities ?? []).length > 0;
  const versionUpToDate =
    compareSchemaVersion(fullDb.snapshot.meta.schema_version, SCHEMA_VERSION) >= 0;

  if (
    !headerValidation.ok ||
    hasMissingTrailingColumns ||
    !entitiesHeadersPresent ||
    !versionUpToDate
  ) {
    return openGoogleWorkspace(spreadsheetId, link, accountEmail);
  }

  let snapshot: DatabaseSnapshot = {
    ...fullDb.snapshot,
    schemaMigrationStatus: { status: 'ok' },
  };

  if (driveMeta.capabilities?.canEdit) {
    const dupPlan = planEntityRowDeduplication(fullDb.rawEntitiesRows);
    if (dupPlan.plannedDeletes.length > 0) {
      try {
        snapshot = await deduplicatePhysicalEntityIdRowsInSheet(
          spreadsheetId,
          fullDb.rawEntitiesRows,
          snapshot,
        );
      } catch (err) {
        if (isSessionExpiredError(err) || isMissingDriveScopeError(err)) throw err;
      }
    }
  }

  const workspace = buildRevalidatedWorkspaceDescriptor(cachedWorkspace, driveMeta, snapshot);
  rememberWorkspace(workspace);
  return { workspace, snapshot };
}

const APPEND_TAB_ORDER: readonly DataTabName[] = [
  'Entities',
  'Orders',
  'Shipments',
  'Returns',
  'Items',
  'Attachments',
];

const DELETE_TAB_ORDER: readonly DataTabName[] = [
  'Attachments',
  'Items',
  'Shipments',
  'Returns',
  'Orders',
  'Entities',
];

/**
 * Flushes a 3-way merge `RemoteWritePlan` to Google Sheets in referential dependency order.
 */
export async function executeRemoteWritePlan(
  spreadsheetId: string,
  plan: RemoteWritePlan,
): Promise<void> {
  if (plan.isEmpty) return;

  for (const tab of APPEND_TAB_ORDER) {
    const rows = plan.appends[tab];
    if (rows && rows.length > 0) {
      await appendRecordsRaw(spreadsheetId, tab, rows);
    }
  }

  if (plan.cellUpdates.length > 0) {
    await updateCellsByIdRaw(spreadsheetId, plan.cellUpdates);
  }

  for (const tab of DELETE_TAB_ORDER) {
    const ids = plan.deletes[tab];
    if (ids && ids.length > 0) {
      await deleteRowsById(spreadsheetId, tab, ids);
    }
  }

  if (Object.keys(plan.metaPatch).length > 0) {
    await patchMetaKeysRaw(spreadsheetId, plan.metaPatch);
  }
}

/**
 * Best-effort executes deferred Google Drive folder/file side-effects AFTER 3-way merge confirms Sheets state.
 */
export async function executeConfirmedDriveOps(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  ops: readonly PendingDriveOp[],
): Promise<void> {
  if (workspace.mode !== 'google' || ops.length === 0) return;

  for (const op of ops) {
    try {
      if (op.kind === 'trash_order_folder') {
        if (op.folderId && !op.folderId.startsWith('mem_')) {
          await trashDriveFile(op.folderId);
        }
      } else if (op.kind === 'trash_attachment_file') {
        if (op.fileId && !op.fileId.startsWith('mem_')) {
          await trashDriveFile(op.fileId);
        }
      } else if (op.kind === 'rename_order_folder') {
        const order = snapshot.orders.find((o) => o.order_id === op.orderId);
        const folderId = order?.attachments_folder_id || op.folderId;
        if (order && folderId && !folderId.startsWith('mem_')) {
          const canonicalMerchant = resolveCanonicalMerchantForFolder(order, snapshot.entities);
          await renameDriveFile(folderId, buildOrderAttachmentsFolderName(order, canonicalMerchant));
        }
      } else if (op.kind === 'rename_attachment_file') {
        const att = snapshot.attachments.find((a) => a.attachment_id === op.attachmentId);
        const fileId = att?.drive_file_id || op.fileId;
        if (att && fileId && !fileId.startsWith('mem_') && att.file_name) {
          await renameDriveFile(fileId, att.file_name);
        }
      }
    } catch {
      // Collaborators under drive.file may lack rename/trash permission on owner files
    }
  }
}

/**
 * Persists undo-restored orders, shipments, returns, items, and rebound foreign keys to Google Sheets.
 */
export async function persistRestoredRecordsRemote(
  spreadsheetId: string,
  payload: {
    orders: readonly OrderRecord[];
    shipments: readonly ShipmentRecord[];
    returns: readonly ReturnRecord[];
    items: readonly ItemRecord[];
    reboundCellPatches: CellPatchById[];
  },
): Promise<void> {
  if (payload.orders.length > 0) {
    await appendRecordsRaw(spreadsheetId, 'Orders', payload.orders.map(orderRecordToMap));
  }
  if (payload.shipments.length > 0) {
    await appendRecordsRaw(spreadsheetId, 'Shipments', payload.shipments.map(shipmentRecordToMap));
  }
  if (payload.returns.length > 0) {
    await appendRecordsRaw(spreadsheetId, 'Returns', payload.returns.map(returnRecordToMap));
  }
  if (payload.items.length > 0) {
    await appendRecordsRaw(spreadsheetId, 'Items', payload.items.map(itemRecordToMap));
  }
  if (payload.reboundCellPatches.length > 0) {
    await updateCellsByIdRaw(spreadsheetId, payload.reboundCellPatches);
  }
}

export type { CellPatchById };

/**
 * Persists a newly created order, its items, newly minted catalog entities, and `_Meta` updates
 * on the fast direct-remote optimistic path without `src/store/` importing `sheetsClient`.
 */
export async function persistDirectNewOrderRemote(
  spreadsheetId: string,
  preSnap: DatabaseSnapshot,
  nextSnap: DatabaseSnapshot,
  orderId: string,
): Promise<void> {
  const order = nextSnap.orders.find((o) => o.order_id === orderId);
  if (!order) return;
  const items = nextSnap.items.filter((i) => i.order_id === orderId);
  const prevEntityIds = new Set((preSnap.entities ?? []).map((e) => e.entity_id));
  const createdEntities = (nextSnap.entities ?? []).filter(
    (e) => !prevEntityIds.has(e.entity_id),
  );
  if (createdEntities.length > 0) {
    await appendRecordsRaw(spreadsheetId, 'Entities', createdEntities.map(entityRecordToMap));
  }
  await appendRecordsRaw(spreadsheetId, 'Orders', [orderRecordToMap(order)]);
  if (items.length > 0) {
    await appendRecordsRaw(spreadsheetId, 'Items', items.map(itemRecordToMap));
  }
  const { metaPatch } = buildRemoteWritePlan(preSnap, nextSnap);
  if (Object.keys(metaPatch).length > 0) {
    await patchMetaKeysRaw(spreadsheetId, metaPatch);
  }
}

export async function persistDirectSnapshotDiffRemote(
  spreadsheetId: string,
  preSnap: DatabaseSnapshot,
  nextSnap: DatabaseSnapshot,
): Promise<void> {
  const plan = buildRemoteWritePlan(preSnap, nextSnap);
  await executeRemoteWritePlan(spreadsheetId, plan);
}

export async function persistDirectUpdateOrderRemote(
  workspace: WorkspaceDescriptor,
  preSnap: DatabaseSnapshot,
  nextSnap: DatabaseSnapshot,
  orderId: string,
): Promise<void> {
  const plan = buildRemoteWritePlan(preSnap, nextSnap);
  await executeRemoteWritePlan(workspace.id, plan);
  if (workspace.mode !== 'google') return;
  const prevOrder = preSnap.orders.find((o) => o.order_id === orderId);
  const nextOrder = nextSnap.orders.find((o) => o.order_id === orderId);
  if (prevOrder && nextOrder) {
    await syncSingleOrderDriveFolderOnUpdate(
      prevOrder,
      nextOrder,
      preSnap.entities,
      nextSnap.entities,
    );
  }
}

export async function persistDirectAddedItemsRemote(
  spreadsheetId: string,
  items: readonly ItemRecord[],
): Promise<void> {
  if (items.length > 0) {
    await appendRecordsRaw(spreadsheetId, 'Items', items.map(itemRecordToMap));
  }
}

/**
 * Service-layer Drive helpers for Applications root folder discovery, creation, and retagging
 * so `src/store/` never imports `driveClient` directly.
 */
export async function findGoogleApplicationsFolder(email?: string) {
  return findApplicationsFolder(email);
}

export async function ensureGoogleApplicationsFolder(email?: string) {
  return ensureApplicationsFolder(email);
}

export async function retagGoogleApplicationsFolder(
  previousFolderId: string | undefined,
  nextFolderId: string,
): Promise<void> {
  if (previousFolderId && previousFolderId !== nextFolderId) {
    try {
      await untagApplicationsFolder(previousFolderId);
    } catch {
      // Ignore if previous folder is no longer accessible or editable
    }
  }
  try {
    await tagApplicationsFolder(nextFolderId);
  } catch {
    // Ignore if user lacks metadata edit permission on the bound folder
  }
}
