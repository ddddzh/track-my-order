import type { GoogleUserProfile } from '../../types/domain';
import { getGoogleCredentials, GOOGLE_SCOPES } from './config';
import type { GooglePickerNamespace } from './pickerTypes';

export interface StoredToken {
  accessToken: string;
  expiresAt: number; // epoch ms
  profile: GoogleUserProfile | null;
}

export type OAuthPrompt = '' | 'none' | 'consent' | 'select_account';

export type OAuthRedirectResult =
  | {
      kind: 'success';
      accessToken: string;
      profile: GoogleUserProfile | null;
      silent: boolean;
      switchAccount?: boolean;
    }
  | {
      kind: 'silent_failed';
      error: string;
    };

interface StoredOAuthState {
  state: string;
  silent: boolean;
  switchAccount: boolean;
  createdAt: number;
}

const SESSION_TOKEN_KEY = 'ordervault.google.token.v1';
const ACCOUNT_HINT_KEY = 'ordervault.google.account_hint.v1';
const STAY_SIGNED_IN_KEY = 'ordervault.google.stay_signed_in.v1';
const OAUTH_STATE_KEY = 'ordervault.google.oauth_state.v1';
const SILENT_RECONNECT_GUARD_KEY = 'ordervault.google.silent_guard.v1';
const SILENT_RECONNECT_COOLDOWN_KEY = 'ordervault.google.silent_cooldown.v1';

const SILENT_RECONNECT_COOLDOWN_MS = 2 * 60 * 1000; // 2 minutes
const SILENT_EXPECTED_ERRORS = new Set([
  'interaction_required',
  'login_required',
  'consent_required',
  'account_selection_required',
  'access_denied',
]);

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
let cachedToken: StoredToken | null = null;
let initializedClientId = '';
let tokenClient: GisTokenClient | null = null;
let pendingTokenPromise: Promise<string> | null = null;
let authEpochCounter = 0;
const authEpochListeners = new Set<(epoch: number) => void>();

function bumpAuthEpoch(): void {
  authEpochCounter += 1;
  for (const listener of authEpochListeners) {
    try {
      listener(authEpochCounter);
    } catch {
      // ignore listener errors
    }
  }
}

export function getAuthEpoch(): number {
  return authEpochCounter;
}

export function subscribeAuthEpoch(listener: (epoch: number) => void): () => void {
  authEpochListeners.add(listener);
  return () => {
    authEpochListeners.delete(listener);
  };
}

export function getActiveAccountEmailHint(): string | null {
  return cachedToken?.profile?.email ?? getCachedSession()?.profile?.email ?? getRememberedAccount()?.email ?? null;
}

/**
 * Resets in-memory auth state. Intended for unit tests.
 */
export function resetAuthStateForTests(): void {
  gisLoadPromise = null;
  cachedToken = null;
  initializedClientId = '';
  tokenClient = null;
  pendingTokenPromise = null;
  authEpochCounter = 0;
  authEpochListeners.clear();
}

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

/**
 * Whether session persistence across browser restarts & cold-start silent reconnect
 * are enabled. Defaults to `true` so closing the browser doesn't drop the session.
 */
export function isStaySignedInEnabled(): boolean {
  if (typeof localStorage === 'undefined') return true;
  try {
    const raw = localStorage.getItem(STAY_SIGNED_IN_KEY);
    if (raw === 'false') return false;
  } catch {
    // ignore storage access errors
  }
  return true;
}

function shouldPersistInLocalStorage(): boolean {
  return isStaySignedInEnabled();
}

function parseStoredToken(raw: string | null): StoredToken | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredToken>;
    if (typeof parsed.accessToken === 'string' && parsed.accessToken && typeof parsed.expiresAt === 'number') {
      const profile =
        parsed.profile && typeof parsed.profile.email === 'string' && parsed.profile.email
          ? {
              email: parsed.profile.email,
              name: parsed.profile.name || parsed.profile.email,
              picture: parsed.profile.picture,
            }
          : null;
      return {
        accessToken: parsed.accessToken,
        expiresAt: parsed.expiresAt,
        profile,
      };
    }
  } catch {
    // Ignore invalid storage
  }
  return null;
}

