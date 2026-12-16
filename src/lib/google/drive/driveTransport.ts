import { getValidAccessToken, invalidateCachedToken } from '../auth';

export const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
export const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
export const FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';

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

export function escapeDriveQueryLiteral(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}
