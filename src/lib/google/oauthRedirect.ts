import type { GoogleUserProfile } from '../../types/domain';
import {
  clearSilentReconnectGuards,
  getActiveAccountEmailHint,
  getRememberedAccount,
  getScopeInsufficientSession,
  hasSilentReconnectTabGuard,
  isSilentReconnectInCooldown,
  isStaySignedInEnabled,
  markSilentReconnectAttempt,
  readStoredOAuthState,
  SILENT_RECONNECT_COOLDOWN_MS,
  writeRememberedAccount,
  writeSessionToken,
  writeStoredOAuthState,
  type OAuthPrompt,
} from './authSessionStore';
import { getGoogleCredentials, GOOGLE_SCOPES } from './config';
import { isDriveScopeMissing, parseGrantedScopes } from './oauthScope';

type OAuthRedirectResult =
  | {
      kind: 'success';
      accessToken: string;
      profile: GoogleUserProfile | null;
      silent: boolean;
      switchAccount?: boolean;
      grantedScopes?: string[];
      missingDriveScope?: boolean;
    }
  | {
      kind: 'silent_failed';
      error: string;
    };

const SILENT_EXPECTED_ERRORS = new Set([
  'interaction_required',
  'login_required',
  'consent_required',
  'account_selection_required',
  'access_denied',
]);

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

  // Never bounce via silent prompt=none when an unexpired session already exists without Drive scope
  if (getScopeInsufficientSession(now)) return false;

  // Per-tab guard: never attempt silent redirect twice in the same tab lifecycle
  if (hasSilentReconnectTabGuard()) return false;

  // Cross-tab / Back-button cooldown: prevents loops if redirect_uri_mismatch occurred
  if (isSilentReconnectInCooldown(now)) return false;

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

function generateCsrfState(now: number): string {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    return `${now.toString(36)}_${hex}`;
  }
  return `${now.toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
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
    throw new Error('Google OAuth Client ID is not configured in this build.');
  }

  const now = Date.now();
  const silent = Boolean(options?.silent);
  const switchAccount = Boolean(options?.switchAccount);
  const prompt: OAuthPrompt =
    options?.prompt !== undefined ? options.prompt : silent ? 'none' : 'select_account';
  const loginHint =
    switchAccount || prompt === 'select_account'
      ? undefined
      : options?.loginHint || getActiveAccountEmailHint() || undefined;

  const state = generateCsrfState(now);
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

function parseOAuthCallbackParams(): URLSearchParams | null {
  if (typeof window === 'undefined') return null;
  const rawHash = (window.location.hash || '').replace(/^#/, '');
  // Ignore application route hashes like `#/open/...`
  if (!rawHash || rawHash.startsWith('/')) return null;

  const params = new URLSearchParams(rawHash);
  if (!params.get('access_token') && !params.get('error')) return null;
  return params;
}

async function finalizeOAuthRedirectSuccess(
  accessToken: string,
  params: URLSearchParams,
  isSilent: boolean,
  isSwitch: boolean,
): Promise<OAuthRedirectResult> {
  clearSilentReconnectGuards();
  const expiresInSec = Number(params.get('expires_in')) || 3600;
  const expiresAt = Date.now() + expiresInSec * 1000;
  const grantedScopes = params.has('scope')
    ? parseGrantedScopes(params.get('scope') ?? '')
    : undefined;
  const missingDriveScope = isDriveScopeMissing(grantedScopes);

  if (isSwitch) {
    writeRememberedAccount(null);
  }
  const fallbackProfile = isSwitch ? null : getRememberedAccount();
  const scopeField = grantedScopes !== undefined ? { grantedScopes } : {};

  writeSessionToken({ accessToken, expiresAt, profile: fallbackProfile, ...scopeField });
  const fetchedProfile = await fetchGoogleProfile(accessToken);
  const profile = fetchedProfile ?? fallbackProfile;
  writeSessionToken({ accessToken, expiresAt, profile, ...scopeField });

  return {
    kind: 'success',
    accessToken,
    profile,
    silent: isSilent,
    ...(isSwitch ? { switchAccount: true } : {}),
    ...scopeField,
    ...(missingDriveScope ? { missingDriveScope: true } : {}),
  };
}

/**
 * Parses `#access_token=...` or `#error=...` returned from OAuth Redirect Flow
 * and immediately strips the fragment from the URL bar.
 */
export async function consumeOAuthRedirectHash(): Promise<OAuthRedirectResult | null> {
  const params = parseOAuthCallbackParams();
  if (!params) return null;

  const accessToken = params.get('access_token');
  const oauthError = params.get('error');
  const storedState = readStoredOAuthState();
  const returnedState = params.get('state');
  writeStoredOAuthState(null);

  // Strip OAuth token/error from browser address bar immediately
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);

  if (!storedState?.state || !returnedState || storedState.state !== returnedState) {
    throw new Error('OAuth state mismatch. Please try signing in again.');
  }

  if (oauthError) {
    if (storedState.silent && SILENT_EXPECTED_ERRORS.has(oauthError)) {
      return { kind: 'silent_failed', error: oauthError };
    }
    const description = params.get('error_description');
    throw new Error(description || oauthError || 'Google sign-in failed or was cancelled.');
  }

  if (!accessToken) {
    throw new Error('Google sign-in callback did not include an access token.');
  }

  return finalizeOAuthRedirectSuccess(
    accessToken,
    params,
    Boolean(storedState.silent),
    Boolean(storedState.switchAccount),
  );
}
