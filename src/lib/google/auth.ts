import type { GoogleUserProfile } from '../../types/domain';
import { isIosStandalonePwa } from '../platform';
import {
  clearSilentReconnectGuards,
  getActiveAccountEmailHint,
  getAuthEpoch,
  getCachedSession,
  getCachedTokenInMemory,
  getRememberedAccount,
  isStaySignedInEnabled,
  readSessionToken,
  resetAuthSessionStoreForTests,
  setStaySignedInEnabled,
  subscribeAuthEpoch,
  subscribeAuthStorageChanges,
  syncCachedSessionFromStorage,
  writeRememberedAccount,
  writeSessionToken,
  writeStoredOAuthState,
  type OAuthPrompt,
  type StoredToken,
} from './authSessionStore';
import { getGoogleCredentials, GOOGLE_SCOPES } from './config';
import {
  canAttemptSilentReconnect,
  consumeOAuthRedirectHash,
  fetchGoogleProfile,
  isPendingAccountSwitchRedirect,
  startOAuthRedirectFlow,
  startSilentOAuthReconnect,
} from './oauthRedirect';
import type { GooglePickerNamespace } from './pickerTypes';

export {
  canAttemptSilentReconnect,
  consumeOAuthRedirectHash,
  getActiveAccountEmailHint,
  getAuthEpoch,
  getCachedSession,
  getRememberedAccount,
  isIosStandalonePwa,
  isPendingAccountSwitchRedirect,
  isStaySignedInEnabled,
  setStaySignedInEnabled,
  startSilentOAuthReconnect,
  subscribeAuthEpoch,
  subscribeAuthStorageChanges,
  syncCachedSessionFromStorage,
  type StoredToken,
};

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  callback: (response: GisTokenResponse) => void;
  error_callback?: (error: { type?: string; message?: string }) => void;
  requestAccessToken: (overrideConfig?: {
    prompt?: OAuthPrompt;
    hint?: string;
  }) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        oauth2?: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (response: GisTokenResponse) => void;
            error_callback?: (error: { type?: string; message?: string }) => void;
          }) => GisTokenClient;
          revoke: (token: string, callback?: () => void) => void;
        };
      };
      picker?: GooglePickerNamespace;
    };
    gapi?: {
      load: (api: string, options: { callback: () => void; onerror?: () => void }) => void;
    };
  }
}

let gisLoadPromise: Promise<void> | null = null;
let initializedClientId = '';
let tokenClient: GisTokenClient | null = null;
let pendingTokenPromise: Promise<string> | null = null;

/**
 * Resets in-memory auth state. Intended for unit tests.
 */
export function resetAuthStateForTests(): void {
  gisLoadPromise = null;
  initializedClientId = '';
  tokenClient = null;
  pendingTokenPromise = null;
  resetAuthSessionStoreForTests();
}

function loadGisScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google Identity Services requires a browser environment.'));
  }
  if (window.google?.accounts?.oauth2) {
    return Promise.resolve();
  }
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]',
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => {
          gisLoadPromise = null;
          reject(
            new Error(
              'Failed to load Google Identity Services script. Check your network connection.',
            ),
          );
        },
        { once: true },
      );
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisLoadPromise = null;
      reject(
        new Error('Failed to load Google Identity Services script. Check your network connection.'),
      );
    };
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

/**
 * Eagerly preloads GIS on mount so Safari / iOS click handlers invoke requestAccessToken synchronously.
 */
export function preloadGisScript(): void {
  const { clientId } = getGoogleCredentials();
  if (!clientId) return;
  void loadGisScript()
    .then(() => {
      try {
        getOrInitTokenClient(clientId);
      } catch {
        // ignore
      }
    })
    .catch(() => {
      // ignore offline preload
    });
}

function getOrInitTokenClient(clientId: string): GisTokenClient {
  if (!window.google?.accounts?.oauth2) {
    throw new Error('Google Identity Services is not initialized yet.');
  }
  if (!tokenClient || initializedClientId !== clientId) {
    initializedClientId = clientId;
    tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: GOOGLE_SCOPES,
      callback: () => {},
    });
  }
  return tokenClient;
}

interface ResolvedTokenRequestConfig {
  prompt: OAuthPrompt;
  isAccountSwitch: boolean;
  hint: string | undefined;
}

function resolveTokenRequestConfig(options?: {
  interactive?: boolean;
  prompt?: OAuthPrompt;
  hint?: string;
  switchAccount?: boolean;
}): ResolvedTokenRequestConfig {
  const switchAccount = Boolean(options?.switchAccount);
  let prompt: OAuthPrompt = 'select_account';
  if (options?.prompt !== undefined) {
    prompt = options.prompt;
  } else if (!switchAccount && options?.interactive === false) {
    prompt = 'none';
  }

  const isAccountSwitch = switchAccount || prompt === 'select_account' || prompt === 'consent';
  const fallbackEmail = getCachedTokenInMemory()?.profile?.email || getRememberedAccount()?.email;
  const hint = isAccountSwitch ? undefined : options?.hint || fallbackEmail;
  return { prompt, isAccountSwitch, hint };
}

