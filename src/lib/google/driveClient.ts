import { getValidAccessToken, invalidateCachedToken } from './auth';
import {
  APP_PROPERTY_KEY,
  APP_PROPERTY_VALUE,
  APP_ROLE_APPLICATIONS_ROOT,
  APP_ROLE_ATTACHMENTS_ROOT,
  APP_ROLE_DB_SHEET,
  APP_ROLE_IMAGES_ROOT,
  APP_ROLE_KEY,
  APP_ROLE_ORDER_ATTACHMENTS,
  APP_ROLE_README_FILE,
  APP_ROLE_WORKSPACE_ROOT,
  DEFAULT_APPLICATIONS_FOLDER_NAME,
  getSavedApplicationsFolder,
  saveApplicationsFolder,
  SERVERLESS_APPS_ROOT_KEY,
  SERVERLESS_APPS_ROOT_VALUE,
} from './config';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';

export class DriveApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'DriveApiError';
    this.status = status;
  }
}

export interface DriveFileMeta {
  id: string;
  name: string;
  mimeType: string;
  webViewLink?: string;
  parents?: string[];
  size?: string;
  modifiedTime?: string;
  trashed?: boolean;
  ownedByMe?: boolean;
  shared?: boolean;
  capabilities?: {
    canEdit?: boolean;
    canAddChildren?: boolean;
    canRename?: boolean;
    canTrash?: boolean;
    canDelete?: boolean;
    canMoveItemWithinDrive?: boolean;
    canShare?: boolean;
  };
  properties?: Record<string, string>;
  appProperties?: Record<string, string>;
}

export interface DrivePermissionDetail {
  permissionType?: string;
  role?: string;
  inherited?: boolean;
  inheritedFrom?: string;
}

export interface DrivePermission {
  id: string;
  type: 'user' | 'group' | 'domain' | 'anyone';
  role: 'owner' | 'organizer' | 'fileOrganizer' | 'writer' | 'commenter' | 'reader';
  emailAddress?: string;
  displayName?: string;
  photoLink?: string;
  permissionDetails?: DrivePermissionDetail[];
}

async function driveFetch<T>(
  url: string,
  init?: RequestInit,
  retried = false,
): Promise<T> {
  const token = await getValidAccessToken();
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.headers ?? {}),
    },
  });

  if (res.status === 401 && !retried) {
    invalidateCachedToken();
    return driveFetch<T>(url, init, true);
  }

  if (!res.ok) {
    let message = `Drive API error (${res.status})`;
    try {
      const errBody = (await res.json()) as { error?: { message?: string } };
      if (errBody?.error?.message) {
        message = `Drive API (${res.status}): ${errBody.error.message}`;
      }
    } catch {
      // ignore non-json error body
    }
    throw new DriveApiError(message, res.status);
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

/**
 * Creates a Google Spreadsheet directly inside a folder using Drive API v3.
 * (Sheets API v4 `spreadsheets.create` cannot set `parents`.)
 */
export async function createSpreadsheetInFolder(
  folderId: string,
  name: string,
): Promise<DriveFileMeta> {
  return driveFetch<DriveFileMeta>(
    `${DRIVE_API_BASE}/files?fields=id,name,mimeType,webViewLink,parents,capabilities(canEdit)`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name,
        mimeType: 'application/vnd.google-apps.spreadsheet',
        parents: [folderId],
        appProperties: {
          [APP_PROPERTY_KEY]: APP_PROPERTY_VALUE,
          [APP_ROLE_KEY]: APP_ROLE_DB_SHEET,
        },
      }),
    },
  );
}

/**
 * Creates a top-level Drive folder (used for Picker-free quick creation on iOS Safari PWA).
 */
export async function createRootFolder(folderName: string): Promise<DriveFileMeta> {
  return driveFetch<DriveFileMeta>(
    `${DRIVE_API_BASE}/files?fields=id,name,mimeType,webViewLink,parents`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: folderName,
        mimeType: FOLDER_MIME_TYPE,
        appProperties: {
          [APP_PROPERTY_KEY]: APP_PROPERTY_VALUE,
          [APP_ROLE_KEY]: APP_ROLE_WORKSPACE_ROOT,
        },
      }),
    },
  );
}

