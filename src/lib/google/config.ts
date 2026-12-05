import type { GoogleCredentialsConfig } from '../../types/domain';

const STORAGE_KEY = 'ordervault.google.credentials.v1';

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
