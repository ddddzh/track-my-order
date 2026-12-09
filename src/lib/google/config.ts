import type { GoogleCredentialsConfig } from '../../types/domain';

const STORAGE_KEY = 'ordervault.google.credentials.v1';
const LEGACY_APPLICATIONS_FOLDER_STORAGE_KEY = 'trackmyorder.applications_folder.v1';
const APPLICATIONS_FOLDERS_BY_ACCOUNT_KEY = 'trackmyorder.applications_folders.v2';
const DEFAULT_ACCOUNT_BUCKET = '__default__';

export const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
].join(' ');

export const APP_PROPERTY_KEY = 'ordervault_app';
export const APP_PROPERTY_VALUE = 'order-tracker-v1';
export const APP_ROLE_KEY = 'ordervault_role';
export const APP_ROLE_DB_SHEET = 'db_sheet';
export const APP_ROLE_ATTACHMENTS_ROOT = 'attachments_root';
export const APP_ROLE_ORDER_ATTACHMENTS = 'order_attachments';
export const APP_ROLE_WORKSPACE_ROOT = 'workspace_root';
export const APP_ROLE_APPLICATIONS_ROOT = 'applications_root';
export const APP_ROLE_IMAGES_ROOT = 'images_root';
export const APP_ROLE_README_FILE = 'readme_file';
export const SERVERLESS_APPS_ROOT_KEY = 'serverless_apps_root';
export const SERVERLESS_APPS_ROOT_VALUE = 'applications';
export const DEFAULT_APPLICATIONS_FOLDER_NAME = 'Applications';
export const DEFAULT_DB_FOLDER_NAME = 'Track-My-Order';

export interface SavedApplicationsFolder {
  id: string;
  name: string;
}

function normalizeAccountBucket(accountEmail?: string | null): string {
  const clean = (accountEmail ?? '').trim().toLowerCase();
  return clean || DEFAULT_ACCOUNT_BUCKET;
}

function readApplicationsFolderMap(): Record<string, SavedApplicationsFolder> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(APPLICATIONS_FOLDERS_BY_ACCOUNT_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, { id?: unknown; name?: unknown }>;
    if (!parsed || typeof parsed !== 'object') return {};
    const map: Record<string, SavedApplicationsFolder> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const id = typeof v?.id === 'string' ? v.id.trim() : '';
      if (!id) continue;
      const name =
        typeof v?.name === 'string' && v.name.trim()
          ? v.name.trim()
          : DEFAULT_APPLICATIONS_FOLDER_NAME;
      map[k] = { id, name };
    }
    return map;
  } catch {
    return {};
  }
}

export function getSavedApplicationsFolder(
  accountEmail?: string | null,
): SavedApplicationsFolder | null {
  if (typeof localStorage === 'undefined') return null;
  const bucket = normalizeAccountBucket(accountEmail);
  const map = readApplicationsFolderMap();
  if (map[bucket]) {
    return map[bucket];
  }

  // Only fall back to legacy global key when no accountEmail is specified
  if (!accountEmail) {
    try {
      const legacyRaw = localStorage.getItem(LEGACY_APPLICATIONS_FOLDER_STORAGE_KEY);
      if (legacyRaw) {
        const parsed = JSON.parse(legacyRaw) as { id?: unknown; name?: unknown };
        const id = typeof parsed?.id === 'string' ? parsed.id.trim() : '';
        if (id) {
          const name =
            typeof parsed?.name === 'string' && parsed.name.trim()
              ? parsed.name.trim()
              : DEFAULT_APPLICATIONS_FOLDER_NAME;
          return { id, name };
        }
      }
    } catch {
      // ignore
    }
  }
  return null;
}

export function saveApplicationsFolder(
  folder: SavedApplicationsFolder | null,
  accountEmail?: string | null,
): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const bucket = normalizeAccountBucket(accountEmail);
    const map = readApplicationsFolderMap();
    if (!folder || !folder.id.trim()) {
      delete map[bucket];
      if (Object.keys(map).length === 0) {
        localStorage.removeItem(APPLICATIONS_FOLDERS_BY_ACCOUNT_KEY);
      } else {
        localStorage.setItem(APPLICATIONS_FOLDERS_BY_ACCOUNT_KEY, JSON.stringify(map));
      }
      if (!accountEmail) {
        localStorage.removeItem(LEGACY_APPLICATIONS_FOLDER_STORAGE_KEY);
      }
      return;
    }

    const name = folder.name?.trim() || DEFAULT_APPLICATIONS_FOLDER_NAME;
    map[bucket] = { id: folder.id.trim(), name };
    localStorage.setItem(APPLICATIONS_FOLDERS_BY_ACCOUNT_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage access/quota errors
  }
}

export function getGoogleCredentials(): GoogleCredentialsConfig {
  const envClientId = (import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim();
  const envApiKey = (import.meta.env.VITE_GOOGLE_API_KEY ?? '').trim();

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { clientId?: string; apiKey?: string };
      const localClientId = (parsed.clientId ?? '').trim();
      const localApiKey = (parsed.apiKey ?? '').trim();
      if (localClientId || localApiKey) {
        return {
          clientId: localClientId || envClientId,
          apiKey: localApiKey || envApiKey,
          source: 'localStorage',
        };
      }
    }
  } catch {
    // Ignore corrupted localStorage
  }

  if (envClientId || envApiKey) {
    return {
      clientId: envClientId,
      apiKey: envApiKey,
      source: 'env',
    };
  }

  return {
    clientId: '',
    apiKey: '',
    source: 'none',
  };
}

export function saveGoogleCredentials(clientId: string, apiKey: string): void {
  localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      clientId: clientId.trim(),
      apiKey: apiKey.trim(),
    }),
  );
}

export function clearSavedGoogleCredentials(): void {
  localStorage.removeItem(STORAGE_KEY);
}

/**
 * Extracts Google Cloud Project Number (AppId) from an OAuth Client ID.
 * Example: "123456789012-abc.apps.googleusercontent.com" -> "123456789012"
 */
export function extractGoogleAppId(clientId: string): string {
  const match = clientId.trim().match(/^(\d+)-/);
  return match ? match[1] : '';
}