/**
 * Creates a subfolder (e.g. `attachments`, `images`, workspace root, or per-order subfolder)
 * inside a parent Drive folder.
 */
export async function createSubfolder(
  parentFolderId: string,
  folderName: string,
  role:
    | typeof APP_ROLE_ATTACHMENTS_ROOT
    | typeof APP_ROLE_ORDER_ATTACHMENTS
    | typeof APP_ROLE_WORKSPACE_ROOT
    | typeof APP_ROLE_IMAGES_ROOT
    | typeof APP_ROLE_APPLICATIONS_ROOT = APP_ROLE_ATTACHMENTS_ROOT,
  extraAppProperties?: Record<string, string>,
): Promise<DriveFileMeta> {
  return driveFetch<DriveFileMeta>(
    `${DRIVE_API_BASE}/files?fields=id,name,mimeType,webViewLink,parents,appProperties`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: folderName,
        mimeType: FOLDER_MIME_TYPE,
        parents: [parentFolderId],
        appProperties: {
          ...(extraAppProperties ?? {}),
          [APP_PROPERTY_KEY]: APP_PROPERTY_VALUE,
          [APP_ROLE_KEY]: role,
        },
      }),
    },
  );
}

function escapeDriveQueryLiteral(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export async function findSubfolderByRole(
  parentFolderId: string,
  role: string,
): Promise<DriveFileMeta | null> {
  if (!parentFolderId || !role) return null;
  const q = [
    `'${escapeDriveQueryLiteral(parentFolderId)}' in parents`,
    `mimeType='${FOLDER_MIME_TYPE}'`,
    `trashed=false`,
    `appProperties has { key='${APP_PROPERTY_KEY}' and value='${APP_PROPERTY_VALUE}' }`,
    `appProperties has { key='${APP_ROLE_KEY}' and value='${escapeDriveQueryLiteral(role)}' }`,
  ].join(' and ');

  const params = new URLSearchParams({
    q,
    orderBy: 'createdTime asc',
    pageSize: '5',
    fields: 'files(id,name,mimeType,webViewLink,parents,trashed,appProperties)',
  });

  const data = await driveFetch<{ files?: DriveFileMeta[] }>(
    `${DRIVE_API_BASE}/files?${params.toString()}`,
  );
  return data.files?.[0] ?? null;
}

/**
 * Looks up an existing non-trashed per-order attachment subfolder inside `attachmentsRootId`
 * tagged with `appProperties.order_id = orderId` so concurrent devices or interrupted Sheet
 * writes reuse the exact same folder instead of creating duplicates.
 */
export async function findOrderAttachmentsSubfolder(
  attachmentsRootId: string,
  orderId: string,
): Promise<DriveFileMeta | null> {
  if (!attachmentsRootId || !orderId) return null;
  const q = [
    `'${escapeDriveQueryLiteral(attachmentsRootId)}' in parents`,
    `mimeType='${FOLDER_MIME_TYPE}'`,
    `trashed=false`,
    `appProperties has { key='${APP_ROLE_KEY}' and value='${APP_ROLE_ORDER_ATTACHMENTS}' }`,
    `appProperties has { key='order_id' and value='${escapeDriveQueryLiteral(orderId)}' }`,
  ].join(' and ');

  const params = new URLSearchParams({
    q,
    orderBy: 'createdTime asc',
    pageSize: '5',
    fields: 'files(id,name,mimeType,webViewLink,parents,trashed,appProperties)',
  });

  const data = await driveFetch<{ files?: DriveFileMeta[] }>(
    `${DRIVE_API_BASE}/files?${params.toString()}`,
  );
  return data.files?.[0] ?? null;
}

/**
 * Auto-discovers all Track My Order database spreadsheets created by this app for the signed-in user
 * across devices (works under non-sensitive `drive.file` scope when using the same OAuth Client ID).
 */
export async function discoverAppDatabases(): Promise<DriveFileMeta[]> {
  const q = [
    `mimeType='application/vnd.google-apps.spreadsheet'`,
    `appProperties has { key='${APP_PROPERTY_KEY}' and value='${APP_PROPERTY_VALUE}' }`,
    `appProperties has { key='${APP_ROLE_KEY}' and value='${APP_ROLE_DB_SHEET}' }`,
    `trashed=false`,
  ].join(' and ');

  const params = new URLSearchParams({
    q,
    orderBy: 'modifiedTime desc',
    pageSize: '50',
    fields:
      'files(id,name,mimeType,webViewLink,parents,modifiedTime,ownedByMe,shared,capabilities(canEdit,canRename,canTrash,canShare),appProperties)',
  });

  const data = await driveFetch<{ files?: DriveFileMeta[] }>(
    `${DRIVE_API_BASE}/files?${params.toString()}`,
  );
  return data.files ?? [];
}

/**
 * Inspects file metadata & native Drive ACL capabilities (Viewer vs Editor, rename, trash, move, share).
 */
export async function getDriveFileMetadata(fileId: string): Promise<DriveFileMeta> {
  const params = new URLSearchParams({
    fields:
      'id,name,mimeType,webViewLink,parents,size,modifiedTime,trashed,ownedByMe,shared,properties,appProperties,capabilities(canEdit,canAddChildren,canRename,canTrash,canMoveItemWithinDrive,canShare)',
  });
  return driveFetch<DriveFileMeta>(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?${params.toString()}`,
  );
}

/**
 * Non-throwing wrapper around `getDriveFileMetadata`; returns null on 403/404 or network errors.
 */
export async function tryGetDriveFileMetadata(fileId: string): Promise<DriveFileMeta | null> {
  if (!fileId) return null;
  try {
    return await getDriveFileMetadata(fileId);
  } catch {
    return null;
  }
}

/**
 * Best-effort removes Applications root tags from an old folder when the user rebinds
 * `~/Applications` to a different directory (so other devices don't pick the old folder).
 */
export async function untagApplicationsFolder(folderId: string): Promise<void> {
  await driveFetch<DriveFileMeta>(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(folderId)}?fields=id,name`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        properties: {
          [SERVERLESS_APPS_ROOT_KEY]: null,
        },
        appProperties: {
          [SERVERLESS_APPS_ROOT_KEY]: null,
          [APP_ROLE_KEY]: null,
        },
      }),
    },
  );
}

