import { getValidAccessToken, invalidateCachedToken } from '../auth';
import { markCachedSessionMissingDriveScope } from '../authSessionStore';
import {
  APP_PROPERTY_KEY,
  APP_PROPERTY_VALUE,
  APP_ROLE_KEY,
  APP_ROLE_README_FILE,
} from '../config';
import { isGoogleApiInsufficientScopeBody } from '../oauthScope';
import { getDriveFileMetadata } from './driveFoldersAndDiscovery';
import {
  DRIVE_API_BASE,
  DRIVE_UPLOAD_BASE,
  driveFetch,
  type DriveFileMeta,
  type DrivePermission,
} from './driveTransport';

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

interface DriveThumbnailBytesResult {
  buffer: ArrayBuffer | null;
  mimeType: string;
  status?: number;
  isInsufficientScope?: boolean;
}

async function checkInsufficientScope403Response(res: Response): Promise<boolean> {
  if (res.status !== 403) return false;
  try {
    const errBody = await res.json();
    if (isGoogleApiInsufficientScopeBody(errBody)) {
      markCachedSessionMissingDriveScope();
      return true;
    }
  } catch {
    // ignore non-json error body
  }
  return false;
}

/**
 * Passively fetches raw image bytes for persistent IndexedDB thumbnail/preview caching without
 * triggering interactive/popup GIS token prompts when the 1-hour OAuth token is expired.
 * Retries once on HTTP 401 after invalidating the cached OAuth token.
 */
export async function fetchDriveThumbnailBytesPassively(
  fileId: string,
  retryOn401 = true,
): Promise<DriveThumbnailBytesResult> {
  if (!fileId) return { buffer: null, mimeType: '' };
  try {
    const token = await getValidAccessToken({ passive: true });
    const res = await fetch(
      `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    if (res.status === 401 && retryOn401) {
      invalidateCachedToken();
      return fetchDriveThumbnailBytesPassively(fileId, false);
    }
    if (!res.ok) {
      const isInsufficientScope = await checkInsufficientScope403Response(res);
      return {
        buffer: null,
        mimeType: '',
        status: res.status,
        ...(isInsufficientScope ? { isInsufficientScope: true } : {}),
      };
    }
    const mimeType = res.headers.get('content-type') || 'image/jpeg';
    const buffer = await res.arrayBuffer();
    return { buffer, mimeType, status: res.status };
  } catch {
    return { buffer: null, mimeType: '' };
  }
}

export function getDrivePreviewUrl(fileId: string): string {
  return `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/preview`;
}
