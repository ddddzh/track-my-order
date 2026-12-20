import { getValidAccessToken, invalidateCachedToken } from '../auth';
import { markCachedSessionMissingDriveScope } from '../authSessionStore';
import { isGoogleApiInsufficientScopeBody } from '../oauthScope';

export const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
export const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
export const FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';

export class DriveApiError extends Error {
  status: number;
  isInsufficientScope?: boolean;

  constructor(message: string, status: number, options?: { isInsufficientScope?: boolean }) {
    super(message);
    this.name = 'DriveApiError';
    this.status = status;
    if (options?.isInsufficientScope) {
      this.isInsufficientScope = true;
    }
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

interface DrivePermissionDetail {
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

export async function driveFetch<T>(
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
    let isInsufficientScope = false;
    try {
      const errBody = (await res.json()) as { error?: { message?: string } };
      if (errBody?.error?.message) {
        message = `Drive API (${res.status}): ${errBody.error.message}`;
      }
      if (res.status === 403 && isGoogleApiInsufficientScopeBody(errBody)) {
        isInsufficientScope = true;
        markCachedSessionMissingDriveScope();
      }
    } catch {
      // ignore non-json error body
    }
    throw new DriveApiError(message, res.status, { isInsufficientScope });
  }

  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

export function escapeDriveQueryLiteral(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}