function readSessionToken(): StoredToken | null {
  let fromSession: StoredToken | null = null;
  let fromLocal: StoredToken | null = null;

  try {
    if (typeof sessionStorage !== 'undefined') {
      fromSession = parseStoredToken(sessionStorage.getItem(SESSION_TOKEN_KEY));
    }
  } catch {
    // ignore
  }

  if (shouldPersistInLocalStorage()) {
    try {
      if (typeof localStorage !== 'undefined') {
        fromLocal = parseStoredToken(localStorage.getItem(SESSION_TOKEN_KEY));
      }
    } catch {
      // ignore
    }
  }

  if (fromLocal && fromSession) {
    return fromLocal.expiresAt >= fromSession.expiresAt ? fromLocal : fromSession;
  }
  return fromLocal ?? fromSession;
}

export function getRememberedAccount(): GoogleUserProfile | null {
  if (!isStaySignedInEnabled() || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(ACCOUNT_HINT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GoogleUserProfile>;
    if (typeof parsed.email === 'string' && parsed.email.trim()) {
      const email = parsed.email.trim();
      return {
        email,
        name: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : email,
        picture: typeof parsed.picture === 'string' ? parsed.picture : undefined,
      };
    }
  } catch {
    // Ignore invalid storage
  }
  return null;
}

function writeRememberedAccount(profile: GoogleUserProfile | null): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (!profile?.email || !isStaySignedInEnabled()) {
      localStorage.removeItem(ACCOUNT_HINT_KEY);
    } else {
      localStorage.setItem(
        ACCOUNT_HINT_KEY,
        JSON.stringify({
          email: profile.email,
          name: profile.name || profile.email,
          picture: profile.picture,
        }),
      );
    }
  } catch {
    // Ignore storage quota errors
  }
}

function writeSessionToken(token: StoredToken | null): void {
  const hadValidPrev = Boolean(cachedToken && Date.now() < cachedToken.expiresAt - 15_000);
  cachedToken = token;
  const hasValidNext = Boolean(token && Date.now() < token.expiresAt - 15_000);
  if (hasValidNext && !hadValidPrev) {
    bumpAuthEpoch();
  }
  try {
    if (!token) {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem(SESSION_TOKEN_KEY);
      }
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(SESSION_TOKEN_KEY);
      }
      return;
    }

    const serialized = JSON.stringify(token);
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(SESSION_TOKEN_KEY, serialized);
    }
    if (typeof localStorage !== 'undefined') {
      if (shouldPersistInLocalStorage()) {
        localStorage.setItem(SESSION_TOKEN_KEY, serialized);
      } else {
        localStorage.removeItem(SESSION_TOKEN_KEY);
      }
    }
    if (token.profile?.email && isStaySignedInEnabled()) {
      writeRememberedAccount(token.profile);
    }
  } catch {
    // Ignore storage quota errors
  }
}

function clearSilentReconnectGuards(): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.removeItem(SILENT_RECONNECT_GUARD_KEY);
    }
  } catch {
    // ignore
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(SILENT_RECONNECT_COOLDOWN_KEY);
    }
  } catch {
    // ignore
  }
}

function markSilentReconnectAttempt(now = Date.now()): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(SILENT_RECONNECT_GUARD_KEY, 'attempted');
    }
  } catch {
    // ignore
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SILENT_RECONNECT_COOLDOWN_KEY, String(now));
    }
  } catch {
    // ignore
  }
}

/**
 * Toggles persistent login & cold-start silent reconnect.
 * Turning OFF scrubs persistent token & account hint from localStorage while keeping
 * the current browser tab's sessionStorage token active until the tab closes.
 */
export function setStaySignedInEnabled(enabled: boolean): void {
  if (typeof localStorage !== 'undefined') {
    try {
      // Write preference flag FIRST so other tabs' storage listeners know this is a
      // preference change rather than an explicit sign-out.
      localStorage.setItem(STAY_SIGNED_IN_KEY, enabled ? 'true' : 'false');
    } catch {
      // ignore
    }
  }

  const current = cachedToken ?? readSessionToken();
  if (!enabled) {
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem(SESSION_TOKEN_KEY);
        localStorage.removeItem(ACCOUNT_HINT_KEY);
        localStorage.removeItem(SILENT_RECONNECT_COOLDOWN_KEY);
      } catch {
        // ignore
      }
    }
    if (current && typeof sessionStorage !== 'undefined') {
      try {
        sessionStorage.setItem(SESSION_TOKEN_KEY, JSON.stringify(current));
      } catch {
        // ignore
      }
    }
  } else if (current) {
    writeSessionToken(current);
  }
}

