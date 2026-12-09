import type { GoogleUserProfile } from '../../types/domain';
import { getGoogleCredentials, GOOGLE_SCOPES } from './config';

interface StoredToken {
  accessToken: string;
  expiresAt: number; // epoch ms
  profile: GoogleUserProfile | null;
}

const SESSION_TOKEN_KEY = 'ordervault.google.token.v1';
const OAUTH_STATE_KEY = 'ordervault.google.oauth_state.v1';

interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  callback: (response: GisTokenResponse) => void;
  error_callback?: (error: { type?: string; message?: string }) => void;
  requestAccessToken: (overrideConfig?: { prompt?: '' | 'consent' | 'select_account' }) => void;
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
      picker?: any;
    };
    gapi?: {
      load: (api: string, options: { callback: () => void; onerror?: () => void }) => void;
    };
  }
}

let gisLoadPromise: Promise<void> | null = null;
let cachedToken: StoredToken | null = null;
let initializedClientId = '';
let tokenClient: GisTokenClient | null = null;
let pendingTokenPromise: Promise<string> | null = null;

/**
 * Detects iOS Safari Standalone PWA ("Add to Home Screen") where WebKit aggressively
 * blocks OAuth popups and isolates cookies from Safari.
 */
export function isIosStandalonePwa(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIos =
    /iP(hone|od|ad)/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone =
    (navigator as unknown as { standalone?: boolean }).standalone === true ||
    window.matchMedia?.('(display-mode: standalone)').matches === true;
  return isIos && standalone;
}

function readSessionToken(): StoredToken | null {
  try {
    const raw =
      sessionStorage.getItem(SESSION_TOKEN_KEY) ||
      (isIosStandalonePwa() ? localStorage.getItem(SESSION_TOKEN_KEY) : null);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredToken;
    if (parsed.accessToken && typeof parsed.expiresAt === 'number') {
      return parsed;
    }
  } catch {
    // Ignore invalid storage
  }
  return null;
}

