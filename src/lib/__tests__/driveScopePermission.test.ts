import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('zustand', async () => {
  const actual = await vi.importActual<typeof import('zustand')>('zustand');
  const create = ((createState?: unknown) => {
    if (typeof createState !== 'function') {
      return (actual.create as (s?: unknown) => unknown)(createState);
    }
    const api = actual.createStore(createState as never);
    const patchedApi = { ...api, getServerState: api.getState };
    const useBoundStore = (selector?: (state: unknown) => unknown) =>
      actual.useStore(patchedApi as never, selector as never);
    return Object.assign(useBoundStore, api);
  }) as typeof actual.create;
  return { ...actual, create };
});

import type { DatabaseSnapshot, WorkspaceDescriptor } from '../../types/domain';
import App from '../../App';
import { AccountSyncPanel } from '../../components/views/settings/AccountSyncPanel';
import { AccessBlockedView } from '../../components/workspace/AccessBlockedView';
import { ConnectScreen } from '../../components/workspace/ConnectScreen';
import { DrivePermissionRequiredView } from '../../components/workspace/DrivePermissionRequiredView';
import {
  __attachmentPreviewTesting,
  clearAllAttachmentPreviewCaches,
  resolveInlineImagePreviewUrl,
} from '../attachmentPreview';
import { createSeedDemoDatabase } from '../demoData';
import {
  getCachedSession,
  getScopeInsufficientSession,
  resetAuthStateForTests,
} from '../google/auth';
import {
  DRIVE_FILE_SCOPE,
  getSavedApplicationsFolder,
  saveApplicationsFolder,
} from '../google/config';
import { DriveApiError, findApplicationsFolder } from '../google/driveClient';
import {
  ALL_SHEET_TABS,
  serializeAttachmentRow,
  serializeEntityRow,
  serializeItemRow,
  serializeMetaToRows,
  serializeOrderRow,
  serializeReturnRow,
  serializeShipmentRow,
  SHEET_HEADERS,
} from '../google/schema';
import {
  createEmptySyncMeta,
  resetSnapshotCacheForTests,
  saveWorkspaceCacheBundle,
} from '../snapshotCache';
import { buildWorkspaceHash } from '../workspaceUrl';
import { computeFrame0BootState } from '../../store/storeRuntime';
import { useAppStore } from '../../store/useAppStore';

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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function insufficientScopeResponse(serviceLabel = 'Request had insufficient authentication scopes.'): Response {
  return jsonResponse(
    {
      error: {
        code: 403,
        message: serviceLabel,
        status: 'PERMISSION_DENIED',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
            reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT',
            domain: 'googleapis.com',
          },
        ],
        errors: [
          {
            message: 'Insufficient Permission',
            domain: 'global',
            reason: 'insufficientPermissions',
          },
        ],
      },
    },
    403,
  );
}

function fileAclForbiddenResponse(): Response {
  return jsonResponse(
    {
      error: {
        code: 403,
        message: 'The user does not have sufficient permissions for this file.',
        status: 'PERMISSION_DENIED',
        errors: [
          {
            message: 'The user does not have sufficient permissions for this file.',
            domain: 'global',
            reason: 'insufficientFilePermissions',
          },
        ],
      },
    },
    403,
  );
}

function snapshotToBatchGetPayload(snap: DatabaseSnapshot) {
  const tabRows: Record<string, unknown[][]> = {
    _Meta: serializeMetaToRows(snap.meta),
    Orders: [[...SHEET_HEADERS.Orders], ...snap.orders.map(serializeOrderRow)],
    Items: [[...SHEET_HEADERS.Items], ...snap.items.map(serializeItemRow)],
    Shipments: [[...SHEET_HEADERS.Shipments], ...snap.shipments.map(serializeShipmentRow)],
    Returns: [[...SHEET_HEADERS.Returns], ...snap.returns.map(serializeReturnRow)],
    Attachments: [[...SHEET_HEADERS.Attachments], ...snap.attachments.map(serializeAttachmentRow)],
    Entities: [[...SHEET_HEADERS.Entities], ...(snap.entities ?? []).map(serializeEntityRow)],
  };
  return {
    valueRanges: ALL_SHEET_TABS.map((tab) => ({
      range: `${tab}!A1:Z500`,
      values: tabRows[tab],
    })),
  };
}

