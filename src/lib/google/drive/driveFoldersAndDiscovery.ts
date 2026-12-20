import {
  APP_PROPERTY_KEY,
  APP_PROPERTY_VALUE,
  APP_ROLE_APPLICATIONS_ROOT,
  APP_ROLE_ATTACHMENTS_ROOT,
  APP_ROLE_DB_SHEET,
  APP_ROLE_IMAGES_ROOT,
  APP_ROLE_KEY,
  APP_ROLE_ORDER_ATTACHMENTS,
  APP_ROLE_WORKSPACE_ROOT,
  DEFAULT_APPLICATIONS_FOLDER_NAME,
  getSavedApplicationsFolder,
  saveApplicationsFolder,
  SERVERLESS_APPS_ROOT_KEY,
  SERVERLESS_APPS_ROOT_VALUE,
} from '../config';
import {
  DRIVE_API_BASE,
  DriveApiError,
  driveFetch,
  escapeDriveQueryLiteral,
  FOLDER_MIME_TYPE,
  type DriveFileMeta,
} from './driveTransport';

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
      saveApplicationsFolder(null, accountEmail);
    } catch (err) {
      if (
        err instanceof DriveApiError &&
        !err.isInsufficientScope &&
        (err.status === 403 || err.status === 404)
      ) {
        saveApplicationsFolder(null, accountEmail);
      } else {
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
  const ownedTagged = (taggedRes.files ?? []).find((f) => f.ownedByMe === true);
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
  const ownedRootNamed = (rootNameRes.files ?? []).find((f) => f.ownedByMe === true);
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