/**
 * Best-effort tags a user-bound `Applications` folder with both public `properties`
 * (visible across different serverless apps/OAuth projects) and private `appProperties`
 * so other devices and apps can discover it automatically.
 */
export async function tagApplicationsFolder(folderId: string): Promise<void> {
  await driveFetch<DriveFileMeta>(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(folderId)}?fields=id,name,properties,appProperties`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        properties: {
          [SERVERLESS_APPS_ROOT_KEY]: SERVERLESS_APPS_ROOT_VALUE,
        },
        appProperties: {
          [SERVERLESS_APPS_ROOT_KEY]: SERVERLESS_APPS_ROOT_VALUE,
          [APP_PROPERTY_KEY]: APP_PROPERTY_VALUE,
          [APP_ROLE_KEY]: APP_ROLE_APPLICATIONS_ROOT,
        },
      }),
    },
  );
}

/**
 * Finds an existing `~/Applications` folder bound or created by serverless apps under `drive.file`:
 * 1. Checks per-account localStorage binding (`getSavedApplicationsFolder(accountEmail)`), verifying
 *    existence & ownership; only evicts the binding on definitive 403/404 or trashed status (never on transient errors).
 * 2. Searches Drive for non-trashed folders tagged via public `properties` (cross-app) or private `appProperties`.
 * 3. Falls back to checking for a root-level non-trashed folder named `Applications` accessible to this app.
 */
export async function findApplicationsFolder(
  accountEmail?: string | null,
): Promise<DriveFileMeta | null> {
  const saved = getSavedApplicationsFolder(accountEmail);
  if (saved?.id) {
    try {
      const meta = await getDriveFileMetadata(saved.id);
      if (meta.mimeType === FOLDER_MIME_TYPE && !meta.trashed) {
        if (meta.name && meta.name !== saved.name) {
          saveApplicationsFolder({ id: meta.id, name: meta.name }, accountEmail);
        }
        return meta;
      }
      // Folder was trashed or is no longer a folder -> definitively evict
      saveApplicationsFolder(null, accountEmail);
    } catch (err) {
      if (err instanceof DriveApiError && (err.status === 403 || err.status === 404)) {
        // Definitively inaccessible or deleted for this account -> evict
        saveApplicationsFolder(null, accountEmail);
      } else {
        // Transient network / 401 error: do NOT destroy a valid binding
        throw err;
      }
    }
  }

  const folderFields =
    'files(id,name,mimeType,webViewLink,parents,trashed,ownedByMe,shared,properties,appProperties,capabilities(canEdit,canAddChildren,canRename,canTrash,canMoveItemWithinDrive,canShare))';

  const taggedQuery = [
    `mimeType='${FOLDER_MIME_TYPE}'`,
    `trashed=false`,
    `(properties has { key='${SERVERLESS_APPS_ROOT_KEY}' and value='${SERVERLESS_APPS_ROOT_VALUE}' } or appProperties has { key='${SERVERLESS_APPS_ROOT_KEY}' and value='${SERVERLESS_APPS_ROOT_VALUE}' } or appProperties has { key='${APP_ROLE_KEY}' and value='${APP_ROLE_APPLICATIONS_ROOT}' })`,
  ].join(' and ');

  const taggedParams = new URLSearchParams({
    q: taggedQuery,
    orderBy: 'createdTime asc',
    pageSize: '10',
    fields: folderFields,
  });

  const taggedRes = await driveFetch<{ files?: DriveFileMeta[] }>(
    `${DRIVE_API_BASE}/files?${taggedParams.toString()}`,
  );
  const taggedFiles = taggedRes.files ?? [];
  const ownedTagged = taggedFiles.find((f) => f.ownedByMe === true);
  if (ownedTagged) {
    saveApplicationsFolder({ id: ownedTagged.id, name: ownedTagged.name }, accountEmail);
    return ownedTagged;
  }

  const rootNameQuery = [
    `'root' in parents`,
    `name='${DEFAULT_APPLICATIONS_FOLDER_NAME}'`,
    `mimeType='${FOLDER_MIME_TYPE}'`,
    `trashed=false`,
  ].join(' and ');

  const rootNameParams = new URLSearchParams({
    q: rootNameQuery,
    orderBy: 'createdTime asc',
    pageSize: '10',
    fields: folderFields,
  });

  const rootNameRes = await driveFetch<{ files?: DriveFileMeta[] }>(
    `${DRIVE_API_BASE}/files?${rootNameParams.toString()}`,
  );
  const rootNameFiles = rootNameRes.files ?? [];
  const ownedRootNamed = rootNameFiles.find((f) => f.ownedByMe === true);
  if (ownedRootNamed) {
    saveApplicationsFolder({ id: ownedRootNamed.id, name: ownedRootNamed.name }, accountEmail);
    return ownedRootNamed;
  }

  return null;
}

/**
 * Ensures the user's `~/Applications` folder exists in My Drive root, reusing any bound/existing one
 * or creating a new tagged `Applications` folder (with both public `properties` and private `appProperties`).
 */
export async function ensureApplicationsFolder(
  accountEmail?: string | null,
): Promise<DriveFileMeta> {
  const existing = await findApplicationsFolder(accountEmail);
  if (existing) return existing;

  const created = await driveFetch<DriveFileMeta>(
    `${DRIVE_API_BASE}/files?fields=id,name,mimeType,webViewLink,parents,trashed,ownedByMe,shared,properties,appProperties,capabilities(canEdit,canAddChildren,canRename,canTrash,canMoveItemWithinDrive,canShare)`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: DEFAULT_APPLICATIONS_FOLDER_NAME,
        mimeType: FOLDER_MIME_TYPE,
        parents: ['root'],
        properties: {
          [SERVERLESS_APPS_ROOT_KEY]: SERVERLESS_APPS_ROOT_VALUE,
        },
        appProperties: {
          [SERVERLESS_APPS_ROOT_KEY]: SERVERLESS_APPS_ROOT_VALUE,
          [APP_PROPERTY_KEY]: APP_PROPERTY_VALUE,
          [APP_ROLE_KEY]: APP_ROLE_APPLICATIONS_ROOT,
        },
      }),
    },
  );

  saveApplicationsFolder({ id: created.id, name: created.name }, accountEmail);
  return created;
}

/**
 * Creates a UTF-8 plain text file (e.g. `README.txt`) inside a Drive folder via multipart upload.
 */
export async function createTextFileInFolder(
  folderId: string,
  fileName: string,
  content: string,
  role: string = APP_ROLE_README_FILE,
): Promise<DriveFileMeta> {
  const metadata = {
    name: fileName,
    mimeType: 'text/plain',
    parents: [folderId],
    appProperties: {
      [APP_PROPERTY_KEY]: APP_PROPERTY_VALUE,
      [APP_ROLE_KEY]: role,
    },
  };

  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json; charset=UTF-8' }),
  );
  form.append('file', new Blob([content], { type: 'text/plain; charset=UTF-8' }), fileName);

  return driveFetch<DriveFileMeta>(
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,mimeType,size,webViewLink,parents`,
    {
      method: 'POST',
      body: form,
    },
  );
}

