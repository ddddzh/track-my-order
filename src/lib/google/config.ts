import type { GoogleCredentialsConfig } from '../../types/domain';

const STORAGE_KEY = 'ordervault.google.credentials.v1';
const APPLICATIONS_FOLDER_STORAGE_KEY = 'trackmyorder.applications_folder.v1';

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

export function getSavedApplicationsFolder(): SavedApplicationsFolder | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(APPLICATIONS_FOLDER_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { id?: unknown; name?: unknown };
    const id = typeof parsed?.id === 'string' ? parsed.id.trim() : '';
    if (!id) return null;
    const name =
      typeof parsed?.name === 'string' && parsed.name.trim()
        ? parsed.name.trim()
        : DEFAULT_APPLICATIONS_FOLDER_NAME;
    return { id, name };
  } catch {
    return null;
  }
}

export function saveApplicationsFolder(folder: SavedApplicationsFolder | null): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (!folder || !folder.id.trim()) {
      localStorage.removeItem(APPLICATIONS_FOLDER_STORAGE_KEY);
      return;
    }
    const name = folder.name?.trim() || DEFAULT_APPLICATIONS_FOLDER_NAME;
    localStorage.setItem(
      APPLICATIONS_FOLDER_STORAGE_KEY,
      JSON.stringify({
        id: folder.id.trim(),
        name,
      }),
    );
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
