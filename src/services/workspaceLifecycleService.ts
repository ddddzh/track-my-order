import type { DatabaseSnapshot, WorkspaceDescriptor } from '../types/domain';
import { nowIso } from '../lib/id';
import {
  getActiveAccountEmailHint,
  isStaySignedInEnabled,
} from '../lib/google/auth';
import {
  buildWorkspaceAppUrl,
  buildWorkspaceReadmeContent,
} from '../lib/workspaceUrl';
import {
  APP_ROLE_ATTACHMENTS_ROOT,
  APP_ROLE_IMAGES_ROOT,
  APP_ROLE_KEY,
  APP_ROLE_README_FILE,
  APP_ROLE_WORKSPACE_ROOT,
  DEFAULT_DB_FOLDER_NAME,
  getSavedApplicationsFolder,
  type SavedApplicationsFolder,
} from '../lib/google/config';
import {
  createSpreadsheetInFolder,
  createSubfolder,
  createTextFileInFolder,
  discoverAppDatabases,
  ensureApplicationsFolder,
  findApplicationsFolder,
  getDriveFolderUrl,
  getSpreadsheetEditUrl,
  moveDriveFile,
  renameDriveFile,
  trashDriveFile,
  tryGetDriveFileMetadata,
  type DriveFileMeta,
} from '../lib/google/driveClient';
import { initializeDatabaseSpreadsheet } from '../lib/google/sheetsClient';

const RECENT_WORKSPACES_KEY = 'ordervault.recent.workspaces.v1';
const DEFAULT_RECENT_ACCOUNT_BUCKET = '__default__';

function normalizeRecentAccountBucket(accountEmail?: string | null): string {
  const clean = (accountEmail ?? getActiveAccountEmailHint() ?? '').trim().toLowerCase();
  return clean || DEFAULT_RECENT_ACCOUNT_BUCKET;
}

function sanitizeRecentList(items: unknown): WorkspaceDescriptor[] {
  if (!Array.isArray(items)) return [];
  return items.filter(
    (item): item is WorkspaceDescriptor =>
      Boolean(item) &&
      typeof item === 'object' &&
      (item as WorkspaceDescriptor).mode === 'google' &&
      (item as WorkspaceDescriptor).id !== 'demo-local',
  );
}

function readRecentWorkspacesMap(): Record<string, WorkspaceDescriptor[]> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(RECENT_WORKSPACES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return { [DEFAULT_RECENT_ACCOUNT_BUCKET]: sanitizeRecentList(parsed) };
    }
    if (!parsed || typeof parsed !== 'object') return {};
    const map: Record<string, WorkspaceDescriptor[]> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      const list = sanitizeRecentList(v);
      if (list.length > 0) {
        map[k] = list;
      }
    }
    return map;
  } catch {
    return {};
  }
}

function writeRecentWorkspacesMap(map: Record<string, WorkspaceDescriptor[]>): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const keys = Object.keys(map).filter((k) => map[k]?.length > 0);
    if (keys.length === 0) {
      localStorage.removeItem(RECENT_WORKSPACES_KEY);
      return;
    }
    const clean: Record<string, WorkspaceDescriptor[]> = {};
    for (const k of keys) clean[k] = map[k];
    localStorage.setItem(RECENT_WORKSPACES_KEY, JSON.stringify(clean));
  } catch {
    // ignore storage quota errors
  }
}

export function loadRecentWorkspaces(accountEmail?: string | null): WorkspaceDescriptor[] {
  const bucket = normalizeRecentAccountBucket(accountEmail);
  const map = readRecentWorkspacesMap();
  return map[bucket] ?? [];
}

export function rememberWorkspace(
  ws: WorkspaceDescriptor,
  accountEmail?: string | null,
): WorkspaceDescriptor[] {
  const bucket = normalizeRecentAccountBucket(accountEmail);
  const current = loadRecentWorkspaces(accountEmail);
  if (ws.mode !== 'google') return current;
  const existing = current.filter((item) => item.id !== ws.id);
  const next = [{ ...ws, lastOpenedAt: nowIso() }, ...existing].slice(0, 12);
  if (!isStaySignedInEnabled()) {
    const map = readRecentWorkspacesMap();
    if (bucket in map) {
      delete map[bucket];
      writeRecentWorkspacesMap(map);
    }
    return next;
  }
  const map = readRecentWorkspacesMap();
  map[bucket] = next;
  writeRecentWorkspacesMap(map);
  return next;
}