/**
 * Renames a Google Drive file or folder.
 */
export async function renameDriveFile(fileId: string, newName: string): Promise<DriveFileMeta> {
  return driveFetch<DriveFileMeta>(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,webViewLink,parents`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newName }),
    },
  );
}

/**
 * Moves a Google Drive file or folder to the Trash (safe, recoverable deletion).
 */
export async function trashDriveFile(fileId: string): Promise<void> {
  await driveFetch<DriveFileMeta>(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=id,trashed`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trashed: true }),
    },
  );
}

/**
 * Moves a Drive file or folder to `newParentId`, removing previous parents.
 */
export async function moveDriveFile(
  fileId: string,
  newParentId: string,
  currentParents?: string[],
): Promise<DriveFileMeta> {
  let currentMeta: DriveFileMeta | undefined;
  let parents = currentParents;
  if (!parents) {
    currentMeta = await getDriveFileMetadata(fileId);
    parents = currentMeta.parents ?? [];
  }

  const removeParents = parents.filter((p) => p && p !== newParentId);
  const alreadyInTarget = parents.includes(newParentId);

  if (alreadyInTarget && removeParents.length === 0) {
    return currentMeta ?? getDriveFileMetadata(fileId);
  }

  const params = new URLSearchParams({
    fields:
      'id,name,mimeType,webViewLink,parents,ownedByMe,appProperties,capabilities(canEdit,canAddChildren,canRename,canTrash,canMoveItemWithinDrive,canShare)',
  });
  if (!alreadyInTarget) {
    params.set('addParents', newParentId);
  }
  if (removeParents.length > 0) {
    params.set('removeParents', removeParents.join(','));
  }

  return driveFetch<DriveFileMeta>(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?${params.toString()}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    },
  );
}

