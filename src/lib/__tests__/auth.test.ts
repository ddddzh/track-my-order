import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  restoreGlobalDescriptors,
  saveGlobalDescriptors,
} from './vitestStorageBootstrap';
import {
  canAttemptSilentReconnect,
  consumeOAuthRedirectHash,
  getActiveAccountEmailHint,
  getAuthEpoch,
  getCachedSession,
  getRememberedAccount,
  getScopeInsufficientSession,
  getValidAccessToken,
  invalidateCachedToken,
  isStaySignedInEnabled,
  requestGoogleAccessToken,
  resetAuthStateForTests,
  setStaySignedInEnabled,
  signOutGoogle,
  startSilentOAuthReconnect,
  subscribeAuthStorageChanges,
  syncCachedSessionFromStorage,
} from '../google/auth';
import {
  clearLegacySavedGoogleCredentials,
  DRIVE_FILE_SCOPE,
  DRIVE_FULL_SCOPE,
  getGoogleCredentials,
} from '../google/config';
import {
  createMissingDriveScopeError,
  hasRequiredDriveScope,
  isDriveScopeMissing,
  isGoogleApiInsufficientScopeBody,
  isMissingDriveScopeError,
  MISSING_DRIVE_SCOPE_ERROR_PREFIX,
  parseGrantedScopes,
} from '../google/oauthScope';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

interface MockGisTokenResponse {
  access_token?: string;
  expires_in?: number | string;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface MockGisTokenError {
  type?: string;
  message?: string;
}

interface MockWindowEnv {
  assignedUrls: string[];
  replacedUrls: string[];
  storageListeners: Set<(e: StorageEvent) => void>;
  tokenClientRequests: Array<{ prompt?: string; hint?: string }>;
  triggerTokenResponse?: (
    req: { prompt?: string; hint?: string },
    cb: (r: MockGisTokenResponse) => void,
    errCb?: (e: MockGisTokenError) => void,
  ) => void;
  setHash: (hash: string) => void;
}

function setupBrowserGlobals(options?: { online?: boolean; iosPwa?: boolean }): MockWindowEnv {
  const mockLocal = createMemoryStorage();
  const mockSession = createMemoryStorage();
  const assignedUrls: string[] = [];
  const replacedUrls: string[] = [];
  const storageListeners = new Set<(e: StorageEvent) => void>();
  const tokenClientRequests: Array<{ prompt?: string; hint?: string }> = [];

  const env: MockWindowEnv = {
    assignedUrls,
    replacedUrls,
    storageListeners,
    tokenClientRequests,
    setHash: (h: string) => {
      locationObj.hash = h;
    },
  };

  const locationObj = {
    origin: 'https://ddddzh.github.io',
    pathname: '/track-my-order/',
    search: '',
    hash: '',
    assign: (url: string) => {
      assignedUrls.push(url);
    },
  };

  const historyObj = {
    replaceState: (_data: unknown, _unused: string, url: string) => {
      replacedUrls.push(url);
      const hashIdx = url.indexOf('#');
      locationObj.hash = hashIdx >= 0 ? url.slice(hashIdx) : '';
    },
  };

  const tokenClientMock = {
    callback: (_resp: MockGisTokenResponse) => {},
    error_callback: undefined as ((e: MockGisTokenError) => void) | undefined,
    requestAccessToken: (cfg?: { prompt?: string; hint?: string }) => {
      tokenClientRequests.push(cfg ?? {});
      if (env.triggerTokenResponse) {
        env.triggerTokenResponse(cfg ?? {}, tokenClientMock.callback, tokenClientMock.error_callback);
      } else {
        tokenClientMock.callback({ access_token: 'tok_fresh_1', expires_in: 3600 });
      }
    },
  };

  const mockWindow = {
    location: locationObj,
    history: historyObj,
    matchMedia: () => ({ matches: Boolean(options?.iosPwa) }),
    addEventListener: (type: string, fn: (e: StorageEvent) => void) => {
      if (type === 'storage') storageListeners.add(fn);
    },
    removeEventListener: (type: string, fn: (e: StorageEvent) => void) => {
      if (type === 'storage') storageListeners.delete(fn);
    },
    google: {
      accounts: {
        oauth2: {
          initTokenClient: () => tokenClientMock,
          revoke: vi.fn(),
        },
      },
    },
  };

  const mockNavigator = {
    userAgent: options?.iosPwa
      ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)'
      : 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
    platform: options?.iosPwa ? 'iPhone' : 'MacIntel',
    maxTouchPoints: options?.iosPwa ? 5 : 0,
    standalone: Boolean(options?.iosPwa),
    onLine: options?.online ?? true,
  };