export function removeRecentWorkspace(
  workspaceId: string,
  accountEmail?: string | null,
): WorkspaceDescriptor[] {
  const bucket = normalizeRecentAccountBucket(accountEmail);
  const map = readRecentWorkspacesMap();
  const next = (map[bucket] ?? []).filter((item) => item.id !== workspaceId);
  if (next.length > 0 && isStaySignedInEnabled()) {
    map[bucket] = next;
  } else {
    delete map[bucket];
  }
  writeRecentWorkspacesMap(map);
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

export function isDedicatedWorkspaceRoot(rootMeta: DriveFileMeta | null): boolean {
  return rootMeta?.appProperties?.[APP_ROLE_KEY] === APP_ROLE_WORKSPACE_ROOT;
}

export function deriveWorkspaceCapabilities(
  file: DriveFileMeta,
  rootMeta: DriveFileMeta | null,
  isDedicatedRoot: boolean,
): Pick<
  WorkspaceDescriptor,
  'isOwner' | 'isShared' | 'canRename' | 'canMove' | 'canTrash' | 'canShare'
> {
  const aclSource = isDedicatedRoot ? rootMeta : file;
  const caps = aclSource?.capabilities;
  const isOwner = isDedicatedRoot
    ? rootMeta?.ownedByMe ?? file.ownedByMe
    : file.ownedByMe ?? rootMeta?.ownedByMe;
  const canMove = isDedicatedRoot ? rootMeta?.capabilities?.canMoveItemWithinDrive : false;

  return {
    isOwner,
    isShared: Boolean(file.shared || rootMeta?.shared),
    canRename: caps?.canRename,
    canMove,
    canTrash: caps?.canTrash,
    canShare: caps?.canShare,
  };
}

function resolveDiscoveredParentFolderName(
  parentFolderId: string | undefined,
  appsFolder: { id: string; name: string } | null,
  rootMetaMap: ReadonlyMap<string, DriveFileMeta | null>,
  parentMetaMap: ReadonlyMap<string, DriveFileMeta | null>,
): string | undefined {
  if (!parentFolderId) return undefined;
  if (appsFolder && parentFolderId === appsFolder.id) return appsFolder.name;
  return rootMetaMap.get(parentFolderId)?.name ?? parentMetaMap.get(parentFolderId)?.name;
}

function mapDriveFileToWorkspaceDescriptor(
  file: DriveFileMeta,
  appsFolder: { id: string; name: string } | null,
  rootMetaMap: ReadonlyMap<string, DriveFileMeta | null>,
  parentMetaMap: ReadonlyMap<string, DriveFileMeta | null>,
): WorkspaceDescriptor {
  const rootFolderId = file.parents?.[0];
  const rootMeta = rootFolderId ? (rootMetaMap.get(rootFolderId) ?? null) : null;
  const isDedicatedRoot = isDedicatedWorkspaceRoot(rootMeta);
  const parentFolderId = rootMeta?.parents?.[0];
  const parentFolderName = resolveDiscoveredParentFolderName(
    parentFolderId,
    appsFolder,
    rootMetaMap,
    parentMetaMap,
  );
  const displayName = isDedicatedRoot && rootMeta?.name ? rootMeta.name : file.name;

  return {
    id: file.id,
    name: displayName,
    mode: 'google',
    rootFolderId,
    rootFolderName: rootMeta?.name,
    isDedicatedRootFolder: isDedicatedRoot,
    parentFolderId,
    parentFolderName,
    canEdit: file.capabilities?.canEdit ?? false,
    ...deriveWorkspaceCapabilities(file, rootMeta, isDedicatedRoot),
    webViewLink: file.webViewLink,
    lastOpenedAt: file.modifiedTime || nowIso(),
  };
}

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

  return files.map((file) =>
    mapDriveFileToWorkspaceDescriptor(file, appsFolder, rootMetaMap, parentMetaMap),
  );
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

  let sheetFile: DriveFileMeta;
  let imagesFolder: DriveFileMeta;
  let attachmentsFolder: DriveFileMeta;
  let meta: DatabaseSnapshot['meta'];
  try {
    [sheetFile, imagesFolder, attachmentsFolder] = await Promise.all([
      createSpreadsheetInFolder(rootFolder.id, `${cleanFolderName} (DB)`),
      createSubfolder(rootFolder.id, 'images', APP_ROLE_IMAGES_ROOT),
      createSubfolder(rootFolder.id, 'attachments', APP_ROLE_ATTACHMENTS_ROOT),
    ]);

    meta = await initializeDatabaseSpreadsheet(sheetFile.id, {
      rootFolderId: rootFolder.id,
      attachmentsFolderId: attachmentsFolder.id,
      imagesFolderId: imagesFolder.id,
    });
  } catch (err) {
    try {
      await trashDriveFile(rootFolder.id);
    } catch {
      // Best-effort rollback so failed DB initialization never leaves an orphaned db_sheet
    }
    throw err;
  }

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
  };

  rememberWorkspace(workspace);
  return { workspace, snapshot, appUrl, parentFolder };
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

    updated = { ...ws, name: clean, rootFolderName: clean };
  } else {
    await renameDriveFile(ws.id, clean);
    updated = { ...ws, name: clean };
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
  if (targetParent.id === ws.rootFolderId) {
    throw new Error('CIRCULAR_WORKSPACE_MOVE: Cannot move a database folder into itself.');
  }
  if (ws.parentFolderId && targetParent.id === ws.parentFolderId) {
    return ws;
  }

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