function readStoredOAuthState(): StoredOAuthState | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(OAUTH_STATE_KEY);
    if (!raw) return null;
    if (raw.startsWith('{')) {
      const parsed = JSON.parse(raw) as Partial<StoredOAuthState>;
      if (typeof parsed.state === 'string' && parsed.state) {
        return {
          state: parsed.state,
          silent: Boolean(parsed.silent),
          switchAccount: Boolean(parsed.switchAccount),
          createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : 0,
        };
      }
      return null;
    }
    // Backwards-compatible legacy plain state string
    return {
      state: raw,
      silent: false,
      switchAccount: false,
      createdAt: 0,
    };
  } catch {
    return null;
  }
}

function writeStoredOAuthState(payload: StoredOAuthState | null): void {
  if (typeof localStorage === 'undefined') return;
  try {
    if (!payload) {
      localStorage.removeItem(OAUTH_STATE_KEY);
    } else {
      localStorage.setItem(OAUTH_STATE_KEY, JSON.stringify(payload));
    }
  } catch {
    // ignore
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

/**
 * Re-reads session token from localStorage / sessionStorage (picking the freshest one)
 * so tokens renewed in another tab are immediately visible.
 */
export function syncCachedSessionFromStorage(now = Date.now()): StoredToken | null {
  const stored = readSessionToken();
  if (stored && (!cachedToken || stored.expiresAt > cachedToken.expiresAt)) {
    cachedToken = stored;
    if (typeof sessionStorage !== 'undefined') {
      try {
        sessionStorage.setItem(SESSION_TOKEN_KEY, JSON.stringify(stored));
      } catch {
        // ignore
      }
    }
  } else if (!stored && shouldPersistInLocalStorage()) {
    cachedToken = null;
  }

  if (cachedToken && now < cachedToken.expiresAt - 15_000) {
    return cachedToken;
  }
  return null;
}

export function getCachedSession(now = Date.now()): StoredToken | null {
  if (!cachedToken || now >= cachedToken.expiresAt - 15_000) {
    return syncCachedSessionFromStorage(now);
  }
  return cachedToken;
}

/** Subscribes to cross-tab localStorage changes so token refreshes and sign-outs synchronize immediately. */
export function subscribeAuthStorageChanges(handlers: {
  onSessionRefreshed: (token: StoredToken) => void;
  onSignedOut: () => void;
}): () => void {
  if (typeof window === 'undefined') return () => {};

  const onStorage = (event: StorageEvent) => {
    if (event.storageArea && typeof localStorage !== 'undefined' && event.storageArea !== localStorage) {
      return;
    }

    if (event.key === SESSION_TOKEN_KEY) {
      if (event.newValue) {
        const parsed = parseStoredToken(event.newValue);
        if (parsed && Date.now() < parsed.expiresAt - 15_000) {
          cachedToken = parsed;
          bumpAuthEpoch();
          try {
            sessionStorage.setItem(SESSION_TOKEN_KEY, event.newValue);
          } catch {
            // ignore
          }
          handlers.onSessionRefreshed(parsed);
        }
      } else if (isStaySignedInEnabled() && !getRememberedAccount()) {
        // Explicit sign-out in another tab (not just toggling stay-signed-in off)
        cachedToken = null;
        try {
          sessionStorage.removeItem(SESSION_TOKEN_KEY);
        } catch {
          // ignore
        }
        handlers.onSignedOut();
      }
      return;
    }

    if (event.key === ACCOUNT_HINT_KEY && !event.newValue) {
      if (isStaySignedInEnabled() && !localStorage.getItem(SESSION_TOKEN_KEY)) {
        cachedToken = null;
        try {
          sessionStorage.removeItem(SESSION_TOKEN_KEY);
        } catch {
          // ignore
        }
        handlers.onSignedOut();
      }
    }
  };

  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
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
 * Checks whether cold-start silent OAuth redirect (`prompt=none` + `login_hint`)
 * is safe to attempt without risking a redirect loop or offline failure.
 */
export function canAttemptSilentReconnect(now = Date.now()): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  if (!isStaySignedInEnabled()) return false;

  const { clientId } = getGoogleCredentials();
  if (!clientId) return false;

  const remembered = getRememberedAccount();
  if (!remembered?.email) return false;

  // Per-tab guard: never attempt silent redirect twice in the same tab lifecycle
  try {
    if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem(SILENT_RECONNECT_GUARD_KEY)) {
      return false;
    }
  } catch {
    // ignore
  }

  // Cross-tab / Back-button cooldown: prevents loops if redirect_uri_mismatch occurred
  try {
    if (typeof localStorage !== 'undefined') {
      const rawCooldown = localStorage.getItem(SILENT_RECONNECT_COOLDOWN_KEY);
      if (rawCooldown) {
        const lastAttempt = Number(rawCooldown);
        if (Number.isFinite(lastAttempt) && now - lastAttempt < SILENT_RECONNECT_COOLDOWN_MS) {
          return false;
        }
      }
    }
  } catch {
    // ignore
  }

  // If a recent silent state was never consumed (e.g. user pressed Back from Google error page)
  const unconsumedState = readStoredOAuthState();
  if (
    unconsumedState?.silent &&
    unconsumedState.createdAt > 0 &&
    now - unconsumedState.createdAt < SILENT_RECONNECT_COOLDOWN_MS
  ) {
    return false;
  }

  return true;
}

/**
 * Full-page OAuth 2.0 Implicit Redirect Flow — immune to popup blockers & 3rd-party cookie
 * restrictions (used for cold-start silent reconnect and iOS Safari Standalone PWA).
 * Remember to add the app URL to Authorized redirect URIs in Google Cloud Console.
 */
export function startOAuthRedirectFlow(options?: {
  prompt?: OAuthPrompt;
  loginHint?: string;
  silent?: boolean;
  switchAccount?: boolean;
}): void {
  const { clientId } = getGoogleCredentials();
  if (!clientId) {
    throw new Error('Google OAuth Client ID is not configured. Open Google Config to set it up.');
  }

  const now = Date.now();
  const silent = Boolean(options?.silent);
  const switchAccount = Boolean(options?.switchAccount);
  const prompt: OAuthPrompt =
    options?.prompt !== undefined ? options.prompt : silent ? 'none' : 'select_account';
  const loginHint =
    switchAccount || prompt === 'select_account'
      ? undefined
      : options?.loginHint || getRememberedAccount()?.email;

  const state = `${now.toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  if (switchAccount) {
    writeRememberedAccount(null);
  }
  writeStoredOAuthState({ state, silent, switchAccount, createdAt: now });
  if (silent) {
    markSilentReconnectAttempt(now);
  }

  const redirectUri = `${window.location.origin}${window.location.pathname}`;
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'token',
    scope: GOOGLE_SCOPES,
    include_granted_scopes: 'true',
    state,
  });

  // In Google's OAuth 2.0 endpoint, omitting `prompt` skips re-prompting when already consented;
  // setting `prompt=none` strictly forbids any interactive screen.
  if (prompt) {
    params.set('prompt', prompt);
  }
  if (loginHint) {
    params.set('login_hint', loginHint);
  }

  window.location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
}

/**
 * Attempts a zero-click top-level silent OAuth redirect (`prompt=none` + `login_hint`)
 * on cold start when the 1-hour access token has expired.
 * Returns `true` if navigation started, or `false` if skipped by loop/pref guards.
 */
export function startSilentOAuthReconnect(now = Date.now()): boolean {
  if (!canAttemptSilentReconnect(now)) return false;
  const remembered = getRememberedAccount();
  if (!remembered?.email) return false;
  startOAuthRedirectFlow({
    prompt: 'none',
    loginHint: remembered.email,
    silent: true,
    switchAccount: false,
  });
  return true;
}

export function isPendingAccountSwitchRedirect(): boolean {
  if (typeof window === 'undefined') return false;
  const hash = window.location.hash;
  if (!hash) return false;
  const rawHash = hash.replace(/^#/, '');
  if (!rawHash || rawHash.startsWith('/')) return false;
  const params = new URLSearchParams(rawHash);
  if (!params.get('access_token') && !params.get('error')) return false;
  const storedState = readStoredOAuthState();
  return Boolean(storedState?.switchAccount);
}

/**
 * Parses `#access_token=...` or `#error=...` returned from OAuth Redirect Flow
 * and immediately strips the fragment from the URL bar.
 */
export async function consumeOAuthRedirectHash(): Promise<OAuthRedirectResult | null> {
  if (typeof window === 'undefined') return null;
  const hash = window.location.hash;
  if (!hash) return null;

  const rawHash = hash.replace(/^#/, '');
  // Ignore application route hashes like `#/open/...`
  if (!rawHash || rawHash.startsWith('/')) return null;

  const params = new URLSearchParams(rawHash);
  const accessToken = params.get('access_token');
  const oauthError = params.get('error');
  if (!accessToken && !oauthError) return null;

  const storedState = readStoredOAuthState();
  const returnedState = params.get('state');
  writeStoredOAuthState(null);

  // Strip OAuth token/error from browser address bar immediately
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);

  if (storedState?.state && returnedState && storedState.state !== returnedState) {
    throw new Error('OAuth state mismatch. Please try signing in again.');
  }

  if (oauthError) {
    if (storedState?.silent && SILENT_EXPECTED_ERRORS.has(oauthError)) {
      return { kind: 'silent_failed', error: oauthError };
    }
    const description = params.get('error_description');
    throw new Error(description || oauthError || 'Google sign-in failed or was cancelled.');
  }

  // Successful redirect token! Clear any silent reconnect guards/cooldowns.
  clearSilentReconnectGuards();

  const expiresInSec = Number(params.get('expires_in')) || 3600;
  const expiresAt = Date.now() + expiresInSec * 1000;
  const isSwitch = Boolean(storedState?.switchAccount);
  if (isSwitch) {
    writeRememberedAccount(null);
  }
  const fallbackProfile = isSwitch ? null : getRememberedAccount();

  writeSessionToken({ accessToken: accessToken!, expiresAt, profile: fallbackProfile });

  const fetchedProfile = await fetchGoogleProfile(accessToken!);
  const profile = fetchedProfile ?? fallbackProfile;
  writeSessionToken({ accessToken: accessToken!, expiresAt, profile });

  return {
    kind: 'success',
    accessToken: accessToken!,
    profile,
    silent: Boolean(storedState?.silent),
    ...(isSwitch ? { switchAccount: true } : {}),
  };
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

  const switchAccount = Boolean(options?.switchAccount);
  const prompt: OAuthPrompt =
    options?.prompt !== undefined
      ? options.prompt
      : switchAccount
        ? 'select_account'
        : options?.interactive === false
          ? 'none'
          : 'select_account';
  const isAccountSwitch = switchAccount || prompt === 'select_account' || prompt === 'consent';
  const hint = isAccountSwitch
    ? undefined
    : options?.hint || cachedToken?.profile?.email || getRememberedAccount()?.email;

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

  const token = await new Promise<string>((resolve, reject) => {
    client.callback = (resp: GisTokenResponse) => {
      if (resp.error || !resp.access_token) {
        reject(new Error(resp.error_description || resp.error || 'Google sign-in failed or was cancelled.'));
        return;
      }
      clearSilentReconnectGuards();
      const expiresInSec = Number(resp.expires_in) || 3600;
      const expiresAt = Date.now() + expiresInSec * 1000;
      const prevProfile = isAccountSwitch
        ? null
        : cachedToken?.profile ?? readSessionToken()?.profile ?? getRememberedAccount();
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

  const existingProfile = isAccountSwitch
    ? null
    : cachedToken?.profile ?? getRememberedAccount();
  const fetchedProfile = await fetchGoogleProfile(token);
  const profile = fetchedProfile ?? (hint ? existingProfile : null);
  if (cachedToken) {
    writeSessionToken({ ...cachedToken, profile });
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
    throw new Error('SESSION_EXPIRED: Google session expired. Tap "Sync" to reconnect and sync your changes.');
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
      throw new Error('SESSION_EXPIRED: Google session expired. Tap "Sync" to reconnect and sync your changes.');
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
  writeRememberedAccount(null);
  writeStoredOAuthState(null);
  clearSilentReconnectGuards();
}
