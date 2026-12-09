import type {
  AttachmentCategory,
  AttachmentRecord,
  AttachmentTargetType,
  DatabaseMeta,
  DatabaseSnapshot,
  ItemDecision,
  ItemRecord,
  OrderRecord,
  OrderStatusOverride,
  ReturnMethod,
  ReturnRecord,
  ReturnStatus,
  ReturnWindowAnchor,
  ShipmentRecord,
  ShipmentStatus,
  WorkspaceDescriptor,
} from '../types/domain';
import { createSeedDemoDatabase } from '../lib/demoData';
import { getDict } from '../i18n';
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
  appendRowsRaw,
  deleteRowsById,
  ensureTrailingSchemaColumns,
  fetchFullDatabase,
  getSpreadsheetStructure,
  hasAllSchemaTabs,
  initializeDatabaseSpreadsheet,
  rowSerializers,
  SheetsApiError,
  updateRowsByIdRaw,
  writeMetaRaw,
} from '../lib/google/sheetsClient';

const DEMO_STORAGE_KEY = 'ordervault.demo.database.v2';
const RECENT_WORKSPACES_KEY = 'ordervault.recent.workspaces.v1';

export const DEMO_WORKSPACE_ID = 'demo-local';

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
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function rememberWorkspace(ws: WorkspaceDescriptor): WorkspaceDescriptor[] {
  if (ws.mode === 'demo') return loadRecentWorkspaces();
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

export function loadDemoSnapshot(): DatabaseSnapshot {
  try {
    const raw = localStorage.getItem(DEMO_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as DatabaseSnapshot;
      if (parsed && Array.isArray(parsed.orders) && Array.isArray(parsed.items)) {
        return parsed;
      }
    }
  } catch {
    // fallback
  }
  const seed = createSeedDemoDatabase();
  saveDemoSnapshot(seed);
  return seed;
}

export function saveDemoSnapshot(snapshot: DatabaseSnapshot): void {
  try {
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // ignore
  }
}

export function resetDemoSnapshot(): DatabaseSnapshot {
  const seed = createSeedDemoDatabase();
  saveDemoSnapshot(seed);
  return seed;
}

export function createDemoWorkspaceDescriptor(): WorkspaceDescriptor {
  return {
    id: DEMO_WORKSPACE_ID,
    name: getDict().messages.demoWorkspaceName,
    mode: 'demo',
    rootFolderId: 'demo_folder_root',
    attachmentsFolderId: 'demo_folder_attachments',
    imagesFolderId: 'demo_folder_images',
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
  };

  rememberWorkspace(workspace);
  return { workspace, snapshot, appUrl, parentFolder };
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

  const canEdit = driveMeta.capabilities?.canEdit ?? false;
  const rootFolderId = driveMeta.parents?.[0] ?? '';

  if (!hasAllSchemaTabs(structure)) {
    if (!canEdit) {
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
    } catch (err) {
      throw mapToWorkspaceAccessError(err, link);
    }
  } else if (canEdit) {
    try {
      await ensureTrailingSchemaColumns(spreadsheetId, structure);
    } catch (err) {
      throw mapToWorkspaceAccessError(err, link);
    }
  }

  let snapshot: DatabaseSnapshot;
  try {
    ({ snapshot } = await fetchFullDatabase(spreadsheetId));
  } catch (err) {
    throw mapToWorkspaceAccessError(err, link);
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
    canEdit,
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
  title?: string;
  order_number: string;
  order_date: string;
  total_amount: number | null;
  card: string;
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
): Promise<{ order: OrderRecord; items: ItemRecord[]; nextMeta: DatabaseMeta }> {
  const now = nowIso();
  const orderId = createId('ord');
  const order: OrderRecord = {
    order_id: orderId,
    merchant: input.merchant.trim(),
    title: (input.title ?? '').trim(),
    order_number: input.order_number.trim(),
    order_date: input.order_date.trim() || todayDateString(),
    total_amount: input.total_amount,
    card: input.card.trim(),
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

  const merchants = new Set(currentSnapshot.meta.saved_merchants);
  if (order.merchant) merchants.add(order.merchant);
  const cards = new Set(currentSnapshot.meta.saved_cards);
  if (order.card) cards.add(order.card);

  const nextMeta: DatabaseMeta = {
    ...currentSnapshot.meta,
    saved_merchants: Array.from(merchants),
    saved_cards: Array.from(cards),
    updated_at: now,
  };

  if (workspace.mode === 'google') {
    await appendRowsRaw(workspace.id, 'Orders', [rowSerializers.Orders(order)]);
    if (items.length > 0) {
      await appendRowsRaw(workspace.id, 'Items', items.map(rowSerializers.Items));
    }
    if (
      nextMeta.saved_merchants.length !== currentSnapshot.meta.saved_merchants.length ||
      nextMeta.saved_cards.length !== currentSnapshot.meta.saved_cards.length
    ) {
      await writeMetaRaw(workspace.id, nextMeta);
    }
  }

  return { order, items, nextMeta };
}

export async function persistUpdateOrder(
  workspace: WorkspaceDescriptor,
  currentSnapshot: DatabaseSnapshot,
  existing: OrderRecord,
  patch: {
    merchant?: string;
    title?: string;
    order_number?: string;
    order_date?: string;
    total_amount?: number | null;
    card?: string;
    status_override?: OrderStatusOverride;
    return_window_days?: number | null;
    return_window_anchor?: ReturnWindowAnchor;
    return_deadline?: string;
    notes?: string;
  },
): Promise<{ order: OrderRecord; nextMeta: DatabaseMeta }> {
  const now = nowIso();
  const order: OrderRecord = {
    ...existing,
    merchant: patch.merchant !== undefined ? patch.merchant.trim() : existing.merchant,
    title: patch.title !== undefined ? patch.title.trim() : existing.title,
    order_number:
      patch.order_number !== undefined ? patch.order_number.trim() : existing.order_number,
    order_date: patch.order_date !== undefined ? patch.order_date.trim() : existing.order_date,
    total_amount: patch.total_amount !== undefined ? patch.total_amount : existing.total_amount,
    card: patch.card !== undefined ? patch.card.trim() : existing.card,
    status_override:
      patch.status_override !== undefined ? patch.status_override : existing.status_override,
    return_window_days:
      patch.return_window_days !== undefined
        ? patch.return_window_days && patch.return_window_days > 0
          ? Math.round(patch.return_window_days)
          : null
        : existing.return_window_days,
    return_window_anchor:
      patch.return_window_anchor !== undefined
        ? patch.return_window_anchor
        : existing.return_window_anchor,
    return_deadline:
      patch.return_deadline !== undefined
        ? patch.return_deadline.trim()
        : existing.return_deadline,
    notes: patch.notes !== undefined ? patch.notes.trim() : existing.notes,
    updated_at: now,
  };

  const merchants = new Set(currentSnapshot.meta.saved_merchants);
  if (order.merchant) merchants.add(order.merchant);
  const cards = new Set(currentSnapshot.meta.saved_cards);
  if (order.card) cards.add(order.card);

  const nextMeta: DatabaseMeta = {
    ...currentSnapshot.meta,
    saved_merchants: Array.from(merchants),
    saved_cards: Array.from(cards),
    updated_at: now,
  };

  if (workspace.mode === 'google') {
    await updateRowsByIdRaw(workspace.id, [
      { tab: 'Orders', id: order.order_id, values: rowSerializers.Orders(order) },
    ]);
    if (
      nextMeta.saved_merchants.length !== currentSnapshot.meta.saved_merchants.length ||
      nextMeta.saved_cards.length !== currentSnapshot.meta.saved_cards.length
    ) {
      await writeMetaRaw(workspace.id, nextMeta);
    }
  }

  return { order, nextMeta };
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
    await appendRowsRaw(workspace.id, 'Items', records.map(rowSerializers.Items));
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

  const allUpdated: ItemRecord[] = [updatedMain];
  if (patch.image_url !== undefined && siblingItemsToSyncImage.length > 0) {
    for (const sib of siblingItemsToSyncImage) {
      if (sib.item_id === existing.item_id) continue;
      allUpdated.push({
        ...sib,
        image_url: nextImageUrl,
        updated_at: now,
      });
    }
  }

  if (workspace.mode === 'google') {
    await updateRowsByIdRaw(
      workspace.id,
      allUpdated.map((it) => ({
        tab: 'Items',
        id: it.item_id,
        values: rowSerializers.Items(it),
      })),
    );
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
  if (workspace.mode === 'demo') {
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
            await writeMetaRaw(workspace.id, nextMeta);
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
    await writeMetaRaw(workspace.id, updatedMeta);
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
      await updateRowsByIdRaw(workspace.id, [
        { tab: 'Orders', id: updatedOrder.order_id, values: rowSerializers.Orders(updatedOrder) },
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
  tracking_number?: string;
  tracking_url?: string;
}

export async function persistShipmentStatusChange(
  workspace: WorkspaceDescriptor,
  shipment: ShipmentRecord,
  nextStatus: ShipmentStatus,
  dateOrOptions?: string | ShipmentStatusTransitionOptions,
): Promise<ShipmentRecord> {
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
  const carrier =
    opts.carrier !== undefined
      ? opts.carrier.trim() || detectCarrier(trackingNumber, trackingUrl)
      : shipment.carrier || detectCarrier(trackingNumber, trackingUrl);

  const updated: ShipmentRecord = {
    ...shipment,
    status: nextStatus,
    carrier,
    tracking_number: trackingNumber,
    tracking_url: trackingUrl,
    ship_date:
      nextStatus === 'shipped'
        ? dateStr || shipment.ship_date
        : shipment.ship_date,
    deliver_date:
      nextStatus === 'delivered' ? dateStr || shipment.deliver_date : shipment.deliver_date,
    updated_at: now,
  };

  if (workspace.mode === 'google') {
    await updateRowsByIdRaw(workspace.id, [
      { tab: 'Shipments', id: updated.shipment_id, values: rowSerializers.Shipments(updated) },
    ]);
  }
  return updated;
}

export async function persistUpdateShipment(
  workspace: WorkspaceDescriptor,
  existing: ShipmentRecord,
  patch: Partial<
    Pick<
      ShipmentRecord,
      'label' | 'carrier' | 'tracking_number' | 'tracking_url' | 'status' | 'ship_date' | 'deliver_date' | 'notes'
    >
  >,
  itemAdjustments?: Array<{ item: ItemRecord; bindQty: number }>,
): Promise<{
  shipment: ShipmentRecord;
  updatedItems: ItemRecord[];
  splitNewItems: ItemRecord[];
}> {
  const now = nowIso();
  const trackingNumber =
    patch.tracking_number !== undefined ? patch.tracking_number.trim() : existing.tracking_number;
  const trackingUrl =
    patch.tracking_url !== undefined
      ? normalizeTrackingUrl(patch.tracking_url)
      : existing.tracking_url;
  const carrier =
    patch.carrier !== undefined
      ? patch.carrier.trim() || detectCarrier(trackingNumber, trackingUrl)
      : existing.carrier || detectCarrier(trackingNumber, trackingUrl);

  const shipment: ShipmentRecord = {
    ...existing,
    label: patch.label !== undefined ? patch.label.trim() : existing.label,
    carrier,
    tracking_number: trackingNumber,
    tracking_url: trackingUrl,
    status: patch.status ?? existing.status,
    ship_date: patch.ship_date !== undefined ? patch.ship_date.trim() : existing.ship_date,
    deliver_date:
      patch.deliver_date !== undefined ? patch.deliver_date.trim() : existing.deliver_date,
    notes: patch.notes !== undefined ? patch.notes.trim() : existing.notes,
    updated_at: now,
  };

  const updatedItems: ItemRecord[] = [];
  const splitNewItems: ItemRecord[] = [];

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
        } else {
          // Keep `desired` in this shipment, split out `qty - desired` back to unshipped
          updatedItems.push({
            ...item,
            quantity: desired,
            updated_at: now,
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
        }
      }
    }
  }

  if (workspace.mode === 'google') {
    await updateRowsByIdRaw(workspace.id, [
      { tab: 'Shipments', id: shipment.shipment_id, values: rowSerializers.Shipments(shipment) },
      ...updatedItems.map((it) => ({
        tab: 'Items' as const,
        id: it.item_id,
        values: rowSerializers.Items(it),
      })),
    ]);
    if (splitNewItems.length > 0) {
      await appendRowsRaw(workspace.id, 'Items', splitNewItems.map(rowSerializers.Items));
    }
  }

  return { shipment, updatedItems, splitNewItems };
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
      await updateRowsByIdRaw(
        workspace.id,
        unbound.map((it) => ({ tab: 'Items', id: it.item_id, values: rowSerializers.Items(it) })),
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
  tracking_number?: string;
  tracking_url?: string;
}

export async function persistReturnStatusChange(
  workspace: WorkspaceDescriptor,
  ret: ReturnRecord,
  nextStatus: ReturnStatus,
  options?: ReturnStatusTransitionOptions,
): Promise<ReturnRecord> {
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
  const carrier =
    ret.return_method === 'mail'
      ? options?.carrier !== undefined
        ? options.carrier.trim() || detectCarrier(trackingNumber, trackingUrl)
        : ret.carrier || detectCarrier(trackingNumber, trackingUrl)
      : '';

  const updated: ReturnRecord = {
    ...ret,
    status: nextStatus,
    rma_number: options?.rma_number !== undefined ? options.rma_number.trim() : ret.rma_number,
    carrier,
    tracking_number: ret.return_method === 'mail' ? trackingNumber : '',
    tracking_url: ret.return_method === 'mail' ? trackingUrl : '',
    refund_amount:
      options?.refundAmount !== undefined ? options.refundAmount : ret.refund_amount,
    updated_at: now,
  };

  if (nextStatus === 'requested' && dateStr) updated.requested_date = dateStr;
  if (nextStatus === 'packed' && dateStr) updated.packed_date = dateStr;
  if (nextStatus === 'shipped' && dateStr) updated.ship_date = dateStr;
  if (nextStatus === 'delivered' && dateStr) updated.deliver_date = dateStr;
  if (nextStatus === 'return_completed' && dateStr) updated.completed_date = dateStr;
  if (nextStatus === 'refunded' && dateStr) updated.refunded_date = dateStr;

  if (workspace.mode === 'google') {
    await updateRowsByIdRaw(workspace.id, [
      { tab: 'Returns', id: updated.return_id, values: rowSerializers.Returns(updated) },
    ]);
  }
  return updated;
}

export async function persistUpdateReturn(
  workspace: WorkspaceDescriptor,
  existing: ReturnRecord,
  patch: Partial<
    Pick<
      ReturnRecord,
      | 'return_method'
      | 'rma_number'
      | 'carrier'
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
  >,
): Promise<ReturnRecord> {
  const method = patch.return_method ?? existing.return_method;
  const trackingNumber =
    patch.tracking_number !== undefined ? patch.tracking_number.trim() : existing.tracking_number;
  const trackingUrl =
    patch.tracking_url !== undefined
      ? normalizeTrackingUrl(patch.tracking_url)
      : existing.tracking_url;
  const carrier =
    method === 'mail'
      ? patch.carrier !== undefined
        ? patch.carrier.trim() || detectCarrier(trackingNumber, trackingUrl)
        : existing.carrier || detectCarrier(trackingNumber, trackingUrl)
      : '';

  const updated: ReturnRecord = {
    ...existing,
    return_method: method,
    rma_number: patch.rma_number !== undefined ? patch.rma_number.trim() : existing.rma_number,
    carrier,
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
    updated_at: nowIso(),
  };

  if (workspace.mode === 'google') {
    await updateRowsByIdRaw(workspace.id, [
      { tab: 'Returns', id: updated.return_id, values: rowSerializers.Returns(updated) },
    ]);
  }
  return updated;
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
      await updateRowsByIdRaw(
        workspace.id,
        unbound.map((it) => ({ tab: 'Items', id: it.item_id, values: rowSerializers.Items(it) })),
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
    await updateRowsByIdRaw(
      workspace.id,
      updated.map((item) => ({
        tab: 'Items',
        id: item.item_id,
        values: rowSerializers.Items(item),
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
    tracking_number?: string;
    tracking_url?: string;
    status: ShipmentStatus;
    ship_date?: string;
    deliver_date?: string;
    notes?: string;
  },
  bindings: Array<{ item: ItemRecord; bindQty: number }>,
): Promise<{
  shipment: ShipmentRecord;
  updatedItems: ItemRecord[];
  splitNewItems: ItemRecord[];
}> {
  const now = nowIso();
  const shipmentId = createId('shp');
  const trackingNumber = (shipmentInput.tracking_number ?? '').trim();
  const trackingUrl = normalizeTrackingUrl(shipmentInput.tracking_url);
  const carrier =
    (shipmentInput.carrier ?? '').trim() || detectCarrier(trackingNumber, trackingUrl);

  const shipment: ShipmentRecord = {
    shipment_id: shipmentId,
    order_id: orderId,
    label: (shipmentInput.label ?? '').trim(),
    carrier,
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
    }
  }

  if (workspace.mode === 'google') {
    await appendRowsRaw(workspace.id, 'Shipments', [rowSerializers.Shipments(shipment)]);
    if (updatedItems.length > 0) {
      await updateRowsByIdRaw(
        workspace.id,
        updatedItems.map((it) => ({
          tab: 'Items',
          id: it.item_id,
          values: rowSerializers.Items(it),
        })),
      );
    }
    if (splitNewItems.length > 0) {
      await appendRowsRaw(workspace.id, 'Items', splitNewItems.map(rowSerializers.Items));
    }
  }

  return { shipment, updatedItems, splitNewItems };
}

export async function persistCreateReturnWithBinding(
  workspace: WorkspaceDescriptor,
  orderId: string,
  returnInput: {
    return_method: ReturnMethod;
    rma_number?: string;
    carrier?: string;
    tracking_number?: string;
    tracking_url?: string;
    status: ReturnStatus;
    refund_amount?: number | null;
    notes?: string;
  },
  bindings: Array<{ item: ItemRecord; bindQty: number }>,
): Promise<{
  ret: ReturnRecord;
  updatedItems: ItemRecord[];
  splitNewItems: ItemRecord[];
}> {
  const now = nowIso();
  const returnId = createId('ret');
  const trackingNumber = (returnInput.tracking_number ?? '').trim();
  const trackingUrl = normalizeTrackingUrl(returnInput.tracking_url);
  const carrier =
    returnInput.return_method === 'mail'
      ? (returnInput.carrier ?? '').trim() || detectCarrier(trackingNumber, trackingUrl)
      : '';

  const today = todayDateString();
  const ret: ReturnRecord = {
    return_id: returnId,
    order_id: orderId,
    return_method: returnInput.return_method,
    rma_number: (returnInput.rma_number ?? '').trim(),
    carrier,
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
    }
  }

  if (workspace.mode === 'google') {
    await appendRowsRaw(workspace.id, 'Returns', [rowSerializers.Returns(ret)]);
    if (updatedItems.length > 0) {
      await updateRowsByIdRaw(
        workspace.id,
        updatedItems.map((it) => ({
          tab: 'Items',
          id: it.item_id,
          values: rowSerializers.Items(it),
        })),
      );
    }
    if (splitNewItems.length > 0) {
      await appendRowsRaw(workspace.id, 'Items', splitNewItems.map(rowSerializers.Items));
    }
  }

  return { ret, updatedItems, splitNewItems };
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

  if (workspace.mode === 'demo') {
    const attachment: AttachmentRecord = {
      attachment_id: attachmentId,
      order_id: order.order_id,
      target_type: options.targetType,
      target_id: options.targetId,
      category: options.category,
      file_name: options.file.name,
      mime_type: options.file.type || 'application/octet-stream',
      file_size: options.file.size,
      drive_file_id: `demo_${attachmentId}`,
      web_view_link: '',
      uploaded_by: options.uploadedBy || 'demo@local',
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
    await writeMetaRaw(workspace.id, updatedMeta);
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
    await updateRowsByIdRaw(workspace.id, [
      { tab: 'Orders', id: updatedOrder.order_id, values: rowSerializers.Orders(updatedOrder) },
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

  await appendRowsRaw(workspace.id, 'Attachments', [rowSerializers.Attachments(attachment)]);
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
 * using minimal batched RAW `appendRowsRaw` calls.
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
}> {
  const now = nowIso();
  const orders: OrderRecord[] = [];
  const items: ItemRecord[] = [];
  const shipments: ShipmentRecord[] = [];
  const returns: ReturnRecord[] = [];

  const merchants = new Set(currentSnapshot.meta.saved_merchants);
  const cards = new Set(currentSnapshot.meta.saved_cards);

  for (const parsed of parsedOrders) {
    const orderId = createId('ord');
    const order: OrderRecord = {
      order_id: orderId,
      merchant: parsed.merchant.trim(),
      title: (parsed.title ?? '').trim(),
      order_number: parsed.order_number.trim(),
      order_date: parsed.order_date.trim(),
      total_amount: parsed.total_amount,
      card: parsed.card.trim(),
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

    if (order.merchant) merchants.add(order.merchant);
    if (order.card) cards.add(order.card);

    const shipmentIdMap = new Map<string, string>();
    for (const s of parsed.shipments) {
      const realId = createId('shp');
      shipmentIdMap.set(s.tempId, realId);
      shipments.push({
        shipment_id: realId,
        order_id: orderId,
        label: s.label.trim(),
        carrier: s.carrier.trim(),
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
      returns.push({
        return_id: realId,
        order_id: orderId,
        return_method: r.return_method,
        rma_number: '',
        carrier: r.carrier.trim(),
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

  const nextMeta: DatabaseMeta = {
    ...currentSnapshot.meta,
    saved_merchants: Array.from(merchants),
    saved_cards: Array.from(cards),
    updated_at: now,
  };

  if (workspace.mode === 'google') {
    if (orders.length > 0) {
      await appendRowsRaw(workspace.id, 'Orders', orders.map(rowSerializers.Orders));
    }
    if (items.length > 0) {
      await appendRowsRaw(workspace.id, 'Items', items.map(rowSerializers.Items));
    }
    if (shipments.length > 0) {
      await appendRowsRaw(workspace.id, 'Shipments', shipments.map(rowSerializers.Shipments));
    }
    if (returns.length > 0) {
      await appendRowsRaw(workspace.id, 'Returns', returns.map(rowSerializers.Returns));
    }
    if (
      nextMeta.saved_merchants.length !== currentSnapshot.meta.saved_merchants.length ||
      nextMeta.saved_cards.length !== currentSnapshot.meta.saved_cards.length
    ) {
      await writeMetaRaw(workspace.id, nextMeta);
    }
  }

  return { orders, items, shipments, returns, nextMeta };
}
