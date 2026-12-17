import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  canAttemptSilentReconnect,
  consumeOAuthRedirectHash,
  getCachedSession,
  getRememberedAccount,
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
  getGoogleCredentials,
} from '../google/config';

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

interface MockWindowEnv {
  assignedUrls: string[];
  replacedUrls: string[];
  storageListeners: Set<(e: StorageEvent) => void>;
  tokenClientRequests: Array<{ prompt?: string; hint?: string }>;
  triggerTokenResponse?: (req: { prompt?: string; hint?: string }, cb: (r: any) => void, errCb?: (e: any) => void) => void;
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
    callback: (_resp: any) => {},
    error_callback: undefined as ((e: any) => void) | undefined,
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
    addEventListener: (type: string, fn: any) => {
      if (type === 'storage') storageListeners.add(fn);
    },
    removeEventListener: (type: string, fn: any) => {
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
  const origLocal = globalThis.localStorage;
  const origSession = globalThis.sessionStorage;
  const origWindow = globalThis.window;
  const origNavigator = globalThis.navigator;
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
    Object.defineProperty(globalThis, 'localStorage', { value: origLocal, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'sessionStorage', { value: origSession, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'window', { value: origWindow, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'navigator', { value: origNavigator, configurable: true, writable: true });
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
});
