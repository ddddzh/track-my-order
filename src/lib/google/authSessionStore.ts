import type { GoogleUserProfile } from '../../types/domain';
import { hasRequiredDriveScope, isDriveScopeMissing, parseGrantedScopes } from './oauthScope';

export interface StoredToken {
  accessToken: string;
  expiresAt: number; // epoch ms
  profile: GoogleUserProfile | null;
  grantedScopes?: string[];
}

export type OAuthPrompt = '' | 'none' | 'consent' | 'select_account';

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

export const SILENT_RECONNECT_COOLDOWN_MS = 2 * 60 * 1000; // 2 minutes

let cachedToken: StoredToken | null = null;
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

export function getCachedTokenInMemory(): StoredToken | null {
  return cachedToken;
}

export function resetAuthSessionStoreForTests(): void {
  cachedToken = null;
  authEpochCounter = 0;
  authEpochListeners.clear();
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
    if (
      typeof parsed.accessToken === 'string' &&
      parsed.accessToken &&
      typeof parsed.expiresAt === 'number'
    ) {
      const profile =
        parsed.profile && typeof parsed.profile.email === 'string' && parsed.profile.email
          ? {
              email: parsed.profile.email,
              name: parsed.profile.name || parsed.profile.email,
              picture: parsed.profile.picture,
            }
          : null;
      const grantedScopes = Array.isArray(parsed.grantedScopes)
        ? parseGrantedScopes(
            parsed.grantedScopes.filter((item): item is string => typeof item === 'string'),
          )
        : undefined;
      return {
        accessToken: parsed.accessToken,
        expiresAt: parsed.expiresAt,
        profile,
        ...(grantedScopes !== undefined ? { grantedScopes } : {}),
      };
    }
  } catch {
    // Ignore invalid storage
  }
  return null;
}

export function readSessionToken(): StoredToken | null {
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

export function writeRememberedAccount(profile: GoogleUserProfile | null): void {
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

function isTokenUnexpired(token: StoredToken | null, now = Date.now()): token is StoredToken {
  return Boolean(token && now < token.expiresAt - 15_000);
}

function isTokenDriveReady(token: StoredToken | null, now = Date.now()): token is StoredToken {
  return isTokenUnexpired(token, now) && hasRequiredDriveScope(token.grantedScopes);
}

export function writeSessionToken(token: StoredToken | null): void {
  const now = Date.now();
  const hadValidPrev = isTokenDriveReady(cachedToken, now);
  cachedToken = token;
  const hasValidNext = isTokenDriveReady(token, now);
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

export function clearSilentReconnectGuards(): void {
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

export function markSilentReconnectAttempt(now = Date.now()): void {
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

export function hasSilentReconnectTabGuard(): boolean {
  try {
    return Boolean(
      typeof sessionStorage !== 'undefined' && sessionStorage.getItem(SILENT_RECONNECT_GUARD_KEY),
    );
  } catch {
    return false;
  }
}

export function isSilentReconnectInCooldown(now: number): boolean {
  try {
    if (typeof localStorage !== 'undefined') {
      const rawCooldown = localStorage.getItem(SILENT_RECONNECT_COOLDOWN_KEY);
      if (rawCooldown) {
        const lastAttempt = Number(rawCooldown);
        if (Number.isFinite(lastAttempt) && now - lastAttempt < SILENT_RECONNECT_COOLDOWN_MS) {
          return true;
        }
      }
    }
  } catch {
    // ignore
  }
  return false;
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

export function readStoredOAuthState(): StoredOAuthState | null {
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

export function writeStoredOAuthState(payload: StoredOAuthState | null): void {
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

function syncRawCachedTokenFromStorage(): StoredToken | null {
  const stored = readSessionToken();
  const shouldAdoptStored =
    stored &&
    (!cachedToken ||
      stored.expiresAt > cachedToken.expiresAt ||
      (stored.expiresAt === cachedToken.expiresAt &&
        isDriveScopeMissing(stored.grantedScopes) !==
          isDriveScopeMissing(cachedToken.grantedScopes)));

  if (shouldAdoptStored) {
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
  return cachedToken;
}

/**
 * Re-reads session token from localStorage / sessionStorage (picking the freshest one)
 * so tokens renewed in another tab are immediately visible.
 * Only returns tokens that are unexpired AND include required Google Drive scope.
 */
export function syncCachedSessionFromStorage(now = Date.now()): StoredToken | null {
  const token = syncRawCachedTokenFromStorage();
  if (isTokenDriveReady(token, now)) {
    return token;
  }
  return null;
}

export function getCachedSession(now = Date.now()): StoredToken | null {
  if (!isTokenDriveReady(cachedToken, now)) {
    return syncCachedSessionFromStorage(now);
  }
  return cachedToken;
}

/**
 * Returns the active session token when it is unexpired in OAuth terms but lacks the
 * required `drive.file` / `drive` scope (e.g. user left Google Drive unchecked during consent).
 */
export function getScopeInsufficientSession(now = Date.now()): StoredToken | null {
  const token =
    cachedToken && isTokenUnexpired(cachedToken, now)
      ? cachedToken
      : syncRawCachedTokenFromStorage();
  if (isTokenUnexpired(token, now) && isDriveScopeMissing(token.grantedScopes)) {
    return token;
  }
  return null;
}

/**
 * Marks the current cached session token as missing `drive.file` scope when a runtime Google API
 * request receives HTTP 403 `ACCESS_TOKEN_SCOPE_INSUFFICIENT`, preventing futile background retries.
 */
export function markCachedSessionMissingDriveScope(): void {
  const current = cachedToken ?? readSessionToken();
  if (!current) return;
  if (Array.isArray(current.grantedScopes) && isDriveScopeMissing(current.grantedScopes)) {
    return;
  }
  const filteredScopes = (current.grantedScopes ?? []).filter((s) => hasRequiredDriveScope([s]) === false);
  writeSessionToken({
    ...current,
    grantedScopes: filteredScopes,
  });
}

export function getActiveAccountEmailHint(): string | null {
  return (
    cachedToken?.profile?.email ??
    getCachedSession()?.profile?.email ??
    getScopeInsufficientSession()?.profile?.email ??
    getRememberedAccount()?.email ??
    null
  );
}

/** Subscribes to cross-tab localStorage changes so token refreshes and sign-outs synchronize immediately. */
export function subscribeAuthStorageChanges(handlers: {
  onSessionRefreshed: (token: StoredToken) => void;
  onSignedOut: () => void;
}): () => void {
  if (typeof window === 'undefined') return () => {};

  const onStorage = (event: StorageEvent) => {
    if (
      event.storageArea &&
      typeof localStorage !== 'undefined' &&
      event.storageArea !== localStorage
    ) {
      return;
    }

    if (event.key === SESSION_TOKEN_KEY) {
      if (event.newValue) {
        const parsed = parseStoredToken(event.newValue);
        if (parsed && Date.now() < parsed.expiresAt - 15_000) {
          cachedToken = parsed;
          if (hasRequiredDriveScope(parsed.grantedScopes)) {
            bumpAuthEpoch();
          }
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
