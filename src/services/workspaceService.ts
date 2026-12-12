import type {
  AttachmentCategory,
  AttachmentRecord,
  AttachmentTargetType,
  DatabaseMeta,
  DatabaseSnapshot,
  EntityRecord,
  EntityType,
  ItemDecision,
  ItemRecord,
  MismatchReconciliationIssue,
  OrderRecord,
  OrderStatusOverride,
  ReturnMethod,
  ReturnRecord,
  ReturnStatus,
  ReturnWindowAnchor,
  SchemaMigrationStatus,
  ShipmentRecord,
  ShipmentStatus,
  UnlinkedReconciliationIssue,
  WorkspaceDescriptor,
} from '../types/domain';
import { createId, nowIso, todayDateString } from '../lib/id';
import { detectCarrier, normalizeTrackingUrl } from '../lib/carrier';
import { compressImageToDataUrl, compressImageToFile } from '../lib/itemImage';
import type { ParsedMarkdownOrder } from '../lib/markdownImporter';
import {
  buildWorkspaceAppUrl,
  buildWorkspaceReadmeContent,
  type WorkspaceLinkParams,
} from '../lib/workspaceUrl';
import {
  createSpreadsheetInFolder,
  createSubfolder,
  createTextFileInFolder,
  discoverAppDatabases,
  DriveApiError,
  ensureApplicationsFolder,
  findApplicationsFolder,
  getDriveFileMetadata,
  getDriveFolderUrl,
  getDrivePreviewUrl,
  getSpreadsheetEditUrl,
  moveDriveFile,
  renameDriveFile,
  trashDriveFile,
  tryGetDriveFileMetadata,
  uploadFileToFolder,
  type DriveFileMeta,
} from '../lib/google/driveClient';
import {
  APP_ROLE_ATTACHMENTS_ROOT,
  APP_ROLE_IMAGES_ROOT,
  APP_ROLE_KEY,
  APP_ROLE_ORDER_ATTACHMENTS,
  APP_ROLE_README_FILE,
  APP_ROLE_WORKSPACE_ROOT,
  DEFAULT_DB_FOLDER_NAME,
  getSavedApplicationsFolder,
  type SavedApplicationsFolder,
} from '../lib/google/config';
import {
  allocateDeterministicEntityId,
  attachmentRecordToMap,
  buildEntityMap,
  compareSchemaVersion,
  entityRecordToMap,
  isEntitiesInitialized,
  itemRecordToMap,
  makeIgnoredUnlinkedKey,
  normalizeEntityName,
  orderRecordToMap,
  planEntityRowDeduplication,
  recordMatchesEntity,
  returnRecordToMap,
  SCHEMA_VERSION,
  shipmentRecordToMap,
  type SheetCellValue,
} from '../lib/google/schema';
import {
  appendRecordsRaw,
  deleteRowsById,
  deleteVerifiedDuplicateEntityRows,
  ensureEntitiesTab,
  ensureTrailingSchemaColumns,
  fetchCoreTabHeaders,
  fetchFullDatabase,
  fetchRawTabRows,
  getSpreadsheetStructure,
  hasAllCoreSchemaTabs,
  hasEntitiesTab,
  initializeDatabaseSpreadsheet,
  patchMetaKeysRaw,
  SheetsApiError,
  updateCellsByIdRaw,
  type CellPatchById,
} from '../lib/google/sheetsClient';

const RECENT_WORKSPACES_KEY = 'ordervault.recent.workspaces.v1';

export class WorkspaceAccessError extends Error {
  code: 'NO_ACCESS' | 'NOT_FOUND' | 'READ_ONLY_UNINIT';
  status: number;
  link: WorkspaceLinkParams;

