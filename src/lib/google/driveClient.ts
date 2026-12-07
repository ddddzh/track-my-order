import { getValidAccessToken, invalidateCachedToken } from './auth';
import {
  APP_PROPERTY_KEY,
  APP_PROPERTY_VALUE,
  APP_ROLE_ATTACHMENTS_ROOT,
  APP_ROLE_DB_SHEET,
  APP_ROLE_KEY,
  APP_ROLE_ORDER_ATTACHMENTS,
} from './config';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';

export interface DriveFileMeta {
  id: string;
  name: string;
  mimeType: string;
  webViewLink?: string;
  parents?: string[];
  size?: string;
  modifiedTime?: string;
  capabilities?: {
    canEdit?: boolean;
    canAddChildren?: boolean;
  };
  appProperties?: Record<string, string>;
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
    throw new Error(message);
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

/**
 * Creates a Google Spreadsheet directly inside a Picker-selected folder using Drive API v3.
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
        mimeType: 'application/vnd.google-apps.folder',
        appProperties: {
          [APP_PROPERTY_KEY]: APP_PROPERTY_VALUE,
          [APP_ROLE_KEY]: 'workspace_root',
        },
      }),
    },
  );
}

/**
 * Creates a subfolder (e.g. `attachments` or per-order subfolder) inside a parent Drive folder.
 */
export async function createSubfolder(
  parentFolderId: string,
  folderName: string,
  role:
    | typeof APP_ROLE_ATTACHMENTS_ROOT
    | typeof APP_ROLE_ORDER_ATTACHMENTS
    | 'workspace_root' = APP_ROLE_ATTACHMENTS_ROOT,
): Promise<DriveFileMeta> {
  return driveFetch<DriveFileMeta>(
    `${DRIVE_API_BASE}/files?fields=id,name,mimeType,webViewLink,parents`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: folderName,
        mimeType: 'application/vnd.google-apps.folder',
        parents: [parentFolderId],
        appProperties: {
          [APP_PROPERTY_KEY]: APP_PROPERTY_VALUE,
          [APP_ROLE_KEY]: role,
        },
      }),
    },
  );
}

/**
 * Auto-discovers all OrderVault database spreadsheets created by this app for the signed-in user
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
    fields: 'files(id,name,mimeType,webViewLink,parents,modifiedTime,capabilities(canEdit),appProperties)',
  });

  const data = await driveFetch<{ files?: DriveFileMeta[] }>(
    `${DRIVE_API_BASE}/files?${params.toString()}`,
  );
  return data.files ?? [];
}

/**
 * Inspects file metadata & native Drive ACL capabilities (Viewer vs Editor).
 */
export async function getDriveFileMetadata(fileId: string): Promise<DriveFileMeta> {
  const params = new URLSearchParams({
    fields: 'id,name,mimeType,webViewLink,parents,size,modifiedTime,capabilities(canEdit,canAddChildren)',
  });
  return driveFetch<DriveFileMeta>(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?${params.toString()}`,
  );
}

/**
 * Uploads a local File / Blob into a target Drive folder using multipart upload.
 */
export async function uploadFileToFolder(
  folderId: string,
  file: File,
  customFileName?: string,
): Promise<DriveFileMeta> {
  const metadata = {
    name: customFileName || file.name,
    parents: [folderId],
    appProperties: {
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

/**
 * Attempts to fetch raw media bytes for inline thumbnail rendering (works for files uploaded by current user).
 * Returns null on 403/404 so UI gracefully falls back to `getDrivePreviewUrl(fileId)` (inherits shared folder ACL!).
 */
export async function tryFetchDriveMediaObjectUrl(fileId: string): Promise<string | null> {
  try {
    const token = await getValidAccessToken();
    const res = await fetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (!res.ok) return null;
    const blob = await res.blob();
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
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