/**
 * Lists Google Drive ACL permissions on a file or folder.
 */
export async function listDrivePermissions(fileId: string): Promise<DrivePermission[]> {
  const params = new URLSearchParams({
    fields:
      'permissions(id,type,role,emailAddress,displayName,photoLink,permissionDetails(inherited,role,permissionType,inheritedFrom))',
  });
  const data = await driveFetch<{ permissions?: DrivePermission[] }>(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/permissions?${params.toString()}`,
  );
  return data.permissions ?? [];
}

/**
 * Grants Viewer (`reader`) or Editor (`writer`) access on a Drive file or folder to a user email.
 */
export async function createDrivePermission(
  fileId: string,
  options: {
    emailAddress: string;
    role: 'reader' | 'writer';
    sendNotificationEmail: boolean;
    emailMessage?: string;
  },
): Promise<DrivePermission> {
  const params = new URLSearchParams({
    sendNotificationEmail: String(options.sendNotificationEmail),
    fields: 'id,type,role,emailAddress,displayName,photoLink',
  });
  if (options.sendNotificationEmail && options.emailMessage?.trim()) {
    params.set('emailMessage', options.emailMessage.trim());
  }

  return driveFetch<DrivePermission>(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/permissions?${params.toString()}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        type: 'user',
        role: options.role,
        emailAddress: options.emailAddress.trim(),
      }),
    },
  );
}

/**
 * Updates an existing Drive permission's role between Viewer (`reader`) and Editor (`writer`).
 */
export async function updateDrivePermissionRole(
  fileId: string,
  permissionId: string,
  role: 'reader' | 'writer',
): Promise<DrivePermission> {
  const params = new URLSearchParams({
    fields: 'id,type,role,emailAddress,displayName,photoLink',
  });

  return driveFetch<DrivePermission>(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/permissions/${encodeURIComponent(
      permissionId,
    )}?${params.toString()}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role }),
    },
  );
}

/**
 * Revokes an existing Drive permission from a file or folder.
 */
export async function deleteDrivePermission(
  fileId: string,
  permissionId: string,
): Promise<void> {
  await driveFetch<void>(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/permissions/${encodeURIComponent(
      permissionId,
    )}`,
    {
      method: 'DELETE',
    },
  );
}