function writeSessionToken(token: StoredToken | null): void {
  cachedToken = token;
  try {
    if (!token) {
      sessionStorage.removeItem(SESSION_TOKEN_KEY);
      localStorage.removeItem(SESSION_TOKEN_KEY);
    } else {
      const serialized = JSON.stringify(token);
      sessionStorage.setItem(SESSION_TOKEN_KEY, serialized);
      // In iOS standalone PWA, sessionStorage is sometimes wiped on OAuth redirect;
      // mirroring into localStorage (still bounded by 1h expiresAt) ensures seamless return.
      if (isIosStandalonePwa()) {
        localStorage.setItem(SESSION_TOKEN_KEY, serialized);
      }
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function loadGisScript(): Promise<void> {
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
          reject(new Error('Failed to load Google Identity Services script. Check your network connection.'));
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
      reject(new Error('Failed to load Google Identity Services script. Check your network connection.'));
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
  void loadGisScript().then(() => {
    try {
      getOrInitTokenClient(clientId);
    } catch {
      // ignore
    }
  }).catch(() => {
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

export function getCachedSession(): StoredToken | null {
  if (!cachedToken) {
    cachedToken = readSessionToken();
  }
  if (cachedToken && Date.now() < cachedToken.expiresAt - 15_000) {
    return cachedToken;
  }
  return null;
}

export function getTokenExpiresInSeconds(): number {
  const session = getCachedSession();
  if (!session) return 0;
  return Math.max(0, Math.floor((session.expiresAt - Date.now()) / 1000));
}

export async function fetchGoogleProfile(accessToken: string): Promise<GoogleUserProfile | null> {
  try {
    const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { email?: string; name?: string; picture?: string };
    if (!data.email) return null;
    return {
      email: data.email,
      name: data.name || data.email,
      picture: data.picture,
    };
  } catch {
    return null;
  }
}

/**
 * Full-page OAuth 2.0 Implicit Redirect Flow — immune to iOS Safari Standalone PWA popup blockers!
 * Remember to add the app URL to Authorized redirect URIs in Google Cloud Console.
 */
export function startOAuthRedirectFlow(): void {
  const { clientId } = getGoogleCredentials();
  if (!clientId) {
    throw new Error('Google OAuth Client ID is not configured. Open Google Config to set it up.');
  }
  const state = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  try {
    localStorage.setItem(OAUTH_STATE_KEY, state);
  } catch {
    // ignore
  }
  const redirectUri = `${window.location.origin}${window.location.pathname}`;
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'token',
    scope: GOOGLE_SCOPES,
    include_granted_scopes: 'true',
    state,
    prompt: 'select_account',
  });
  window.location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
}

/**
 * Parses `#access_token=...` returned from OAuth Redirect Flow and immediately strips it from the URL.
 */
export async function consumeOAuthRedirectHash(): Promise<{
  accessToken: string;
  profile: GoogleUserProfile | null;
} | null> {
  if (typeof window === 'undefined') return null;
  const hash = window.location.hash;
  if (!hash || !hash.includes('access_token=')) return null;

  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const accessToken = params.get('access_token');
  if (!accessToken) return null;

  const expectedState = localStorage.getItem(OAUTH_STATE_KEY);
  const returnedState = params.get('state');
  localStorage.removeItem(OAUTH_STATE_KEY);

  // Strip token from browser address bar immediately
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);

  if (expectedState && returnedState && expectedState !== returnedState) {
    throw new Error('OAuth state mismatch. Please try signing in again.');
  }

  const expiresInSec = Number(params.get('expires_in')) || 3600;
  const expiresAt = Date.now() + expiresInSec * 1000;
  writeSessionToken({ accessToken, expiresAt, profile: null });

  const profile = await fetchGoogleProfile(accessToken);
  writeSessionToken({ accessToken, expiresAt, profile });
  return { accessToken, profile };
}

export async function requestGoogleAccessToken(options?: {
  interactive?: boolean;
  prompt?: '' | 'consent' | 'select_account';
  preferRedirect?: boolean;
}): Promise<{ accessToken: string; profile: GoogleUserProfile | null }> {
  const { clientId } = getGoogleCredentials();
  if (!clientId) {
    throw new Error('Google OAuth Client ID is not configured. Click "API Config" to set it up.');
  }

  if (options?.preferRedirect || (options?.interactive && isIosStandalonePwa())) {
    startOAuthRedirectFlow();
    // Navigation starts immediately; return never-resolving promise so UI stays in loading state
    return new Promise(() => {});
  }

  // Only await if GIS hasn't finished preloading (keeps Safari user-gesture synchronous when preloaded)
  if (!window.google?.accounts?.oauth2) {
    await loadGisScript();
  }
  const client = getOrInitTokenClient(clientId);

  const prompt =
    options?.prompt !== undefined
      ? options.prompt
      : options?.interactive === false
        ? ''
        : 'select_account';
  const isAccountSwitch = prompt === 'select_account' || prompt === 'consent';

  const token = await new Promise<string>((resolve, reject) => {
    client.callback = (resp: GisTokenResponse) => {
      if (resp.error || !resp.access_token) {
        reject(new Error(resp.error_description || resp.error || 'Google sign-in failed or was cancelled.'));
        return;
      }
      const expiresInSec = Number(resp.expires_in) || 3600;
      const expiresAt = Date.now() + expiresInSec * 1000;
      const prevProfile = isAccountSwitch
        ? null
        : cachedToken?.profile ?? readSessionToken()?.profile ?? null;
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

    client.requestAccessToken({ prompt });
  });

  const existingProfile = isAccountSwitch ? null : cachedToken?.profile ?? null;
  const profile = existingProfile || (await fetchGoogleProfile(token));
  if (cachedToken) {
    writeSessionToken({ ...cachedToken, profile });
  }
  return { accessToken: token, profile };
}

export async function getValidAccessToken(): Promise<string> {
  const existing = getCachedSession();
  if (existing && Date.now() < existing.expiresAt - 60_000) {
    return existing.accessToken;
  }

  if (pendingTokenPromise) {
    return pendingTokenPromise;
  }

  pendingTokenPromise = (async () => {
    try {
      const { accessToken } = await requestGoogleAccessToken({ interactive: false, prompt: '' });
      return accessToken;
    } catch {
      throw new Error('SESSION_EXPIRED: Google session expired. Tap "Reconnect" at the top to continue.');
    } finally {
      pendingTokenPromise = null;
    }
  })();

  return pendingTokenPromise;
}

export function invalidateCachedToken(): void {
  const prev = cachedToken ?? readSessionToken();
  if (prev) {
    writeSessionToken({ ...prev, expiresAt: 0 });
  }
}

export function signOutGoogle(): void {
  const current = cachedToken ?? readSessionToken();
  if (current?.accessToken && window.google?.accounts?.oauth2) {
    try {
      window.google.accounts.oauth2.revoke(current.accessToken);
    } catch {
      // Ignore revoke failures
    }
  }
  writeSessionToken(null);
}