function makeFakeFile(name: string, type: string, bytes: Uint8Array): File {
  const blob = new Blob([bytes], { type });
  Object.defineProperty(blob, 'name', { value: name });
  Object.defineProperty(blob, 'size', { value: bytes.byteLength });
  return blob as unknown as File;
}

const GOOGLE_WS: WorkspaceDescriptor = {
  id: 'sheet_scope_1',
  name: 'Shared Family Orders',
  mode: 'google',
  rootFolderId: 'fld_root_1',
  rootFolderName: 'Shared Family Orders',
  attachmentsFolderId: 'fld_att_1',
  imagesFolderId: 'fld_img_1',
  isDedicatedRootFolder: true,
  isOwner: true,
  canEdit: true,
  lastOpenedAt: '2026-12-18T00:00:00.000Z',
};

describe('Granular OAuth drive.file permission check, 2-layer 403 separation & 1-click recovery', () => {
  const origLocal = globalThis.localStorage;
  const origSession = globalThis.sessionStorage;
  const origWindow = globalThis.window;
  const origNavigator = globalThis.navigator;
  const origFetch = globalThis.fetch;

  let tokenClientRequests: Array<{ prompt?: string; hint?: string }> = [];
  let assignedUrls: string[] = [];
  let nextTokenResponse: { access_token: string; expires_in: number; scope?: string } = {
    access_token: 'tok_full_1',
    expires_in: 3600,
    scope: `https://www.googleapis.com/auth/userinfo.email ${DRIVE_FILE_SCOPE}`,
  };
  let locationObj: {
    origin: string;
    pathname: string;
    search: string;
    hash: string;
    assign: (url: string) => void;
  };

  beforeEach(() => {
    resetAuthStateForTests();
    resetSnapshotCacheForTests();
    clearAllAttachmentPreviewCaches();
    tokenClientRequests = [];
    assignedUrls = [];
    nextTokenResponse = {
      access_token: 'tok_full_1',
      expires_in: 3600,
      scope: `https://www.googleapis.com/auth/userinfo.email ${DRIVE_FILE_SCOPE}`,
    };

    const mockLocal = createMemoryStorage();
    const mockSession = createMemoryStorage();

    locationObj = {
      origin: 'https://ddddzh.github.io',
      pathname: '/track-my-order/',
      search: '',
      hash: '',
      assign: (url: string) => {
        assignedUrls.push(url);
      },
    };

    const tokenClientMock = {
      callback: (_resp: unknown) => {},
      error_callback: undefined as ((err: unknown) => void) | undefined,
      requestAccessToken: (cfg?: { prompt?: string; hint?: string }) => {
        tokenClientRequests.push(cfg ?? {});
        tokenClientMock.callback(nextTokenResponse);
      },
    };

    const mockWindow = {
      location: locationObj,
      history: {
        replaceState: (_data: unknown, _unused: string, url: string) => {
          const hashIdx = url.indexOf('#');
          locationObj.hash = hashIdx >= 0 ? url.slice(hashIdx) : '';
        },
      },
      matchMedia: () => ({ matches: false }),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
      google: {
        accounts: {
          oauth2: {
            initTokenClient: () => tokenClientMock,
            revoke: vi.fn(),
          },
        },
      },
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
      value: {
        userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
        platform: 'MacIntel',
        maxTouchPoints: 0,
        standalone: false,
        onLine: true,
      },
      configurable: true,
      writable: true,
    });

    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', '123456-test.apps.googleusercontent.com');
    vi.stubEnv('VITE_GOOGLE_API_KEY', 'test-api-key');

    useAppStore.setState({
      activeTab: 'inbox',
      isAuthenticated: false,
      userProfile: null,
      rememberedAccount: null,
      staySignedIn: true,
      sessionExpired: false,
      missingDriveScope: false,
      driveScopeRetryNotice: false,
      discoveredWorkspaces: [],
      recentWorkspaces: [],
      activeWorkspace: null,
      snapshot: null,
      baseSnapshot: null,
      entities: [],
      pendingAttachmentRecords: [],
      permissionDeniedRemoteSnapshot: null,
      syncMeta: createEmptySyncMeta(),
      syncState: 'idle',
      unsyncedCount: 0,
      lastSyncedAt: null,
      isHydratingCache: false,
      pendingLink: null,
      accessBlocked: null,
      applicationsFolder: null,
      busyMessage: null,
      errorMessage: null,
      toastMessage: null,
      toastAction: null,
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    resetAuthStateForTests();
    resetSnapshotCacheForTests();
    clearAllAttachmentPreviewCaches();
    Object.defineProperty(globalThis, 'localStorage', {
      value: origLocal,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'sessionStorage', {
      value: origSession,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: origWindow,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'navigator', {
      value: origNavigator,
      configurable: true,
      writable: true,
    });
    globalThis.fetch = origFetch;
  });

  it('shows zero permission reminders when drive.file is granted normally, and recovers pendingLink seamlessly when unchecked then re-granted via prompt=consent', async () => {
    const seed = createSeedDemoDatabase();
    let apiCalls = 0;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/oauth2/v3/userinfo')) {
        return jsonResponse({
          email: 'alice@gmail.com',
          name: 'Alice',
          picture: 'https://example.com/alice.png',
        });
      }
      apiCalls += 1;
      if (url.includes(`/drive/v3/files/${GOOGLE_WS.id}`)) {
        return jsonResponse({
          id: GOOGLE_WS.id,
          name: 'Shared Family Orders (DB)',
          mimeType: 'application/vnd.google-apps.spreadsheet',
          parents: [GOOGLE_WS.rootFolderId],
          ownedByMe: true,
          capabilities: { canEdit: true, canRename: true, canTrash: true, canShare: true },
        });
      }
      if (url.includes(`/drive/v3/files/${GOOGLE_WS.rootFolderId}`)) {
        return jsonResponse({
          id: GOOGLE_WS.rootFolderId,
          name: GOOGLE_WS.name,
          mimeType: 'application/vnd.google-apps.folder',
          ownedByMe: true,
          appProperties: { ordervault_role: 'workspace_root' },
          capabilities: { canEdit: true, canRename: true, canTrash: true, canShare: true },
        });
      }
      if (url.includes(`spreadsheets/${GOOGLE_WS.id}/values:batchGet`)) {
        return jsonResponse(snapshotToBatchGetPayload(seed));
      }
      if (url.includes(`spreadsheets/${GOOGLE_WS.id}`)) {
        return jsonResponse({
          spreadsheetId: GOOGLE_WS.id,
          properties: { title: 'Shared Family Orders (DB)' },
          sheets: ALL_SHEET_TABS.map((title, sheetId) => ({
            properties: { sheetId, title, gridProperties: { rowCount: 100, columnCount: 26 } },
          })),
        });
      }
      return jsonResponse({ files: [] });
    }) as unknown as typeof fetch;

    // Ensure preloaded module references are active in Vite worker cache for synchronous SSR markup
    expect(AccessBlockedView).toBeTypeOf('function');
    expect(DrivePermissionRequiredView).toBeTypeOf('function');
    await Promise.resolve();
    await Promise.resolve();

    // Pre-sign-in ConnectScreen has no Drive permission warning card
    const unauthHtml = renderToStaticMarkup(createElement(ConnectScreen));
    expect(unauthHtml).not.toContain('data-testid="drive-permission-required-view"');

    // User opens a direct/shared link and accidentally leaves Google Drive unchecked during sign-in
    const targetLink = {
      sheetId: GOOGLE_WS.id,
      folderId: GOOGLE_WS.rootFolderId,
      name: GOOGLE_WS.name,
    };
    locationObj.hash = buildWorkspaceHash(targetLink);
    useAppStore.setState({ pendingLink: targetLink });

    nextTokenResponse = {
      access_token: 'tok_partial_only_email',
      expires_in: 3600,
      scope: 'https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile',
    };
    await useAppStore.getState().signInWithGoogle();

    await Promise.resolve();

    const afterUnchecked = useAppStore.getState();
    expect(afterUnchecked.isAuthenticated).toBe(true);
    expect(afterUnchecked.missingDriveScope).toBe(true);
    expect(afterUnchecked.sessionExpired).toBe(false);
    expect(afterUnchecked.driveScopeRetryNotice).toBe(false);
    expect(afterUnchecked.pendingLink).toEqual(targetLink);
    expect(afterUnchecked.accessBlocked).toBeNull();
    expect(afterUnchecked.errorMessage).toBeNull();
    expect(apiCalls).toBe(0);

    const missingHtml = renderToStaticMarkup(createElement(ConnectScreen));
    expect(missingHtml).toContain('data-testid="drive-permission-required-view"');
    expect(missingHtml).toContain('data-drive-pending-link-card="true"');
    expect(missingHtml).toContain('alice@gmail.com');
    expect(missingHtml).toContain(GOOGLE_WS.name);
    expect(missingHtml).not.toContain('data-drive-retry-notice="true"');

    // User clicks "Authorize Google Drive Access" but STILL leaves the box unchecked on attempt #1
    await useAppStore.getState().grantDrivePermission();
    expect(tokenClientRequests[1]).toEqual({
      prompt: 'consent',
      hint: 'alice@gmail.com',
    });
    expect(useAppStore.getState().missingDriveScope).toBe(true);
    expect(useAppStore.getState().driveScopeRetryNotice).toBe(true);
    expect(useAppStore.getState().pendingLink).toEqual(targetLink);
    expect(apiCalls).toBe(0);

    const retryHtml = renderToStaticMarkup(createElement(ConnectScreen));
    expect(retryHtml).toContain('data-drive-retry-notice="true"');

    // User clicks "Authorize Google Drive Access" again and checks drive.file -> auto-opens pendingLink!
    nextTokenResponse = {
      access_token: 'tok_full_drive_granted',
      expires_in: 3600,
      scope: `https://www.googleapis.com/auth/userinfo.email ${DRIVE_FILE_SCOPE}`,
    };
    await useAppStore.getState().grantDrivePermission();

    const recovered = useAppStore.getState();
    expect(recovered.missingDriveScope).toBe(false);
    expect(recovered.driveScopeRetryNotice).toBe(false);
    expect(recovered.pendingLink).toBeNull();
    expect(recovered.activeWorkspace?.id).toBe(GOOGLE_WS.id);
    expect(recovered.snapshot?.orders.length).toBe(seed.orders.length);

    const appHtml = renderToStaticMarkup(createElement(App));
    expect(appHtml).not.toContain('data-testid="drive-permission-required-view"');
    expect(appHtml).not.toContain('data-drive-scope-banner="true"');
  });

  it('strictly separates runtime 403 ACCESS_TOKEN_SCOPE_INSUFFICIENT from file-level ACL 403 without wiping Applications folder or misrouting to AccessBlockedView', async () => {
    saveApplicationsFolder({ id: 'fld_saved_apps', name: 'Applications' }, 'alice@gmail.com');

    // Legacy / omitted-scope token initially passes optimistic check, then hits runtime 403 insufficient scope
    nextTokenResponse = {
      access_token: 'tok_omitted_scope_meta',
      expires_in: 3600,
    };
    let returnFileLevelAcl403 = false;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/oauth2/v3/userinfo')) {
        return jsonResponse({ email: 'alice@gmail.com', name: 'Alice' });
      }
      if (returnFileLevelAcl403) {
        return fileAclForbiddenResponse();
      }
      return insufficientScopeResponse();
    }) as unknown as typeof fetch;

    await useAppStore.getState().signInWithGoogle();

    // Runtime 403 ACCESS_TOKEN_SCOPE_INSUFFICIENT during post-sign-in discovery sets missingDriveScope
    // AND preserves the saved Applications folder binding!
    expect(getSavedApplicationsFolder('alice@gmail.com')).toEqual({
      id: 'fld_saved_apps',
      name: 'Applications',
    });
    expect(useAppStore.getState().missingDriveScope).toBe(true);
    expect(useAppStore.getState().errorMessage).toBeNull();
    expect(getCachedSession()).toBeNull();
    expect(getScopeInsufficientSession()?.accessToken).toBe('tok_omitted_scope_meta');

    // Also verify findApplicationsFolder directly on runtime 403 insufficient scope:
    nextTokenResponse = { access_token: 'tok_omitted_2', expires_in: 3600 };
    await useAppStore.getState().grantDrivePermission();
    saveApplicationsFolder({ id: 'fld_saved_apps', name: 'Applications' }, 'alice@gmail.com');

    // Re-seed an omitted-scope token and hit runtime 403 on openGoogleWorkspaceByLink
    nextTokenResponse = { access_token: 'tok_omitted_3', expires_in: 3600 };
    await (await import('../google/auth')).requestGoogleAccessToken({
      interactive: true,
      prompt: 'consent',
    });
    await expect(findApplicationsFolder('alice@gmail.com')).rejects.toSatisfy(
      (err: unknown) => err instanceof DriveApiError && err.isInsufficientScope === true,
    );
    expect(getSavedApplicationsFolder('alice@gmail.com')).toEqual({
      id: 'fld_saved_apps',
      name: 'Applications',
    });

    // Re-seed omitted-scope token to test openGoogleWorkspaceByLink runtime 403 insufficient scope
    nextTokenResponse = { access_token: 'tok_omitted_4', expires_in: 3600 };
    await (await import('../google/auth')).requestGoogleAccessToken({
      interactive: true,
      prompt: 'consent',
    });
    useAppStore.setState({ missingDriveScope: false, accessBlocked: null });

    const sharedLink = { sheetId: 'sheet_shared_x', name: 'Team Orders' };
    await useAppStore.getState().openGoogleWorkspaceByLink(sharedLink);
    expect(useAppStore.getState().missingDriveScope).toBe(true);
    expect(useAppStore.getState().accessBlocked).toBeNull();
    expect(useAppStore.getState().pendingLink).toEqual(sharedLink);

    // Now grant genuine drive.file scope, and let the shared file return a real file-level ACL 403!
    returnFileLevelAcl403 = true;
    nextTokenResponse = {
      access_token: 'tok_with_drive_scope',
      expires_in: 3600,
      scope: `email ${DRIVE_FILE_SCOPE}`,
    };
    await useAppStore.getState().grantDrivePermission();

    expect(useAppStore.getState().missingDriveScope).toBe(false);
    expect(useAppStore.getState().accessBlocked?.code).toBe('NO_ACCESS');
    const blockedHtml = renderToStaticMarkup(createElement(ConnectScreen));
    const accessBlockedDirectHtml = renderToStaticMarkup(createElement(AccessBlockedView));
    expect(blockedHtml).not.toContain('data-testid="drive-permission-required-view"');
    expect(accessBlockedDirectHtml).toContain('Team Orders');
  });

  it('preserves optimistic edits & queued attachments without demoting workspace to read-only on missing-scope 403, then flushes on grantDrivePermission (while real ACL 403 enters permission_denied)', async () => {
    const seed = createSeedDemoDatabase();
    let mode: 'ok' | 'missing_scope_403' | 'file_acl_403' = 'ok';

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/oauth2/v3/userinfo')) {
        return jsonResponse({ email: 'alice@gmail.com', name: 'Alice' });
      }
      if (mode === 'missing_scope_403') {
        return insufficientScopeResponse();
      }
      if (mode === 'file_acl_403' && init?.method && init.method !== 'GET') {
        return fileAclForbiddenResponse();
      }
      if (url.includes('/upload/drive/v3/files')) {
        return jsonResponse({
          id: 'drv_att_uploaded_1',
          name: 'receipt.webp',
          mimeType: 'image/webp',
          size: '4',
          webViewLink: 'https://drive.google.com/file/d/drv_att_uploaded_1/view',
        });
      }
      if (url.includes(`/drive/v3/files/${GOOGLE_WS.id}`)) {
        return jsonResponse({
          id: GOOGLE_WS.id,
          name: 'Shared Family Orders (DB)',
          mimeType: 'application/vnd.google-apps.spreadsheet',
          parents: [GOOGLE_WS.rootFolderId],
          ownedByMe: true,
          capabilities: { canEdit: mode !== 'file_acl_403', canRename: true },
        });
      }
      if (url.includes('/drive/v3/files/')) {
        return jsonResponse({
          id: 'fld_any',
          name: 'Folder',
          mimeType: 'application/vnd.google-apps.folder',
          trashed: false,
          capabilities: { canEdit: true },
        });
      }
      if (url.includes(`spreadsheets/${GOOGLE_WS.id}/values:batchGet`)) {
        if (url.includes('ranges=Orders!1%3A1') || url.includes('ranges=Orders%211%3A1')) {
          return jsonResponse({
            valueRanges: [
              { values: [[...SHEET_HEADERS.Orders]] },
              { values: [['order_id'], ...seed.orders.map((o) => [o.order_id])] },
            ],
          });
        }
        return jsonResponse(snapshotToBatchGetPayload(seed));
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    // Sign in with omitted-scope token and open active workspace
    nextTokenResponse = { access_token: 'tok_initial_active', expires_in: 3600 };
    await (await import('../google/auth')).requestGoogleAccessToken({
      interactive: true,
      prompt: 'select_account',
    });

    useAppStore.setState({
      isAuthenticated: true,
      userProfile: { email: 'alice@gmail.com', name: 'Alice' },
      activeWorkspace: { ...GOOGLE_WS },
      snapshot: structuredClone(seed),
      baseSnapshot: structuredClone(seed),
      entities: seed.entities ?? [],
      syncState: 'idle',
      unsyncedCount: 0,
      missingDriveScope: false,
      sessionExpired: false,
    });

    // 1. Runtime 403 ACCESS_TOKEN_SCOPE_INSUFFICIENT on passive media fetch does NOT pollute negative cache
    mode = 'missing_scope_403';
    await resolveInlineImagePreviewUrl('drv_media_scope_test', { workspaceMode: 'google' });
    expect(__attachmentPreviewTesting.isNegativelyCached('drv_media_scope_test')).toBe(false);
    expect(getScopeInsufficientSession()?.accessToken).toBe('tok_initial_active');

    // Re-seed omitted-scope token so the optimistic order mutation itself hits runtime 403 insufficient scope
    nextTokenResponse = { access_token: 'tok_mut_active', expires_in: 3600 };
    await (await import('../google/auth')).requestGoogleAccessToken({
      interactive: true,
      prompt: 'consent',
    });

    const targetOrderId = seed.orders[0].order_id;
    await useAppStore.getState().updateOrder(targetOrderId, { notes: 'Saved while missing scope' });

    const afterMut = useAppStore.getState();
    expect(afterMut.activeWorkspace?.canEdit).toBe(true);
    expect(afterMut.syncState).toBe('pending_push');
    expect(afterMut.missingDriveScope).toBe(true);
    expect(afterMut.sessionExpired).toBe(false);
    expect(afterMut.unsyncedCount).toBeGreaterThan(0);
    expect(
      afterMut.snapshot?.orders.find((o) => o.order_id === targetOrderId)?.notes,
    ).toBe('Saved while missing scope');

    // Uploading an attachment while missing Drive scope queues it locally instead of failing permanently
    const fakeReceipt = makeFakeFile('receipt.webp', 'image/webp', new Uint8Array([1, 2, 3, 4]));
    const uploadRes = await useAppStore.getState().uploadAttachments(targetOrderId, [
      {
        file: fakeReceipt,
        precompressedFile: fakeReceipt,
        targetType: 'order',
        targetId: targetOrderId,
        category: 'order_screenshot',
      },
    ]);
    expect(uploadRes.queuedCount).toBe(1);
    expect(uploadRes.failed).toHaveLength(0);
    expect(useAppStore.getState().pendingAttachmentRecords).toHaveLength(1);

    // UI renders top SyncPermissionBanners & AccountSyncPanel missing-scope card (not read-only banner)
    const shellHtml = renderToStaticMarkup(createElement(App));
    expect(shellHtml).toContain('data-drive-scope-banner="true"');
    expect(shellHtml).not.toContain('data-permission-denied-banner="true"');

    const accountHtml = renderToStaticMarkup(createElement(AccountSyncPanel));
    expect(accountHtml).toContain('data-account-missing-drive-scope="true"');

    // 2. Granting drive.file via grantDrivePermission flushes both the pending order edit and queued attachment!
    mode = 'ok';
    nextTokenResponse = {
      access_token: 'tok_recovered_drive',
      expires_in: 3600,
      scope: `email ${DRIVE_FILE_SCOPE}`,
    };
    await useAppStore.getState().grantDrivePermission();

    const afterGrant = useAppStore.getState();
    expect(afterGrant.missingDriveScope).toBe(false);
    expect(afterGrant.unsyncedCount).toBe(0);
    expect(afterGrant.pendingAttachmentRecords).toHaveLength(0);
    expect(afterGrant.syncState).toBe('idle');
    expect(afterGrant.activeWorkspace?.canEdit).toBe(true);

    // 3. Contrast: genuine collaborator ACL 403 (insufficientFilePermissions) DOES enter permission_denied
    mode = 'file_acl_403';
    await useAppStore.getState().updateOrder(targetOrderId, { notes: 'Edit after viewer demotion' });
    const afterAcl403 = useAppStore.getState();
    expect(afterAcl403.missingDriveScope).toBe(false);
    expect(afterAcl403.activeWorkspace?.canEdit).toBe(false);
    expect(afterAcl403.syncState).toBe('permission_denied');

    const demotedHtml = renderToStaticMarkup(createElement(App));
    expect(demotedHtml).toContain('data-permission-denied-banner="true"');
    expect(demotedHtml).not.toContain('data-drive-scope-banner="true"');
  });

  it('hydrates cached workspace offline on cold boot when scope is missing and auto-recovers on cross-tab Drive grant', async () => {
    const seed = createSeedDemoDatabase();
    let remoteApiCalls = 0;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/oauth2/v3/userinfo')) {
        return jsonResponse({ email: 'alice@gmail.com', name: 'Alice' });
      }
      remoteApiCalls += 1;
      if (url.includes(`/drive/v3/files/${GOOGLE_WS.id}`)) {
        return jsonResponse({
          id: GOOGLE_WS.id,
          name: 'Shared Family Orders (DB)',
          mimeType: 'application/vnd.google-apps.spreadsheet',
          parents: [GOOGLE_WS.rootFolderId],
          ownedByMe: true,
          capabilities: { canEdit: true },
        });
      }
      if (url.includes(`spreadsheets/${GOOGLE_WS.id}/values:batchGet`)) {
        return jsonResponse(snapshotToBatchGetPayload(seed));
      }
      return jsonResponse({ files: [] });
    }) as unknown as typeof fetch;

    await saveWorkspaceCacheBundle(
      {
        version: 1,
        accountEmail: 'alice@gmail.com',
        workspace: GOOGLE_WS,
        baseSnapshot: seed,
        localSnapshot: seed,
        syncMeta: createEmptySyncMeta(),
        lastSyncedAt: '2026-12-18T00:00:00.000Z',
        activeTab: 'inbox',
        revision: 1,
      },
      {
        isClean: true,
        hasUnsyncedChanges: false,
        unsyncedCount: 0,
        staySignedIn: true,
        setAsActiveBoot: true,
      },
    );

    // Write a scope-insufficient token into storage and simulate cold page reload
    nextTokenResponse = {
      access_token: 'tok_boot_no_drive',
      expires_in: 3600,
      scope: 'https://www.googleapis.com/auth/userinfo.email',
    };
    await (await import('../google/auth')).requestGoogleAccessToken({
      interactive: true,
      prompt: 'select_account',
    });
    remoteApiCalls = 0;

    const frame0 = computeFrame0BootState();
    expect(frame0.isAuthenticated).toBe(true);
    expect(frame0.missingDriveScope).toBe(true);
    expect(frame0.sessionExpired).toBe(false);
    expect(frame0.activeWorkspace?.id).toBe(GOOGLE_WS.id);

    useAppStore.setState({ ...frame0 });
    await useAppStore.getState().restoreSessionIfPresent();

    expect(remoteApiCalls).toBe(0);
    expect(assignedUrls).toHaveLength(0);
    expect(useAppStore.getState().missingDriveScope).toBe(true);
    expect(useAppStore.getState().sessionExpired).toBe(false);

    // Tab B grants drive.file -> cross-tab sync clears missingDriveScope and revalidates activeWorkspace
    const tabBToken = {
      accessToken: 'tok_tab_b_granted',
      expiresAt: Date.now() + 3_600_000,
      profile: { email: 'alice@gmail.com', name: 'Alice' },
      grantedScopes: ['https://www.googleapis.com/auth/userinfo.email', DRIVE_FILE_SCOPE],
    };
    localStorage.setItem('ordervault.google.token.v1', JSON.stringify(tabBToken));
    useAppStore.getState().syncAuthFromOtherTab({ kind: 'refreshed', token: tabBToken });

    await new Promise((r) => setTimeout(r, 30));
    expect(useAppStore.getState().missingDriveScope).toBe(false);
    expect(useAppStore.getState().syncState).toBe('idle');
    expect(remoteApiCalls).toBeGreaterThan(0);
  });
});