  Object.defineProperty(globalThis, 'localStorage', {
    value: mockLocal,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'sessionStorage', {
    value: mockSession,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'window', {
    value: mockWindow,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'navigator', {
    value: mockNavigator,
    configurable: true,
    writable: true,
  });

  vi.stubEnv('VITE_GOOGLE_CLIENT_ID', '123456-test.apps.googleusercontent.com');
  vi.stubEnv('VITE_GOOGLE_API_KEY', 'test-api-key');
  return env;
}

describe('Google OAuth Option A persistence & silent reconnect', () => {
  const savedGlobals = saveGlobalDescriptors(['localStorage', 'sessionStorage', 'window', 'navigator']);
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    resetAuthStateForTests();
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        email: 'alice@gmail.com',
        name: 'Alice',
        picture: 'https://example.com/alice.png',
      }),
    })) as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    resetAuthStateForTests();
    restoreGlobalDescriptors(savedGlobals);
    globalThis.fetch = origFetch;
  });

  it('persists access token and remembered account across browser/tab closes via localStorage', async () => {
    setupBrowserGlobals();

    const { accessToken, profile } = await requestGoogleAccessToken({
      interactive: true,
      prompt: 'select_account',
    });
    expect(accessToken).toBe('tok_fresh_1');
    expect(profile?.email).toBe('alice@gmail.com');
    expect(getRememberedAccount()?.email).toBe('alice@gmail.com');

    // Simulate closing the browser tab (memory & sessionStorage wiped completely)
    resetAuthStateForTests();
    sessionStorage.clear();

    const restored = getCachedSession();
    expect(restored?.accessToken).toBe('tok_fresh_1');
    expect(restored?.profile?.email).toBe('alice@gmail.com');
  });

  it('reads Google credentials exclusively from env vars and purges legacy localStorage credentials', () => {
    setupBrowserGlobals();
    localStorage.setItem(
      'ordervault.google.credentials.v1',
      JSON.stringify({ clientId: 'spoofed-client', apiKey: 'spoofed-key' }),
    );
    expect(getGoogleCredentials()).toEqual({
      clientId: '123456-test.apps.googleusercontent.com',
      apiKey: 'test-api-key',
    });

    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', '');
    vi.stubEnv('VITE_GOOGLE_API_KEY', '');
    expect(getGoogleCredentials()).toEqual({ clientId: '', apiKey: '' });

    clearLegacySavedGoogleCredentials();
    expect(localStorage.getItem('ordervault.google.credentials.v1')).toBeNull();
  });

  it('picks the fresher token from localStorage when another tab renews the session', async () => {
    setupBrowserGlobals();

    await requestGoogleAccessToken({ interactive: true, prompt: 'select_account' });
    const oldSession = getCachedSession()!;

    // Simulate Tab B renewing token in localStorage with a later expiresAt
    const newer = {
      accessToken: 'tok_renewed_in_tab_b',
      expiresAt: oldSession.expiresAt + 1_800_000,
      profile: oldSession.profile,
    };
    localStorage.setItem('ordervault.google.token.v1', JSON.stringify(newer));

    const synced = syncCachedSessionFromStorage();
    expect(synced?.accessToken).toBe('tok_renewed_in_tab_b');
  });

  it('scrubs localStorage when stay-signed-in is disabled while keeping current tab session alive', async () => {
    setupBrowserGlobals();
    await requestGoogleAccessToken({ interactive: true, prompt: 'select_account' });

    expect(isStaySignedInEnabled()).toBe(true);
    setStaySignedInEnabled(false);

    expect(isStaySignedInEnabled()).toBe(false);
    expect(localStorage.getItem('ordervault.google.token.v1')).toBeNull();
    expect(getRememberedAccount()).toBeNull();
    expect(canAttemptSilentReconnect()).toBe(false);

    // Current tab still retains its sessionStorage token until tab closes
    resetAuthStateForTests();
    expect(getCachedSession()?.accessToken).toBe('tok_fresh_1');

    // Closing the tab now drops the session as expected
    resetAuthStateForTests();
    sessionStorage.clear();
    expect(getCachedSession()).toBeNull();
  });

  it('triggers cold-start prompt=none + login_hint redirect after 1h expiry and enforces loop guards', async () => {
    const env = setupBrowserGlobals();
    await requestGoogleAccessToken({ interactive: true, prompt: 'select_account' });

    // Expire token (>1h passed) and simulate fresh browser reopen
    invalidateCachedToken();
    resetAuthStateForTests();
    sessionStorage.clear();

    expect(getCachedSession()).toBeNull();
    expect(getRememberedAccount()?.email).toBe('alice@gmail.com');
    expect(canAttemptSilentReconnect()).toBe(true);

    const started = startSilentOAuthReconnect();
    expect(started).toBe(true);
    expect(env.assignedUrls).toHaveLength(1);

    const redirectUrl = new URL(env.assignedUrls[0]);
    expect(redirectUrl.origin).toBe('https://accounts.google.com');
    expect(redirectUrl.searchParams.get('response_type')).toBe('token');
    expect(redirectUrl.searchParams.get('prompt')).toBe('none');
    expect(redirectUrl.searchParams.get('login_hint')).toBe('alice@gmail.com');
    expect(redirectUrl.searchParams.get('redirect_uri')).toBe('https://ddddzh.github.io/track-my-order/');

    // Immediate retry (e.g., browser Back from error page) is blocked by guard & cooldown
    expect(canAttemptSilentReconnect()).toBe(false);
    expect(startSilentOAuthReconnect()).toBe(false);
  });

  it('consumes silent redirect #access_token, clears guards, and falls back to remembered profile on transient userinfo error', async () => {
    const env = setupBrowserGlobals();
    await requestGoogleAccessToken({ interactive: true, prompt: 'select_account' });
    invalidateCachedToken();
    resetAuthStateForTests();
    sessionStorage.clear();

    startSilentOAuthReconnect();
    const sentState = new URL(env.assignedUrls[0]).searchParams.get('state')!;

    // Simulate transient network failure on userinfo fetch
    globalThis.fetch = vi.fn(async () => ({ ok: false })) as unknown as typeof fetch;

    env.setHash(`#access_token=tok_silent_new&expires_in=3600&state=${encodeURIComponent(sentState)}`);
    const result = await consumeOAuthRedirectHash();

    expect(result).toEqual({
      kind: 'success',
      accessToken: 'tok_silent_new',
      profile: {
        email: 'alice@gmail.com',
        name: 'Alice',
        picture: 'https://example.com/alice.png',
      },
      silent: true,
    });
    expect(window.location.hash).toBe('');
    expect(getCachedSession()?.accessToken).toBe('tok_silent_new');

    // Loop guards were cleared after successful silent reconnect
    invalidateCachedToken();
    resetAuthStateForTests();
    expect(canAttemptSilentReconnect()).toBe(true);
  });

  it('handles silent redirect #error=interaction_required calmly without throwing and keeps loop guard active', async () => {
    const env = setupBrowserGlobals();
    await requestGoogleAccessToken({ interactive: true, prompt: 'select_account' });
    invalidateCachedToken();
    resetAuthStateForTests();
    sessionStorage.clear();

    startSilentOAuthReconnect();
    const sentState = new URL(env.assignedUrls[0]).searchParams.get('state')!;

    env.setHash(`#error=interaction_required&state=${encodeURIComponent(sentState)}`);
    const result = await consumeOAuthRedirectHash();

    expect(result).toEqual({ kind: 'silent_failed', error: 'interaction_required' });
    expect(window.location.hash).toBe('');
    // Guard stays active so ConnectScreen does not loop back to Google
    expect(canAttemptSilentReconnect()).toBe(false);
  });

  it('ignores app workspace hashes like #/open/... in consumeOAuthRedirectHash', async () => {
    const env = setupBrowserGlobals();
    env.setHash('#/open/v1.abc123');
    expect(await consumeOAuthRedirectHash()).toBeNull();
    expect(window.location.hash).toBe('#/open/v1.abc123');
  });

  it('passes hint on reconnect and omits hint on switchAccount', async () => {
    const env = setupBrowserGlobals();
    await requestGoogleAccessToken({ interactive: true, prompt: 'select_account' });
    expect(env.tokenClientRequests[0]).toEqual({ prompt: 'select_account' });

    // Reconnect reuses remembered email as hint with empty prompt
    await requestGoogleAccessToken({ interactive: true, prompt: '' });
    expect(env.tokenClientRequests[1]).toEqual({
      prompt: '',
      hint: 'alice@gmail.com',
    });

    // Switch account explicitly omits hint and forces select_account
    await requestGoogleAccessToken({ interactive: true, switchAccount: true });
    expect(env.tokenClientRequests[2]).toEqual({
      prompt: 'select_account',
    });
  });

  it('getValidAccessToken uses prompt=none + hint and falls back to token with >10s left if popup is blocked', async () => {
    const env = setupBrowserGlobals();
    env.triggerTokenResponse = (_req, cb, errCb) => {
      if (env.tokenClientRequests.length === 1) {
        // Initial token with 40 seconds remaining (inside 60s refresh window, above 10s safety fallback)
        cb({ access_token: 'tok_40s_left', expires_in: 40 });
      } else {
        errCb?.({ type: 'popup_failed_to_open' });
      }
    };

    await requestGoogleAccessToken({ interactive: true, prompt: 'select_account' });

    // Even though background popup was blocked, >10s remains so request still succeeds
    const token = await getValidAccessToken();
    expect(token).toBe('tok_40s_left');
    expect(env.tokenClientRequests[1]).toEqual({
      prompt: 'none',
      hint: 'alice@gmail.com',
    });
  });

  it('signOutGoogle clears tokens, remembered account, and prevents auto-reconnect', async () => {
    setupBrowserGlobals();
    await requestGoogleAccessToken({ interactive: true, prompt: 'select_account' });

    signOutGoogle();
    expect(getCachedSession()).toBeNull();
    expect(getRememberedAccount()).toBeNull();
    expect(canAttemptSilentReconnect()).toBe(false);
    expect(localStorage.getItem('ordervault.google.token.v1')).toBeNull();
    expect(sessionStorage.getItem('ordervault.google.token.v1')).toBeNull();
  });

  it('skips silent reconnect when browser is offline', async () => {
    setupBrowserGlobals({ online: false });
    await requestGoogleAccessToken({ interactive: true, prompt: 'select_account' });
    invalidateCachedToken();
    resetAuthStateForTests();
    sessionStorage.clear();

    expect(canAttemptSilentReconnect()).toBe(false);
  });

  it('synchronizes token refresh and explicit sign-out across tabs via storage events', async () => {
    const env = setupBrowserGlobals();
    const onRefreshed = vi.fn();
    const onSignedOut = vi.fn();

    const unsubscribe = subscribeAuthStorageChanges({
      onSessionRefreshed: onRefreshed,
      onSignedOut,
    });

    const refreshedToken = {
      accessToken: 'tok_other_tab',
      expiresAt: Date.now() + 3_600_000,
      profile: { email: 'alice@gmail.com', name: 'Alice' },
    };

    for (const listener of env.storageListeners) {
      listener({
        key: 'ordervault.google.token.v1',
        newValue: JSON.stringify(refreshedToken),
        storageArea: localStorage,
      } as StorageEvent);
    }

    expect(onRefreshed).toHaveBeenCalledTimes(1);
    expect(getCachedSession()?.accessToken).toBe('tok_other_tab');

    // Simulate explicit sign-out in other tab
    localStorage.removeItem('ordervault.google.token.v1');
    localStorage.removeItem('ordervault.google.account_hint.v1');
    for (const listener of env.storageListeners) {
      listener({
        key: 'ordervault.google.token.v1',
        newValue: null,
        storageArea: localStorage,
      } as StorageEvent);
    }

    expect(onSignedOut).toHaveBeenCalledTimes(1);
    expect(getCachedSession()).toBeNull();
    unsubscribe();
  });

  it('parses OAuth scopes and distinguishes insufficient OAuth scope from file-level ACL 403 bodies', () => {
    expect(parseGrantedScopes(undefined)).toBeUndefined();
    expect(parseGrantedScopes(null)).toBeUndefined();
    expect(parseGrantedScopes('')).toEqual([]);
    expect(parseGrantedScopes('   ')).toEqual([]);
    expect(parseGrantedScopes(`email  profile   ${DRIVE_FILE_SCOPE} email`)).toEqual([
      'email',
      'profile',
      DRIVE_FILE_SCOPE,
    ]);
    expect(parseGrantedScopes(['email profile', DRIVE_FULL_SCOPE])).toEqual([
      'email',
      'profile',
      DRIVE_FULL_SCOPE,
    ]);

    expect(hasRequiredDriveScope(undefined)).toBe(true);
    expect(isDriveScopeMissing(undefined)).toBe(false);
    expect(hasRequiredDriveScope([])).toBe(false);
    expect(hasRequiredDriveScope(['https://www.googleapis.com/auth/userinfo.email'])).toBe(false);
    expect(hasRequiredDriveScope([DRIVE_FILE_SCOPE])).toBe(true);
    expect(hasRequiredDriveScope([DRIVE_FULL_SCOPE])).toBe(true);

    expect(
      isGoogleApiInsufficientScopeBody({
        error: {
          code: 403,
          message: 'Request had insufficient authentication scopes.',
          details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }],
        },
      }),
    ).toBe(true);
    expect(
      isGoogleApiInsufficientScopeBody({
        error: {
          code: 403,
          errors: [{ domain: 'global', reason: 'insufficientPermissions' }],
        },
      }),
    ).toBe(true);
    expect(
      isGoogleApiInsufficientScopeBody({
        error: {
          code: 403,
          message: 'The user does not have sufficient permissions for this file.',
          errors: [{ domain: 'global', reason: 'insufficientFilePermissions' }],
        },
      }),
    ).toBe(false);

    const scopeErr = createMissingDriveScopeError();
    expect(scopeErr.message.startsWith(MISSING_DRIVE_SCOPE_ERROR_PREFIX)).toBe(true);
    expect(isMissingDriveScopeError(scopeErr)).toBe(true);
    expect(isMissingDriveScopeError(new Error('SESSION_EXPIRED: expired'))).toBe(false);
  });

  it('isolates GIS tokens missing drive.file, preserves hint on prompt=consent, and bumps authEpoch only once Drive scope is granted', async () => {
    const env = setupBrowserGlobals();
    let grantDriveInPopup = false;
    env.triggerTokenResponse = (_req, cb) => {
      cb({
        access_token: grantDriveInPopup ? 'tok_with_drive' : 'tok_no_drive',
        expires_in: 3600,
        scope: grantDriveInPopup
          ? `https://www.googleapis.com/auth/userinfo.email ${DRIVE_FILE_SCOPE}`
          : 'https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile',
      });
    };

    const epochBefore = getAuthEpoch();
    const first = await requestGoogleAccessToken({
      interactive: true,
      prompt: 'select_account',
    });
    expect(first.hasDriveScope).toBe(false);
    expect(first.profile?.email).toBe('alice@gmail.com');
    expect(getCachedSession()).toBeNull();
    expect(getScopeInsufficientSession()?.accessToken).toBe('tok_no_drive');
    expect(getAuthEpoch()).toBe(epochBefore);

    // Even when stay-signed-in is disabled, email hint falls back to the scope-insufficient session
    setStaySignedInEnabled(false);
    expect(getActiveAccountEmailHint()).toBe('alice@gmail.com');
    setStaySignedInEnabled(true);

    // getValidAccessToken throws MISSING_DRIVE_SCOPE immediately without silent prompt=none or SESSION_EXPIRED
    await expect(getValidAccessToken()).rejects.toThrow(/^MISSING_DRIVE_SCOPE:/);
    await expect(getValidAccessToken({ passive: true })).rejects.toThrow(/^MISSING_DRIVE_SCOPE:/);
    expect(env.tokenClientRequests).toHaveLength(1);

    // Re-prompting with prompt='consent' preserves hint='alice@gmail.com' (not treated as account switch)
    grantDriveInPopup = true;
    const second = await requestGoogleAccessToken({
      interactive: true,
      prompt: 'consent',
    });
    expect(env.tokenClientRequests[1]).toEqual({
      prompt: 'consent',
      hint: 'alice@gmail.com',
    });
    expect(second.hasDriveScope).toBe(true);
    expect(getCachedSession()?.accessToken).toBe('tok_with_drive');
    expect(getScopeInsufficientSession()).toBeNull();
    expect(getAuthEpoch()).toBe(epochBefore + 1);
    expect(await getValidAccessToken()).toBe('tok_with_drive');
  });

  it('propagates MISSING_DRIVE_SCOPE if background silent refresh returns a token without drive.file', async () => {
    const env = setupBrowserGlobals();
    let callIdx = 0;
    env.triggerTokenResponse = (_req, cb) => {
      callIdx += 1;
      if (callIdx === 1) {
        cb({
          access_token: 'tok_expiring',
          expires_in: 30,
          scope: `email ${DRIVE_FILE_SCOPE}`,
        });
      } else {
        cb({
          access_token: 'tok_silent_stripped_drive',
          expires_in: 3600,
          scope: 'email profile',
        });
      }
    };

    await requestGoogleAccessToken({ interactive: true, prompt: 'select_account' });
    await expect(getValidAccessToken()).rejects.toThrow(/^MISSING_DRIVE_SCOPE:/);
  });

  it('detects missing or granted drive.file scope in OAuth redirect hash and cross-tab storage sync', async () => {
    const env = setupBrowserGlobals();

    localStorage.setItem(
      'ordervault.google.oauth_state.v1',
      JSON.stringify({
        state: 'st_partial_scope_1',
        silent: false,
        switchAccount: false,
        createdAt: Date.now(),
      }),
    );
    env.setHash(
      '#access_token=tok_redir_partial&expires_in=3600&scope=https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fuserinfo.email%20openid&state=st_partial_scope_1',
    );
    const partial = await consumeOAuthRedirectHash();
    expect(partial).toEqual({
      kind: 'success',
      accessToken: 'tok_redir_partial',
      profile: {
        email: 'alice@gmail.com',
        name: 'Alice',
        picture: 'https://example.com/alice.png',
      },
      silent: false,
      grantedScopes: ['https://www.googleapis.com/auth/userinfo.email', 'openid'],
      missingDriveScope: true,
    });
    expect(getCachedSession()).toBeNull();
    expect(getScopeInsufficientSession()?.accessToken).toBe('tok_redir_partial');
    expect(canAttemptSilentReconnect()).toBe(false);

    // Cross-tab storage update: scope-insufficient token does not bump authEpoch; Drive-ready token does
    const epochStart = getAuthEpoch();
    const onRefreshed = vi.fn();
    const unsubscribe = subscribeAuthStorageChanges({
      onSessionRefreshed: onRefreshed,
      onSignedOut: vi.fn(),
    });

    const tabBStillMissing = {
      accessToken: 'tok_tab_b_no_drive',
      expiresAt: Date.now() + 3_600_000,
      profile: { email: 'alice@gmail.com', name: 'Alice' },
      grantedScopes: ['https://www.googleapis.com/auth/userinfo.email'],
    };
    localStorage.setItem('ordervault.google.token.v1', JSON.stringify(tabBStillMissing));
    for (const listener of env.storageListeners) {
      listener({
        key: 'ordervault.google.token.v1',
        newValue: JSON.stringify(tabBStillMissing),
        storageArea: localStorage,
      } as StorageEvent);
    }
    expect(onRefreshed).toHaveBeenCalledTimes(1);
    expect(getAuthEpoch()).toBe(epochStart);
    expect(getCachedSession()).toBeNull();

    const tabBGranted = {
      accessToken: 'tok_tab_b_with_drive',
      expiresAt: Date.now() + 3_650_000,
      profile: { email: 'alice@gmail.com', name: 'Alice' },
      grantedScopes: ['https://www.googleapis.com/auth/userinfo.email', DRIVE_FILE_SCOPE],
    };
    localStorage.setItem('ordervault.google.token.v1', JSON.stringify(tabBGranted));
    for (const listener of env.storageListeners) {
      listener({
        key: 'ordervault.google.token.v1',
        newValue: JSON.stringify(tabBGranted),
        storageArea: localStorage,
      } as StorageEvent);
    }
    expect(onRefreshed).toHaveBeenCalledTimes(2);
    expect(getAuthEpoch()).toBe(epochStart + 1);
    expect(getCachedSession()?.accessToken).toBe('tok_tab_b_with_drive');
    expect(getScopeInsufficientSession()).toBeNull();
    unsubscribe();
  });

  it('rejects unsolicited or missing-state OAuth redirect hashes (CSRF session-fixation protection)', async () => {
    const env = setupBrowserGlobals();

    env.setHash('#access_token=tok_attacker_1&expires_in=3600');
    await expect(consumeOAuthRedirectHash()).rejects.toThrow(/OAuth state mismatch/);
    expect(getCachedSession()).toBeNull();

    localStorage.setItem(
      'ordervault.google.oauth_state.v1',
      JSON.stringify({ state: 'st_expected_99', silent: false, createdAt: Date.now() }),
    );
    env.setHash('#access_token=tok_attacker_2&expires_in=3600');
    await expect(consumeOAuthRedirectHash()).rejects.toThrow(/OAuth state mismatch/);
    expect(getCachedSession()).toBeNull();
  });

  it('settles superseded background silent refresh without deadlocking interactive sign-in', async () => {
    const env = setupBrowserGlobals();
    const captured: { silentCb: ((r: MockGisTokenResponse) => void) | null } = { silentCb: null };

    env.triggerTokenResponse = (req, cb) => {
      if (req.prompt === 'none') {
        captured.silentCb = cb;
        return;
      }
      cb({
        access_token: 'tok_interactive_win',
        expires_in: 3600,
        scope: `email ${DRIVE_FILE_SCOPE}`,
      });
    };

    const bgPromise = getValidAccessToken();
    const interactiveRes = await requestGoogleAccessToken({
      interactive: true,
      prompt: 'select_account',
    });
    expect(interactiveRes.accessToken).toBe('tok_interactive_win');

    captured.silentCb?.({
      access_token: 'tok_stale_silent',
      expires_in: 3600,
      scope: `email ${DRIVE_FILE_SCOPE}`,
    });
    await expect(bgPromise).resolves.toBe('tok_interactive_win');
    expect(getCachedSession()?.accessToken).toBe('tok_interactive_win');
  });
});