/**
 * Uploads a local File / Blob into a target Drive folder using multipart upload.
 */
export async function uploadFileToFolder(
  folderId: string,
  file: File,
  customFileName?: string,
  extraAppProperties?: Record<string, string>,
): Promise<DriveFileMeta> {
  const metadata = {
    name: customFileName || file.name,
    parents: [folderId],
    appProperties: {
      ...(extraAppProperties ?? {}),
      [APP_PROPERTY_KEY]: APP_PROPERTY_VALUE,
      [APP_ROLE_KEY]: 'attachment_file',
    },
  };

  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json; charset=UTF-8' }),
  );
  form.append('file', file);

  return driveFetch<DriveFileMeta>(
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,mimeType,size,webViewLink,parents`,
    {
      method: 'POST',
      body: form,
    },
  );
}

export interface DriveMediaFetchResult {
  objectUrl: string | null;
  status?: number;
}

/**
 * Attempts to fetch raw media bytes for inline thumbnail/lightbox rendering (works for files
 * accessible under `drive.file`). Retries once on HTTP 401 after invalidating the cached OAuth
 * token, and returns status metadata so callers can negatively cache collaborator 403/404s.
 */
export async function tryFetchDriveMediaObjectUrlWithStatus(
  fileId: string,
  retryOn401 = true,
): Promise<DriveMediaFetchResult> {
  if (!fileId) return { objectUrl: null };
  try {
    const token = await getValidAccessToken();
    const res = await fetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (res.status === 401 && retryOn401) {
      invalidateCachedToken();
      return tryFetchDriveMediaObjectUrlWithStatus(fileId, false);
    }
    if (!res.ok) return { objectUrl: null, status: res.status };
    const blob = await res.blob();
    return { objectUrl: URL.createObjectURL(blob), status: res.status };
  } catch {
    return { objectUrl: null };
  }
}

/**
 * Attempts to fetch raw media bytes for inline thumbnail rendering (works for files uploaded by current user).
 * Returns null on 403/404 so UI gracefully falls back to `getDrivePreviewUrl(fileId)` (inherits shared folder ACL!).
 */
export async function tryFetchDriveMediaObjectUrl(fileId: string): Promise<string | null> {
  const result = await tryFetchDriveMediaObjectUrlWithStatus(fileId);
  return result.objectUrl;
}

export function getDrivePreviewUrl(fileId: string): string {
  return `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview`;
}

export function getDriveFolderUrl(folderId: string): string {
  return `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`;
}

export function getSpreadsheetEditUrl(spreadsheetId: string): string {
  return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/edit`;
}