  constructor(
    code: 'NO_ACCESS' | 'NOT_FOUND' | 'READ_ONLY_UNINIT',
    status: number,
    link: WorkspaceLinkParams,
    message: string,
  ) {
    super(message);
    this.name = 'WorkspaceAccessError';
    this.code = code;
    this.status = status;
    this.link = link;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

function mapToWorkspaceAccessError(err: unknown, link: WorkspaceLinkParams): unknown {
  if (err instanceof DriveApiError || err instanceof SheetsApiError) {
    if (err.status === 403) {
      return new WorkspaceAccessError('NO_ACCESS', 403, link, err.message);
    }
    if (err.status === 404) {
      return new WorkspaceAccessError('NOT_FOUND', 404, link, err.message);
    }
  }
  return err;
}

export function loadRecentWorkspaces(): WorkspaceDescriptor[] {
  try {
    const raw = localStorage.getItem(RECENT_WORKSPACES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as WorkspaceDescriptor[];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && item.mode === 'google' && item.id !== 'demo-local');
  } catch {
    return [];
  }
}

export function rememberWorkspace(ws: WorkspaceDescriptor): WorkspaceDescriptor[] {
  if (ws.mode !== 'google') return loadRecentWorkspaces();
  const existing = loadRecentWorkspaces().filter((item) => item.id !== ws.id);
  const next = [{ ...ws, lastOpenedAt: nowIso() }, ...existing].slice(0, 12);
  try {
    localStorage.setItem(RECENT_WORKSPACES_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function removeRecentWorkspace(workspaceId: string): WorkspaceDescriptor[] {
  const next = loadRecentWorkspaces().filter((item) => item.id !== workspaceId);
  try {
    localStorage.setItem(RECENT_WORKSPACES_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function createMemoryWorkspaceDescriptor(): WorkspaceDescriptor {
  return {
    id: 'memory-test-workspace',
    name: 'In-Memory Test Workspace',
    mode: 'memory',
    rootFolderId: 'mem_folder_root',
    attachmentsFolderId: 'mem_folder_attachments',
    imagesFolderId: 'mem_folder_images',
    canEdit: true,
    lastOpenedAt: nowIso(),
  };
}

// Deduplicates concurrent lazy `images/` creations per workspace and caches created folder IDs
// even if a subsequent `_Meta` sheet write fails (prevents orphaned duplicate `images/` folders).
const inFlightImagesFolderCreates = new Map<
  string,
  Promise<{ folderId: string; updatedMeta?: DatabaseMeta }>
>();
const cachedImagesFolderByWorkspace = new Map<string, string>();

export async function listGoogleAppWorkspaces(
  accountEmail?: string | null,
  knownAppsFolder?: SavedApplicationsFolder | null,
): Promise<WorkspaceDescriptor[]> {
  const files = await discoverAppDatabases();
  if (files.length === 0) return [];

  const savedApps = getSavedApplicationsFolder(accountEmail);
  const uniqueRootIds = Array.from(
    new Set(files.map((file) => file.parents?.[0]).filter((id): id is string => Boolean(id))),
  );

  const [appsFolderMeta, rootEntries] = await Promise.all([
    knownAppsFolder !== undefined
      ? Promise.resolve(knownAppsFolder)
      : findApplicationsFolder(accountEmail).catch(() => null),
    Promise.all(
      uniqueRootIds.map(async (id) => [id, await tryGetDriveFileMetadata(id)] as const),
    ),
  ]);

  const appsFolder = appsFolderMeta
    ? { id: appsFolderMeta.id, name: appsFolderMeta.name }
    : savedApps;

  const rootMetaMap = new Map<string, DriveFileMeta | null>(rootEntries);

  const uniqueParentIds = Array.from(
    new Set(
      Array.from(rootMetaMap.values())
        .map((meta) => meta?.parents?.[0])
        .filter(
          (id): id is string =>
            typeof id === 'string' &&
            id.length > 0 &&
            id !== appsFolder?.id &&
            !rootMetaMap.has(id),
        ),
    ),
  );

  const parentMetaMap = new Map<string, DriveFileMeta | null>();
  if (uniqueParentIds.length > 0) {
    const parentEntries = await Promise.all(
      uniqueParentIds.map(async (id) => [id, await tryGetDriveFileMetadata(id)] as const),
    );
    for (const [id, meta] of parentEntries) {
      parentMetaMap.set(id, meta);
    }
  }

  return files.map((file) => {
    const rootFolderId = file.parents?.[0];
    const rootMeta = rootFolderId ? rootMetaMap.get(rootFolderId) ?? null : null;
    const isDedicatedRoot = rootMeta?.appProperties?.[APP_ROLE_KEY] === APP_ROLE_WORKSPACE_ROOT;
    const parentFolderId = rootMeta?.parents?.[0];

    let parentFolderName: string | undefined;
    if (parentFolderId) {
      if (appsFolder && parentFolderId === appsFolder.id) {
        parentFolderName = appsFolder.name;
      } else {
        parentFolderName =
          rootMetaMap.get(parentFolderId)?.name ?? parentMetaMap.get(parentFolderId)?.name;
      }
    }

    // M3: Derive rename / move / trash / share capabilities directly from Drive ACL metadata
    const aclSource = isDedicatedRoot ? rootMeta : file;
    const isOwner = isDedicatedRoot
      ? rootMeta?.ownedByMe ?? file.ownedByMe
      : file.ownedByMe ?? rootMeta?.ownedByMe;

    return {
      id: file.id,
      name: isDedicatedRoot && rootMeta?.name ? rootMeta.name : file.name,
      mode: 'google',
      rootFolderId,
      rootFolderName: rootMeta?.name,
      isDedicatedRootFolder: isDedicatedRoot,
      parentFolderId,
      parentFolderName,
      isOwner,
      isShared: Boolean(file.shared || rootMeta?.shared),
      canEdit: file.capabilities?.canEdit ?? false,
      canRename: aclSource?.capabilities?.canRename,
      canMove: isDedicatedRoot ? rootMeta?.capabilities?.canMoveItemWithinDrive : false,
      canTrash: aclSource?.capabilities?.canTrash,
      canShare: aclSource?.capabilities?.canShare,
      webViewLink: file.webViewLink,
      lastOpenedAt: file.modifiedTime || nowIso(),
    };
  });
}

export async function createGoogleWorkspace(options: {
  locationMode: 'applications' | 'custom';
  customParentFolder?: { id: string; name: string };
  folderName: string;
  includeReadme?: boolean;
  accountEmail?: string | null;
}): Promise<{
  workspace: WorkspaceDescriptor;
  snapshot: DatabaseSnapshot;
  appUrl: string;
  parentFolder: { id: string; name: string };
}> {
  let parentFolder: { id: string; name: string };
  if (options.locationMode === 'applications') {
    const apps = await ensureApplicationsFolder(options.accountEmail);
    parentFolder = { id: apps.id, name: apps.name };
  } else {
    if (!options.customParentFolder?.id) {
      throw new Error('Please choose a parent folder in Google Drive first.');
    }
    parentFolder = {
      id: options.customParentFolder.id,
      name: options.customParentFolder.name,
    };
  }

  const cleanFolderName = options.folderName.trim() || DEFAULT_DB_FOLDER_NAME;
  const rootFolder = await createSubfolder(
    parentFolder.id,
    cleanFolderName,
    APP_ROLE_WORKSPACE_ROOT,
  );

  const [sheetFile, imagesFolder, attachmentsFolder] = await Promise.all([
    createSpreadsheetInFolder(rootFolder.id, `${cleanFolderName} (DB)`),
    createSubfolder(rootFolder.id, 'images', APP_ROLE_IMAGES_ROOT),
    createSubfolder(rootFolder.id, 'attachments', APP_ROLE_ATTACHMENTS_ROOT),
  ]);

  const meta = await initializeDatabaseSpreadsheet(sheetFile.id, {
    rootFolderId: rootFolder.id,
    attachmentsFolderId: attachmentsFolder.id,
    imagesFolderId: imagesFolder.id,
  });

  const appUrl = buildWorkspaceAppUrl({
    sheetId: sheetFile.id,
    folderId: rootFolder.id,
    imagesFolderId: imagesFolder.id,
    attachmentsFolderId: attachmentsFolder.id,
    name: cleanFolderName,
  });

  if (options.includeReadme !== false) {
    try {
      await createTextFileInFolder(
        rootFolder.id,
        'README.txt',
        buildWorkspaceReadmeContent({
          dbName: cleanFolderName,
          appUrl,
          sheetUrl: getSpreadsheetEditUrl(sheetFile.id),
          folderUrl: getDriveFolderUrl(rootFolder.id),
          createdAt: meta.created_at,
        }),
        APP_ROLE_README_FILE,
      );
    } catch {
      // Best-effort: do not fail entire DB creation if README creation fails
    }
  }

  const workspace: WorkspaceDescriptor = {
    id: sheetFile.id,
    name: cleanFolderName,
    mode: 'google',
    rootFolderId: rootFolder.id,
    rootFolderName: rootFolder.name,
    imagesFolderId: imagesFolder.id,
    attachmentsFolderId: attachmentsFolder.id,
    parentFolderId: parentFolder.id,
    parentFolderName: parentFolder.name,
    webViewLink: sheetFile.webViewLink,
    canEdit: sheetFile.capabilities?.canEdit ?? true,
    canRename: true,
    canMove: true,
    canTrash: true,
    canShare: true,
    isOwner: true,
    isDedicatedRootFolder: true,
    isShared: false,
    lastOpenedAt: nowIso(),
  };

  const snapshot: DatabaseSnapshot = {
    meta,
    orders: [],
    items: [],
    shipments: [],
    returns: [],
    attachments: [],
    entities: [],
    hasEntitiesTab: true,
  };

  rememberWorkspace(workspace);
  return { workspace, snapshot, appUrl, parentFolder };
}

function computeFkBackfillForSnapshot(
  snapshot: DatabaseSnapshot,
  entities: readonly EntityRecord[],
): {
  backfillPatches: CellPatchById[];
  orders: OrderRecord[];
  shipments: ShipmentRecord[];
  returns: ReturnRecord[];
} {
  const byTypeAndNorm = new Map<string, EntityRecord>();
  for (const e of entities) {
    const key = `${e.entity_type}\u0000${normalizeEntityName(e.normalized_name || e.name)}`;
    const prev = byTypeAndNorm.get(key);
    if (!prev || (prev.status === 'archived' && e.status === 'active')) {
      byTypeAndNorm.set(key, e);
    }
  }

  const backfillPatches: CellPatchById[] = [];

  const orders = snapshot.orders.map((order) => {
    let nextOrder = order;
    const cells: Record<string, SheetCellValue> = {};

    const rawMerchant = (order.merchant_raw ?? order.merchant ?? '').trim();
    if (!(order.merchant_id ?? '').trim() && rawMerchant) {
      const match = byTypeAndNorm.get(`merchant\u0000${normalizeEntityName(rawMerchant)}`);
      if (match) {
        cells.merchant_id = match.entity_id;
        if (rawMerchant !== match.name) {
          cells.merchant = match.name;
        }
        nextOrder = {
          ...nextOrder,
          merchant: match.name,
          merchant_id: match.entity_id,
          merchant_raw: match.name,
        };
      }
    }

    const rawCard = (order.card_raw ?? order.card ?? '').trim();
    if (!(order.payment_card_id ?? '').trim() && rawCard) {
      const match = byTypeAndNorm.get(`payment_card\u0000${normalizeEntityName(rawCard)}`);
      if (match) {
        cells.payment_card_id = match.entity_id;
        if (rawCard !== match.name) {
          cells.card = match.name;
        }
        nextOrder = {
          ...nextOrder,
          card: match.name,
          payment_card_id: match.entity_id,
          card_raw: match.name,
        };
      }
    }

    if (Object.keys(cells).length > 0) {
      backfillPatches.push({ tab: 'Orders', id: order.order_id, cells });
    }
    return nextOrder;
  });

  const shipments = snapshot.shipments.map((shipment) => {
    const rawCarrier = (shipment.carrier_raw ?? shipment.carrier ?? '').trim();
    if (!(shipment.carrier_id ?? '').trim() && rawCarrier) {
      const match = byTypeAndNorm.get(`carrier\u0000${normalizeEntityName(rawCarrier)}`);
      if (match) {
        const cells: Record<string, SheetCellValue> = { carrier_id: match.entity_id };
        if (rawCarrier !== match.name) {
          cells.carrier = match.name;
        }
        backfillPatches.push({ tab: 'Shipments', id: shipment.shipment_id, cells });
        return {
          ...shipment,
          carrier: match.name,
          carrier_id: match.entity_id,
          carrier_raw: match.name,
        };
      }
    }
    return shipment;
  });

  const returns = snapshot.returns.map((ret) => {
    const rawCarrier = (ret.carrier_raw ?? ret.carrier ?? '').trim();
    if (!(ret.carrier_id ?? '').trim() && rawCarrier) {
      const match = byTypeAndNorm.get(`carrier\u0000${normalizeEntityName(rawCarrier)}`);
      if (match) {
        const cells: Record<string, SheetCellValue> = { carrier_id: match.entity_id };
        if (rawCarrier !== match.name) {
          cells.carrier = match.name;
        }
        backfillPatches.push({ tab: 'Returns', id: ret.return_id, cells });
        return {
          ...ret,
          carrier: match.name,
          carrier_id: match.entity_id,
          carrier_raw: match.name,
        };
      }
    }
    return ret;
  });

  return { backfillPatches, orders, shipments, returns };
}

/**
 * Pure deterministic planner for migrating legacy v1.0-v1.4 spreadsheets into Schema v1.5 `Entities`.
 * Collects unique merchants, carriers, and payment cards from records + legacy `_Meta.saved_*`,
 * allocates deterministic hash IDs with collision guard, and prepares targeted FK backfill patches.
 */
export function buildLegacyEntitiesMigrationPlan(
  snapshot: DatabaseSnapshot,
  timestamp = nowIso(),
): {
  newEntities: EntityRecord[];
  allEntities: EntityRecord[];
  backfillPatches: CellPatchById[];
  nextSnapshot: DatabaseSnapshot;
} {
  type NameStats = {
    preferredName: string;
    casingCounts: Map<string, number>;
    bestCount: number;
  };
  const buckets: Record<EntityType, Map<string, NameStats>> = {
    merchant: new Map(),
    carrier: new Map(),
    payment_card: new Map(),
  };

  const observeName = (type: EntityType, raw: string | undefined, weight: number) => {
    const clean = (raw ?? '').trim();
    if (!clean) return;
    const norm = normalizeEntityName(clean);
    if (!norm) return;
    const bucket = buckets[type];
    const existing = bucket.get(norm);
    if (!existing) {
      const casingCounts = new Map<string, number>([[clean, weight]]);
      bucket.set(norm, { preferredName: clean, casingCounts, bestCount: weight });
      return;
    }
    const nextCount = (existing.casingCounts.get(clean) ?? 0) + weight;
    existing.casingCounts.set(clean, nextCount);
    if (nextCount > existing.bestCount) {
      existing.bestCount = nextCount;
      existing.preferredName = clean;
    }
  };

  for (const order of snapshot.orders) {
    observeName('merchant', order.merchant_raw ?? order.merchant, 1);
    observeName('payment_card', order.card_raw ?? order.card, 1);
  }
  for (const shipment of snapshot.shipments) {
    observeName('carrier', shipment.carrier_raw ?? shipment.carrier, 1);
  }
  for (const ret of snapshot.returns) {
    observeName('carrier', ret.carrier_raw ?? ret.carrier, 1);
  }
  for (const m of snapshot.meta.saved_merchants ?? []) {
    observeName('merchant', m, 0);
  }
  for (const c of snapshot.meta.saved_cards ?? []) {
    observeName('payment_card', c, 0);
  }
  for (const car of snapshot.meta.saved_carriers ?? []) {
    observeName('carrier', car, 0);
  }

  const allEntities: EntityRecord[] = [...(snapshot.entities ?? [])];
  const newEntities: EntityRecord[] = [];

  for (const entityType of ['merchant', 'carrier', 'payment_card'] as const) {
    const entries = Array.from(buckets[entityType].entries()).sort(([a], [b]) =>
      a.localeCompare(b),
    );
    for (const [norm, stats] of entries) {
      const exists = allEntities.some(
        (e) =>
          e.entity_type === entityType &&
          normalizeEntityName(e.normalized_name || e.name) === norm,
      );
      if (exists) continue;
      const entityId = allocateDeterministicEntityId(entityType, norm, allEntities);
      const created: EntityRecord = {
        entity_id: entityId,
        entity_type: entityType,
        name: stats.preferredName,
        normalized_name: norm,
        status: 'active',
        notes: '',
        created_at: timestamp,
        updated_at: timestamp,
      };
      allEntities.push(created);
      newEntities.push(created);
    }
  }

  const { backfillPatches, orders, shipments, returns } = computeFkBackfillForSnapshot(
    snapshot,
    allEntities,
  );

  const nextSnapshot: DatabaseSnapshot = {
    ...snapshot,
    meta: {
      ...snapshot.meta,
      schema_version: SCHEMA_VERSION,
      updated_at: timestamp,
    },
    orders,
    shipments,
    returns,
    entities: allEntities,
    hasEntitiesTab: true,
  };

  return { newEntities, allEntities, backfillPatches, nextSnapshot };
}

/**
 * Remaps any references pointing to losing duplicate entity IDs and physically deletes
 * concurrent duplicate rows from the `Entities` sheet tab in descending row order.
 */
export async function deduplicateEntitiesInSheet(
  spreadsheetId: string,
  rawEntitiesRows: unknown[][] | undefined,
  currentSnapshot: DatabaseSnapshot,
): Promise<DatabaseSnapshot> {
  const plan = planEntityRowDeduplication(rawEntitiesRows);
  const remapKeys = Object.keys(plan.remapEntityIds);
  if (plan.duplicateRowNumbers.length === 0 && remapKeys.length === 0) {
    return {
      ...currentSnapshot,
      entities: plan.keepEntities.length > 0 ? plan.keepEntities : currentSnapshot.entities,
    };
  }

  const winnerById = buildEntityMap(plan.keepEntities);
  const remapPatches: CellPatchById[] = [];
  let nextOrders = currentSnapshot.orders;
  let nextShipments = currentSnapshot.shipments;
  let nextReturns = currentSnapshot.returns;

  if (remapKeys.length > 0) {
    nextOrders = currentSnapshot.orders.map((order) => {
      let updated = order;
      const cells: Record<string, SheetCellValue> = {};

      const remappedMerchantId = order.merchant_id
        ? plan.remapEntityIds[order.merchant_id]
        : undefined;
      if (remappedMerchantId) {
        const winner = winnerById.get(remappedMerchantId);
        cells.merchant_id = remappedMerchantId;
        if (winner) {
          cells.merchant = winner.name;
          updated = {
            ...updated,
            merchant_id: remappedMerchantId,
            merchant: winner.name,
            merchant_raw: winner.name,
          };
        } else {
          updated = { ...updated, merchant_id: remappedMerchantId };
        }
      }

      const remappedCardId = order.payment_card_id
        ? plan.remapEntityIds[order.payment_card_id]
        : undefined;
      if (remappedCardId) {
        const winner = winnerById.get(remappedCardId);
        cells.payment_card_id = remappedCardId;
        if (winner) {
          cells.card = winner.name;
          updated = {
            ...updated,
            payment_card_id: remappedCardId,
            card: winner.name,
            card_raw: winner.name,
          };
        } else {
          updated = { ...updated, payment_card_id: remappedCardId };
        }
      }

      if (Object.keys(cells).length > 0) {
        remapPatches.push({ tab: 'Orders', id: order.order_id, cells });
      }
      return updated;
    });

    nextShipments = currentSnapshot.shipments.map((s) => {
      const remappedCarrierId = s.carrier_id ? plan.remapEntityIds[s.carrier_id] : undefined;
      if (!remappedCarrierId) return s;
      const winner = winnerById.get(remappedCarrierId);
      const cells: Record<string, SheetCellValue> = { carrier_id: remappedCarrierId };
      if (winner) cells.carrier = winner.name;
      remapPatches.push({ tab: 'Shipments', id: s.shipment_id, cells });
      return {
        ...s,
        carrier_id: remappedCarrierId,
        carrier: winner ? winner.name : s.carrier,
        carrier_raw: winner ? winner.name : s.carrier_raw,
      };
    });

    nextReturns = currentSnapshot.returns.map((r) => {
      const remappedCarrierId = r.carrier_id ? plan.remapEntityIds[r.carrier_id] : undefined;
      if (!remappedCarrierId) return r;
      const winner = winnerById.get(remappedCarrierId);
      const cells: Record<string, SheetCellValue> = { carrier_id: remappedCarrierId };
      if (winner) cells.carrier = winner.name;
      remapPatches.push({ tab: 'Returns', id: r.return_id, cells });
      return {
        ...r,
        carrier_id: remappedCarrierId,
        carrier: winner ? winner.name : r.carrier,
        carrier_raw: winner ? winner.name : r.carrier_raw,
      };
    });

    if (remapPatches.length > 0) {
      await updateCellsByIdRaw(spreadsheetId, remapPatches, { strictColumns: true });
    }
  }

  if (plan.plannedDeletes.length > 0) {
    await deleteVerifiedDuplicateEntityRows(spreadsheetId, plan.plannedDeletes);
  }

  return {
    ...currentSnapshot,
    orders: nextOrders,
    shipments: nextShipments,
    returns: nextReturns,
    entities: plan.keepEntities,
  };
}

/**
 * Executes idempotent legacy v1.0-v1.4 -> v1.5 migration on a Google Spreadsheet:
 * 1. Appends missing deterministic-hash Entity rows.
 * 2. Re-reads live `Entities` and physically deletes any concurrent duplicate rows (re-verified live).
 * 3. Backfills `merchant_id`, `payment_card_id`, `carrier_id` using targeted cell updates (strict columns).
 * 4. Patches ONLY `_Meta.schema_version` & `updated_at` (leaving legacy `_Meta.saved_*` frozen).
 */
export async function migrateLegacySnapshotToEntities(
  spreadsheetId: string,
  currentSnapshot: DatabaseSnapshot,
): Promise<DatabaseSnapshot> {
  const now = nowIso();
  const plan = buildLegacyEntitiesMigrationPlan(currentSnapshot, now);

  if (plan.newEntities.length > 0) {
    await appendRecordsRaw(
      spreadsheetId,
      'Entities',
      plan.newEntities.map(entityRecordToMap),
    );
  }

  // Re-read live Entities tab to catch and physically delete any concurrent duplicate appends
  const liveEntityRows = await fetchRawTabRows(spreadsheetId, 'Entities');
  const dedupedSnapshot = await deduplicateEntitiesInSheet(
    spreadsheetId,
    liveEntityRows,
    currentSnapshot,
  );

  const { backfillPatches, orders, shipments, returns } = computeFkBackfillForSnapshot(
    dedupedSnapshot,
    dedupedSnapshot.entities,
  );

  if (backfillPatches.length > 0) {
    await updateCellsByIdRaw(spreadsheetId, backfillPatches, { strictColumns: true });
  }

  await patchMetaKeysRaw(spreadsheetId, {
    schema_version: SCHEMA_VERSION,
    updated_at: now,
  });

  return {
    ...dedupedSnapshot,
    meta: {
      ...dedupedSnapshot.meta,
      schema_version: SCHEMA_VERSION,
      updated_at: now,
    },
    orders,
    shipments,
    returns,
    hasEntitiesTab: true,
    schemaMigrationStatus: { status: 'ok' },
  };
}

function isSessionExpiredError(err: unknown): boolean {
  return err instanceof Error && err.message.startsWith('SESSION_EXPIRED:');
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
  let structure: Awaited<ReturnType<typeof getSpreadsheetStructure>>;
  try {
    [driveMeta, structure] = await Promise.all([
      getDriveFileMetadata(spreadsheetId),
      getSpreadsheetStructure(spreadsheetId),
    ]);
  } catch (err) {
    throw mapToWorkspaceAccessError(err, link);
  }

  const driveCanEdit = driveMeta.capabilities?.canEdit ?? false;
  let effectiveCanEdit = driveCanEdit;
  const rootFolderId = driveMeta.parents?.[0] ?? '';

  let entitiesTabAvailable = hasEntitiesTab(structure);
  let entitiesTabJustCreated = false;
  let coreHeadersValid = true;
  let schemaMigrationStatus: SchemaMigrationStatus = { status: 'ok' };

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
      entitiesTabAvailable = true;
    } catch (err) {
      throw mapToWorkspaceAccessError(err, link);
    }
  } else if (!driveCanEdit) {
    schemaMigrationStatus = entitiesTabAvailable
      ? { status: 'ok' }
      : { status: 'read_only_legacy' };
  } else {
    try {
      // Constraint 2: Validate all 6 core tabs' header prefixes BEFORE appending FK columns or creating Entities
      const coreHeaders = await fetchCoreTabHeaders(spreadsheetId);
      const colResult = await ensureTrailingSchemaColumns(spreadsheetId, structure, coreHeaders);
      if (!colResult.ok) {
        coreHeadersValid = false;
        schemaMigrationStatus = {
          status: 'header_validation_failed',
          reason: colResult.validation.mismatches.map((m) => m.reason).join(' '),
          mismatches: colResult.validation.mismatches.map((m) => ({
            tab: m.tab,
            reason: m.reason,
          })),
        };
      } else {
        const entResult = await ensureEntitiesTab(spreadsheetId, structure, coreHeaders);
        if (!entResult.ok) {
          coreHeadersValid = false;
          schemaMigrationStatus = {
            status: 'header_validation_failed',
            reason: entResult.validation.mismatches.map((m) => m.reason).join(' '),
            mismatches: entResult.validation.mismatches.map((m) => ({
              tab: m.tab,
              reason: m.reason,
            })),
          };
        } else {
          entitiesTabAvailable = true;
          entitiesTabJustCreated = entResult.created;
        }
      }
    } catch (err) {
      if (isSessionExpiredError(err)) {
        throw err;
      }
      // Best-effort schema upgrade failed (e.g. protected range, quota, transient error):
      // do not lock the user out — fall back to a read-only readable snapshot with explicit status.
      coreHeadersValid = false;
      effectiveCanEdit = false;
      schemaMigrationStatus = {
        status: 'migration_failed',
        reason: err instanceof Error ? err.message : String(err),
      };
    }
  }

  let snapshot: DatabaseSnapshot;
  let rawEntitiesRows: unknown[][] | undefined;
  try {
    ({ snapshot, rawEntitiesRows } = await fetchFullDatabase(spreadsheetId, {
      hasEntitiesTab: entitiesTabAvailable,
    }));
  } catch (err) {
    throw mapToWorkspaceAccessError(err, link);
  }

  // Gate ALL migration, backfill, and dedupe strictly on coreHeadersValid && effectiveCanEdit && entitiesTabAvailable
  if (effectiveCanEdit && coreHeadersValid && entitiesTabAvailable) {
    const needsLegacyMigration =
      entitiesTabJustCreated || compareSchemaVersion(snapshot.meta.schema_version, SCHEMA_VERSION) < 0;
    try {
      if (needsLegacyMigration) {
        snapshot = await migrateLegacySnapshotToEntities(spreadsheetId, snapshot);
      } else {
        const dupPlan = planEntityRowDeduplication(rawEntitiesRows);
        if (dupPlan.plannedDeletes.length > 0 || Object.keys(dupPlan.remapEntityIds).length > 0) {
          snapshot = await deduplicateEntitiesInSheet(spreadsheetId, rawEntitiesRows, snapshot);
        }
      }
    } catch (err) {
      if (isSessionExpiredError(err)) {
        throw err;
      }
      // Graceful fallback: keep the already-fetched readable snapshot in read-only mode
      effectiveCanEdit = false;
      schemaMigrationStatus = {
        status: 'migration_failed',
        reason: err instanceof Error ? err.message : String(err),
      };
    }
  }

  if (
    schemaMigrationStatus.status === 'header_validation_failed' ||
    schemaMigrationStatus.status === 'migration_failed'
  ) {
    snapshot = {
      ...snapshot,
      hasEntitiesTab: false,
      schemaMigrationStatus,
    };
  } else {
    snapshot = {
      ...snapshot,
      schemaMigrationStatus,
    };
  }

  const resolvedRootFolderId =
    snapshot.meta.root_folder_id || rootFolderId || linkHints?.folderId || '';
  const rootMeta = resolvedRootFolderId
    ? await tryGetDriveFileMetadata(resolvedRootFolderId)
    : null;
  const isDedicatedRoot = rootMeta?.appProperties?.[APP_ROLE_KEY] === APP_ROLE_WORKSPACE_ROOT;
  const parentFolderId = rootMeta?.parents?.[0];

  let parentFolderName: string | undefined;
  if (parentFolderId) {
    const savedApps = getSavedApplicationsFolder(accountEmail);
    if (savedApps && savedApps.id === parentFolderId) {
      parentFolderName = savedApps.name;
    } else {
      const parentMeta = await tryGetDriveFileMetadata(parentFolderId);
      parentFolderName = parentMeta?.name;
    }
  }

  const aclSource = isDedicatedRoot ? rootMeta : driveMeta;
  const isOwner = isDedicatedRoot
    ? rootMeta?.ownedByMe ?? driveMeta.ownedByMe
    : driveMeta.ownedByMe ?? rootMeta?.ownedByMe;

  const workspace: WorkspaceDescriptor = {
    id: spreadsheetId,
    name:
      isDedicatedRoot && rootMeta?.name
        ? rootMeta.name
        : driveMeta.name ||
          structure.properties?.title ||
          linkHints?.name ||
          'Track My Order DB',
    mode: 'google',
    rootFolderId: resolvedRootFolderId,
    rootFolderName: rootMeta?.name,
    imagesFolderId:
      snapshot.meta.images_folder_id ||
      cachedImagesFolderByWorkspace.get(spreadsheetId) ||
      linkHints?.imagesFolderId ||
      '',
    attachmentsFolderId:
      snapshot.meta.attachments_folder_id || linkHints?.attachmentsFolderId || '',
    isDedicatedRootFolder: isDedicatedRoot,
    parentFolderId,
    parentFolderName,
    isOwner,
    isShared: Boolean(driveMeta.shared || rootMeta?.shared),
    webViewLink: driveMeta.webViewLink,
    canEdit: effectiveCanEdit,
    canRename: aclSource?.capabilities?.canRename,
    canMove: isDedicatedRoot ? rootMeta?.capabilities?.canMoveItemWithinDrive : false,
    canTrash: aclSource?.capabilities?.canTrash,
    canShare: aclSource?.capabilities?.canShare,
    lastOpenedAt: nowIso(),
  };

  rememberWorkspace(workspace);
  return { workspace, snapshot };
}

export async function renameGoogleWorkspace(
  ws: WorkspaceDescriptor,
  newName: string,
): Promise<WorkspaceDescriptor> {
  const clean = newName.trim();
  if (!clean) {
    throw new Error('Database name cannot be empty.');
  }

  let updated: WorkspaceDescriptor;
  if (ws.rootFolderId && ws.isDedicatedRootFolder) {
    // L2: Execute sequentially and attempt rollback if the second rename fails
    const prevFolderName = ws.rootFolderName || ws.name;
    await renameDriveFile(ws.rootFolderId, clean);
    try {
      await renameDriveFile(ws.id, `${clean} (DB)`);
    } catch (sheetErr) {
      try {
        if (prevFolderName && prevFolderName !== clean) {
          await renameDriveFile(ws.rootFolderId, prevFolderName);
        }
      } catch {
        // Rollback failed; report partial rename clearly
        const partial: WorkspaceDescriptor = {
          ...ws,
          name: clean,
          rootFolderName: clean,
        };
        rememberWorkspace(partial);
        const detail = sheetErr instanceof Error ? sheetErr.message : String(sheetErr);
        throw new Error(
          `Folder renamed to "${clean}", but renaming the spreadsheet failed: ${detail}`,
        );
      }
      throw sheetErr;
    }

    updated = {
      ...ws,
      name: clean,
      rootFolderName: clean,
    };
  } else {
    await renameDriveFile(ws.id, clean);
    updated = {
      ...ws,
      name: clean,
    };
  }

  rememberWorkspace(updated);
  return updated;
}

export async function moveGoogleWorkspace(
  ws: WorkspaceDescriptor,
  targetParent: { id: string; name: string },
): Promise<WorkspaceDescriptor> {
  if (!ws.rootFolderId || !ws.isDedicatedRootFolder) {
    throw new Error(
      'FLAT_WORKSPACE_CANNOT_MOVE: This database does not have a dedicated folder. Move it directly in Google Drive.',
    );
  }

  // L1: Pass undefined so moveDriveFile always fetches live current parents from Drive
  await moveDriveFile(ws.rootFolderId, targetParent.id);

  const updated: WorkspaceDescriptor = {
    ...ws,
    parentFolderId: targetParent.id,
    parentFolderName: targetParent.name,
  };
  rememberWorkspace(updated);
  return updated;
}

export async function trashGoogleWorkspace(
  ws: WorkspaceDescriptor,
): Promise<{ trashedTarget: 'folder' | 'sheet' }> {
  if (ws.rootFolderId && ws.isDedicatedRootFolder) {
    await trashDriveFile(ws.rootFolderId);
    removeRecentWorkspace(ws.id);
    return { trashedTarget: 'folder' };
  }

  await trashDriveFile(ws.id);
  removeRecentWorkspace(ws.id);
  return { trashedTarget: 'sheet' };
}

function resolveOrStageEntity(
  entitiesPool: EntityRecord[],
  entityType: EntityType,
  rawName: string | undefined,
  explicitEntityId: string | undefined,
  now: string,
  allowCreate: boolean,
): { entity_id: string; name: string; created: EntityRecord | null } {
  const explicitId = (explicitEntityId ?? '').trim();
  const cleanName = (rawName ?? '').trim();

  if (explicitId) {
    const byId = entitiesPool.find(
      (e) => e.entity_id === explicitId && e.entity_type === entityType,
    );
    if (byId) {
      return { entity_id: byId.entity_id, name: byId.name, created: null };
    }
  }

  if (!cleanName) {
    return { entity_id: '', name: '', created: null };
  }

  const norm = normalizeEntityName(cleanName);
  const exactActive = entitiesPool.find(
    (e) =>
      e.entity_type === entityType &&
      e.status === 'active' &&
      normalizeEntityName(e.normalized_name || e.name) === norm,
  );
  if (exactActive) {
    return { entity_id: exactActive.entity_id, name: exactActive.name, created: null };
  }

  const exactAny = entitiesPool.find(
    (e) =>
      e.entity_type === entityType &&
      normalizeEntityName(e.normalized_name || e.name) === norm,
  );
  if (exactAny) {
    return { entity_id: exactAny.entity_id, name: exactAny.name, created: null };
  }

  if (!allowCreate) {
    return { entity_id: '', name: cleanName, created: null };
  }

  const entityId = allocateDeterministicEntityId(entityType, norm, entitiesPool);
  const created: EntityRecord = {
    entity_id: entityId,
    entity_type: entityType,
    name: cleanName,
    normalized_name: norm,
    status: 'active',
    notes: '',
    created_at: now,
    updated_at: now,
  };
  entitiesPool.push(created);
  return { entity_id: created.entity_id, name: created.name, created };
}

export interface NewItemInput {
  category?: string;
  name: string;
  variant?: string;
  sku?: string;
  size?: string;
  quantity?: number;
  unit_price?: number | null;
  image_url?: string;
  notes?: string;
}

export interface NewOrderInput {
  merchant: string;
  merchant_id?: string;
  title?: string;
  order_number: string;
  order_date: string;
  total_amount: number | null;
  card: string;
  payment_card_id?: string;
  return_window_days?: number | null;
  return_window_anchor?: ReturnWindowAnchor;
  return_deadline?: string;
  notes?: string;
  items: NewItemInput[];
}

export async function persistNewOrder(
  workspace: WorkspaceDescriptor,
  currentSnapshot: DatabaseSnapshot,
  input: NewOrderInput,
): Promise<{
  order: OrderRecord;
  items: ItemRecord[];
  nextMeta: DatabaseMeta;
  createdEntities: EntityRecord[];
}> {
  const now = nowIso();
  const orderId = createId('ord');
  const entitiesReady = isEntitiesInitialized(currentSnapshot);
  const entityPool: EntityRecord[] = [...(currentSnapshot.entities ?? [])];
  const createdEntities: EntityRecord[] = [];

  let merchantName = input.merchant.trim();
  let merchantId = (input.merchant_id ?? '').trim();
  let cardName = input.card.trim();
  let paymentCardId = (input.payment_card_id ?? '').trim();

  if (entitiesReady) {
    const resolvedMerchant = resolveOrStageEntity(
      entityPool,
      'merchant',
      merchantName,
      merchantId,
      now,
      true,
    );
    merchantName = resolvedMerchant.name;
    merchantId = resolvedMerchant.entity_id;
    if (resolvedMerchant.created) createdEntities.push(resolvedMerchant.created);

    const resolvedCard = resolveOrStageEntity(
      entityPool,
      'payment_card',
      cardName,
      paymentCardId,
      now,
      true,
    );
    cardName = resolvedCard.name;
    paymentCardId = resolvedCard.entity_id;
    if (resolvedCard.created) createdEntities.push(resolvedCard.created);
  }

  const order: OrderRecord = {
    order_id: orderId,
    merchant: merchantName,
    merchant_id: merchantId,
    merchant_raw: merchantName,
    title: (input.title ?? '').trim(),
    order_number: input.order_number.trim(),
    order_date: input.order_date.trim() || todayDateString(),
    total_amount: input.total_amount,
    card: cardName,
    payment_card_id: paymentCardId,
    card_raw: cardName,
    status_override: '',
    return_window_days:
      input.return_window_days && input.return_window_days > 0
        ? Math.round(input.return_window_days)
        : null,
    return_window_anchor: input.return_window_anchor ?? '',
    return_deadline: (input.return_deadline ?? '').trim(),
    attachments_folder_id: '',
    notes: (input.notes ?? '').trim(),
    created_at: now,
    updated_at: now,
  };

  const items: ItemRecord[] = input.items
    .filter((it) => it.name.trim())
    .map((it) => ({
      item_id: createId('itm'),
      order_id: orderId,
      category: (it.category ?? '').trim(),
      name: it.name.trim(),
      variant: (it.variant ?? '').trim(),
      sku: (it.sku ?? '').trim(),
      size: (it.size ?? '').trim(),
      quantity: Math.max(1, Math.round(it.quantity ?? 1)),
      unit_price:
        it.unit_price !== undefined && it.unit_price !== null && Number.isFinite(it.unit_price)
          ? it.unit_price
          : null,
      image_url: (it.image_url ?? '').trim(),
      shipment_id: '',
      decision: 'undecided',
      return_id: '',
      notes: (it.notes ?? '').trim(),
      updated_at: now,
    }));

  // Constraint 8: Freeze legacy `_Meta.saved_*` once `Entities` is initialized
  let nextMeta: DatabaseMeta = currentSnapshot.meta;
  const metaPatch: Record<string, string> = {};
  if (!entitiesReady) {
    const merchants = new Set(currentSnapshot.meta.saved_merchants);
    if (order.merchant) merchants.add(order.merchant);
    const cards = new Set(currentSnapshot.meta.saved_cards);
    if (order.card) cards.add(order.card);

    const merchantsChanged = merchants.size !== currentSnapshot.meta.saved_merchants.length;
    const cardsChanged = cards.size !== currentSnapshot.meta.saved_cards.length;
    if (merchantsChanged || cardsChanged) {
      const nextMerchants = Array.from(merchants);
      const nextCards = Array.from(cards);
      nextMeta = {
        ...currentSnapshot.meta,
        saved_merchants: nextMerchants,
        saved_cards: nextCards,
        updated_at: now,
      };
      if (merchantsChanged) metaPatch.saved_merchants = JSON.stringify(nextMerchants);
      if (cardsChanged) metaPatch.saved_cards = JSON.stringify(nextCards);
      metaPatch.updated_at = now;
    }
  } else if (createdEntities.length > 0 && (currentSnapshot.meta.ignored_unlinked?.length ?? 0) > 0) {
    const createdKeys = new Set(
      createdEntities.map((e) => makeIgnoredUnlinkedKey(e.entity_type, e.normalized_name)),
    );
    const filteredIgnored = (currentSnapshot.meta.ignored_unlinked ?? []).filter(
      (k) => !createdKeys.has(k),
    );
    if (filteredIgnored.length !== (currentSnapshot.meta.ignored_unlinked ?? []).length) {
      nextMeta = { ...currentSnapshot.meta, ignored_unlinked: filteredIgnored, updated_at: now };
      metaPatch.ignored_unlinked = JSON.stringify(filteredIgnored);
      metaPatch.updated_at = now;
    }
  }

  if (workspace.mode === 'google') {
    if (createdEntities.length > 0) {
      await appendRecordsRaw(
        workspace.id,
        'Entities',
        createdEntities.map(entityRecordToMap),
      );
    }
    await appendRecordsRaw(workspace.id, 'Orders', [orderRecordToMap(order)]);
    if (items.length > 0) {
      await appendRecordsRaw(workspace.id, 'Items', items.map(itemRecordToMap));
    }
    if (Object.keys(metaPatch).length > 0) {
      await patchMetaKeysRaw(workspace.id, metaPatch);
    }
  }

  return { order, items, nextMeta, createdEntities };
}

export async function persistUpdateOrder(
  workspace: WorkspaceDescriptor,
  currentSnapshot: DatabaseSnapshot,
  existing: OrderRecord,
  patch: {
    merchant?: string;
    merchant_id?: string;
    title?: string;
    order_number?: string;
    order_date?: string;
    total_amount?: number | null;
    card?: string;
    payment_card_id?: string;
    status_override?: OrderStatusOverride;
    return_window_days?: number | null;
    return_window_anchor?: ReturnWindowAnchor;
    return_deadline?: string;
    notes?: string;
  },
): Promise<{
  order: OrderRecord;
  nextMeta: DatabaseMeta;
  createdEntities: EntityRecord[];
}> {
  const now = nowIso();
  const entitiesReady = isEntitiesInitialized(currentSnapshot);
  const entityPool: EntityRecord[] = [...(currentSnapshot.entities ?? [])];
  const createdEntities: EntityRecord[] = [];
  const orderPatchCells: Record<string, SheetCellValue> = { updated_at: now };

  let nextMerchant = existing.merchant;
  let nextMerchantId = existing.merchant_id ?? '';
  let nextMerchantRaw = existing.merchant_raw;

  if (patch.merchant !== undefined || patch.merchant_id !== undefined) {
    const trimmedMerchant =
      patch.merchant !== undefined ? patch.merchant.trim() : existing.merchant;
    if (entitiesReady) {
      if (patch.merchant_id !== undefined && patch.merchant_id.trim()) {
        const resolved = resolveOrStageEntity(
          entityPool,
          'merchant',
          trimmedMerchant,
          patch.merchant_id,
          now,
          true,
        );
        nextMerchant = resolved.name;
        nextMerchantId = resolved.entity_id;
        nextMerchantRaw = resolved.name;
        if (resolved.created) createdEntities.push(resolved.created);
      } else if (patch.merchant !== undefined) {
        if (!trimmedMerchant) {
          nextMerchant = '';
          nextMerchantId = '';
          nextMerchantRaw = '';
        } else {
          const resolved = resolveOrStageEntity(
            entityPool,
            'merchant',
            trimmedMerchant,
            undefined,
            now,
            true,
          );
          nextMerchant = resolved.name;
          nextMerchantId = resolved.entity_id;
          nextMerchantRaw = resolved.name;
          if (resolved.created) createdEntities.push(resolved.created);
        }
      } else if (patch.merchant_id === '') {
        nextMerchantId = '';
      }
      orderPatchCells.merchant_id = nextMerchantId;
    } else {
      nextMerchant = trimmedMerchant;
      nextMerchantId = (patch.merchant_id ?? existing.merchant_id ?? '').trim();
      nextMerchantRaw = trimmedMerchant;
    }

    orderPatchCells.merchant = nextMerchant;
  }

  let nextCard = existing.card;
  let nextPaymentCardId = existing.payment_card_id ?? '';
  let nextCardRaw = existing.card_raw;

  if (patch.card !== undefined || patch.payment_card_id !== undefined) {
    const trimmedCard = patch.card !== undefined ? patch.card.trim() : existing.card;
    if (entitiesReady) {
      if (patch.payment_card_id !== undefined && patch.payment_card_id.trim()) {
        const resolved = resolveOrStageEntity(
          entityPool,
          'payment_card',
          trimmedCard,
          patch.payment_card_id,
          now,
          true,
        );
        nextCard = resolved.name;
        nextPaymentCardId = resolved.entity_id;
        nextCardRaw = resolved.name;
        if (resolved.created) createdEntities.push(resolved.created);
      } else if (patch.card !== undefined) {
        if (!trimmedCard) {
          nextCard = '';
          nextPaymentCardId = '';
          nextCardRaw = '';
        } else {
          const resolved = resolveOrStageEntity(
            entityPool,
            'payment_card',
            trimmedCard,
            undefined,
            now,
            true,
          );
          nextCard = resolved.name;
          nextPaymentCardId = resolved.entity_id;
          nextCardRaw = resolved.name;
          if (resolved.created) createdEntities.push(resolved.created);
        }
      } else if (patch.payment_card_id === '') {
        nextPaymentCardId = '';
      }
      orderPatchCells.payment_card_id = nextPaymentCardId;
    } else {
      nextCard = trimmedCard;
      nextPaymentCardId = (patch.payment_card_id ?? existing.payment_card_id ?? '').trim();
      nextCardRaw = trimmedCard;
    }

    orderPatchCells.card = nextCard;
  }

  const nextTitle = patch.title !== undefined ? patch.title.trim() : existing.title;
  const nextOrderNumber =
    patch.order_number !== undefined ? patch.order_number.trim() : existing.order_number;
  const nextOrderDate =
    patch.order_date !== undefined ? patch.order_date.trim() : existing.order_date;
  const nextTotalAmount =
    patch.total_amount !== undefined ? patch.total_amount : existing.total_amount;
  const nextStatusOverride =
    patch.status_override !== undefined ? patch.status_override : existing.status_override;
  const nextReturnWindowDays =
    patch.return_window_days !== undefined
      ? patch.return_window_days && patch.return_window_days > 0
        ? Math.round(patch.return_window_days)
        : null
      : existing.return_window_days;
  const nextReturnWindowAnchor =
    patch.return_window_anchor !== undefined
      ? patch.return_window_anchor
      : existing.return_window_anchor;
  const nextReturnDeadline =
    patch.return_deadline !== undefined ? patch.return_deadline.trim() : existing.return_deadline;
  const nextNotes = patch.notes !== undefined ? patch.notes.trim() : existing.notes;

  if (patch.title !== undefined) orderPatchCells.title = nextTitle;
  if (patch.order_number !== undefined) orderPatchCells.order_number = nextOrderNumber;
  if (patch.order_date !== undefined) orderPatchCells.order_date = nextOrderDate;
  if (patch.total_amount !== undefined) {
    orderPatchCells.total_amount = nextTotalAmount === null ? '' : nextTotalAmount;
  }
  if (patch.status_override !== undefined) orderPatchCells.status_override = nextStatusOverride;
  if (patch.return_window_days !== undefined) {
    orderPatchCells.return_window_days = nextReturnWindowDays === null ? '' : nextReturnWindowDays;
  }
  if (patch.return_window_anchor !== undefined) {
    orderPatchCells.return_window_anchor = nextReturnWindowAnchor;
  }
  if (patch.return_deadline !== undefined) orderPatchCells.return_deadline = nextReturnDeadline;
  if (patch.notes !== undefined) orderPatchCells.notes = nextNotes;

  const order: OrderRecord = {
    ...existing,
    merchant: nextMerchant,
    merchant_id: nextMerchantId,
    merchant_raw: nextMerchantRaw,
    title: nextTitle,
    order_number: nextOrderNumber,
    order_date: nextOrderDate,
    total_amount: nextTotalAmount,
    card: nextCard,
    payment_card_id: nextPaymentCardId,
    card_raw: nextCardRaw,
    status_override: nextStatusOverride,
    return_window_days: nextReturnWindowDays,
    return_window_anchor: nextReturnWindowAnchor,
    return_deadline: nextReturnDeadline,
    notes: nextNotes,
    updated_at: now,
  };

  // Constraint 8: Freeze legacy `_Meta.saved_*` once `Entities` is initialized
  let nextMeta: DatabaseMeta = currentSnapshot.meta;
  const metaPatch: Record<string, string> = {};
  if (!entitiesReady) {
    const merchants = new Set(currentSnapshot.meta.saved_merchants);
    if (order.merchant) merchants.add(order.merchant);
    const cards = new Set(currentSnapshot.meta.saved_cards);
    if (order.card) cards.add(order.card);

    const merchantsChanged = merchants.size !== currentSnapshot.meta.saved_merchants.length;
    const cardsChanged = cards.size !== currentSnapshot.meta.saved_cards.length;
    if (merchantsChanged || cardsChanged) {
      const nextMerchants = Array.from(merchants);
      const nextCards = Array.from(cards);
      nextMeta = {
        ...currentSnapshot.meta,
        saved_merchants: nextMerchants,
        saved_cards: nextCards,
        updated_at: now,
      };
      if (merchantsChanged) metaPatch.saved_merchants = JSON.stringify(nextMerchants);
      if (cardsChanged) metaPatch.saved_cards = JSON.stringify(nextCards);
      metaPatch.updated_at = now;
    }
  } else if (createdEntities.length > 0 && (currentSnapshot.meta.ignored_unlinked?.length ?? 0) > 0) {
    const createdKeys = new Set(
      createdEntities.map((e) => makeIgnoredUnlinkedKey(e.entity_type, e.normalized_name)),
    );
    const filteredIgnored = (currentSnapshot.meta.ignored_unlinked ?? []).filter(
      (k) => !createdKeys.has(k),
    );
    if (filteredIgnored.length !== (currentSnapshot.meta.ignored_unlinked ?? []).length) {
      nextMeta = { ...currentSnapshot.meta, ignored_unlinked: filteredIgnored, updated_at: now };
      metaPatch.ignored_unlinked = JSON.stringify(filteredIgnored);
      metaPatch.updated_at = now;
    }
  }

  if (workspace.mode === 'google') {
    if (createdEntities.length > 0) {
      await appendRecordsRaw(
        workspace.id,
        'Entities',
        createdEntities.map(entityRecordToMap),
      );
    }
    await updateCellsByIdRaw(workspace.id, [
      { tab: 'Orders', id: order.order_id, cells: orderPatchCells },
    ]);
    if (Object.keys(metaPatch).length > 0) {
      await patchMetaKeysRaw(workspace.id, metaPatch);
    }
  }

  return { order, nextMeta, createdEntities };
}

export async function persistAddItemsToOrder(
  workspace: WorkspaceDescriptor,
  orderId: string,
  newItems: NewItemInput[],
): Promise<ItemRecord[]> {
  const now = nowIso();
  const records: ItemRecord[] = newItems
    .filter((it) => it.name.trim())
    .map((it) => ({
      item_id: createId('itm'),
      order_id: orderId,
      category: (it.category ?? '').trim(),
      name: it.name.trim(),
      variant: (it.variant ?? '').trim(),
      sku: (it.sku ?? '').trim(),
      size: (it.size ?? '').trim(),
      quantity: Math.max(1, Math.round(it.quantity ?? 1)),
      unit_price:
        it.unit_price !== undefined && it.unit_price !== null && Number.isFinite(it.unit_price)
          ? it.unit_price
          : null,
      image_url: (it.image_url ?? '').trim(),
      shipment_id: '',
      decision: 'undecided',
      return_id: '',
      notes: (it.notes ?? '').trim(),
      updated_at: now,
    }));

  if (workspace.mode === 'google' && records.length > 0) {
    await appendRecordsRaw(workspace.id, 'Items', records.map(itemRecordToMap));
  }
  return records;
}

export async function persistUpdateItem(
  workspace: WorkspaceDescriptor,
  existing: ItemRecord,
  patch: Partial<
    Pick<
      ItemRecord,
      | 'category'
      | 'name'
      | 'variant'
      | 'sku'
      | 'size'
      | 'quantity'
      | 'unit_price'
      | 'image_url'
      | 'decision'
      | 'notes'
    >
  >,
  siblingItemsToSyncImage: ItemRecord[] = [],
): Promise<ItemRecord[]> {
  const now = nowIso();
  const nextImageUrl =
    patch.image_url !== undefined ? patch.image_url.trim() : existing.image_url;

  const updatedMain: ItemRecord = {
    ...existing,
    category: patch.category !== undefined ? patch.category.trim() : existing.category,
    name: patch.name !== undefined ? patch.name.trim() : existing.name,
    variant: patch.variant !== undefined ? patch.variant.trim() : existing.variant,
    sku: patch.sku !== undefined ? patch.sku.trim() : existing.sku,
    size: patch.size !== undefined ? patch.size.trim() : existing.size,
    quantity:
      patch.quantity !== undefined ? Math.max(1, Math.round(patch.quantity)) : existing.quantity,
    unit_price: patch.unit_price !== undefined ? patch.unit_price : existing.unit_price,
    image_url: nextImageUrl,
    decision: patch.decision !== undefined ? patch.decision : existing.decision,
    return_id:
      patch.decision !== undefined && patch.decision !== 'return' ? '' : existing.return_id,
    notes: patch.notes !== undefined ? patch.notes.trim() : existing.notes,
    updated_at: now,
  };

  const mainCells: Record<string, SheetCellValue> = { updated_at: now };
  if (patch.category !== undefined) mainCells.category = updatedMain.category;
  if (patch.name !== undefined) mainCells.name = updatedMain.name;
  if (patch.variant !== undefined) mainCells.variant = updatedMain.variant;
  if (patch.sku !== undefined) mainCells.sku = updatedMain.sku;
  if (patch.size !== undefined) mainCells.size = updatedMain.size;
  if (patch.quantity !== undefined) mainCells.quantity = updatedMain.quantity;
  if (patch.unit_price !== undefined) {
    mainCells.unit_price = updatedMain.unit_price === null ? '' : updatedMain.unit_price;
  }
  if (patch.image_url !== undefined) mainCells.image_url = updatedMain.image_url;
  if (patch.decision !== undefined) {
    mainCells.decision = updatedMain.decision;
    if (patch.decision !== 'return') {
      mainCells.return_id = '';
    }
  }
  if (patch.notes !== undefined) mainCells.notes = updatedMain.notes;

  const allUpdated: ItemRecord[] = [updatedMain];
  const cellUpdates: CellPatchById[] = [
    { tab: 'Items', id: updatedMain.item_id, cells: mainCells },
  ];

  if (patch.image_url !== undefined && siblingItemsToSyncImage.length > 0) {
    for (const sib of siblingItemsToSyncImage) {
      if (sib.item_id === existing.item_id) continue;
      allUpdated.push({
        ...sib,
        image_url: nextImageUrl,
        updated_at: now,
      });
      cellUpdates.push({
        tab: 'Items',
        id: sib.item_id,
        cells: { image_url: nextImageUrl, updated_at: now },
      });
    }
  }

  if (workspace.mode === 'google') {
    await updateCellsByIdRaw(workspace.id, cellUpdates);
  }
  return allUpdated;
}

/**
 * Uploads a product thumbnail image once:
 * - In Demo mode: compresses into a lightweight JPEG data URL for instant offline preview.
 * - In Google mode: compresses the image (<=400px, quality 0.70), uploads into `<root>/images/`
 *   (lazily creating `images/` if needed, or falling back to `attachments/` if unavailable),
 *   and returns `drive:<fileId>` so multiple sizes of the same product share one Drive file.
 */
export async function persistUploadItemImage(
  workspace: WorkspaceDescriptor,
  meta: DatabaseMeta,
  file: File,
  order?: OrderRecord,
): Promise<{
  imageUrl: string;
  updatedOrder?: OrderRecord;
  updatedMeta?: DatabaseMeta;
}> {
  if (workspace.mode !== 'google') {
    const dataUrl = await compressImageToDataUrl(file);
    return { imageUrl: dataUrl };
  }

  const now = nowIso();
  const compressedFile = await compressImageToFile(file, { maxDim: 400, quality: 0.7 });
  const safeMerchant = order?.merchant
    ? order.merchant.replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 20)
    : '';
  const prefix = safeMerchant ? `${safeMerchant}_` : '';
  const dotIdx = compressedFile.name.lastIndexOf('.');
  const ext = dotIdx >= 0 ? compressedFile.name.slice(dotIdx + 1) || 'jpg' : 'jpg';
  const fileName = `${prefix}item_${Date.now().toString(36)}.${ext}`;

  let updatedMeta: DatabaseMeta | undefined;
  let imagesFolderId =
    meta.images_folder_id ||
    workspace.imagesFolderId ||
    cachedImagesFolderByWorkspace.get(workspace.id) ||
    '';

  if (!imagesFolderId) {
    const rootFolderId = meta.root_folder_id || workspace.rootFolderId;
    if (rootFolderId) {
      let pending = inFlightImagesFolderCreates.get(workspace.id);
      if (!pending) {
        pending = (async () => {
          const createdImages = await createSubfolder(
            rootFolderId,
            'images',
            APP_ROLE_IMAGES_ROOT,
          );
          cachedImagesFolderByWorkspace.set(workspace.id, createdImages.id);
          const nextMeta: DatabaseMeta = {
            ...meta,
            images_folder_id: createdImages.id,
            updated_at: now,
          };
          try {
            await patchMetaKeysRaw(workspace.id, {
              images_folder_id: createdImages.id,
              updated_at: now,
            });
            return { folderId: createdImages.id, updatedMeta: nextMeta };
          } catch {
            // L8: Keep using the created folder ID even if writing _Meta fails transiently
            return { folderId: createdImages.id, updatedMeta: nextMeta };
          }
        })().finally(() => {
          inFlightImagesFolderCreates.delete(workspace.id);
        });
        inFlightImagesFolderCreates.set(workspace.id, pending);
      }

      try {
        const resolved = await pending;
        imagesFolderId = resolved.folderId;
        updatedMeta = resolved.updatedMeta;
      } catch {
        imagesFolderId = '';
        updatedMeta = undefined;
      }
    }
  }

  if (imagesFolderId) {
    const uploaded = await uploadFileToFolder(imagesFolderId, compressedFile, fileName);
    return {
      imageUrl: `drive:${uploaded.id}`,
      updatedMeta,
    };
  }

  // Graceful fallback to existing attachments/ folder path
  let attachmentsRootId = meta.attachments_folder_id || workspace.attachmentsFolderId || '';

  if (!attachmentsRootId) {
    const rootFolderId = meta.root_folder_id || workspace.rootFolderId;
    if (!rootFolderId) {
      throw new Error('Attachments folder is not linked yet. Unable to upload product image.');
    }
    const createdRoot = await createSubfolder(
      rootFolderId,
      'attachments',
      APP_ROLE_ATTACHMENTS_ROOT,
    );
    attachmentsRootId = createdRoot.id;
    updatedMeta = { ...meta, attachments_folder_id: attachmentsRootId, updated_at: now };
    await patchMetaKeysRaw(workspace.id, {
      attachments_folder_id: attachmentsRootId,
      updated_at: now,
    });
  }

  let targetFolderId = attachmentsRootId;
  let updatedOrder: OrderRecord | undefined;

  if (order) {
    if (order.attachments_folder_id) {
      targetFolderId = order.attachments_folder_id;
    } else {
      const safeName = [
        order.order_date || 'undated',
        order.merchant || 'order',
        order.order_number || order.order_id,
      ]
        .join('_')
        .replace(/[^\w.-]+/g, '_')
        .slice(0, 80);
      const createdOrderFolder = await createSubfolder(
        attachmentsRootId,
        safeName,
        APP_ROLE_ORDER_ATTACHMENTS,
      );
      targetFolderId = createdOrderFolder.id;
      updatedOrder = {
        ...order,
        attachments_folder_id: targetFolderId,
        updated_at: now,
      };
      await updateCellsByIdRaw(workspace.id, [
        {
          tab: 'Orders',
          id: updatedOrder.order_id,
          cells: { attachments_folder_id: targetFolderId, updated_at: now },
        },
      ]);
    }
  }

  const uploaded = await uploadFileToFolder(targetFolderId, compressedFile, fileName);
  return {
    imageUrl: `drive:${uploaded.id}`,
    updatedOrder,
    updatedMeta,
  };
}

export async function persistDeleteItems(
  workspace: WorkspaceDescriptor,
  itemIds: string[],
): Promise<void> {
  if (workspace.mode === 'google' && itemIds.length > 0) {
    await deleteRowsById(workspace.id, 'Items', itemIds);
  }
}

export interface ShipmentStatusTransitionOptions {
  date?: string;
  carrier?: string;
  carrier_id?: string;
  tracking_number?: string;
  tracking_url?: string;
}

async function executeShipmentStatusChange(
  workspace: WorkspaceDescriptor,
  shipment: ShipmentRecord,
  nextStatus: ShipmentStatus,
  dateOrOptions: string | ShipmentStatusTransitionOptions | undefined,
  currentSnapshot?: DatabaseSnapshot,
): Promise<{
  shipment: ShipmentRecord;
  createdEntities: EntityRecord[];
  nextMeta?: DatabaseMeta;
}> {
  const now = nowIso();
  const opts: ShipmentStatusTransitionOptions =
    typeof dateOrOptions === 'string' ? { date: dateOrOptions } : dateOrOptions ?? {};
  const dateStr = opts.date !== undefined ? opts.date.trim() : todayDateString();

  const trackingNumber =
    opts.tracking_number !== undefined ? opts.tracking_number.trim() : shipment.tracking_number;
  const trackingUrl =
    opts.tracking_url !== undefined
      ? normalizeTrackingUrl(opts.tracking_url)
      : shipment.tracking_url;
  let carrier =
    opts.carrier !== undefined
      ? opts.carrier.trim() || detectCarrier(trackingNumber, trackingUrl)
      : shipment.carrier || detectCarrier(trackingNumber, trackingUrl);

  let carrierId = shipment.carrier_id ?? '';
  let carrierRaw = shipment.carrier_raw;
  const carrierTouched =
    opts.carrier !== undefined || opts.carrier_id !== undefined || carrier !== shipment.carrier;
  const createdEntities: EntityRecord[] = [];
  const entitiesReady = Boolean(currentSnapshot && isEntitiesInitialized(currentSnapshot));

  if (carrierTouched) {
    if (entitiesReady && currentSnapshot) {
      const entityPool = [...(currentSnapshot.entities ?? [])];
      const explicitId =
        opts.carrier_id !== undefined
          ? opts.carrier_id
          : opts.carrier === undefined && carrier === shipment.carrier
            ? shipment.carrier_id
            : undefined;
      const resolved = resolveOrStageEntity(entityPool, 'carrier', carrier, explicitId, now, true);
      carrier = resolved.name;
      carrierId = resolved.entity_id;
      carrierRaw = resolved.name;
      if (resolved.created) createdEntities.push(resolved.created);
    } else if (opts.carrier_id !== undefined) {
      carrierId = opts.carrier_id.trim();
      carrierRaw = carrier;
    } else if (normalizeEntityName(carrier) !== normalizeEntityName(shipment.carrier)) {
      carrierId = '';
      carrierRaw = carrier;
    }
  }

  let nextMeta = currentSnapshot?.meta;
  const metaPatch: Record<string, string> = {};
  if (
    entitiesReady &&
    currentSnapshot &&
    createdEntities.length > 0 &&
    (currentSnapshot.meta.ignored_unlinked?.length ?? 0) > 0
  ) {
    const createdKeys = new Set(
      createdEntities.map((e) => makeIgnoredUnlinkedKey(e.entity_type, e.normalized_name)),
    );
    const filteredIgnored = (currentSnapshot.meta.ignored_unlinked ?? []).filter(
      (k) => !createdKeys.has(k),
    );
    if (filteredIgnored.length !== (currentSnapshot.meta.ignored_unlinked ?? []).length) {
      nextMeta = { ...currentSnapshot.meta, ignored_unlinked: filteredIgnored, updated_at: now };
      metaPatch.ignored_unlinked = JSON.stringify(filteredIgnored);
      metaPatch.updated_at = now;
    }
  }

  const nextShipDate =
    nextStatus === 'shipped' ? dateStr || shipment.ship_date : shipment.ship_date;
  const nextDeliverDate =
    nextStatus === 'delivered' ? dateStr || shipment.deliver_date : shipment.deliver_date;

  const updated: ShipmentRecord = {
    ...shipment,
    status: nextStatus,
    carrier,
    carrier_id: carrierId,
    carrier_raw: carrierRaw,
    tracking_number: trackingNumber,
    tracking_url: trackingUrl,
    ship_date: nextShipDate,
    deliver_date: nextDeliverDate,
    updated_at: now,
  };

  const cells: Record<string, SheetCellValue> = {
    status: nextStatus,
    ship_date: nextShipDate,
    deliver_date: nextDeliverDate,
    updated_at: now,
  };
  if (carrierTouched) {
    cells.carrier = carrier;
    if (entitiesReady || opts.carrier_id !== undefined || carrierId !== (shipment.carrier_id ?? '')) {
      cells.carrier_id = carrierId;
    }
  }
  if (opts.tracking_number !== undefined) cells.tracking_number = trackingNumber;
  if (opts.tracking_url !== undefined) cells.tracking_url = trackingUrl;

  if (workspace.mode === 'google') {
    if (createdEntities.length > 0) {
      await appendRecordsRaw(
        workspace.id,
        'Entities',
        createdEntities.map(entityRecordToMap),
      );
    }
    await updateCellsByIdRaw(workspace.id, [
      { tab: 'Shipments', id: updated.shipment_id, cells },
    ]);
    if (Object.keys(metaPatch).length > 0) {
      await patchMetaKeysRaw(workspace.id, metaPatch);
    }
  }
  return { shipment: updated, createdEntities, nextMeta };
}

/**
 * Schema v1.5 Entity-aware shipment status transition returning any newly staged `Entities` rows.
 */
export async function persistShipmentStatusChangeWithEntities(
  workspace: WorkspaceDescriptor,
  currentSnapshot: DatabaseSnapshot,
  shipment: ShipmentRecord,
  nextStatus: ShipmentStatus,
  dateOrOptions?: string | ShipmentStatusTransitionOptions,
): Promise<{
  shipment: ShipmentRecord;
  createdEntities: EntityRecord[];
  nextMeta: DatabaseMeta;
}> {
  const res = await executeShipmentStatusChange(
    workspace,
    shipment,
    nextStatus,
    dateOrOptions,
    currentSnapshot,
  );
  return {
    shipment: res.shipment,
    createdEntities: res.createdEntities,
    nextMeta: res.nextMeta ?? currentSnapshot.meta,
  };
}

/**
 * Backward-compatible shipment status transition wrapper (never silently creates & drops entities).
 */
export async function persistShipmentStatusChange(
  workspace: WorkspaceDescriptor,
  shipment: ShipmentRecord,
  nextStatus: ShipmentStatus,
  dateOrOptions?: string | ShipmentStatusTransitionOptions,
): Promise<ShipmentRecord> {
  const res = await executeShipmentStatusChange(
    workspace,
    shipment,
    nextStatus,
    dateOrOptions,
    undefined,
  );
  return res.shipment;
}

export async function persistUpdateShipment(
  workspace: WorkspaceDescriptor,
  existing: ShipmentRecord,
  patch: Partial<
    Pick<
      ShipmentRecord,
      | 'label'
      | 'carrier'
      | 'carrier_id'
      | 'tracking_number'
      | 'tracking_url'
      | 'status'
      | 'ship_date'
      | 'deliver_date'
      | 'notes'
    >
  >,
  itemAdjustments?: Array<{ item: ItemRecord; bindQty: number }>,
  currentSnapshot?: DatabaseSnapshot,
): Promise<{
  shipment: ShipmentRecord;
  updatedItems: ItemRecord[];
  splitNewItems: ItemRecord[];
  createdEntities: EntityRecord[];
}> {
  const now = nowIso();
  const trackingNumber =
    patch.tracking_number !== undefined ? patch.tracking_number.trim() : existing.tracking_number;
  const trackingUrl =
    patch.tracking_url !== undefined
      ? normalizeTrackingUrl(patch.tracking_url)
      : existing.tracking_url;
  let carrier =
    patch.carrier !== undefined
      ? patch.carrier.trim() || detectCarrier(trackingNumber, trackingUrl)
      : existing.carrier || detectCarrier(trackingNumber, trackingUrl);

  let carrierId = existing.carrier_id ?? '';
  let carrierRaw = existing.carrier_raw;
  const carrierTouched =
    patch.carrier !== undefined || patch.carrier_id !== undefined || carrier !== existing.carrier;
  const createdEntities: EntityRecord[] = [];

  if (carrierTouched) {
    if (currentSnapshot && isEntitiesInitialized(currentSnapshot)) {
      const entityPool = [...(currentSnapshot.entities ?? [])];
      if (!carrier && !patch.carrier_id) {
        carrierId = '';
        carrierRaw = '';
      } else {
        const resolved = resolveOrStageEntity(
          entityPool,
          'carrier',
          carrier,
          patch.carrier_id,
          now,
          true,
        );
        carrier = resolved.name;
        carrierId = resolved.entity_id;
        carrierRaw = resolved.name;
        if (resolved.created) createdEntities.push(resolved.created);
      }
    } else if (patch.carrier_id !== undefined) {
      carrierId = patch.carrier_id.trim();
      carrierRaw = carrier;
    } else if (normalizeEntityName(carrier) !== normalizeEntityName(existing.carrier)) {
      carrierId = '';
      carrierRaw = carrier;
    }
  }

  const shipment: ShipmentRecord = {
    ...existing,
    label: patch.label !== undefined ? patch.label.trim() : existing.label,
    carrier,
    carrier_id: carrierId,
    carrier_raw: carrierRaw,
    tracking_number: trackingNumber,
    tracking_url: trackingUrl,
    status: patch.status ?? existing.status,
    ship_date: patch.ship_date !== undefined ? patch.ship_date.trim() : existing.ship_date,
    deliver_date:
      patch.deliver_date !== undefined ? patch.deliver_date.trim() : existing.deliver_date,
    notes: patch.notes !== undefined ? patch.notes.trim() : existing.notes,
    updated_at: now,
  };

  const shipmentCells: Record<string, SheetCellValue> = { updated_at: now };
  if (patch.label !== undefined) shipmentCells.label = shipment.label;
  if (carrierTouched) {
    shipmentCells.carrier = shipment.carrier;
    shipmentCells.carrier_id = shipment.carrier_id ?? '';
  }
  if (patch.tracking_number !== undefined) shipmentCells.tracking_number = shipment.tracking_number;
  if (patch.tracking_url !== undefined) shipmentCells.tracking_url = shipment.tracking_url;
  if (patch.status !== undefined) shipmentCells.status = shipment.status;
  if (patch.ship_date !== undefined) shipmentCells.ship_date = shipment.ship_date;
  if (patch.deliver_date !== undefined) shipmentCells.deliver_date = shipment.deliver_date;
  if (patch.notes !== undefined) shipmentCells.notes = shipment.notes;

  const updatedItems: ItemRecord[] = [];
  const splitNewItems: ItemRecord[] = [];
  const itemCellPatches: CellPatchById[] = [];

  if (itemAdjustments) {
    for (const { item, bindQty } of itemAdjustments) {
      const qty = Math.max(1, item.quantity);
      const desired = Math.max(0, Math.min(qty, Math.round(bindQty)));
      const wasBoundHere = item.shipment_id === existing.shipment_id;
      const wasUnshipped = !item.shipment_id;

      if (wasBoundHere) {
        if (desired === qty) continue; // unchanged
        if (desired === 0) {
          updatedItems.push({
            ...item,
            shipment_id: '',
            updated_at: now,
          });
          itemCellPatches.push({
            tab: 'Items',
            id: item.item_id,
            cells: { shipment_id: '', updated_at: now },
          });
        } else {
          // Keep `desired` in this shipment, split out `qty - desired` back to unshipped
          updatedItems.push({
            ...item,
            quantity: desired,
            updated_at: now,
          });
          itemCellPatches.push({
            tab: 'Items',
            id: item.item_id,
            cells: { quantity: desired, updated_at: now },
          });
          splitNewItems.push({
            ...item,
            item_id: createId('itm'),
            quantity: qty - desired,
            shipment_id: '',
            updated_at: now,
          });
        }
      } else if (wasUnshipped && desired > 0) {
        if (desired < qty) {
          updatedItems.push({
            ...item,
            quantity: desired,
            shipment_id: existing.shipment_id,
            updated_at: now,
          });
          itemCellPatches.push({
            tab: 'Items',
            id: item.item_id,
            cells: { quantity: desired, shipment_id: existing.shipment_id, updated_at: now },
          });
          splitNewItems.push({
            ...item,
            item_id: createId('itm'),
            quantity: qty - desired,
            shipment_id: '',
            updated_at: now,
          });
        } else {
          updatedItems.push({
            ...item,
            shipment_id: existing.shipment_id,
            updated_at: now,
          });
          itemCellPatches.push({
            tab: 'Items',
            id: item.item_id,
            cells: { shipment_id: existing.shipment_id, updated_at: now },
          });
        }
      }
    }
  }

  if (workspace.mode === 'google') {
    if (createdEntities.length > 0) {
      await appendRecordsRaw(
        workspace.id,
        'Entities',
        createdEntities.map(entityRecordToMap),
      );
    }
    await updateCellsByIdRaw(workspace.id, [
      { tab: 'Shipments', id: shipment.shipment_id, cells: shipmentCells },
      ...itemCellPatches,
    ]);
    if (splitNewItems.length > 0) {
      await appendRecordsRaw(workspace.id, 'Items', splitNewItems.map(itemRecordToMap));
    }
  }

  return { shipment, updatedItems, splitNewItems, createdEntities };
}

export async function persistDeleteShipment(
  workspace: WorkspaceDescriptor,
  shipmentId: string,
  boundItems: ItemRecord[],
): Promise<ItemRecord[]> {
  const now = nowIso();
  const unbound = boundItems.map((it) => ({
    ...it,
    shipment_id: '',
    updated_at: now,
  }));

  if (workspace.mode === 'google') {
    if (unbound.length > 0) {
      await updateCellsByIdRaw(
        workspace.id,
        unbound.map((it) => ({
          tab: 'Items',
          id: it.item_id,
          cells: { shipment_id: '', updated_at: now },
        })),
      );
    }
    await deleteRowsById(workspace.id, 'Shipments', [shipmentId]);
  }
  return unbound;
}

export interface ReturnStatusTransitionOptions {
  date?: string;
  recordDate?: boolean;
  refundAmount?: number | null;
  rma_number?: string;
  carrier?: string;
  carrier_id?: string;
  tracking_number?: string;
  tracking_url?: string;
}

async function executeReturnStatusChange(
  workspace: WorkspaceDescriptor,
  ret: ReturnRecord,
  nextStatus: ReturnStatus,
  options: ReturnStatusTransitionOptions | undefined,
  currentSnapshot?: DatabaseSnapshot,
): Promise<{
  ret: ReturnRecord;
  createdEntities: EntityRecord[];
  nextMeta?: DatabaseMeta;
}> {
  const now = nowIso();
  const shouldRecordDate = options?.recordDate !== false;
  const dateStr = !shouldRecordDate
    ? ''
    : options?.date !== undefined
      ? options.date.trim()
      : todayDateString();

  const trackingNumber =
    options?.tracking_number !== undefined ? options.tracking_number.trim() : ret.tracking_number;
  const trackingUrl =
    options?.tracking_url !== undefined
      ? normalizeTrackingUrl(options.tracking_url)
      : ret.tracking_url;
  let carrier =
    ret.return_method === 'mail'
      ? options?.carrier !== undefined
        ? options.carrier.trim() || detectCarrier(trackingNumber, trackingUrl)
        : ret.carrier || detectCarrier(trackingNumber, trackingUrl)
      : '';

  let carrierId = ret.return_method === 'mail' ? ret.carrier_id ?? '' : '';
  let carrierRaw = ret.return_method === 'mail' ? ret.carrier_raw : '';
  const carrierTouched =
    ret.return_method !== 'mail'
      ? Boolean(ret.carrier || ret.carrier_id)
      : options?.carrier !== undefined ||
        options?.carrier_id !== undefined ||
        carrier !== ret.carrier;
  const createdEntities: EntityRecord[] = [];
  const entitiesReady = Boolean(currentSnapshot && isEntitiesInitialized(currentSnapshot));

  if (ret.return_method === 'mail' && carrierTouched) {
    if (entitiesReady && currentSnapshot) {
      const entityPool = [...(currentSnapshot.entities ?? [])];
      const explicitId =
        options?.carrier_id !== undefined
          ? options.carrier_id
          : options?.carrier === undefined && carrier === ret.carrier
            ? ret.carrier_id
            : undefined;
      const resolved = resolveOrStageEntity(entityPool, 'carrier', carrier, explicitId, now, true);
      carrier = resolved.name;
      carrierId = resolved.entity_id;
      carrierRaw = resolved.name;
      if (resolved.created) createdEntities.push(resolved.created);
    } else if (options?.carrier_id !== undefined) {
      carrierId = options.carrier_id.trim();
      carrierRaw = carrier;
    } else if (normalizeEntityName(carrier) !== normalizeEntityName(ret.carrier)) {
      carrierId = '';
      carrierRaw = carrier;
    }
  }

  let nextMeta = currentSnapshot?.meta;
  const metaPatch: Record<string, string> = {};
  if (
    entitiesReady &&
    currentSnapshot &&
    createdEntities.length > 0 &&
    (currentSnapshot.meta.ignored_unlinked?.length ?? 0) > 0
  ) {
    const createdKeys = new Set(
      createdEntities.map((e) => makeIgnoredUnlinkedKey(e.entity_type, e.normalized_name)),
    );
    const filteredIgnored = (currentSnapshot.meta.ignored_unlinked ?? []).filter(
      (k) => !createdKeys.has(k),
    );
    if (filteredIgnored.length !== (currentSnapshot.meta.ignored_unlinked ?? []).length) {
      nextMeta = { ...currentSnapshot.meta, ignored_unlinked: filteredIgnored, updated_at: now };
      metaPatch.ignored_unlinked = JSON.stringify(filteredIgnored);
      metaPatch.updated_at = now;
    }
  }

  const updated: ReturnRecord = {
    ...ret,
    status: nextStatus,
    rma_number: options?.rma_number !== undefined ? options.rma_number.trim() : ret.rma_number,
    carrier,
    carrier_id: carrierId,
    carrier_raw: carrierRaw,
    tracking_number: ret.return_method === 'mail' ? trackingNumber : '',
    tracking_url: ret.return_method === 'mail' ? trackingUrl : '',
    refund_amount:
      options?.refundAmount !== undefined ? options.refundAmount : ret.refund_amount,
    updated_at: now,
  };

  const cells: Record<string, SheetCellValue> = {
    status: nextStatus,
    updated_at: now,
  };

  if (nextStatus === 'requested' && dateStr) {
    updated.requested_date = dateStr;
    cells.requested_date = dateStr;
  }
  if (nextStatus === 'packed' && dateStr) {
    updated.packed_date = dateStr;
    cells.packed_date = dateStr;
  }
  if (nextStatus === 'shipped' && dateStr) {
    updated.ship_date = dateStr;
    cells.ship_date = dateStr;
  }
  if (nextStatus === 'delivered' && dateStr) {
    updated.deliver_date = dateStr;
    cells.deliver_date = dateStr;
  }
  if (nextStatus === 'return_completed' && dateStr) {
    updated.completed_date = dateStr;
    cells.completed_date = dateStr;
  }
  if (nextStatus === 'refunded' && dateStr) {
    updated.refunded_date = dateStr;
    cells.refunded_date = dateStr;
  }
  if (options?.rma_number !== undefined) cells.rma_number = updated.rma_number;
  if (carrierTouched) {
    cells.carrier = updated.carrier;
    if (
      entitiesReady ||
      options?.carrier_id !== undefined ||
      (updated.carrier_id ?? '') !== (ret.carrier_id ?? '')
    ) {
      cells.carrier_id = updated.carrier_id ?? '';
    }
  }
  if (options?.tracking_number !== undefined || ret.return_method !== 'mail') {
    cells.tracking_number = updated.tracking_number;
  }
  if (options?.tracking_url !== undefined || ret.return_method !== 'mail') {
    cells.tracking_url = updated.tracking_url;
  }
  if (options?.refundAmount !== undefined) {
    cells.refund_amount = updated.refund_amount === null ? '' : updated.refund_amount;
  }

  if (workspace.mode === 'google') {
    if (createdEntities.length > 0) {
      await appendRecordsRaw(
        workspace.id,
        'Entities',
        createdEntities.map(entityRecordToMap),
      );
    }
    await updateCellsByIdRaw(workspace.id, [
      { tab: 'Returns', id: updated.return_id, cells },
    ]);
    if (Object.keys(metaPatch).length > 0) {
      await patchMetaKeysRaw(workspace.id, metaPatch);
    }
  }
  return { ret: updated, createdEntities, nextMeta };
}

/**
 * Schema v1.5 Entity-aware return status transition returning any newly staged `Entities` rows.
 */
export async function persistReturnStatusChangeWithEntities(
  workspace: WorkspaceDescriptor,
  currentSnapshot: DatabaseSnapshot,
  ret: ReturnRecord,
  nextStatus: ReturnStatus,
  options?: ReturnStatusTransitionOptions,
): Promise<{
  ret: ReturnRecord;
  createdEntities: EntityRecord[];
  nextMeta: DatabaseMeta;
}> {
  const res = await executeReturnStatusChange(
    workspace,
    ret,
    nextStatus,
    options,
    currentSnapshot,
  );
  return {
    ret: res.ret,
    createdEntities: res.createdEntities,
    nextMeta: res.nextMeta ?? currentSnapshot.meta,
  };
}

/**
 * Backward-compatible return status transition wrapper (never silently creates & drops entities).
 */
export async function persistReturnStatusChange(
  workspace: WorkspaceDescriptor,
  ret: ReturnRecord,
  nextStatus: ReturnStatus,
  options?: ReturnStatusTransitionOptions,
): Promise<ReturnRecord> {
  const res = await executeReturnStatusChange(workspace, ret, nextStatus, options, undefined);
  return res.ret;
}

export type ReturnUpdatePatch = Partial<
  Pick<
    ReturnRecord,
    | 'return_method'
    | 'rma_number'
    | 'carrier'
    | 'carrier_id'
    | 'tracking_number'
    | 'tracking_url'
    | 'status'
    | 'requested_date'
    | 'packed_date'
    | 'ship_date'
    | 'deliver_date'
    | 'completed_date'
    | 'refunded_date'
    | 'refund_amount'
    | 'notes'
  >
>;

async function executeUpdateReturn(
  workspace: WorkspaceDescriptor,
  existing: ReturnRecord,
  patch: ReturnUpdatePatch,
  currentSnapshot?: DatabaseSnapshot,
): Promise<{
  ret: ReturnRecord;
  createdEntities: EntityRecord[];
  nextMeta?: DatabaseMeta;
}> {
  const now = nowIso();
  const method = patch.return_method ?? existing.return_method;
  const trackingNumber =
    patch.tracking_number !== undefined ? patch.tracking_number.trim() : existing.tracking_number;
  const trackingUrl =
    patch.tracking_url !== undefined
      ? normalizeTrackingUrl(patch.tracking_url)
      : existing.tracking_url;
  let carrier =
    method === 'mail'
      ? patch.carrier !== undefined
        ? patch.carrier.trim() || detectCarrier(trackingNumber, trackingUrl)
        : existing.carrier || detectCarrier(trackingNumber, trackingUrl)
      : '';

  let carrierId = method === 'mail' ? existing.carrier_id ?? '' : '';
  let carrierRaw = method === 'mail' ? existing.carrier_raw : '';
  const carrierTouched =
    method !== 'mail'
      ? Boolean(existing.carrier || existing.carrier_id || patch.return_method !== undefined)
      : patch.carrier !== undefined || patch.carrier_id !== undefined || carrier !== existing.carrier;
  const createdEntities: EntityRecord[] = [];
  const entitiesReady = Boolean(currentSnapshot && isEntitiesInitialized(currentSnapshot));

  if (method === 'mail' && carrierTouched) {
    if (entitiesReady && currentSnapshot) {
      const entityPool = [...(currentSnapshot.entities ?? [])];
      if (!carrier && !patch.carrier_id) {
        carrierId = '';
        carrierRaw = '';
      } else {
        const resolved = resolveOrStageEntity(
          entityPool,
          'carrier',
          carrier,
          patch.carrier_id,
          now,
          true,
        );
        carrier = resolved.name;
        carrierId = resolved.entity_id;
        carrierRaw = resolved.name;
        if (resolved.created) createdEntities.push(resolved.created);
      }
    } else if (patch.carrier_id !== undefined) {
      carrierId = patch.carrier_id.trim();
      carrierRaw = carrier;
    } else if (normalizeEntityName(carrier) !== normalizeEntityName(existing.carrier)) {
      carrierId = '';
      carrierRaw = carrier;
    }
  }

  let nextMeta = currentSnapshot?.meta;
  const metaPatch: Record<string, string> = {};
  if (
    entitiesReady &&
    currentSnapshot &&
    createdEntities.length > 0 &&
    (currentSnapshot.meta.ignored_unlinked?.length ?? 0) > 0
  ) {
    const createdKeys = new Set(
      createdEntities.map((e) => makeIgnoredUnlinkedKey(e.entity_type, e.normalized_name)),
    );
    const filteredIgnored = (currentSnapshot.meta.ignored_unlinked ?? []).filter(
      (k) => !createdKeys.has(k),
    );
    if (filteredIgnored.length !== (currentSnapshot.meta.ignored_unlinked ?? []).length) {
      nextMeta = { ...currentSnapshot.meta, ignored_unlinked: filteredIgnored, updated_at: now };
      metaPatch.ignored_unlinked = JSON.stringify(filteredIgnored);
      metaPatch.updated_at = now;
    }
  }

  const updated: ReturnRecord = {
    ...existing,
    return_method: method,
    rma_number: patch.rma_number !== undefined ? patch.rma_number.trim() : existing.rma_number,
    carrier,
    carrier_id: carrierId,
    carrier_raw: carrierRaw,
    tracking_number: method === 'mail' ? trackingNumber : '',
    tracking_url: method === 'mail' ? trackingUrl : '',
    status: patch.status ?? existing.status,
    requested_date:
      patch.requested_date !== undefined ? patch.requested_date.trim() : existing.requested_date,
    packed_date: patch.packed_date !== undefined ? patch.packed_date.trim() : existing.packed_date,
    ship_date: patch.ship_date !== undefined ? patch.ship_date.trim() : existing.ship_date,
    deliver_date:
      patch.deliver_date !== undefined ? patch.deliver_date.trim() : existing.deliver_date,
    completed_date:
      patch.completed_date !== undefined ? patch.completed_date.trim() : existing.completed_date,
    refunded_date:
      patch.refunded_date !== undefined ? patch.refunded_date.trim() : existing.refunded_date,
    refund_amount:
      patch.refund_amount !== undefined ? patch.refund_amount : existing.refund_amount,
    notes: patch.notes !== undefined ? patch.notes.trim() : existing.notes,
    updated_at: now,
  };

  const cells: Record<string, SheetCellValue> = { updated_at: now };
  if (patch.return_method !== undefined) cells.return_method = updated.return_method;
  if (patch.rma_number !== undefined) cells.rma_number = updated.rma_number;
  if (carrierTouched) {
    cells.carrier = updated.carrier;
    if (
      entitiesReady ||
      patch.carrier_id !== undefined ||
      (updated.carrier_id ?? '') !== (existing.carrier_id ?? '')
    ) {
      cells.carrier_id = updated.carrier_id ?? '';
    }
  }
  if (patch.tracking_number !== undefined || method !== 'mail') {
    cells.tracking_number = updated.tracking_number;
  }
  if (patch.tracking_url !== undefined || method !== 'mail') {
    cells.tracking_url = updated.tracking_url;
  }
  if (patch.status !== undefined) cells.status = updated.status;
  if (patch.requested_date !== undefined) cells.requested_date = updated.requested_date;
  if (patch.packed_date !== undefined) cells.packed_date = updated.packed_date;
  if (patch.ship_date !== undefined) cells.ship_date = updated.ship_date;
  if (patch.deliver_date !== undefined) cells.deliver_date = updated.deliver_date;
  if (patch.completed_date !== undefined) cells.completed_date = updated.completed_date;
  if (patch.refunded_date !== undefined) cells.refunded_date = updated.refunded_date;
  if (patch.refund_amount !== undefined) {
    cells.refund_amount = updated.refund_amount === null ? '' : updated.refund_amount;
  }
  if (patch.notes !== undefined) cells.notes = updated.notes;

  if (workspace.mode === 'google') {
    if (createdEntities.length > 0) {
      await appendRecordsRaw(
        workspace.id,
        'Entities',
        createdEntities.map(entityRecordToMap),
      );
    }
    await updateCellsByIdRaw(workspace.id, [
      { tab: 'Returns', id: updated.return_id, cells },
    ]);
    if (Object.keys(metaPatch).length > 0) {
      await patchMetaKeysRaw(workspace.id, metaPatch);
    }
  }
  return { ret: updated, createdEntities, nextMeta };
}

/**
 * Schema v1.5 Entity-aware return update returning any newly staged `Entities` rows.
 */
export async function persistUpdateReturnWithEntities(
  workspace: WorkspaceDescriptor,
  currentSnapshot: DatabaseSnapshot,
  existing: ReturnRecord,
  patch: ReturnUpdatePatch,
): Promise<{
  ret: ReturnRecord;
  createdEntities: EntityRecord[];
  nextMeta: DatabaseMeta;
}> {
  const res = await executeUpdateReturn(workspace, existing, patch, currentSnapshot);
  return {
    ret: res.ret,
    createdEntities: res.createdEntities,
    nextMeta: res.nextMeta ?? currentSnapshot.meta,
  };
}

/**
 * Backward-compatible return update wrapper (never silently creates & drops entities).
 */
export async function persistUpdateReturn(
  workspace: WorkspaceDescriptor,
  existing: ReturnRecord,
  patch: ReturnUpdatePatch,
): Promise<ReturnRecord> {
  const res = await executeUpdateReturn(workspace, existing, patch, undefined);
  return res.ret;
}

export async function persistDeleteReturn(
  workspace: WorkspaceDescriptor,
  returnId: string,
  boundItems: ItemRecord[],
): Promise<ItemRecord[]> {
  const now = nowIso();
  const unbound = boundItems.map((it) => ({
    ...it,
    decision: 'undecided' as const,
    return_id: '',
    updated_at: now,
  }));

  if (workspace.mode === 'google') {
    if (unbound.length > 0) {
      await updateCellsByIdRaw(
        workspace.id,
        unbound.map((it) => ({
          tab: 'Items',
          id: it.item_id,
          cells: { decision: 'undecided', return_id: '', updated_at: now },
        })),
      );
    }
    await deleteRowsById(workspace.id, 'Returns', [returnId]);
  }
  return unbound;
}

export async function persistItemDecisions(
  workspace: WorkspaceDescriptor,
  itemsToUpdate: ItemRecord[],
  decision: ItemDecision,
): Promise<ItemRecord[]> {
  const now = nowIso();
  const updated = itemsToUpdate.map((item) => ({
    ...item,
    decision,
    return_id: decision === 'return' ? item.return_id : '',
    updated_at: now,
  }));

  if (workspace.mode === 'google' && updated.length > 0) {
    await updateCellsByIdRaw(
      workspace.id,
      updated.map((item) => ({
        tab: 'Items',
        id: item.item_id,
        cells: {
          decision: item.decision,
          return_id: item.return_id,
          updated_at: now,
        },
      })),
    );
  }
  return updated;
}

export async function persistCreateShipmentWithBinding(
  workspace: WorkspaceDescriptor,
  orderId: string,
  shipmentInput: {
    label?: string;
    carrier?: string;
    carrier_id?: string;
    tracking_number?: string;
    tracking_url?: string;
    status: ShipmentStatus;
    ship_date?: string;
    deliver_date?: string;
    notes?: string;
  },
  bindings: Array<{ item: ItemRecord; bindQty: number }>,
  currentSnapshot?: DatabaseSnapshot,
): Promise<{
  shipment: ShipmentRecord;
  updatedItems: ItemRecord[];
  splitNewItems: ItemRecord[];
  createdEntities: EntityRecord[];
}> {
  const now = nowIso();
  const shipmentId = createId('shp');
  const trackingNumber = (shipmentInput.tracking_number ?? '').trim();
  const trackingUrl = normalizeTrackingUrl(shipmentInput.tracking_url);
  let carrier =
    (shipmentInput.carrier ?? '').trim() || detectCarrier(trackingNumber, trackingUrl);
  let carrierId = (shipmentInput.carrier_id ?? '').trim();
  const createdEntities: EntityRecord[] = [];

  if (currentSnapshot && isEntitiesInitialized(currentSnapshot)) {
    const entityPool = [...(currentSnapshot.entities ?? [])];
    const resolved = resolveOrStageEntity(entityPool, 'carrier', carrier, carrierId, now, true);
    carrier = resolved.name;
    carrierId = resolved.entity_id;
    if (resolved.created) createdEntities.push(resolved.created);
  }

  const shipment: ShipmentRecord = {
    shipment_id: shipmentId,
    order_id: orderId,
    label: (shipmentInput.label ?? '').trim(),
    carrier,
    carrier_id: carrierId,
    carrier_raw: carrier,
    tracking_number: trackingNumber,
    tracking_url: trackingUrl,
    status: shipmentInput.status,
    ship_date: (shipmentInput.ship_date ?? '').trim(),
    deliver_date: (shipmentInput.deliver_date ?? '').trim(),
    notes: (shipmentInput.notes ?? '').trim(),
    updated_at: now,
  };

  const updatedItems: ItemRecord[] = [];
  const splitNewItems: ItemRecord[] = [];
  const itemCellPatches: CellPatchById[] = [];

  for (const { item, bindQty } of bindings) {
    const qty = Math.max(1, item.quantity);
    const take = Math.min(qty, Math.max(1, Math.round(bindQty)));
    if (take < qty) {
      updatedItems.push({
        ...item,
        quantity: take,
        shipment_id: shipmentId,
        updated_at: now,
      });
      itemCellPatches.push({
        tab: 'Items',
        id: item.item_id,
        cells: { quantity: take, shipment_id: shipmentId, updated_at: now },
      });
      splitNewItems.push({
        ...item,
        item_id: createId('itm'),
        quantity: qty - take,
        shipment_id: '',
        updated_at: now,
      });
    } else {
      updatedItems.push({
        ...item,
        shipment_id: shipmentId,
        updated_at: now,
      });
      itemCellPatches.push({
        tab: 'Items',
        id: item.item_id,
        cells: { shipment_id: shipmentId, updated_at: now },
      });
    }
  }

  if (workspace.mode === 'google') {
    if (createdEntities.length > 0) {
      await appendRecordsRaw(
        workspace.id,
        'Entities',
        createdEntities.map(entityRecordToMap),
      );
    }
    await appendRecordsRaw(workspace.id, 'Shipments', [shipmentRecordToMap(shipment)]);
    if (itemCellPatches.length > 0) {
      await updateCellsByIdRaw(workspace.id, itemCellPatches);
    }
    if (splitNewItems.length > 0) {
      await appendRecordsRaw(workspace.id, 'Items', splitNewItems.map(itemRecordToMap));
    }
  }

  return { shipment, updatedItems, splitNewItems, createdEntities };
}

export async function persistCreateReturnWithBinding(
  workspace: WorkspaceDescriptor,
  orderId: string,
  returnInput: {
    return_method: ReturnMethod;
    rma_number?: string;
    carrier?: string;
    carrier_id?: string;
    tracking_number?: string;
    tracking_url?: string;
    status: ReturnStatus;
    refund_amount?: number | null;
    notes?: string;
  },
  bindings: Array<{ item: ItemRecord; bindQty: number }>,
  currentSnapshot?: DatabaseSnapshot,
): Promise<{
  ret: ReturnRecord;
  updatedItems: ItemRecord[];
  splitNewItems: ItemRecord[];
  createdEntities: EntityRecord[];
}> {
  const now = nowIso();
  const returnId = createId('ret');
  const trackingNumber = (returnInput.tracking_number ?? '').trim();
  const trackingUrl = normalizeTrackingUrl(returnInput.tracking_url);
  let carrier =
    returnInput.return_method === 'mail'
      ? (returnInput.carrier ?? '').trim() || detectCarrier(trackingNumber, trackingUrl)
      : '';
  let carrierId = returnInput.return_method === 'mail' ? (returnInput.carrier_id ?? '').trim() : '';
  const createdEntities: EntityRecord[] = [];

  if (returnInput.return_method === 'mail' && currentSnapshot && isEntitiesInitialized(currentSnapshot)) {
    const entityPool = [...(currentSnapshot.entities ?? [])];
    const resolved = resolveOrStageEntity(entityPool, 'carrier', carrier, carrierId, now, true);
    carrier = resolved.name;
    carrierId = resolved.entity_id;
    if (resolved.created) createdEntities.push(resolved.created);
  }

  const today = todayDateString();
  const ret: ReturnRecord = {
    return_id: returnId,
    order_id: orderId,
    return_method: returnInput.return_method,
    rma_number: (returnInput.rma_number ?? '').trim(),
    carrier,
    carrier_id: carrierId,
    carrier_raw: carrier,
    tracking_number: returnInput.return_method === 'mail' ? trackingNumber : '',
    tracking_url: returnInput.return_method === 'mail' ? trackingUrl : '',
    status: returnInput.status,
    requested_date: returnInput.status === 'requested' ? today : '',
    packed_date: returnInput.status === 'packed' ? today : '',
    ship_date: returnInput.status === 'shipped' ? today : '',
    deliver_date: returnInput.status === 'delivered' ? today : '',
    completed_date: returnInput.status === 'return_completed' ? today : '',
    refunded_date: returnInput.status === 'refunded' ? today : '',
    refund_amount: returnInput.refund_amount ?? null,
    notes: (returnInput.notes ?? '').trim(),
    updated_at: now,
  };

  const updatedItems: ItemRecord[] = [];
  const splitNewItems: ItemRecord[] = [];
  const itemCellPatches: CellPatchById[] = [];

  for (const { item, bindQty } of bindings) {
    const qty = Math.max(1, item.quantity);
    const take = Math.min(qty, Math.max(1, Math.round(bindQty)));
    if (take < qty) {
      updatedItems.push({
        ...item,
        quantity: take,
        decision: 'return',
        return_id: returnId,
        updated_at: now,
      });
      itemCellPatches.push({
        tab: 'Items',
        id: item.item_id,
        cells: { quantity: take, decision: 'return', return_id: returnId, updated_at: now },
      });
      splitNewItems.push({
        ...item,
        item_id: createId('itm'),
        quantity: qty - take,
        return_id: '',
        updated_at: now,
      });
    } else {
      updatedItems.push({
        ...item,
        decision: 'return',
        return_id: returnId,
        updated_at: now,
      });
      itemCellPatches.push({
        tab: 'Items',
        id: item.item_id,
        cells: { decision: 'return', return_id: returnId, updated_at: now },
      });
    }
  }

  if (workspace.mode === 'google') {
    if (createdEntities.length > 0) {
      await appendRecordsRaw(
        workspace.id,
        'Entities',
        createdEntities.map(entityRecordToMap),
      );
    }
    await appendRecordsRaw(workspace.id, 'Returns', [returnRecordToMap(ret)]);
    if (itemCellPatches.length > 0) {
      await updateCellsByIdRaw(workspace.id, itemCellPatches);
    }
    if (splitNewItems.length > 0) {
      await appendRecordsRaw(workspace.id, 'Items', splitNewItems.map(itemRecordToMap));
    }
  }

  return { ret, updatedItems, splitNewItems, createdEntities };
}

export async function persistUploadOrderAttachment(
  workspace: WorkspaceDescriptor,
  meta: DatabaseMeta,
  order: OrderRecord,
  options: {
    file: File;
    targetType: AttachmentTargetType;
    targetId: string;
    category: AttachmentCategory;
    uploadedBy: string;
    notes?: string;
    overrideAttachmentsRootId?: string;
  },
): Promise<{
  attachment: AttachmentRecord;
  updatedOrder?: OrderRecord;
  updatedMeta?: DatabaseMeta;
}> {
  const now = nowIso();
  const attachmentId = createId('att');

  if (workspace.mode !== 'google') {
    const attachment: AttachmentRecord = {
      attachment_id: attachmentId,
      order_id: order.order_id,
      target_type: options.targetType,
      target_id: options.targetId,
      category: options.category,
      file_name: options.file.name,
      mime_type: options.file.type || 'application/octet-stream',
      file_size: options.file.size,
      drive_file_id: `mem_${attachmentId}`,
      web_view_link: '',
      uploaded_by: options.uploadedBy || 'user@local',
      created_at: now,
      notes: (options.notes ?? '').trim(),
    };
    return { attachment };
  }

  let updatedMeta: DatabaseMeta | undefined;
  let attachmentsRootId =
    options.overrideAttachmentsRootId ||
    meta.attachments_folder_id ||
    workspace.attachmentsFolderId ||
    '';

  if (!attachmentsRootId) {
    const rootFolderId = meta.root_folder_id || workspace.rootFolderId;
    if (!rootFolderId) {
      throw new Error(
        'NEED_ATTACHMENTS_FOLDER: Attachments folder is not configured yet.',
      );
    }
    const createdRoot = await createSubfolder(
      rootFolderId,
      'attachments',
      APP_ROLE_ATTACHMENTS_ROOT,
    );
    attachmentsRootId = createdRoot.id;
    updatedMeta = { ...meta, attachments_folder_id: attachmentsRootId, updated_at: now };
    await patchMetaKeysRaw(workspace.id, {
      attachments_folder_id: attachmentsRootId,
      updated_at: now,
    });
  }

  let orderFolderId = order.attachments_folder_id;
  let updatedOrder: OrderRecord | undefined;

  if (!orderFolderId) {
    const safeName = [
      order.order_date || 'undated',
      order.merchant || 'order',
      order.order_number || order.order_id,
    ]
      .join('_')
      .replace(/[^\w.-]+/g, '_')
      .slice(0, 80);
    const createdOrderFolder = await createSubfolder(
      attachmentsRootId,
      safeName,
      APP_ROLE_ORDER_ATTACHMENTS,
    );
    orderFolderId = createdOrderFolder.id;
    updatedOrder = {
      ...order,
      attachments_folder_id: orderFolderId,
      updated_at: now,
    };
    await updateCellsByIdRaw(workspace.id, [
      {
        tab: 'Orders',
        id: updatedOrder.order_id,
        cells: { attachments_folder_id: orderFolderId, updated_at: now },
      },
    ]);
  }

  const uploaded = await uploadFileToFolder(orderFolderId, options.file);
  const attachment: AttachmentRecord = {
    attachment_id: attachmentId,
    order_id: order.order_id,
    target_type: options.targetType,
    target_id: options.targetId,
    category: options.category,
    file_name: uploaded.name || options.file.name,
    mime_type: uploaded.mimeType || options.file.type || 'application/octet-stream',
    file_size: Number(uploaded.size ?? options.file.size) || 0,
    drive_file_id: uploaded.id,
    web_view_link: uploaded.webViewLink || getDrivePreviewUrl(uploaded.id),
    uploaded_by: options.uploadedBy,
    created_at: now,
    notes: (options.notes ?? '').trim(),
  };

  await appendRecordsRaw(workspace.id, 'Attachments', [attachmentRecordToMap(attachment)]);
  return { attachment, updatedOrder, updatedMeta };
}

export async function persistDeleteOrderCascade(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  orderId: string,
): Promise<void> {
  if (workspace.mode !== 'google') return;

  const itemIds = snapshot.items.filter((i) => i.order_id === orderId).map((i) => i.item_id);
  const shipmentIds = snapshot.shipments
    .filter((s) => s.order_id === orderId)
    .map((s) => s.shipment_id);
  const returnIds = snapshot.returns
    .filter((r) => r.order_id === orderId)
    .map((r) => r.return_id);
  const attIds = snapshot.attachments
    .filter((a) => a.order_id === orderId)
    .map((a) => a.attachment_id);

  await Promise.all([
    deleteRowsById(workspace.id, 'Items', itemIds),
    deleteRowsById(workspace.id, 'Shipments', shipmentIds),
    deleteRowsById(workspace.id, 'Returns', returnIds),
    deleteRowsById(workspace.id, 'Attachments', attIds),
    deleteRowsById(workspace.id, 'Orders', [orderId]),
  ]);
}

/**
 * Batch-imports one or more parsed Markdown orders (with pre-linked Items, Shipments & Returns)
 * using minimal batched RAW header-mapped `appendRecordsRaw` calls.
 */
export async function persistImportedMarkdownOrders(
  workspace: WorkspaceDescriptor,
  currentSnapshot: DatabaseSnapshot,
  parsedOrders: ParsedMarkdownOrder[],
): Promise<{
  orders: OrderRecord[];
  items: ItemRecord[];
  shipments: ShipmentRecord[];
  returns: ReturnRecord[];
  nextMeta: DatabaseMeta;
  createdEntities: EntityRecord[];
}> {
  const now = nowIso();
  const orders: OrderRecord[] = [];
  const items: ItemRecord[] = [];
  const shipments: ShipmentRecord[] = [];
  const returns: ReturnRecord[] = [];

  const entitiesReady = isEntitiesInitialized(currentSnapshot);
  const entityPool: EntityRecord[] = [...(currentSnapshot.entities ?? [])];
  const createdEntities: EntityRecord[] = [];

  const merchants = new Set(currentSnapshot.meta.saved_merchants);
  const cards = new Set(currentSnapshot.meta.saved_cards);

  for (const parsed of parsedOrders) {
    const orderId = createId('ord');
    let merchantName = parsed.merchant.trim();
    let merchantId = '';
    let cardName = parsed.card.trim();
    let paymentCardId = '';

    if (entitiesReady) {
      const resolvedM = resolveOrStageEntity(
        entityPool,
        'merchant',
        merchantName,
        undefined,
        now,
        true,
      );
      merchantName = resolvedM.name;
      merchantId = resolvedM.entity_id;
      if (resolvedM.created) createdEntities.push(resolvedM.created);

      const resolvedC = resolveOrStageEntity(
        entityPool,
        'payment_card',
        cardName,
        undefined,
        now,
        true,
      );
      cardName = resolvedC.name;
      paymentCardId = resolvedC.entity_id;
      if (resolvedC.created) createdEntities.push(resolvedC.created);
    }

    const order: OrderRecord = {
      order_id: orderId,
      merchant: merchantName,
      merchant_id: merchantId,
      merchant_raw: merchantName,
      title: (parsed.title ?? '').trim(),
      order_number: parsed.order_number.trim(),
      order_date: parsed.order_date.trim(),
      total_amount: parsed.total_amount,
      card: cardName,
      payment_card_id: paymentCardId,
      card_raw: cardName,
      status_override: '',
      return_window_days: parsed.return_window_days,
      return_window_anchor: parsed.return_window_anchor,
      return_deadline: parsed.return_deadline.trim(),
      attachments_folder_id: '',
      notes: parsed.notes.trim(),
      created_at: now,
      updated_at: now,
    };
    orders.push(order);

    if (!entitiesReady) {
      if (order.merchant) merchants.add(order.merchant);
      if (order.card) cards.add(order.card);
    }

    const shipmentIdMap = new Map<string, string>();
    for (const s of parsed.shipments) {
      const realId = createId('shp');
      shipmentIdMap.set(s.tempId, realId);
      let carrierName = s.carrier.trim();
      let carrierId = '';
      if (entitiesReady && carrierName) {
        const resolvedCar = resolveOrStageEntity(
          entityPool,
          'carrier',
          carrierName,
          undefined,
          now,
          true,
        );
        carrierName = resolvedCar.name;
        carrierId = resolvedCar.entity_id;
        if (resolvedCar.created) createdEntities.push(resolvedCar.created);
      }

      shipments.push({
        shipment_id: realId,
        order_id: orderId,
        label: s.label.trim(),
        carrier: carrierName,
        carrier_id: carrierId,
        carrier_raw: carrierName,
        tracking_number: s.tracking_number.trim(),
        tracking_url: s.tracking_url.trim(),
        status: s.status,
        ship_date: s.ship_date.trim(),
        deliver_date: s.deliver_date.trim(),
        notes: s.notes.trim(),
        updated_at: now,
      });
    }

    const returnIdMap = new Map<string, string>();
    for (const r of parsed.returns) {
      const realId = createId('ret');
      returnIdMap.set(r.tempId, realId);
      let carrierName = r.return_method === 'mail' ? r.carrier.trim() : '';
      let carrierId = '';
      if (entitiesReady && carrierName) {
        const resolvedCar = resolveOrStageEntity(
          entityPool,
          'carrier',
          carrierName,
          undefined,
          now,
          true,
        );
        carrierName = resolvedCar.name;
        carrierId = resolvedCar.entity_id;
        if (resolvedCar.created) createdEntities.push(resolvedCar.created);
      }

      returns.push({
        return_id: realId,
        order_id: orderId,
        return_method: r.return_method,
        rma_number: '',
        carrier: carrierName,
        carrier_id: carrierId,
        carrier_raw: carrierName,
        tracking_number: r.tracking_number.trim(),
        tracking_url: r.tracking_url.trim(),
        status: r.status,
        requested_date: '',
        packed_date: '',
        ship_date: r.ship_date.trim(),
        deliver_date: r.deliver_date.trim(),
        completed_date: '',
        refunded_date: '',
        refund_amount: r.refund_amount,
        notes: r.notes.trim(),
        updated_at: now,
      });
    }

    for (const it of parsed.items) {
      const mappedShpId = it.shipmentTempId ? shipmentIdMap.get(it.shipmentTempId) ?? '' : '';
      const mappedRetId = it.returnTempId ? returnIdMap.get(it.returnTempId) ?? '' : '';
      items.push({
        item_id: createId('itm'),
        order_id: orderId,
        category: it.category.trim(),
        name: it.name.trim(),
        variant: it.variant.trim(),
        sku: it.sku.trim(),
        size: it.size.trim(),
        quantity: Math.max(1, Math.round(it.quantity || 1)),
        unit_price: null,
        image_url: '',
        shipment_id: mappedShpId,
        decision: mappedRetId ? 'return' : it.decision,
        return_id: mappedRetId,
        notes: '',
        updated_at: now,
      });
    }
  }

  // Constraint 8: Freeze legacy `_Meta.saved_*` once `Entities` is initialized
  let nextMeta: DatabaseMeta = currentSnapshot.meta;
  const metaPatch: Record<string, string> = {};
  if (!entitiesReady) {
    const merchantsChanged = merchants.size !== currentSnapshot.meta.saved_merchants.length;
    const cardsChanged = cards.size !== currentSnapshot.meta.saved_cards.length;
    if (merchantsChanged || cardsChanged) {
      const nextMerchants = Array.from(merchants);
      const nextCards = Array.from(cards);
      nextMeta = {
        ...currentSnapshot.meta,
        saved_merchants: nextMerchants,
        saved_cards: nextCards,
        updated_at: now,
      };
      if (merchantsChanged) metaPatch.saved_merchants = JSON.stringify(nextMerchants);
      if (cardsChanged) metaPatch.saved_cards = JSON.stringify(nextCards);
      metaPatch.updated_at = now;
    }
  } else if (createdEntities.length > 0 && (currentSnapshot.meta.ignored_unlinked?.length ?? 0) > 0) {
    const createdKeys = new Set(
      createdEntities.map((e) => makeIgnoredUnlinkedKey(e.entity_type, e.normalized_name)),
    );
    const filteredIgnored = (currentSnapshot.meta.ignored_unlinked ?? []).filter(
      (k) => !createdKeys.has(k),
    );
    if (filteredIgnored.length !== (currentSnapshot.meta.ignored_unlinked ?? []).length) {
      nextMeta = { ...currentSnapshot.meta, ignored_unlinked: filteredIgnored, updated_at: now };
      metaPatch.ignored_unlinked = JSON.stringify(filteredIgnored);
      metaPatch.updated_at = now;
    }
  }

  if (workspace.mode === 'google') {
    if (createdEntities.length > 0) {
      await appendRecordsRaw(
        workspace.id,
        'Entities',
        createdEntities.map(entityRecordToMap),
      );
    }
    if (orders.length > 0) {
      await appendRecordsRaw(workspace.id, 'Orders', orders.map(orderRecordToMap));
    }
    if (items.length > 0) {
      await appendRecordsRaw(workspace.id, 'Items', items.map(itemRecordToMap));
    }
    if (shipments.length > 0) {
      await appendRecordsRaw(workspace.id, 'Shipments', shipments.map(shipmentRecordToMap));
    }
    if (returns.length > 0) {
      await appendRecordsRaw(workspace.id, 'Returns', returns.map(returnRecordToMap));
    }
    if (Object.keys(metaPatch).length > 0) {
      await patchMetaKeysRaw(workspace.id, metaPatch);
    }
  }

  return { orders, items, shipments, returns, nextMeta, createdEntities };
}

// ============================================================================
// Schema v1.5 Entity CRUD & External-Edit Reconciliation (`RC2`)
// ============================================================================

function assertEditableWorkspace(workspace: WorkspaceDescriptor): void {
  if (!workspace.canEdit) {
    throw new Error('READ_ONLY_WORKSPACE: Cannot modify entities in a read-only workspace.');
  }
}

export async function persistCreateEntity(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  input: {
    entity_type: EntityType;
    name: string;
    notes?: string;
  },
): Promise<{
  entity: EntityRecord;
  nextSnapshot: DatabaseSnapshot;
}> {
  assertEditableWorkspace(workspace);
  const cleanName = input.name.trim();
  if (!cleanName) {
    throw new Error('ENTITY_NAME_EMPTY: Entity name cannot be empty.');
  }

  const norm = normalizeEntityName(cleanName);
  const existingEntities = snapshot.entities ?? [];
  const conflict = existingEntities.find(
    (e) =>
      e.entity_type === input.entity_type &&
      normalizeEntityName(e.normalized_name || e.name) === norm,
  );
  if (conflict) {
    throw new Error(
      conflict.status === 'archived'
        ? `ENTITY_ARCHIVED_CONFLICT: "${conflict.name}" already exists in Archived entities. Restore it instead.`
        : `ENTITY_ALREADY_EXISTS: "${conflict.name}" already exists.`,
    );
  }

  const now = nowIso();
  const entity: EntityRecord = {
    entity_id: allocateDeterministicEntityId(input.entity_type, norm, existingEntities),
    entity_type: input.entity_type,
    name: cleanName,
    normalized_name: norm,
    status: 'active',
    notes: (input.notes ?? '').trim(),
    created_at: now,
    updated_at: now,
  };

  // If this entity key was previously ignored (e.g. via Unlink & Remove), remove it from ignored_unlinked
  const ignoreKey = makeIgnoredUnlinkedKey(entity.entity_type, entity.normalized_name);
  const existingIgnored = snapshot.meta.ignored_unlinked ?? [];
  const filteredIgnored = existingIgnored.filter((k) => k !== ignoreKey);
  const ignoredChanged = filteredIgnored.length !== existingIgnored.length;
  const nextMeta = ignoredChanged
    ? { ...snapshot.meta, ignored_unlinked: filteredIgnored, updated_at: now }
    : snapshot.meta;

  if (workspace.mode === 'google') {
    await appendRecordsRaw(workspace.id, 'Entities', [entityRecordToMap(entity)]);
    if (ignoredChanged) {
      await patchMetaKeysRaw(workspace.id, {
        ignored_unlinked: JSON.stringify(filteredIgnored),
        updated_at: now,
      });
    }
  }

  const nextSnapshot: DatabaseSnapshot = {
    ...snapshot,
    meta: nextMeta,
    entities: [...existingEntities, entity],
    hasEntitiesTab: true,
  };

  return { entity, nextSnapshot };
}

/**
 * Renames an entity and propagates the new canonical name across ALL referencing rows:
 * covers BOTH `*_id === entityId` matches AND empty-`*_id` normalized text matches (backfilling `*_id`).
 */
export async function persistRenameEntity(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  entityId: string,
  newName: string,
): Promise<{
  entity: EntityRecord;
  updatedOrders: OrderRecord[];
  updatedShipments: ShipmentRecord[];
  updatedReturns: ReturnRecord[];
  nextSnapshot: DatabaseSnapshot;
}> {
  assertEditableWorkspace(workspace);
  const cleanName = newName.trim();
  if (!cleanName) {
    throw new Error('ENTITY_NAME_EMPTY: Entity name cannot be empty.');
  }

  const existingEntities = snapshot.entities ?? [];
  const target = existingEntities.find((e) => e.entity_id === entityId);
  if (!target) {
    throw new Error(`ENTITY_NOT_FOUND: Entity "${entityId}" not found.`);
  }

  const newNormalized = normalizeEntityName(cleanName);
  const duplicate = existingEntities.find(
    (e) =>
      e.entity_id !== entityId &&
      e.entity_type === target.entity_type &&
      normalizeEntityName(e.normalized_name || e.name) === newNormalized,
  );
  if (duplicate) {
    throw new Error(
      `ENTITY_NAME_CONFLICT: "${duplicate.name}" already exists. Use Merge instead of Rename.`,
    );
  }

  const now = nowIso();
  const updatedEntity: EntityRecord = {
    ...target,
    name: cleanName,
    normalized_name: newNormalized,
    updated_at: now,
  };

  const cellUpdates: CellPatchById[] = [
    {
      tab: 'Entities',
      id: updatedEntity.entity_id,
      cells: {
        name: updatedEntity.name,
        normalized_name: updatedEntity.normalized_name,
        updated_at: now,
      },
    },
  ];

  const updatedOrders: OrderRecord[] = [];
  const updatedShipments: ShipmentRecord[] = [];
  const updatedReturns: ReturnRecord[] = [];

  const nextOrders = snapshot.orders.map((order) => {
    if (
      target.entity_type === 'merchant' &&
      recordMatchesEntity(target, order.merchant_id, order.merchant_raw ?? order.merchant)
    ) {
      const next: OrderRecord = {
        ...order,
        merchant: cleanName,
        merchant_id: updatedEntity.entity_id,
        merchant_raw: cleanName,
        updated_at: now,
      };
      updatedOrders.push(next);
      cellUpdates.push({
        tab: 'Orders',
        id: order.order_id,
        cells: {
          merchant: cleanName,
          merchant_id: updatedEntity.entity_id,
          updated_at: now,
        },
      });
      return next;
    }

    if (
      target.entity_type === 'payment_card' &&
      recordMatchesEntity(target, order.payment_card_id, order.card_raw ?? order.card)
    ) {
      const next: OrderRecord = {
        ...order,
        card: cleanName,
        payment_card_id: updatedEntity.entity_id,
        card_raw: cleanName,
        updated_at: now,
      };
      updatedOrders.push(next);
      cellUpdates.push({
        tab: 'Orders',
        id: order.order_id,
        cells: {
          card: cleanName,
          payment_card_id: updatedEntity.entity_id,
          updated_at: now,
        },
      });
      return next;
    }

    return order;
  });

  const nextShipments = snapshot.shipments.map((shipment) => {
    if (
      target.entity_type === 'carrier' &&
      recordMatchesEntity(target, shipment.carrier_id, shipment.carrier_raw ?? shipment.carrier)
    ) {
      const next: ShipmentRecord = {
        ...shipment,
        carrier: cleanName,
        carrier_id: updatedEntity.entity_id,
        carrier_raw: cleanName,
        updated_at: now,
      };
      updatedShipments.push(next);
      cellUpdates.push({
        tab: 'Shipments',
        id: shipment.shipment_id,
        cells: {
          carrier: cleanName,
          carrier_id: updatedEntity.entity_id,
          updated_at: now,
        },
      });
      return next;
    }
    return shipment;
  });

  const nextReturns = snapshot.returns.map((ret) => {
    if (
      target.entity_type === 'carrier' &&
      recordMatchesEntity(target, ret.carrier_id, ret.carrier_raw ?? ret.carrier)
    ) {
      const next: ReturnRecord = {
        ...ret,
        carrier: cleanName,
        carrier_id: updatedEntity.entity_id,
        carrier_raw: cleanName,
        updated_at: now,
      };
      updatedReturns.push(next);
      cellUpdates.push({
        tab: 'Returns',
        id: ret.return_id,
        cells: {
          carrier: cleanName,
          carrier_id: updatedEntity.entity_id,
          updated_at: now,
        },
      });
      return next;
    }
    return ret;
  });

  if (workspace.mode === 'google') {
    await updateCellsByIdRaw(workspace.id, cellUpdates, { strictColumns: true });
  }

  const nextSnapshot: DatabaseSnapshot = {
    ...snapshot,
    orders: nextOrders,
    shipments: nextShipments,
    returns: nextReturns,
    entities: existingEntities.map((e) => (e.entity_id === entityId ? updatedEntity : e)),
  };

  return {
    entity: updatedEntity,
    updatedOrders,
    updatedShipments,
    updatedReturns,
    nextSnapshot,
  };
}

/**
 * Merges `sourceEntityId` into `targetEntityId` (Constraints 5 & 6):
 * 1. Migrates ALL referencing rows (both `*_id === sourceEntityId` AND empty-`*_id` normalized text matches)
 *    to `targetEntityId` + `target.name` snapshot via targeted cell updates FIRST.
 * 2. Physically deletes the `sourceEntityId` row from `Entities` ONLY AFTER reference migration succeeds.
 */
export async function persistMergeEntities(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  sourceEntityId: string,
  targetEntityId: string,
): Promise<{
  target: EntityRecord;
  deletedEntityId: string;
  migratedCount: number;
  updatedOrders: OrderRecord[];
  updatedShipments: ShipmentRecord[];
  updatedReturns: ReturnRecord[];
  nextSnapshot: DatabaseSnapshot;
}> {
  assertEditableWorkspace(workspace);
  if (sourceEntityId === targetEntityId) {
    throw new Error('ENTITY_MERGE_SELF: Cannot merge an entity into itself.');
  }

  const existingEntities = snapshot.entities ?? [];
  const source = existingEntities.find((e) => e.entity_id === sourceEntityId);
  const target = existingEntities.find((e) => e.entity_id === targetEntityId);
  if (!source) {
    throw new Error(`ENTITY_NOT_FOUND: Source entity "${sourceEntityId}" not found.`);
  }
  if (!target) {
    throw new Error(`ENTITY_NOT_FOUND: Target entity "${targetEntityId}" not found.`);
  }
  if (source.entity_type !== target.entity_type) {
    throw new Error(
      `ENTITY_TYPE_MISMATCH: Cannot merge "${source.entity_type}" into "${target.entity_type}".`,
    );
  }

  const now = nowIso();
  const cellUpdates: CellPatchById[] = [];
  const updatedOrders: OrderRecord[] = [];
  const updatedShipments: ShipmentRecord[] = [];
  const updatedReturns: ReturnRecord[] = [];

  const nextOrders = snapshot.orders.map((order) => {
    if (
      source.entity_type === 'merchant' &&
      recordMatchesEntity(source, order.merchant_id, order.merchant_raw ?? order.merchant)
    ) {
      const next: OrderRecord = {
        ...order,
        merchant: target.name,
        merchant_id: target.entity_id,
        merchant_raw: target.name,
        updated_at: now,
      };
      updatedOrders.push(next);
      cellUpdates.push({
        tab: 'Orders',
        id: order.order_id,
        cells: {
          merchant: target.name,
          merchant_id: target.entity_id,
          updated_at: now,
        },
      });
      return next;
    }

    if (
      source.entity_type === 'payment_card' &&
      recordMatchesEntity(source, order.payment_card_id, order.card_raw ?? order.card)
    ) {
      const next: OrderRecord = {
        ...order,
        card: target.name,
        payment_card_id: target.entity_id,
        card_raw: target.name,
        updated_at: now,
      };
      updatedOrders.push(next);
      cellUpdates.push({
        tab: 'Orders',
        id: order.order_id,
        cells: {
          card: target.name,
          payment_card_id: target.entity_id,
          updated_at: now,
        },
      });
      return next;
    }

    return order;
  });

  const nextShipments = snapshot.shipments.map((shipment) => {
    if (
      source.entity_type === 'carrier' &&
      recordMatchesEntity(source, shipment.carrier_id, shipment.carrier_raw ?? shipment.carrier)
    ) {
      const next: ShipmentRecord = {
        ...shipment,
        carrier: target.name,
        carrier_id: target.entity_id,
        carrier_raw: target.name,
        updated_at: now,
      };
      updatedShipments.push(next);
      cellUpdates.push({
        tab: 'Shipments',
        id: shipment.shipment_id,
        cells: {
          carrier: target.name,
          carrier_id: target.entity_id,
          updated_at: now,
        },
      });
      return next;
    }
    return shipment;
  });

  const nextReturns = snapshot.returns.map((ret) => {
    if (
      source.entity_type === 'carrier' &&
      recordMatchesEntity(source, ret.carrier_id, ret.carrier_raw ?? ret.carrier)
    ) {
      const next: ReturnRecord = {
        ...ret,
        carrier: target.name,
        carrier_id: target.entity_id,
        carrier_raw: target.name,
        updated_at: now,
      };
      updatedReturns.push(next);
      cellUpdates.push({
        tab: 'Returns',
        id: ret.return_id,
        cells: {
          carrier: target.name,
          carrier_id: target.entity_id,
          updated_at: now,
        },
      });
      return next;
    }
    return ret;
  });

  if (workspace.mode === 'google') {
    // Constraint 6: Migrate references FIRST, then delete ALL source rows (F8)
    if (cellUpdates.length > 0) {
      await updateCellsByIdRaw(workspace.id, cellUpdates, { strictColumns: true });
    }
    await deleteRowsById(workspace.id, 'Entities', [source.entity_id]);
  }

  const nextSnapshot: DatabaseSnapshot = {
    ...snapshot,
    orders: nextOrders,
    shipments: nextShipments,
    returns: nextReturns,
    entities: existingEntities.filter((e) => e.entity_id !== source.entity_id),
  };

  return {
    target,
    deletedEntityId: source.entity_id,
    migratedCount: cellUpdates.length,
    updatedOrders,
    updatedShipments,
    updatedReturns,
    nextSnapshot,
  };
}

export async function persistArchiveEntity(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  entityId: string,
): Promise<{ entity: EntityRecord; nextSnapshot: DatabaseSnapshot }> {
  assertEditableWorkspace(workspace);
  const existingEntities = snapshot.entities ?? [];
  const target = existingEntities.find((e) => e.entity_id === entityId);
  if (!target) {
    throw new Error(`ENTITY_NOT_FOUND: Entity "${entityId}" not found.`);
  }

  const now = nowIso();
  const updated: EntityRecord = {
    ...target,
    status: 'archived',
    updated_at: now,
  };

  if (workspace.mode === 'google') {
    await updateCellsByIdRaw(
      workspace.id,
      [
        {
          tab: 'Entities',
          id: updated.entity_id,
          cells: { status: 'archived', updated_at: now },
        },
      ],
      { strictColumns: true },
    );
  }

  return {
    entity: updated,
    nextSnapshot: {
      ...snapshot,
      entities: existingEntities.map((e) => (e.entity_id === entityId ? updated : e)),
    },
  };
}

export async function persistRestoreEntity(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  entityId: string,
): Promise<{ entity: EntityRecord; nextSnapshot: DatabaseSnapshot }> {
  assertEditableWorkspace(workspace);
  const existingEntities = snapshot.entities ?? [];
  const target = existingEntities.find((e) => e.entity_id === entityId);
  if (!target) {
    throw new Error(`ENTITY_NOT_FOUND: Entity "${entityId}" not found.`);
  }

  const now = nowIso();
  const updated: EntityRecord = {
    ...target,
    status: 'active',
    updated_at: now,
  };

  const ignoreKey = makeIgnoredUnlinkedKey(updated.entity_type, updated.normalized_name);
  const existingIgnored = snapshot.meta.ignored_unlinked ?? [];
  const filteredIgnored = existingIgnored.filter((k) => k !== ignoreKey);
  const ignoredChanged = filteredIgnored.length !== existingIgnored.length;
  const nextMeta = ignoredChanged
    ? { ...snapshot.meta, ignored_unlinked: filteredIgnored, updated_at: now }
    : snapshot.meta;

  if (workspace.mode === 'google') {
    await updateCellsByIdRaw(
      workspace.id,
      [
        {
          tab: 'Entities',
          id: updated.entity_id,
          cells: { status: 'active', updated_at: now },
        },
      ],
      { strictColumns: true },
    );
    if (ignoredChanged) {
      await patchMetaKeysRaw(workspace.id, {
        ignored_unlinked: JSON.stringify(filteredIgnored),
        updated_at: now,
      });
    }
  }

  return {
    entity: updated,
    nextSnapshot: {
      ...snapshot,
      meta: nextMeta,
      entities: existingEntities.map((e) => (e.entity_id === entityId ? updated : e)),
    },
  };
}

/**
 * Unlink & Remove (Constraint 7):
 * 1. Clears `*_id` on referencing rows while strictly PRESERVING each row's historical text snapshot
 *    (falling back to `entity.name` only if the text cell was blank).
 * 2. Physically deletes ALL rows matching `entityId` from `Entities`.
 * 3. Records the unlinked text key(s) in `_Meta.ignored_unlinked` so `NEEDS REVIEW` does not
 *    immediately prompt the user to recreate the entity they intentionally removed.
 */
export async function persistUnlinkAndRemoveEntity(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  entityId: string,
): Promise<{
  deletedEntityId: string;
  unlinkedCount: number;
  updatedOrders: OrderRecord[];
  updatedShipments: ShipmentRecord[];
  updatedReturns: ReturnRecord[];
  nextSnapshot: DatabaseSnapshot;
}> {
  assertEditableWorkspace(workspace);
  const existingEntities = snapshot.entities ?? [];
  const target = existingEntities.find((e) => e.entity_id === entityId);
  if (!target) {
    throw new Error(`ENTITY_NOT_FOUND: Entity "${entityId}" not found.`);
  }

  const now = nowIso();
  const cellUpdates: CellPatchById[] = [];
  const updatedOrders: OrderRecord[] = [];
  const updatedShipments: ShipmentRecord[] = [];
  const updatedReturns: ReturnRecord[] = [];
  const ignoredKeys = new Set<string>(snapshot.meta.ignored_unlinked ?? []);
  ignoredKeys.add(makeIgnoredUnlinkedKey(target.entity_type, target.normalized_name));

  const nextOrders = snapshot.orders.map((order) => {
    if (target.entity_type === 'merchant' && (order.merchant_id ?? '').trim() === target.entity_id) {
      const existingText = (order.merchant_raw ?? order.merchant ?? '').trim();
      const preservedText = existingText || target.name;
      ignoredKeys.add(makeIgnoredUnlinkedKey('merchant', preservedText));
      const next: OrderRecord = {
        ...order,
        merchant: preservedText,
        merchant_id: '',
        merchant_raw: preservedText,
        updated_at: now,
      };
      updatedOrders.push(next);
      const cells: Record<string, SheetCellValue> = { merchant_id: '', updated_at: now };
      if (!existingText) cells.merchant = preservedText;
      cellUpdates.push({ tab: 'Orders', id: order.order_id, cells });
      return next;
    }

    if (
      target.entity_type === 'payment_card' &&
      (order.payment_card_id ?? '').trim() === target.entity_id
    ) {
      const existingText = (order.card_raw ?? order.card ?? '').trim();
      const preservedText = existingText || target.name;
      ignoredKeys.add(makeIgnoredUnlinkedKey('payment_card', preservedText));
      const next: OrderRecord = {
        ...order,
        card: preservedText,
        payment_card_id: '',
        card_raw: preservedText,
        updated_at: now,
      };
      updatedOrders.push(next);
      const cells: Record<string, SheetCellValue> = { payment_card_id: '', updated_at: now };
      if (!existingText) cells.card = preservedText;
      cellUpdates.push({ tab: 'Orders', id: order.order_id, cells });
      return next;
    }

    return order;
  });

  const nextShipments = snapshot.shipments.map((shipment) => {
    if (
      target.entity_type === 'carrier' &&
      (shipment.carrier_id ?? '').trim() === target.entity_id
    ) {
      const existingText = (shipment.carrier_raw ?? shipment.carrier ?? '').trim();
      const preservedText = existingText || target.name;
      ignoredKeys.add(makeIgnoredUnlinkedKey('carrier', preservedText));
      const next: ShipmentRecord = {
        ...shipment,
        carrier: preservedText,
        carrier_id: '',
        carrier_raw: preservedText,
        updated_at: now,
      };
      updatedShipments.push(next);
      const cells: Record<string, SheetCellValue> = { carrier_id: '', updated_at: now };
      if (!existingText) cells.carrier = preservedText;
      cellUpdates.push({ tab: 'Shipments', id: shipment.shipment_id, cells });
      return next;
    }
    return shipment;
  });

  const nextReturns = snapshot.returns.map((ret) => {
    if (target.entity_type === 'carrier' && (ret.carrier_id ?? '').trim() === target.entity_id) {
      const existingText = (ret.carrier_raw ?? ret.carrier ?? '').trim();
      const preservedText = existingText || target.name;
      ignoredKeys.add(makeIgnoredUnlinkedKey('carrier', preservedText));
      const next: ReturnRecord = {
        ...ret,
        carrier: preservedText,
        carrier_id: '',
        carrier_raw: preservedText,
        updated_at: now,
      };
      updatedReturns.push(next);
      const cells: Record<string, SheetCellValue> = { carrier_id: '', updated_at: now };
      if (!existingText) cells.carrier = preservedText;
      cellUpdates.push({ tab: 'Returns', id: ret.return_id, cells });
      return next;
    }
    return ret;
  });

  const nextIgnored = Array.from(ignoredKeys);
  const nextMeta: DatabaseMeta = {
    ...snapshot.meta,
    ignored_unlinked: nextIgnored,
    updated_at: now,
  };

  if (workspace.mode === 'google') {
    if (cellUpdates.length > 0) {
      await updateCellsByIdRaw(workspace.id, cellUpdates, { strictColumns: true });
    }
    await deleteRowsById(workspace.id, 'Entities', [target.entity_id]);
    await patchMetaKeysRaw(workspace.id, {
      ignored_unlinked: JSON.stringify(nextIgnored),
      updated_at: now,
    });
  }

  const nextSnapshot: DatabaseSnapshot = {
    ...snapshot,
    meta: nextMeta,
    orders: nextOrders,
    shipments: nextShipments,
    returns: nextReturns,
    entities: existingEntities.filter((e) => e.entity_id !== target.entity_id),
  };

  return {
    deletedEntityId: target.entity_id,
    unlinkedCount: cellUpdates.length,
    updatedOrders,
    updatedShipments,
    updatedReturns,
    nextSnapshot,
  };
}

/**
 * Dismisses an unlinked RC2 reconciliation group without creating or merging an entity
 * by recording `${entityType}:${normalizedText}` in `_Meta.ignored_unlinked`.
 */
export async function persistDismissUnlinkedIssue(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  issue: UnlinkedReconciliationIssue,
): Promise<{
  nextMeta: DatabaseMeta;
  nextSnapshot: DatabaseSnapshot;
}> {
  assertEditableWorkspace(workspace);
  const now = nowIso();
  const ignoredSet = new Set<string>(snapshot.meta.ignored_unlinked ?? []);
  ignoredSet.add(makeIgnoredUnlinkedKey(issue.entityType, issue.normalizedText));
  const nextIgnored = Array.from(ignoredSet);

  const nextMeta: DatabaseMeta = {
    ...snapshot.meta,
    ignored_unlinked: nextIgnored,
    updated_at: now,
  };

  if (workspace.mode === 'google') {
    await patchMetaKeysRaw(workspace.id, {
      ignored_unlinked: JSON.stringify(nextIgnored),
      updated_at: now,
    });
  }

  return {
    nextMeta,
    nextSnapshot: {
      ...snapshot,
      meta: nextMeta,
    },
  };
}

function applyEntityLinkToRefs(
  snapshot: DatabaseSnapshot,
  refs: ReadonlyArray<UnlinkedReconciliationIssue['refs'][number]>,
  targetEntity: EntityRecord,
  now: string,
): {
  cellUpdates: CellPatchById[];
  updatedOrders: OrderRecord[];
  updatedShipments: ShipmentRecord[];
  updatedReturns: ReturnRecord[];
  nextOrders: OrderRecord[];
  nextShipments: ShipmentRecord[];
  nextReturns: ReturnRecord[];
} {
  const orderRefsById = new Map<string, Array<UnlinkedReconciliationIssue['refs'][number]>>();
  const shipmentRefIds = new Set<string>();
  const returnRefIds = new Set<string>();

  for (const ref of refs) {
    if (ref.tab === 'Orders') {
      const list = orderRefsById.get(ref.recordId);
      if (list) list.push(ref);
      else orderRefsById.set(ref.recordId, [ref]);
    } else if (ref.tab === 'Shipments') {
      shipmentRefIds.add(ref.recordId);
    } else if (ref.tab === 'Returns') {
      returnRefIds.add(ref.recordId);
    }
  }

  const cellUpdates: CellPatchById[] = [];
  const updatedOrders: OrderRecord[] = [];
  const updatedShipments: ShipmentRecord[] = [];
  const updatedReturns: ReturnRecord[] = [];

  const nextOrders = snapshot.orders.map((order) => {
    const matchedRefs = orderRefsById.get(order.order_id);
    if (!matchedRefs || matchedRefs.length === 0) return order;
    let next = order;
    const cells: Record<string, SheetCellValue> = { updated_at: now };

    for (const ref of matchedRefs) {
      if (ref.idField === 'merchant_id') {
        next = {
          ...next,
          merchant: targetEntity.name,
          merchant_id: targetEntity.entity_id,
          merchant_raw: targetEntity.name,
          updated_at: now,
        };
        cells.merchant = targetEntity.name;
        cells.merchant_id = targetEntity.entity_id;
      } else if (ref.idField === 'payment_card_id') {
        next = {
          ...next,
          card: targetEntity.name,
          payment_card_id: targetEntity.entity_id,
          card_raw: targetEntity.name,
          updated_at: now,
        };
        cells.card = targetEntity.name;
        cells.payment_card_id = targetEntity.entity_id;
      }
    }

    updatedOrders.push(next);
    cellUpdates.push({ tab: 'Orders', id: order.order_id, cells });
    return next;
  });

  const nextShipments = snapshot.shipments.map((shipment) => {
    if (!shipmentRefIds.has(shipment.shipment_id)) return shipment;
    const next: ShipmentRecord = {
      ...shipment,
      carrier: targetEntity.name,
      carrier_id: targetEntity.entity_id,
      carrier_raw: targetEntity.name,
      updated_at: now,
    };
    updatedShipments.push(next);
    cellUpdates.push({
      tab: 'Shipments',
      id: shipment.shipment_id,
      cells: {
        carrier: targetEntity.name,
        carrier_id: targetEntity.entity_id,
        updated_at: now,
      },
    });
    return next;
  });

  const nextReturns = snapshot.returns.map((ret) => {
    if (!returnRefIds.has(ret.return_id)) return ret;
    const next: ReturnRecord = {
      ...ret,
      carrier: targetEntity.name,
      carrier_id: targetEntity.entity_id,
      carrier_raw: targetEntity.name,
      updated_at: now,
    };
    updatedReturns.push(next);
    cellUpdates.push({
      tab: 'Returns',
      id: ret.return_id,
      cells: {
        carrier: targetEntity.name,
        carrier_id: targetEntity.entity_id,
        updated_at: now,
      },
    });
    return next;
  });

  return {
    cellUpdates,
    updatedOrders,
    updatedShipments,
    updatedReturns,
    nextOrders,
    nextShipments,
    nextReturns,
  };
}

/**
 * `RC2` Resolution — Unlinked -> `Merge into <Match>`:
 * Links all rows in the unlinked reconciliation group to an existing target entity and syncs canonical text.
 */
export async function persistResolveUnlinkedMerge(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  issue: UnlinkedReconciliationIssue,
  targetEntityId: string,
): Promise<{
  target: EntityRecord;
  updatedOrders: OrderRecord[];
  updatedShipments: ShipmentRecord[];
  updatedReturns: ReturnRecord[];
  nextSnapshot: DatabaseSnapshot;
}> {
  assertEditableWorkspace(workspace);
  const target = (snapshot.entities ?? []).find((e) => e.entity_id === targetEntityId);
  if (!target) {
    throw new Error(`ENTITY_NOT_FOUND: Target entity "${targetEntityId}" not found.`);
  }
  if (target.entity_type !== issue.entityType) {
    throw new Error(
      `ENTITY_TYPE_MISMATCH: Cannot link "${issue.entityType}" issue to "${target.entity_type}".`,
    );
  }

  const now = nowIso();
  const applied = applyEntityLinkToRefs(snapshot, issue.refs, target, now);

  if (workspace.mode === 'google' && applied.cellUpdates.length > 0) {
    await updateCellsByIdRaw(workspace.id, applied.cellUpdates, { strictColumns: true });
  }

  return {
    target,
    updatedOrders: applied.updatedOrders,
    updatedShipments: applied.updatedShipments,
    updatedReturns: applied.updatedReturns,
    nextSnapshot: {
      ...snapshot,
      orders: applied.nextOrders,
      shipments: applied.nextShipments,
      returns: applied.nextReturns,
    },
  };
}

/**
 * `RC2` Resolution — Unlinked -> `Create New`:
 * Creates (or restores if archived exact match) an entity for the unlinked text and links all rows in the group.
 */
export async function persistResolveUnlinkedCreate(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  issue: UnlinkedReconciliationIssue,
  customName?: string,
): Promise<{
  entity: EntityRecord;
  created: boolean;
  updatedOrders: OrderRecord[];
  updatedShipments: ShipmentRecord[];
  updatedReturns: ReturnRecord[];
  nextSnapshot: DatabaseSnapshot;
}> {
  assertEditableWorkspace(workspace);
  const cleanName = (customName ?? issue.rawText).trim();
  if (!cleanName) {
    throw new Error('ENTITY_NAME_EMPTY: Entity name cannot be empty.');
  }

  const now = nowIso();
  const norm = normalizeEntityName(cleanName);
  const existingEntities = snapshot.entities ?? [];
  const exactExisting = existingEntities.find(
    (e) =>
      e.entity_type === issue.entityType &&
      normalizeEntityName(e.normalized_name || e.name) === norm,
  );

  let entity: EntityRecord;
  let created = false;
  let nextEntities = existingEntities;
  const extraCellUpdates: CellPatchById[] = [];

  if (exactExisting) {
    if (exactExisting.status === 'archived') {
      entity = { ...exactExisting, status: 'active', updated_at: now };
      nextEntities = existingEntities.map((e) => (e.entity_id === entity.entity_id ? entity : e));
      extraCellUpdates.push({
        tab: 'Entities',
        id: entity.entity_id,
        cells: { status: 'active', updated_at: now },
      });
    } else {
      entity = exactExisting;
    }
  } else {
    entity = {
      entity_id: allocateDeterministicEntityId(issue.entityType, norm, existingEntities),
      entity_type: issue.entityType,
      name: cleanName,
      normalized_name: norm,
      status: 'active',
      notes: '',
      created_at: now,
      updated_at: now,
    };
    created = true;
    nextEntities = [...existingEntities, entity];
    if (workspace.mode === 'google') {
      await appendRecordsRaw(workspace.id, 'Entities', [entityRecordToMap(entity)]);
    }
  }

  const ignoreKey = makeIgnoredUnlinkedKey(entity.entity_type, entity.normalized_name);
  const issueIgnoreKey = makeIgnoredUnlinkedKey(issue.entityType, issue.normalizedText);
  const existingIgnored = snapshot.meta.ignored_unlinked ?? [];
  const filteredIgnored = existingIgnored.filter((k) => k !== ignoreKey && k !== issueIgnoreKey);
  const ignoredChanged = filteredIgnored.length !== existingIgnored.length;
  const nextMeta = ignoredChanged
    ? { ...snapshot.meta, ignored_unlinked: filteredIgnored, updated_at: now }
    : snapshot.meta;

  const applied = applyEntityLinkToRefs(snapshot, issue.refs, entity, now);
  const allUpdates = [...extraCellUpdates, ...applied.cellUpdates];
  if (workspace.mode === 'google') {
    if (allUpdates.length > 0) {
      await updateCellsByIdRaw(workspace.id, allUpdates, { strictColumns: true });
    }
    if (ignoredChanged) {
      await patchMetaKeysRaw(workspace.id, {
        ignored_unlinked: JSON.stringify(filteredIgnored),
        updated_at: now,
      });
    }
  }

  return {
    entity,
    created,
    updatedOrders: applied.updatedOrders,
    updatedShipments: applied.updatedShipments,
    updatedReturns: applied.updatedReturns,
    nextSnapshot: {
      ...snapshot,
      meta: nextMeta,
      orders: applied.nextOrders,
      shipments: applied.nextShipments,
      returns: applied.nextReturns,
      entities: nextEntities,
      hasEntitiesTab: true,
    },
  };
}

/**
 * `RC2` Resolution — Mismatch -> `Adopt New Text`:
 * - If another existing entity already matches the new text, re-links ONLY the mismatched rows to that entity.
 * - Otherwise renames the canonical entity to `issue.rawText` and syncs rows that belonged to this mismatch
 *   group, rows still holding the old canonical name, and empty-ID text matches — while preserving any OTHER
 *   unresolved mismatch groups on the same entity untouched for explicit user review (F6).
 */
export async function persistResolveMismatchAdopt(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  issue: MismatchReconciliationIssue,
): Promise<{
  mode: 'renamed_entity' | 'relinked_existing';
  entity: EntityRecord;
  updatedOrders: OrderRecord[];
  updatedShipments: ShipmentRecord[];
  updatedReturns: ReturnRecord[];
  nextSnapshot: DatabaseSnapshot;
}> {
  assertEditableWorkspace(workspace);
  const cleanText = issue.rawText.trim();
  if (!cleanText) {
    throw new Error('ENTITY_NAME_EMPTY: Cannot adopt empty text.');
  }

  const existingEntities = snapshot.entities ?? [];
  const currentEntity = existingEntities.find(
    (e) => e.entity_id === issue.entityId && e.entity_type === issue.entityType,
  );
  if (!currentEntity) {
    throw new Error(`ENTITY_NOT_FOUND: Entity "${issue.entityId}" not found.`);
  }

  const now = nowIso();
  const normText = normalizeEntityName(cleanText);
  const existingOther = existingEntities.find(
    (e) =>
      e.entity_id !== currentEntity.entity_id &&
      e.entity_type === issue.entityType &&
      normalizeEntityName(e.normalized_name || e.name) === normText,
  );

  if (existingOther) {
    const applied = applyEntityLinkToRefs(snapshot, issue.refs, existingOther, now);
    if (workspace.mode === 'google' && applied.cellUpdates.length > 0) {
      await updateCellsByIdRaw(workspace.id, applied.cellUpdates, { strictColumns: true });
    }
    return {
      mode: 'relinked_existing',
      entity: existingOther,
      updatedOrders: applied.updatedOrders,
      updatedShipments: applied.updatedShipments,
      updatedReturns: applied.updatedReturns,
      nextSnapshot: {
        ...snapshot,
        orders: applied.nextOrders,
        shipments: applied.nextShipments,
        returns: applied.nextReturns,
      },
    };
  }

  // Rename canonical entity without overwriting OTHER distinct mismatch groups on the same entity
  const updatedEntity: EntityRecord = {
    ...currentEntity,
    name: cleanText,
    normalized_name: normText,
    updated_at: now,
  };

  const adoptedRefKeys = new Set(issue.refs.map((r) => `${r.tab}:${r.recordId}:${r.idField}`));
  const oldCanonicalTrimmed = currentEntity.name.trim();
  const shouldSyncLinkedRow = (
    refKey: string,
    recordEntityId: string | undefined,
    rawText: string | undefined,
  ): { syncSheet: boolean; updateCanonicalOnly: boolean } => {
    const id = (recordEntityId ?? '').trim();
    const raw = (rawText ?? '').trim();
    if (!id) {
      // Empty-ID normalized text match against old entity name (Constraint 5)
      if (raw && normalizeEntityName(raw) === currentEntity.normalized_name) {
        return { syncSheet: true, updateCanonicalOnly: false };
      }
      return { syncSheet: false, updateCanonicalOnly: false };
    }
    if (id !== currentEntity.entity_id) {
      return { syncSheet: false, updateCanonicalOnly: false };
    }
    // Linked to currentEntity:
    // Sync sheet text if row is in this adopted mismatch group OR still matches old canonical name / blank.
    // Otherwise it belongs to another unresolved mismatch group (e.g. 'Amazon.com' vs 'AMZN') -> preserve its raw cell!
    if (adoptedRefKeys.has(refKey) || !raw || raw === oldCanonicalTrimmed || raw === cleanText) {
      return { syncSheet: true, updateCanonicalOnly: false };
    }
    return { syncSheet: false, updateCanonicalOnly: true };
  };

  const cellUpdates: CellPatchById[] = [
    {
      tab: 'Entities',
      id: updatedEntity.entity_id,
      cells: {
        name: updatedEntity.name,
        normalized_name: updatedEntity.normalized_name,
        updated_at: now,
      },
    },
  ];
  const updatedOrders: OrderRecord[] = [];
  const updatedShipments: ShipmentRecord[] = [];
  const updatedReturns: ReturnRecord[] = [];

  const nextOrders = snapshot.orders.map((order) => {
    if (currentEntity.entity_type === 'merchant') {
      const decision = shouldSyncLinkedRow(
        `Orders:${order.order_id}:merchant_id`,
        order.merchant_id,
        order.merchant_raw ?? order.merchant,
      );
      if (decision.syncSheet) {
        const next: OrderRecord = {
          ...order,
          merchant: cleanText,
          merchant_id: updatedEntity.entity_id,
          merchant_raw: cleanText,
          updated_at: now,
        };
        updatedOrders.push(next);
        cellUpdates.push({
          tab: 'Orders',
          id: order.order_id,
          cells: {
            merchant: cleanText,
            merchant_id: updatedEntity.entity_id,
            updated_at: now,
          },
        });
        return next;
      }
      if (decision.updateCanonicalOnly) {
        // Keep its distinct sheet `merchant_raw` untouched so its separate mismatch card remains in NEEDS REVIEW
        return { ...order, merchant: cleanText };
      }
    }

    if (currentEntity.entity_type === 'payment_card') {
      const decision = shouldSyncLinkedRow(
        `Orders:${order.order_id}:payment_card_id`,
        order.payment_card_id,
        order.card_raw ?? order.card,
      );
      if (decision.syncSheet) {
        const next: OrderRecord = {
          ...order,
          card: cleanText,
          payment_card_id: updatedEntity.entity_id,
          card_raw: cleanText,
          updated_at: now,
        };
        updatedOrders.push(next);
        cellUpdates.push({
          tab: 'Orders',
          id: order.order_id,
          cells: {
            card: cleanText,
            payment_card_id: updatedEntity.entity_id,
            updated_at: now,
          },
        });
        return next;
      }
      if (decision.updateCanonicalOnly) {
        return { ...order, card: cleanText };
      }
    }

    return order;
  });

  const nextShipments = snapshot.shipments.map((shipment) => {
    if (currentEntity.entity_type !== 'carrier') return shipment;
    const decision = shouldSyncLinkedRow(
      `Shipments:${shipment.shipment_id}:carrier_id`,
      shipment.carrier_id,
      shipment.carrier_raw ?? shipment.carrier,
    );
    if (decision.syncSheet) {
      const next: ShipmentRecord = {
        ...shipment,
        carrier: cleanText,
        carrier_id: updatedEntity.entity_id,
        carrier_raw: cleanText,
        updated_at: now,
      };
      updatedShipments.push(next);
      cellUpdates.push({
        tab: 'Shipments',
        id: shipment.shipment_id,
        cells: {
          carrier: cleanText,
          carrier_id: updatedEntity.entity_id,
          updated_at: now,
        },
      });
      return next;
    }
    if (decision.updateCanonicalOnly) {
      return { ...shipment, carrier: cleanText };
    }
    return shipment;
  });

  const nextReturns = snapshot.returns.map((ret) => {
    if (currentEntity.entity_type !== 'carrier') return ret;
    const decision = shouldSyncLinkedRow(
      `Returns:${ret.return_id}:carrier_id`,
      ret.carrier_id,
      ret.carrier_raw ?? ret.carrier,
    );
    if (decision.syncSheet) {
      const next: ReturnRecord = {
        ...ret,
        carrier: cleanText,
        carrier_id: updatedEntity.entity_id,
        carrier_raw: cleanText,
        updated_at: now,
      };
      updatedReturns.push(next);
      cellUpdates.push({
        tab: 'Returns',
        id: ret.return_id,
        cells: {
          carrier: cleanText,
          carrier_id: updatedEntity.entity_id,
          updated_at: now,
        },
      });
      return next;
    }
    if (decision.updateCanonicalOnly) {
      return { ...ret, carrier: cleanText };
    }
    return ret;
  });

  if (workspace.mode === 'google') {
    await updateCellsByIdRaw(workspace.id, cellUpdates, { strictColumns: true });
  }

  return {
    mode: 'renamed_entity',
    entity: updatedEntity,
    updatedOrders,
    updatedShipments,
    updatedReturns,
    nextSnapshot: {
      ...snapshot,
      orders: nextOrders,
      shipments: nextShipments,
      returns: nextReturns,
      entities: existingEntities.map((e) =>
        e.entity_id === updatedEntity.entity_id ? updatedEntity : e,
      ),
    },
  };
}

/**
 * `RC2` Resolution — Mismatch -> `Revert to <EntityName>`:
 * Restores the sheet text cells of the mismatched rows back to the canonical `Entities[id].name`.
 */
export async function persistResolveMismatchRevert(
  workspace: WorkspaceDescriptor,
  snapshot: DatabaseSnapshot,
  issue: MismatchReconciliationIssue,
): Promise<{
  entity: EntityRecord;
  updatedOrders: OrderRecord[];
  updatedShipments: ShipmentRecord[];
  updatedReturns: ReturnRecord[];
  nextSnapshot: DatabaseSnapshot;
}> {
  assertEditableWorkspace(workspace);
  const target = (snapshot.entities ?? []).find(
    (e) => e.entity_id === issue.entityId && e.entity_type === issue.entityType,
  );
  if (!target) {
    throw new Error(`ENTITY_NOT_FOUND: Entity "${issue.entityId}" not found.`);
  }

  const now = nowIso();
  const applied = applyEntityLinkToRefs(snapshot, issue.refs, target, now);

  if (workspace.mode === 'google' && applied.cellUpdates.length > 0) {
    await updateCellsByIdRaw(workspace.id, applied.cellUpdates, { strictColumns: true });
  }

  return {
    entity: target,
    updatedOrders: applied.updatedOrders,
    updatedShipments: applied.updatedShipments,
    updatedReturns: applied.updatedReturns,
    nextSnapshot: {
      ...snapshot,
      orders: applied.nextOrders,
      shipments: applied.nextShipments,
      returns: applied.nextReturns,
    },
  };
}