function executeGisPopupTokenRequest(
  client: GisTokenClient,
  prompt: OAuthPrompt,
  hint: string | undefined,
  isAccountSwitch: boolean,
): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    client.callback = (resp: GisTokenResponse) => {
      if (resp.error || !resp.access_token) {
        reject(
          new Error(
            resp.error_description || resp.error || 'Google sign-in failed or was cancelled.',
          ),
        );
        return;
      }
      clearSilentReconnectGuards();
      const expiresInSec = Number(resp.expires_in) || 3600;
      const expiresAt = Date.now() + expiresInSec * 1000;
      const prevProfile = isAccountSwitch
        ? null
        : getCachedTokenInMemory()?.profile ??
          readSessionToken()?.profile ??
          getRememberedAccount();
      writeSessionToken({
        accessToken: resp.access_token,
        expiresAt,
        profile: prevProfile,
      });
      resolve(resp.access_token);
    };

    client.error_callback = (err) => {
      reject(new Error(err?.message || err?.type || 'Google sign-in popup was blocked or closed.'));
    };

    const requestConfig: { prompt: OAuthPrompt; hint?: string } = { prompt };
    if (hint) {
      requestConfig.hint = hint;
    }
    client.requestAccessToken(requestConfig);
  });
}

export async function requestGoogleAccessToken(options?: {
  interactive?: boolean;
  prompt?: OAuthPrompt;
  hint?: string;
  preferRedirect?: boolean;
  switchAccount?: boolean;
}): Promise<{ accessToken: string; profile: GoogleUserProfile | null }> {
  const { clientId } = getGoogleCredentials();
  if (!clientId) {
    throw new Error('Google OAuth Client ID is not configured. Click "API Config" to set it up.');
  }

  const { prompt, isAccountSwitch, hint } = resolveTokenRequestConfig(options);

  if (options?.preferRedirect || (options?.interactive && isIosStandalonePwa())) {
    startOAuthRedirectFlow({
      prompt,
      loginHint: hint,
      silent: false,
      switchAccount: isAccountSwitch,
    });
    // Navigation starts immediately; return never-resolving promise so UI stays in loading state
    return new Promise(() => {});
  }

  // Only await if GIS hasn't finished preloading (keeps Safari user-gesture synchronous when preloaded)
  if (!window.google?.accounts?.oauth2) {
    await loadGisScript();
  }
  const client = getOrInitTokenClient(clientId);
  const token = await executeGisPopupTokenRequest(client, prompt, hint, isAccountSwitch);

  const existingProfile = isAccountSwitch
    ? null
    : getCachedTokenInMemory()?.profile ?? getRememberedAccount();
  const fetchedProfile = await fetchGoogleProfile(token);
  const profile = fetchedProfile ?? (hint ? existingProfile : null);
  const latestCached = getCachedTokenInMemory();
  if (latestCached) {
    writeSessionToken({ ...latestCached, profile });
  }
  return { accessToken: token, profile };
}

export async function getValidAccessToken(options?: { passive?: boolean }): Promise<string> {
  const existing = syncCachedSessionFromStorage();
  if (existing && Date.now() < existing.expiresAt - 60_000) {
    return existing.accessToken;
  }

  // Passive background media fetches and iOS Standalone PWA never trigger GIS popups
  if (options?.passive || isIosStandalonePwa()) {
    if (existing && Date.now() < existing.expiresAt - 10_000) {
      return existing.accessToken;
    }
    throw new Error(
      'SESSION_EXPIRED: Google session expired. Tap "Sync" to reconnect and sync your changes.',
    );
  }

  if (pendingTokenPromise) {
    return pendingTokenPromise;
  }

  pendingTokenPromise = (async () => {
    try {
      const hintEmail = existing?.profile?.email || getRememberedAccount()?.email;
      const { accessToken } = await requestGoogleAccessToken({
        interactive: false,
        prompt: 'none',
        hint: hintEmail,
      });
      return accessToken;
    } catch {
      // If token still has >10s remaining, allow this request instead of failing early
      const fallback = syncCachedSessionFromStorage();
      if (fallback && Date.now() < fallback.expiresAt - 10_000) {
        return fallback.accessToken;
      }
      throw new Error(
        'SESSION_EXPIRED: Google session expired. Tap "Sync" to reconnect and sync your changes.',
      );
    } finally {
      pendingTokenPromise = null;
    }
  })();

  return pendingTokenPromise;
}

export function invalidateCachedToken(): void {
  const prev = getCachedTokenInMemory() ?? readSessionToken();
  if (prev) {
    writeSessionToken({ ...prev, expiresAt: 0 });
  }
}

export function signOutGoogle(): void {
  const current = getCachedTokenInMemory() ?? readSessionToken();
  if (current?.accessToken && window.google?.accounts?.oauth2) {
    try {
      window.google.accounts.oauth2.revoke(current.accessToken);
    } catch {
      // Ignore revoke failures
    }
  }
  writeSessionToken(null);
  writeRememberedAccount(null);
  writeStoredOAuthState(null);
  clearSilentReconnectGuards();
}
