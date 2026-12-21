import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  restoreGlobalDescriptors,
  saveGlobalDescriptors,
} from './vitestStorageBootstrap';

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
import { resetAppStoreForTests } from './testCleanupHelpers';
import App from '../../App';
import { createSeedDemoDatabase } from '../demoData';
import { getValidAccessToken, invalidateCachedToken, resetAuthStateForTests } from '../google/auth';
import { fetchDriveThumbnailBytesPassively } from '../google/driveClient';
import { syncDynamicWebAppManifest } from '../pwaManifest';
import { buildWorkspaceHash, parseWorkspaceLinkFromLocation } from '../workspaceUrl';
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
  ACTIVE_BOOT_STORAGE_KEY,
  createEmptySyncMeta,
  flushPendingCacheWrites,
  getCachedProductThumbnail,
  L1_SNAPSHOT_STORAGE_KEY,
  listPendingAttachments,
  loadWorkspaceCacheBundle,
  putCachedProductThumbnail,
  resetSnapshotCacheForTests,
  saveWorkspaceCacheBundle,
} from '../snapshotCache';
import { WorkspaceAccessError } from '../../services/workspaceService';
import { revalidateGoogleWorkspaceFast } from '../../services/workspaceSyncService';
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

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function makeFakeFile(name: string, type: string, bytes: Uint8Array): File {
  const blob = new Blob([bytes], { type });
  Object.defineProperty(blob, 'name', { value: name });
  Object.defineProperty(blob, 'size', { value: bytes.byteLength });
  return blob as unknown as File;
}

const GOOGLE_WS: WorkspaceDescriptor = {
  id: 'sheet_pwa_1',
  name: 'Personal Tracker',
  mode: 'google',
  rootFolderId: 'fld_ded_root',
  rootFolderName: 'Personal Tracker',
  attachmentsFolderId: 'fld_att_root',
  imagesFolderId: 'fld_img_root',
  isDedicatedRootFolder: true,
  isOwner: true,
  canEdit: true,
  lastOpenedAt: '2026-12-15T00:00:00.000Z',
};

describe('Seamless PWA resume, 1-RTT revalidation, offline queue & 3-way background flush', () => {
  const savedGlobals = saveGlobalDescriptors(['localStorage', 'sessionStorage', 'window', 'navigator']);
  const origFetch = globalThis.fetch;

  let assignedUrls: string[] = [];
  let locationObj: {
    origin: string;
    pathname: string;
    search: string;
    hash: string;
    assign: (u: string) => void;
  };

  beforeEach(() => {
    assignedUrls = [];
    const mockLocal = createMemoryStorage();
    const mockSession = createMemoryStorage();

    locationObj = {
      origin: 'https://ddddzh.github.io',
      pathname: '/track-my-order/',
      search: '',
      hash: '',
      assign: (u: string) => assignedUrls.push(u),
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
      value: {
        location: locationObj,
        history: {
          replaceState: (_d: unknown, _t: string, url: string) => {
            const idx = url.indexOf('#');
            locationObj.hash = idx >= 0 ? url.slice(idx) : '';
          },
        },
        matchMedia: () => ({ matches: true }),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
      },
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X)',
        platform: 'iPhone',
        maxTouchPoints: 5,
        standalone: true,
        onLine: true,
      },
      configurable: true,
      writable: true,
    });

    resetAuthStateForTests();
    resetSnapshotCacheForTests();
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', '123456-pwa.apps.googleusercontent.com');
    vi.stubEnv('VITE_GOOGLE_API_KEY', 'pwa-api-key');

    useAppStore.setState({
      activeTab: 'inbox',
      isAuthenticated: false,
      userProfile: null,
      rememberedAccount: null,
      sessionExpired: false,
      activeWorkspace: null,
      snapshot: null,
      baseSnapshot: null,
      syncMeta: createEmptySyncMeta(),
      syncState: 'idle',
      unsyncedCount: 0,
      lastSyncedAt: null,
      isHydratingCache: false,
      permissionDeniedRemoteSnapshot: null,
      busyMessage: null,
      errorMessage: null,
      toastMessage: null,
      toastAction: null,
    });
  });

  afterEach(() => {
    resetAppStoreForTests();
    vi.unstubAllEnvs();
    resetAuthStateForTests();
    resetSnapshotCacheForTests();
    restoreGlobalDescriptors(savedGlobals);
    globalThis.fetch = origFetch;
  });

  it('flushes back-to-back optimistic edits on a brand-new workspace even before flushAndRevalidateWorkspace has ever been called', async () => {
    const seed = createSeedDemoDatabase();
    localStorage.setItem(
      'ordervault.google.token.v1',
      JSON.stringify({
        accessToken: 'tok_fresh_ws',
        expiresAt: Date.now() + 3_600_000,
        profile: { email: 'alice@gmail.com', name: 'Alice' },
      }),
    );

    let liveRemote = structuredClone(seed);
    let releaseFirstPatch!: () => void;
    const firstPatchGate = new Promise<void>((r) => {
      releaseFirstPatch = r;
    });
    let batchUpdateCount = 0;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const rawUrl = String(input);
      const url = decodeURIComponent(rawUrl);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.includes('/drive/v3/files/sheet_pwa_1') && method === 'GET') {
        return jsonResponse({
          id: 'sheet_pwa_1',
          name: 'Personal Tracker (DB)',
          mimeType: 'application/vnd.google-apps.spreadsheet',
          trashed: false,
          parents: ['fld_ded_root'],
          ownedByMe: true,
          capabilities: { canEdit: true, canRename: true, canTrash: true, canShare: true },
        });
      }
      if (url.includes('/drive/v3/files/fld_ded_root') && method === 'GET') {
        return jsonResponse({
          id: 'fld_ded_root',
          name: 'Personal Tracker',
          mimeType: 'application/vnd.google-apps.folder',
          trashed: false,
        });
      }
      if (method === 'GET' && url.includes('!A:A')) {
        return jsonResponse({
          valueRanges: [
            { values: [[...SHEET_HEADERS.Orders]] },
            { values: [['order_id'], ...liveRemote.orders.map((o) => [o.order_id])] },
          ],
        });
      }
      if (method === 'GET' && url.includes('/values:batchGet')) {
        return jsonResponse(snapshotToBatchGetPayload(liveRemote));
      }
      if (method === 'POST' && url.includes('/values:batchUpdate')) {
        batchUpdateCount += 1;
        if (batchUpdateCount === 1) {
          await firstPatchGate;
          liveRemote = {
            ...liveRemote,
            orders: liveRemote.orders.map((o, idx) =>
              idx === 0 ? { ...o, notes: 'First edit' } : o,
            ),
          };
        } else {
          liveRemote = {
            ...liveRemote,
            orders: liveRemote.orders.map((o, idx) =>
              idx === 1 ? { ...o, notes: 'Second concurrent edit' } : o,
            ),
          };
        }
        return jsonResponse({ totalUpdatedCells: 2 });
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    useAppStore.setState({
      isAuthenticated: true,
      sessionExpired: false,
      userProfile: { email: 'alice@gmail.com', name: 'Alice' },
      activeWorkspace: GOOGLE_WS,
      baseSnapshot: seed,
      snapshot: seed,
      syncMeta: createEmptySyncMeta(),
      unsyncedCount: 0,
      syncState: 'idle',
    });

    // Fire two rapid back-to-back mutations on a fresh workspace where `flushAndRevalidateWorkspace` never ran before
    const p1 = useAppStore.getState().updateOrder(seed.orders[0].order_id, { notes: 'First edit' });
    await Promise.resolve();
    await Promise.resolve();
    const p2 = useAppStore
      .getState()
      .updateOrder(seed.orders[1].order_id, { notes: 'Second concurrent edit' });
    await Promise.resolve();
    await Promise.resolve();

    releaseFirstPatch();
    await Promise.all([p1, p2]);

    // Must NOT hang in `syncState: 'syncing'` and MUST push both edits cleanly!
    expect(useAppStore.getState().syncState).toBe('idle');
    expect(useAppStore.getState().unsyncedCount).toBe(0);
    expect(batchUpdateCount).toBeGreaterThanOrEqual(2);
    expect(useAppStore.getState().snapshot?.orders[0].notes).toBe('First edit');
    expect(useAppStore.getState().snapshot?.orders[1].notes).toBe('Second concurrent edit');
  });

  it('resumes directly into InboxView (0ms, zero Google redirect, zero ConnectScreen, zero orange banner) even when 1h token has expired', async () => {
    const seed = createSeedDemoDatabase();
    localStorage.setItem(
      'ordervault.google.account_hint.v1',
      JSON.stringify({ email: 'alice@gmail.com', name: 'Alice' }),
    );
    // Token expired 2 hours ago
    localStorage.setItem(
      'ordervault.google.token.v1',
      JSON.stringify({
        accessToken: 'tok_expired',
        expiresAt: Date.now() - 7_200_000,
        profile: { email: 'alice@gmail.com', name: 'Alice' },
      }),
    );

    await saveWorkspaceCacheBundle(
      {
        version: 1,
        accountEmail: 'alice@gmail.com',
        workspace: GOOGLE_WS,
        baseSnapshot: seed,
        localSnapshot: seed,
        syncMeta: createEmptySyncMeta(),
        lastSyncedAt: '2026-12-15T01:00:00.000Z',
        revision: 1,
      },
      { isClean: true, hasUnsyncedChanges: false, staySignedIn: true },
    );

    globalThis.fetch = vi.fn(async () => {
      throw new Error('Network should not be hit when token is expired on passive cold start');
    }) as unknown as typeof fetch;

    await useAppStore.getState().restoreSessionIfPresent();

    const state = useAppStore.getState();
    expect(state.isAuthenticated).toBe(true);
    expect(state.activeWorkspace?.id).toBe('sheet_pwa_1');
    expect(state.snapshot?.orders.length).toBe(seed.orders.length);
    expect(state.syncState).toBe('cached_offline');
    // Crucial: ZERO top-level OAuth redirect to accounts.google.com!
    expect(assignedUrls).toHaveLength(0);

    // Render full <App />: renders AppShell + Inbox directly, NO ConnectScreen, NO orange Session Expired banner!
    const html = renderToStaticMarkup(createElement(App));
    expect(html).not.toContain('Google session expired');
    expect(html).toContain('Action Inbox');
  });

  it('supports optimistic edits + queued binary attachments while token is expired, then 3-way merges & flushes upon OAuth redirect return', async () => {
    const seed = createSeedDemoDatabase();
    localStorage.setItem(
      'ordervault.google.account_hint.v1',
      JSON.stringify({ email: 'alice@gmail.com', name: 'Alice' }),
    );
    invalidateCachedToken();

    await saveWorkspaceCacheBundle(
      {
        version: 1,
        accountEmail: 'alice@gmail.com',
        workspace: GOOGLE_WS,
        baseSnapshot: seed,
        localSnapshot: seed,
        syncMeta: createEmptySyncMeta(),
        lastSyncedAt: '2026-12-15T01:00:00.000Z',
        revision: 1,
      },
      { isClean: true, hasUnsyncedChanges: false, staySignedIn: true },
    );

    await useAppStore.getState().restoreSessionIfPresent();

    // 1. User creates a new order & queues an order screenshot while token is >1h expired
    const newOrderId = await useAppStore.getState().addOrder(
      {
        merchant: 'Arc’teryx',
        order_number: 'ARC-777',
        order_date: '2026-12-15',
        total_amount: 450,
        card: 'Amex Gold',
        notes: 'Beta AR Jacket',
        items: [{ name: 'Beta AR Jacket', size: 'M', quantity: 1, unit_price: 450 }],
      },
      { awaitRemotePersist: false },
    );
    expect(newOrderId).toBeTruthy();

    const queuedOk = await useAppStore.getState().queueOfflineAttachments(newOrderId!, [
      {
        clientDraftId: 'draft_arc_1',
        file: makeFakeFile('invoice.webp', 'image/webp', new Uint8Array([10, 20, 30, 40])),
        targetType: 'order',
        targetId: newOrderId!,
        category: 'order_screenshot',
      },
    ]);
    expect(queuedOk).toBe(true);
    expect(useAppStore.getState().errorMessage).toBeNull();
    expect(useAppStore.getState().syncState).toBe('pending_push');
    expect(useAppStore.getState().unsyncedCount).toBeGreaterThanOrEqual(3); // order + item + queued attachment

    // 2. Simulate iOS PWA OAuth redirect returning fresh `#access_token=...` while remote ALSO gained a partner order!
    const remoteSnap = createSeedDemoDatabase();
    remoteSnap.orders.unshift({
      ...remoteSnap.orders[0],
      order_id: 'ord_partner_remote',
      merchant: 'Lululemon',
      order_number: 'LULU-888',
      notes: 'Added on Mac',
    });

    const remotePayload = snapshotToBatchGetPayload(remoteSnap);
    const tabIndex = new Map<string, number>(ALL_SHEET_TABS.map((t, idx) => [t, idx]));
    const appendedTabs: string[] = [];
    let uploadedMultipartCount = 0;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const rawUrl = String(input);
      const url = decodeURIComponent(rawUrl);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.includes('/oauth2/v3/userinfo')) {
        return jsonResponse({ email: 'alice@gmail.com', name: 'Alice' });
      }
      if (method === 'GET' && url.includes('/drive/v3/files/sheet_pwa_1')) {
        return jsonResponse({
          id: 'sheet_pwa_1',
          name: 'Personal Tracker (DB)',
          mimeType: 'application/vnd.google-apps.spreadsheet',
          trashed: false,
          ownedByMe: true,
          capabilities: { canEdit: true },
        });
      }
      if (method === 'GET' && url.includes('!A:A')) {
        return jsonResponse({
          valueRanges: [
            { values: [[...SHEET_HEADERS.Orders]] },
            { values: [['order_id'], [newOrderId!]] },
          ],
        });
      }
      if (method === 'GET' && url.includes('/values:batchGet')) {
        return jsonResponse(remotePayload);
      }
      if (method === 'GET' && url.includes('!1:1')) {
        const match = url.match(/\/values\/([^!]+)/);
        const tab = (match?.[1] ?? 'Orders') as keyof typeof SHEET_HEADERS;
        return jsonResponse({ values: [[...(SHEET_HEADERS[tab] ?? SHEET_HEADERS.Orders)]] });
      }
      if (method === 'POST' && rawUrl.includes(':append')) {
        const match = url.match(/\/values\/([^!:]+)/);
        const tabName = match?.[1] ?? 'unknown';
        appendedTabs.push(tabName);
        const idx = tabIndex.get(tabName);
        if (idx !== undefined && init?.body) {
          const parsedBody = JSON.parse(String(init.body)) as { values?: unknown[][] };
          if (parsedBody.values) {
            remotePayload.valueRanges[idx].values.push(...parsedBody.values);
          }
        }
        return jsonResponse({ updates: { updatedRows: 1 } });
      }
      if (method === 'GET' && url.includes('/drive/v3/files?')) {
        return jsonResponse({ files: [] });
      }
      if (method === 'POST' && url.includes('/upload/drive/v3/files')) {
        uploadedMultipartCount += 1;
        return jsonResponse({
          id: 'drv_uploaded_arc_1',
          name: '01_order-screenshot.webp',
          mimeType: 'image/webp',
          size: '4',
          webViewLink: 'https://drive.google.com/file/d/drv_uploaded_arc_1/view',
        });
      }
      if (method === 'POST' && url.includes('/drive/v3/files?')) {
        return jsonResponse({ id: 'fld_arc_order', name: '2026-12-15_arcteryx_ARC-777' });
      }
      if (method === 'POST' && url.includes('/values:batchUpdate')) {
        return jsonResponse({ totalUpdatedCells: 2 });
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    // Simulate cold reload landing from OAuth redirect `#access_token=...` with matching CSRF state
    localStorage.setItem(
      'ordervault.google.oauth_state.v1',
      JSON.stringify({
        state: 'st_ios_resume_1',
        silent: false,
        switchAccount: false,
        createdAt: Date.now(),
      }),
    );
    locationObj.hash = '#access_token=tok_fresh_ios&expires_in=3600&state=st_ios_resume_1';
    useAppStore.setState({
      activeWorkspace: null,
      snapshot: null,
      baseSnapshot: null,
      isAuthenticated: false,
    });

    await useAppStore.getState().restoreSessionIfPresent();
    // Wait for background flushAndRevalidateWorkspace mutex chain to settle
    await useAppStore.getState().flushAndRevalidateWorkspace({ silent: true });

    const finalState = useAppStore.getState();
    expect(finalState.activeWorkspace?.id).toBe('sheet_pwa_1');
    // Dedicated folder name preserved WITHOUT " (DB)" suffix!
    expect(finalState.activeWorkspace?.name).toBe('Personal Tracker');
    // Both partner's remote order AND local offline Arc'teryx order + uploaded attachment are merged!
    expect(finalState.snapshot?.orders.some((o) => o.order_id === 'ord_partner_remote')).toBe(true);
    expect(finalState.snapshot?.orders.some((o) => o.order_id === newOrderId)).toBe(true);
    expect(
      finalState.snapshot?.attachments.some((a) => a.drive_file_id === 'drv_uploaded_arc_1'),
    ).toBe(true);
    expect(appendedTabs).toContain('Orders');
    expect(appendedTabs).toContain('Items');
    expect(appendedTabs).toContain('Attachments');
    expect(uploadedMultipartCount).toBe(1);
    expect(await listPendingAttachments('alice@gmail.com', 'sheet_pwa_1')).toHaveLength(0);
    expect(finalState.unsyncedCount).toBe(0);
    expect(finalState.syncState).toBe('idle');
  });

  it('detects trashed spreadsheets and read-only demotion in 1-RTT revalidateGoogleWorkspaceFast without losing local edits', async () => {
    const seed = createSeedDemoDatabase();
    localStorage.setItem(
      'ordervault.google.token.v1',
      JSON.stringify({
        accessToken: 'tok_valid',
        expiresAt: Date.now() + 3_600_000,
        profile: { email: 'alice@gmail.com', name: 'Alice' },
      }),
    );

    // 1. Trashed spreadsheet -> throws NOT_FOUND WorkspaceAccessError
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/drive/v3/files/sheet_pwa_1')) {
        return jsonResponse({
          id: 'sheet_pwa_1',
          name: 'Personal Tracker (DB)',
          mimeType: 'application/vnd.google-apps.spreadsheet',
          trashed: true,
          capabilities: { canEdit: true },
        });
      }
      return jsonResponse(snapshotToBatchGetPayload(seed));
    }) as unknown as typeof fetch;

    await expect(revalidateGoogleWorkspaceFast(GOOGLE_WS, 'alice@gmail.com')).rejects.toBeInstanceOf(
      WorkspaceAccessError,
    );

    // 2. Collaborator demoted to canEdit=false while holding unsynced local edit -> enters permission_denied & allows discard recovery
    const dirtyLocal: DatabaseSnapshot = {
      ...seed,
      orders: seed.orders.map((o, i) => (i === 0 ? { ...o, notes: 'Unsynced collaborator note' } : o)),
    };
    useAppStore.setState({
      isAuthenticated: true,
      userProfile: { email: 'alice@gmail.com', name: 'Alice' },
      activeWorkspace: GOOGLE_WS,
      baseSnapshot: seed,
      snapshot: dirtyLocal,
      syncMeta: createEmptySyncMeta(),
      unsyncedCount: 1,
      syncState: 'pending_push',
      selectedOrderId: seed.orders[0].order_id,
    });

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/drive/v3/files/sheet_pwa_1')) {
        return jsonResponse({
          id: 'sheet_pwa_1',
          name: 'Personal Tracker (DB)',
          mimeType: 'application/vnd.google-apps.spreadsheet',
          trashed: false,
          capabilities: { canEdit: false },
        });
      }
      return jsonResponse(snapshotToBatchGetPayload(seed));
    }) as unknown as typeof fetch;

    await useAppStore.getState().flushAndRevalidateWorkspace({ silent: true });

    expect(useAppStore.getState().syncState).toBe('permission_denied');
    expect(useAppStore.getState().activeWorkspace?.canEdit).toBe(false);
    // Local unsynced edit and open drawer are preserved until user explicitly chooses to discard!
    expect(useAppStore.getState().snapshot?.orders[0].notes).toBe('Unsynced collaborator note');
    expect(useAppStore.getState().selectedOrderId).toBe(seed.orders[0].order_id);

    await useAppStore.getState().discardLocalChangesAndLoadRemote();
    expect(useAppStore.getState().syncState).toBe('idle');
    expect(useAppStore.getState().unsyncedCount).toBe(0);
    expect(useAppStore.getState().snapshot?.orders[0].notes).toBe(seed.orders[0].notes);
  });

  it('serializes in-flight background revalidation against concurrent optimistic Keep taps without flashing back to old state', async () => {
    const seed = createSeedDemoDatabase();
    const targetItem = seed.items.find((i) => i.decision === 'undecided') ?? seed.items[0];
    localStorage.setItem(
      'ordervault.google.token.v1',
      JSON.stringify({
        accessToken: 'tok_valid',
        expiresAt: Date.now() + 3_600_000,
        profile: { email: 'alice@gmail.com', name: 'Alice' },
      }),
    );

    useAppStore.setState({
      isAuthenticated: true,
      userProfile: { email: 'alice@gmail.com', name: 'Alice' },
      activeWorkspace: GOOGLE_WS,
      baseSnapshot: seed,
      snapshot: seed,
      syncMeta: createEmptySyncMeta(),
      unsyncedCount: 0,
      syncState: 'idle',
    });

    let releaseSlowBatchGet!: () => void;
    const slowGate = new Promise<void>((resolve) => {
      releaseSlowBatchGet = resolve;
    });

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = decodeURIComponent(String(input));
      const method = (init?.method ?? 'GET').toUpperCase();

      if (method === 'GET' && url.includes('/drive/v3/files/sheet_pwa_1')) {
        return jsonResponse({
          id: 'sheet_pwa_1',
          name: 'Personal Tracker (DB)',
          mimeType: 'application/vnd.google-apps.spreadsheet',
          trashed: false,
          capabilities: { canEdit: true },
        });
      }
      if (method === 'GET' && url.includes('!A:A')) {
        return jsonResponse({
          valueRanges: [
            { values: [[...SHEET_HEADERS.Items]] },
            { values: [['item_id'], ...seed.items.map((it) => [it.item_id])] },
          ],
        });
      }
      if (method === 'GET' && url.includes('/values:batchGet')) {
        await slowGate;
        // Returns stale remote snapshot where targetItem is still 'undecided'
        return jsonResponse(snapshotToBatchGetPayload(seed));
      }
      if (method === 'POST' && url.includes('/values:batchUpdate')) {
        return jsonResponse({ totalUpdatedCells: 2 });
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    // t=1: Background revalidation starts (reading slow stale remote R0)
    const bgSyncPromise = useAppStore.getState().flushAndRevalidateWorkspace({ silent: true });

    // t=1.2: While R0 is still in flight, user taps Keep on targetItem -> optimistic UI updates immediately before slowGate releases!
    const decisionPromise = useAppStore.getState().setItemsDecision([targetItem.item_id], 'keep');
    await Promise.resolve();
    await Promise.resolve();
    expect(
      useAppStore.getState().snapshot?.items.find((i) => i.item_id === targetItem.item_id)
        ?.decision,
    ).toBe('keep');

    // t=1.8: Slow stale R0 finishes -> mutex + 3-way merge preserves user's Keep decision!
    releaseSlowBatchGet();
    await Promise.all([bgSyncPromise, decisionPromise]);

    const finalItem = useAppStore
      .getState()
      .snapshot?.items.find((i) => i.item_id === targetItem.item_id);
    expect(finalItem?.decision).toBe('keep');
    expect(useAppStore.getState().unsyncedCount).toBe(0);
  });

  it('preserves composite #/open/<token> deep link in dynamic PWA manifest and serves cached thumbnails passively when token is expired', async () => {
    const compositeHash = buildWorkspaceHash({
      sheetId: 'sheet_pwa_1',
      name: 'Personal Tracker',
      folderId: 'fld_pwa_1',
      imagesFolderId: 'fld_img_1',
      attachmentsFolderId: 'fld_att_1',
    });
    locationObj.hash = compositeHash;
    const parsed = parseWorkspaceLinkFromLocation(compositeHash);
    expect(parsed?.sheetId).toBe('sheet_pwa_1');

    let currentHref = './manifest.json';
    let currentAppleTitle = 'Track My Order';
    const fakeLinkEl = {
      getAttribute: (attr: string) => (attr === 'href' ? currentHref : null),
      setAttribute: (attr: string, val: string) => {
        if (attr === 'href') currentHref = val;
      },
    };
    const fakeAppleTitleEl = {
      getAttribute: (attr: string) => (attr === 'content' ? currentAppleTitle : null),
      setAttribute: (attr: string, val: string) => {
        if (attr === 'content') currentAppleTitle = val;
      },
    };
    const fakeDoc = {
      title: 'Track My Order',
      visibilityState: 'visible',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      querySelector: (sel: string) => {
        if (sel === 'link[rel="manifest"]') return fakeLinkEl;
        if (sel === 'meta[name="apple-mobile-web-app-title"]') return fakeAppleTitleEl;
        return null;
      },
    };
    (globalThis as unknown as { document: unknown }).document = fakeDoc;

    syncDynamicWebAppManifest(parsed, 'Personal Tracker');
    expect(currentHref.startsWith('./manifest.json?open=')).toBe(true);
    const parsedManifestQuery = new URLSearchParams(currentHref.split('?')[1] ?? '');
    expect(`#/open/${parsedManifestQuery.get('open')}`).toBe(compositeHash);
    expect(parsedManifestQuery.get('name')).toBe('Personal Tracker');
    expect(currentAppleTitle).toBe('Personal Tracker');
    expect(fakeDoc.title).toBe('Personal Tracker — Track My Order');

    // Restores static manifest & default title when workspace closes
    syncDynamicWebAppManifest(null);
    expect(currentHref).toBe('./manifest.json');
    expect(currentAppleTitle).toBe('Track My Order');

    // Passive token probe rejects with SESSION_EXPIRED without ever launching popup or redirecting
    invalidateCachedToken();
    await expect(getValidAccessToken({ passive: true })).rejects.toThrow(/SESSION_EXPIRED/);
    const passiveThumbRes = await fetchDriveThumbnailBytesPassively('drv_thumb_1');
    expect(passiveThumbRes.buffer).toBeNull();
    expect(assignedUrls).toHaveLength(0);

    // Cached product thumbnail bytes remain accessible while token is expired
    const thumbBytes = new Uint8Array([255, 216, 255, 224]).buffer;
    await putCachedProductThumbnail('alice@gmail.com', 'drv_thumb_1', thumbBytes, 'image/jpeg');
    const cachedThumb = await getCachedProductThumbnail('alice@gmail.com', 'drv_thumb_1');
    expect(cachedThumb?.mimeType).toBe('image/jpeg');
    expect(cachedThumb?.buffer.byteLength).toBe(4);
  });

  it('prevents duplicate Sheets appends when addOrder fires during in-flight flush and preserves write-window edits via LCA rebase', async () => {
    const seed = createSeedDemoDatabase();
    localStorage.setItem(
      'ordervault.google.token.v1',
      JSON.stringify({
        accessToken: 'tok_valid',
        expiresAt: Date.now() + 3_600_000,
        profile: { email: 'alice@gmail.com', name: 'Alice' },
      }),
    );

    useAppStore.setState({
      isAuthenticated: true,
      userProfile: { email: 'alice@gmail.com', name: 'Alice' },
      activeWorkspace: GOOGLE_WS,
      baseSnapshot: seed,
      snapshot: seed,
      syncMeta: createEmptySyncMeta(),
      unsyncedCount: 0,
      syncState: 'idle',
    });

    const remotePayload = snapshotToBatchGetPayload(seed);
    const tabIndex = new Map<string, number>(ALL_SHEET_TABS.map((t, idx) => [t, idx]));
    let releaseBatchGet!: () => void;
    const batchGetGate = new Promise<void>((r) => {
      releaseBatchGet = r;
    });
    let releaseFirstAppend!: () => void;
    const firstAppendGate = new Promise<void>((r) => {
      releaseFirstAppend = r;
    });
    let ordersAppendCount = 0;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const rawUrl = String(input);
      const url = decodeURIComponent(rawUrl);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (method === 'GET' && url.includes('/drive/v3/files/sheet_pwa_1')) {
        return jsonResponse({
          id: 'sheet_pwa_1',
          name: 'Personal Tracker (DB)',
          mimeType: 'application/vnd.google-apps.spreadsheet',
          trashed: false,
          capabilities: { canEdit: true },
        });
      }
      if (method === 'GET' && url.includes('/values:batchGet')) {
        await batchGetGate;
        return jsonResponse(remotePayload);
      }
      if (method === 'GET' && url.includes('!1:1')) {
        const match = url.match(/\/values\/([^!]+)/);
        const tab = (match?.[1] ?? 'Orders') as keyof typeof SHEET_HEADERS;
        return jsonResponse({ values: [[...(SHEET_HEADERS[tab] ?? SHEET_HEADERS.Orders)]] });
      }
      if (method === 'GET' && url.includes('!A:A')) {
        return jsonResponse({
          valueRanges: [
            { values: [[...SHEET_HEADERS.Orders]] },
            { values: remotePayload.valueRanges[tabIndex.get('Orders')!].values.map((r) => [r[0]]) },
          ],
        });
      }
      if (method === 'POST' && rawUrl.includes(':append')) {
        const match = url.match(/\/values\/([^!:]+)/);
        const tabName = match?.[1] ?? 'unknown';
        const idx = tabIndex.get(tabName);
        if (idx !== undefined && init?.body) {
          const parsedBody = JSON.parse(String(init.body)) as { values?: unknown[][] };
          if (parsedBody.values) {
            remotePayload.valueRanges[idx].values.push(...parsedBody.values);
          }
        }
        if (tabName === 'Orders') {
          ordersAppendCount += 1;
          if (ordersAppendCount === 1) {
            await firstAppendGate;
          }
        }
        return jsonResponse({ updates: { updatedRows: 1 } });
      }
      if (method === 'POST' && url.includes('/values:batchUpdate')) {
        return jsonResponse({ totalUpdatedCells: 2 });
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    // 1) Start slow background flush
    const flushPromise = useAppStore.getState().flushAndRevalidateWorkspace({ silent: true });

    // 2) While batchGet is still in flight, user creates a brand-new order (`awaitRemotePersist: false`)
    const addPromise = useAppStore.getState().addOrder(
      {
        merchant: 'Lululemon',
        order_number: 'LLL-888',
        order_date: '2026-12-15',
        total_amount: 128,
        card: 'Amex Gold',
        items: [{ name: 'ABC Jogger', quantity: 1, unit_price: 128 }],
      },
      { awaitRemotePersist: false },
    );
    const createdId = await addPromise;
    expect(createdId).toBeTruthy();

    // 3) Release batchGet -> flush merges Lululemon order and pauses inside `executeRemoteWritePlan` (firstAppendGate)
    releaseBatchGet();
    await new Promise((r) => setTimeout(r, 25));

    // 4) DURING `executeRemoteWritePlan` write-back window, user edits an existing order's notes!
    const editPromise = useAppStore.getState().updateOrder(seed.orders[0].order_id, {
      notes: 'Edited during remote write window',
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(
      useAppStore.getState().snapshot?.orders.find((o) => o.order_id === seed.orders[0].order_id)
        ?.notes,
    ).toBe('Edited during remote write window');

    // 5) Release write-back gate -> LCA rebase preserves the write-window edit AND Lululemon was appended strictly ONCE!
    releaseFirstAppend();
    await Promise.all([flushPromise, editPromise]);

    expect(ordersAppendCount).toBe(1);
    expect(
      useAppStore.getState().snapshot?.orders.find((o) => o.order_id === createdId),
    ).toBeTruthy();
    expect(
      useAppStore.getState().snapshot?.orders.find((o) => o.order_id === seed.orders[0].order_id)
        ?.notes,
    ).toBe('Edited during remote write window');
  });

  it('queues attachments via unified uploadAttachments when session is expired, exposes live pendingAttachmentRecords for offline QR viewing, and supports deletion', async () => {
    const seed = createSeedDemoDatabase();
    invalidateCachedToken();

    useAppStore.setState({
      isAuthenticated: true,
      sessionExpired: true,
      userProfile: { email: 'alice@gmail.com', name: 'Alice' },
      activeWorkspace: GOOGLE_WS,
      baseSnapshot: seed,
      snapshot: seed,
      syncMeta: createEmptySyncMeta(),
      unsyncedCount: 0,
      syncState: 'cached_offline',
    });

    const qrFile = new File([new Uint8Array([1, 2, 3, 4])], 'ups_return_qr.webp', {
      type: 'image/webp',
    });
    const res = await useAppStore.getState().uploadAttachments(seed.orders[0].order_id, [
      {
        clientDraftId: 'draft_qr_1',
        file: qrFile,
        targetType: 'order',
        targetId: seed.orders[0].order_id,
        category: 'return_qr',
        notes: 'Counter QR',
      },
    ]);

    expect(res.failed).toEqual([]);
    expect(res.queuedCount).toBe(1);
    expect(res.uploadedDraftIds).toContain('draft_qr_1');
    // Confirmed `snapshot.attachments` stays pure (never polluted with fake drive_file_ids)
    expect(useAppStore.getState().snapshot?.attachments.length).toBe(seed.attachments.length);
    // Live `pendingAttachmentRecords` exposes the queued QR immediately for UI detail drawers & Lightbox!
    const pendingRecs = useAppStore.getState().pendingAttachmentRecords;
    expect(pendingRecs).toHaveLength(1);
    expect(pendingRecs[0].category).toBe('return_qr');
    expect(useAppStore.getState().unsyncedCount).toBe(1);

    // User can delete a queued offline attachment directly from Lightbox before syncing
    const deletedOk = await useAppStore
      .getState()
      .deleteAttachment(pendingRecs[0].attachment_id);
    expect(deletedOk).toBe(true);
    expect(useAppStore.getState().pendingAttachmentRecords).toHaveLength(0);
    expect(useAppStore.getState().unsyncedCount).toBe(0);
  });

  it('recovers cleanly without hanging on skeleton screen when pointer_only exists in localStorage, L2 cache is missing, and deep link opens with expired token', async () => {
    localStorage.setItem(
      'ordervault.google.account_hint.v1',
      JSON.stringify({ email: 'alice@gmail.com', name: 'Alice' }),
    );
    localStorage.setItem(
      ACTIVE_BOOT_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        accountEmail: 'alice@gmail.com',
        workspace: GOOGLE_WS,
        lastSyncedAt: '2026-12-15T01:00:00.000Z',
        hasIdbSnapshot: true,
        hasUnsyncedChanges: false,
        revision: 10,
      }),
    );
    invalidateCachedToken();

    const compositeHash = buildWorkspaceHash({
      sheetId: 'sheet_pwa_1',
      name: 'Personal Tracker',
      folderId: 'fld_pwa_1',
    });
    locationObj.hash = compositeHash;

    // Simulate Frame-0 pointer_only initial state where L2 entry was evicted by browser
    useAppStore.setState({
      isAuthenticated: true,
      activeWorkspace: GOOGLE_WS,
      snapshot: null,
      baseSnapshot: null,
      isHydratingCache: true,
      sessionExpired: true,
    });

    await useAppStore.getState().restoreSessionIfPresent();

    // Must NOT stay trapped on `isHydratingCache: true` skeleton!
    expect(useAppStore.getState().isHydratingCache).toBe(false);
    expect(useAppStore.getState().activeWorkspace).toBeNull();
    expect(useAppStore.getState().pendingLink?.sheetId).toBe('sheet_pwa_1');
  });

  it('isolates old account dirty workspace and preserves its L2 cache if user selects a different Google account during renewal', async () => {
    const seed = createSeedDemoDatabase();
    const dirtyLocal: DatabaseSnapshot = {
      ...seed,
      orders: seed.orders.map((o, idx) => (idx === 0 ? { ...o, notes: 'Alice secret note' } : o)),
    };
    await saveWorkspaceCacheBundle(
      {
        version: 1,
        accountEmail: 'alice@gmail.com',
        workspace: GOOGLE_WS,
        baseSnapshot: seed,
        localSnapshot: dirtyLocal,
        syncMeta: createEmptySyncMeta(),
        lastSyncedAt: '2026-12-15T01:00:00.000Z',
        revision: 5,
      },
      { isClean: false, hasUnsyncedChanges: true, unsyncedCount: 1, staySignedIn: true },
    );

    invalidateCachedToken();
    // Simulate desktop popup renewal where user accidentally picks bob@gmail.com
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
    (globalThis.window as unknown as { matchMedia: () => { matches: boolean }; google: unknown }).matchMedia =
      () => ({ matches: false });
    (globalThis.window as unknown as { google: unknown }).google = {
      accounts: {
        oauth2: {
          initTokenClient: () => {
            const client = {
              callback: (_r: unknown) => {},
              requestAccessToken: () => {
                client.callback({ access_token: 'tok_bob_1', expires_in: 3600 });
              },
            };
            return client;
          },
          revoke: vi.fn(),
        },
      },
    };

    let pushedSheetsCall = false;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/oauth2/v3/userinfo')) {
        return jsonResponse({ email: 'bob@gmail.com', name: 'Bob' });
      }
      if (url.includes('/spreadsheets/') || url.includes('/drive/v3/files/sheet_pwa_1')) {
        pushedSheetsCall = true;
      }
      return jsonResponse({ files: [] });
    }) as unknown as typeof fetch;

    useAppStore.setState({
      isAuthenticated: true,
      sessionExpired: true,
      userProfile: { email: 'alice@gmail.com', name: 'Alice' },
      rememberedAccount: { email: 'alice@gmail.com', name: 'Alice' },
      activeWorkspace: GOOGLE_WS,
      baseSnapshot: seed,
      snapshot: dirtyLocal,
      syncMeta: createEmptySyncMeta(),
      unsyncedCount: 1,
      syncState: 'pending_push',
    });

    await useAppStore.getState().syncActiveWorkspace();

    // Never pushed Alice's data using Bob's token, closed Alice's workspace cleanly, AND preserved Alice's L2 cache!
    expect(pushedSheetsCall).toBe(false);
    expect(useAppStore.getState().userProfile?.email).toBe('bob@gmail.com');
    expect(useAppStore.getState().activeWorkspace).toBeNull();
    const preservedAliceL2 = await loadWorkspaceCacheBundle('alice@gmail.com', 'sheet_pwa_1');
    expect(preservedAliceL2?.localSnapshot.orders[0].notes).toBe('Alice secret note');
  });

  it('prevents circular deadlock on shared upload #1 -> exclusive mutation -> shared upload #2 and never reverts baseSnapshot', async () => {
    const seed = createSeedDemoDatabase();
    const targetOrder = { ...seed.orders[0], attachments_folder_id: 'fld_ord_existing' };
    const cleanSeed: DatabaseSnapshot = {
      ...seed,
      orders: [targetOrder, ...seed.orders.slice(1)],
    };
    const undecidedItem = cleanSeed.items.find((i) => i.decision === 'undecided')!;

    localStorage.setItem(
      'ordervault.google.token.v1',
      JSON.stringify({
        accessToken: 'tok_rw_lock',
        expiresAt: Date.now() + 3_600_000,
        profile: { email: 'alice@gmail.com', name: 'Alice' },
      }),
    );

    let liveRemote = structuredClone(cleanSeed);
    let uploadCallIndex = 0;
    let releaseUpload1!: () => void;
    const upload1Gate = new Promise<void>((r) => {
      releaseUpload1 = r;
    });

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const rawUrl = String(input);
      const url = decodeURIComponent(rawUrl);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.includes('/upload/drive/v3/files') && method === 'POST') {
        uploadCallIndex += 1;
        const idx = uploadCallIndex;
        if (idx === 1) {
          await upload1Gate;
        }
        return jsonResponse({
          id: `drv_rw_${idx}`,
          name: `photo_${idx}.webp`,
          mimeType: 'image/webp',
          size: '4',
          webViewLink: `https://drive.google.com/file/d/drv_rw_${idx}/view`,
        });
      }
      if (method === 'POST' && rawUrl.includes(':append')) {
        const match = url.match(/\/values\/([^!:]+)/);
        const tabName = match?.[1] ?? '';
        if (tabName === 'Attachments' && init?.body) {
          const parsedBody = JSON.parse(String(init.body)) as { values?: string[][] };
          const row = parsedBody.values?.[0];
          if (row) {
            liveRemote = {
              ...liveRemote,
              attachments: [
                ...liveRemote.attachments,
                {
                  attachment_id: row[0],
                  order_id: row[1],
                  target_type: row[2] as 'order',
                  target_id: row[3],
                  category: row[4] as 'order_screenshot',
                  file_name: row[5],
                  mime_type: row[6],
                  file_size: Number(row[7] || 4),
                  drive_file_id: row[8],
                  web_view_link: row[9],
                  uploaded_by: row[10],
                  created_at: row[11],
                  notes: row[12] ?? '',
                },
              ],
            };
          }
        }
        return jsonResponse({ updates: { updatedRows: 1 } });
      }
      if (url.includes('/drive/v3/files/sheet_pwa_1') && method === 'GET') {
        return jsonResponse({
          id: 'sheet_pwa_1',
          name: 'Personal Tracker (DB)',
          mimeType: 'application/vnd.google-apps.spreadsheet',
          trashed: false,
          parents: ['fld_ded_root'],
          ownedByMe: true,
          capabilities: { canEdit: true, canRename: true, canTrash: true, canShare: true },
        });
      }
      if (url.includes('/drive/v3/files/fld_') && method === 'GET') {
        const fldId = url.split('/drive/v3/files/')[1]?.split('?')[0] ?? 'fld_ord_existing';
        return jsonResponse({
          id: fldId,
          name: 'Personal Tracker',
          mimeType: 'application/vnd.google-apps.folder',
          trashed: false,
        });
      }
      if (method === 'GET' && url.includes('!A:A')) {
        return jsonResponse({
          valueRanges: [
            { values: [[...SHEET_HEADERS.Items]] },
            { values: [['item_id'], ...liveRemote.items.map((i) => [i.item_id])] },
          ],
        });
      }
      if (method === 'GET' && url.includes('/values:batchGet')) {
        return jsonResponse(snapshotToBatchGetPayload(liveRemote));
      }
      if (method === 'POST' && url.includes('/values:batchUpdate')) {
        liveRemote = {
          ...liveRemote,
          items: liveRemote.items.map((i) =>
            i.item_id === undecidedItem.item_id ? { ...i, decision: 'keep' } : i,
          ),
        };
        return jsonResponse({ totalUpdatedCells: 2 });
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    useAppStore.setState({
      isAuthenticated: true,
      sessionExpired: false,
      userProfile: { email: 'alice@gmail.com', name: 'Alice' },
      activeWorkspace: GOOGLE_WS,
      baseSnapshot: cleanSeed,
      snapshot: cleanSeed,
      syncMeta: createEmptySyncMeta(),
      unsyncedCount: 0,
      syncState: 'idle',
    });

    const f1 = makeFakeFile('p1.webp', 'image/webp', new Uint8Array([1, 2, 3, 4]));
    const f2 = makeFakeFile('p2.webp', 'image/webp', new Uint8Array([5, 6, 7, 8]));

    // 1) Start shared upload #1 (holds read lock while paused on upload1Gate)
    const up1Promise = useAppStore.getState().uploadAttachments(targetOrder.order_id, [
      {
        file: f1,
        precompressedFile: f1,
        targetType: 'order',
        targetId: targetOrder.order_id,
        category: 'order_screenshot',
      },
    ]);
    await new Promise((r) => setTimeout(r, 15));

    // 2) Queue exclusive mutation (setItemsDecision -> Keep) while upload #1 is active
    const keepPromise = useAppStore
      .getState()
      .setItemsDecision([undecidedItem.item_id], 'keep');
    await Promise.resolve();
    await Promise.resolve();

    // 3) Start shared upload #2 behind the queued exclusive writer (previously deadlocked permanently!)
    const up2Promise = useAppStore.getState().uploadAttachments(targetOrder.order_id, [
      {
        file: f2,
        precompressedFile: f2,
        targetType: 'order',
        targetId: targetOrder.order_id,
        category: 'order_screenshot',
      },
    ]);

    // 4) Release upload #1 -> exclusive Keep mutation flushes -> upload #2 completes cleanly!
    releaseUpload1();
    const [res1, , res2] = await Promise.all([up1Promise, keepPromise, up2Promise]);

    expect(res1.uploaded).toHaveLength(1);
    expect(res2.uploaded).toHaveLength(1);
    const finalState = useAppStore.getState();
    expect(finalState.syncState).toBe('idle');
    // Both uploaded attachments MUST exist in BOTH `snapshot` AND `baseSnapshot` (zero ghost unsyncedCount!)
    expect(finalState.unsyncedCount).toBe(0);
    expect(
      finalState.snapshot?.attachments.some((a) => a.drive_file_id === 'drv_rw_1'),
    ).toBe(true);
    expect(
      finalState.baseSnapshot?.attachments.some((a) => a.drive_file_id === 'drv_rw_1'),
    ).toBe(true);
    expect(
      finalState.baseSnapshot?.attachments.some((a) => a.drive_file_id === 'drv_rw_2'),
    ).toBe(true);
    expect(
      finalState.snapshot?.items.find((i) => i.item_id === undecidedItem.item_id)?.decision,
    ).toBe('keep');
  });

  it('does not re-queue already-uploaded files on mid-batch network drop without clientDraftId, cleans memory pending records on StaySignedIn(false), and keeps ACTIVE_BOOT clean on closeWorkspace', async () => {
    const seed = createSeedDemoDatabase();
    const targetOrder = { ...seed.orders[0], attachments_folder_id: 'fld_ord_existing' };
    const cleanSeed: DatabaseSnapshot = {
      ...seed,
      orders: [targetOrder, ...seed.orders.slice(1)],
    };

    localStorage.setItem(
      'ordervault.google.token.v1',
      JSON.stringify({
        accessToken: 'tok_partial',
        expiresAt: Date.now() + 3_600_000,
        profile: { email: 'alice@gmail.com', name: 'Alice' },
      }),
    );

    let driveUploadCount = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = decodeURIComponent(String(input));
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.includes('/upload/drive/v3/files') && method === 'POST') {
        driveUploadCount += 1;
        if (driveUploadCount === 1) {
          return jsonResponse({
            id: 'drv_ok_1',
            name: 'same_name.webp',
            mimeType: 'image/webp',
            size: '4',
            webViewLink: 'https://drive.google.com/file/d/drv_ok_1/view',
          });
        }
        // Second upload drops offline mid-batch!
        throw new TypeError('Failed to fetch');
      }
      if (method === 'POST' && String(input).includes(':append')) {
        return jsonResponse({ updates: { updatedRows: 1 } });
      }
      return jsonResponse({ files: [] });
    }) as unknown as typeof fetch;

    useAppStore.setState({
      isAuthenticated: true,
      staySignedIn: true,
      sessionExpired: false,
      userProfile: { email: 'alice@gmail.com', name: 'Alice' },
      activeWorkspace: GOOGLE_WS,
      baseSnapshot: cleanSeed,
      snapshot: cleanSeed,
      syncMeta: createEmptySyncMeta(),
      unsyncedCount: 0,
      syncState: 'idle',
    });

    // Two files WITHOUT `clientDraftId` (and even sharing the same filename)
    const fileA = makeFakeFile('same_name.webp', 'image/webp', new Uint8Array([1, 1, 1, 1]));
    const fileB = makeFakeFile('same_name.webp', 'image/webp', new Uint8Array([2, 2, 2, 2]));

    const batchRes = await useAppStore.getState().uploadAttachments(targetOrder.order_id, [
      {
        file: fileA,
        precompressedFile: fileA,
        targetType: 'order',
        targetId: targetOrder.order_id,
        category: 'order_screenshot',
      },
      {
        file: fileB,
        precompressedFile: fileB,
        targetType: 'order',
        targetId: targetOrder.order_id,
        category: 'return_qr',
      },
    ]);

    // File A uploaded once; ONLY File B was queued (no duplicate re-queue of File A!)
    expect(batchRes.uploaded).toHaveLength(1);
    expect(batchRes.queuedCount).toBe(1);
    expect(batchRes.uploadedDraftIds).toEqual([]);
    expect(useAppStore.getState().pendingAttachmentRecords).toHaveLength(1);
    expect(useAppStore.getState().pendingAttachmentRecords[0].category).toBe('return_qr');
    expect(useAppStore.getState().unsyncedCount).toBe(1);

    // `closeWorkspace` must NOT re-write ACTIVE_BOOT_STORAGE_KEY / L1_SNAPSHOT_STORAGE_KEY asynchronously
    useAppStore.getState().closeWorkspace();
    await flushPendingCacheWrites();
    expect(localStorage.getItem(ACTIVE_BOOT_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(L1_SNAPSHOT_STORAGE_KEY)).toBeNull();

    // Re-hydrate pending attachment state and verify `setStaySignedIn(false)` cleans memory `pendingAttachmentRecords` & `unsyncedCount`
    useAppStore.setState({
      activeWorkspace: GOOGLE_WS,
      baseSnapshot: cleanSeed,
      snapshot: cleanSeed,
      pendingAttachmentRecords: [
        {
          attachment_id: 'pending:q_test',
          order_id: targetOrder.order_id,
          target_type: 'order',
          target_id: targetOrder.order_id,
          category: 'return_qr',
          file_name: 'qr.webp',
          mime_type: 'image/webp',
          file_size: 4,
          drive_file_id: 'pending_blob:q_test',
          web_view_link: '',
          uploaded_by: 'alice@gmail.com',
          created_at: '2026-12-15T01:00:00.000Z',
          notes: '',
        },
      ],
      syncMeta: { ...createEmptySyncMeta(), pendingAttachmentCount: 1 },
      unsyncedCount: 1,
      syncState: 'pending_push',
    });

    useAppStore.getState().setStaySignedIn(false);
    await flushPendingCacheWrites();
    expect(useAppStore.getState().pendingAttachmentRecords).toEqual([]);
    expect(useAppStore.getState().syncMeta.pendingAttachmentCount).toBe(0);
    expect(useAppStore.getState().unsyncedCount).toBe(0);
    expect(useAppStore.getState().syncState).toBe('idle');
  });

  it('preserves user note edits and order deletions made during Step 3 queued-attachment upload without resurrection or note re-concatenation, and skips queued files deleted mid-flush', async () => {
    const seed = createSeedDemoDatabase();
    const ord0 = { ...seed.orders[0], attachments_folder_id: 'fld_ord_0', notes: 'BaseNote' };
    const ord1 = { ...seed.orders[1], attachments_folder_id: 'fld_ord_1' };
    const baseSnap: DatabaseSnapshot = {
      ...seed,
      orders: [ord0, ord1, ...seed.orders.slice(2)],
    };
    const localSnap: DatabaseSnapshot = {
      ...baseSnap,
      orders: [{ ...ord0, notes: 'LocalNote' }, ord1, ...baseSnap.orders.slice(2)],
    };
    let liveRemote: DatabaseSnapshot = {
      ...baseSnap,
      orders: [{ ...ord0, notes: 'RemoteNote' }, ord1, ...baseSnap.orders.slice(2)],
    };

    localStorage.setItem(
      'ordervault.google.token.v1',
      JSON.stringify({
        accessToken: 'tok_step3',
        expiresAt: Date.now() + 3_600_000,
        profile: { email: 'alice@gmail.com', name: 'Alice' },
      }),
    );

    useAppStore.setState({
      isAuthenticated: true,
      sessionExpired: false,
      userProfile: { email: 'alice@gmail.com', name: 'Alice' },
      activeWorkspace: GOOGLE_WS,
      baseSnapshot: baseSnap,
      snapshot: localSnap,
      syncMeta: createEmptySyncMeta(),
      unsyncedCount: 1,
      syncState: 'pending_push',
    });

    // Queue 1 attachment on ord0 and 1 attachment on ord1
    const f0 = makeFakeFile('ord0_qr.webp', 'image/webp', new Uint8Array([1, 2, 3]));
    const f1 = makeFakeFile('ord1_qr.webp', 'image/webp', new Uint8Array([4, 5, 6]));
    await useAppStore.getState().queueOfflineAttachments(ord0.order_id, [
      {
        clientDraftId: 'q_ord0',
        file: f0,
        precompressedFile: f0,
        targetType: 'order',
        targetId: ord0.order_id,
        category: 'return_qr',
      },
    ]);
    await useAppStore.getState().queueOfflineAttachments(ord1.order_id, [
      {
        clientDraftId: 'q_ord1',
        file: f1,
        precompressedFile: f1,
        targetType: 'order',
        targetId: ord1.order_id,
        category: 'return_qr',
      },
    ]);

    let releaseOrd0Upload!: () => void;
    const ord0UploadGate = new Promise<void>((r) => {
      releaseOrd0Upload = r;
    });
    const uploadedFileNames: string[] = [];

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const rawUrl = String(input);
      const url = decodeURIComponent(rawUrl);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.includes('/upload/drive/v3/files') && method === 'POST') {
        const bodyStr = typeof init?.body === 'string' ? init.body : '';
        const isFirst = uploadedFileNames.length === 0;
        uploadedFileNames.push(bodyStr || `upload_${uploadedFileNames.length + 1}`);
        if (isFirst) {
          await ord0UploadGate;
        }
        return jsonResponse({
          id: `drv_step3_${uploadedFileNames.length}`,
          name: `att_${uploadedFileNames.length}.webp`,
          mimeType: 'image/webp',
          size: '3',
          webViewLink: 'https://drive.google.com/file/d/drv_step3/view',
        });
      }
      if (url.includes('/drive/v3/files/sheet_pwa_1') && method === 'GET') {
        return jsonResponse({
          id: 'sheet_pwa_1',
          name: 'Personal Tracker (DB)',
          mimeType: 'application/vnd.google-apps.spreadsheet',
          trashed: false,
          parents: ['fld_ded_root'],
          ownedByMe: true,
          capabilities: { canEdit: true, canRename: true, canTrash: true, canShare: true },
        });
      }
      if (url.includes('/drive/v3/files/fld_') && method === 'GET') {
        const fldId = url.split('/drive/v3/files/')[1]?.split('?')[0] ?? 'fld_ord_0';
        return jsonResponse({
          id: fldId,
          name: 'Personal Tracker',
          mimeType: 'application/vnd.google-apps.folder',
          trashed: false,
        });
      }
      if (method === 'GET' && url.includes('!A:A')) {
        return jsonResponse({
          valueRanges: [
            { values: [[...SHEET_HEADERS.Orders]] },
            { values: [['order_id'], ...liveRemote.orders.map((o) => [o.order_id])] },
          ],
        });
      }
      if (method === 'GET' && url.includes('/values:batchGet')) {
        return jsonResponse(snapshotToBatchGetPayload(liveRemote));
      }
      if (method === 'POST' && url.includes('/values:batchUpdate')) {
        liveRemote = {
          ...liveRemote,
          orders: liveRemote.orders.map((o) =>
            o.order_id === ord0.order_id ? { ...o, notes: 'CleanFinalNote' } : o,
          ),
        };
        return jsonResponse({ totalUpdatedCells: 2 });
      }
      if (method === 'POST' && rawUrl.includes(':append')) {
        return jsonResponse({ updates: { updatedRows: 1 } });
      }
      if (method === 'POST' && url.includes(':batchUpdate')) {
        return jsonResponse({ replies: [] });
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    const flushPromise = useAppStore.getState().flushAndRevalidateWorkspace({ silent: true });
    // Wait until Step 2 has published merged note (`RemoteNote\n---\nLocalNote`) and Step 3 is paused uploading ord0's QR
    await new Promise((r) => setTimeout(r, 30));

    expect(
      useAppStore.getState().snapshot?.orders.find((o) => o.order_id === ord0.order_id)?.notes,
    ).toContain('RemoteNote');

    // During Step 3:
    // 1) User simplifies the merged conflict note to `'CleanFinalNote'`
    const editNotePromise = useAppStore.getState().updateOrder(ord0.order_id, {
      notes: 'CleanFinalNote',
    });
    await Promise.resolve();
    await Promise.resolve();
    // 2) User deletes ord1's queued pending attachment BEFORE Step 3 reaches ord1
    await useAppStore.getState().deletePendingAttachment('pending:q_ord1');

    releaseOrd0Upload();
    await Promise.all([flushPromise, editNotePromise]);
    // Allow silent follow-up flush to settle
    await new Promise((r) => setTimeout(r, 30));

    // Only ord0's attachment was uploaded (deleted q_ord1 was skipped!), AND `'CleanFinalNote'` was NOT re-concatenated!
    expect(uploadedFileNames).toHaveLength(1);
    expect(
      useAppStore.getState().snapshot?.orders.find((o) => o.order_id === ord0.order_id)?.notes,
    ).toBe('CleanFinalNote');
  });

  it('automatically chains a follow-up silent flush when attachments are queued during an in-flight optimistic addOrder or mid-flush', async () => {
    const seed = createSeedDemoDatabase();
    localStorage.setItem(
      'ordervault.google.token.v1',
      JSON.stringify({
        accessToken: 'tok_chain_1',
        expiresAt: Date.now() + 3_600_000,
        profile: { email: 'alice@gmail.com', name: 'Alice' },
      }),
    );

    const remotePayload = snapshotToBatchGetPayload(seed);
    const tabIndex = new Map<string, number>(ALL_SHEET_TABS.map((t, idx) => [t, idx]));
    let releaseOrderAppend!: () => void;
    const orderAppendGate = new Promise<void>((r) => {
      releaseOrderAppend = r;
    });
    let multipartUploads = 0;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const rawUrl = String(input);
      const url = decodeURIComponent(rawUrl);
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.includes('/drive/v3/files/sheet_pwa_1') && method === 'GET') {
        return jsonResponse({
          id: 'sheet_pwa_1',
          name: 'Personal Tracker (DB)',
          mimeType: 'application/vnd.google-apps.spreadsheet',
          trashed: false,
          parents: ['fld_ded_root'],
          ownedByMe: true,
          capabilities: { canEdit: true, canRename: true, canTrash: true, canShare: true },
        });
      }
      if (url.includes('/drive/v3/files/fld_') && method === 'GET') {
        return jsonResponse({
          id: 'fld_ded_root',
          name: 'Personal Tracker',
          mimeType: 'application/vnd.google-apps.folder',
          trashed: false,
        });
      }
      if (method === 'GET' && url.includes('!1:1')) {
        const match = url.match(/\/values\/([^!]+)/);
        const tab = (match?.[1] ?? 'Orders') as keyof typeof SHEET_HEADERS;
        return jsonResponse({ values: [[...(SHEET_HEADERS[tab] ?? SHEET_HEADERS.Orders)]] });
      }
      if (method === 'GET' && url.includes('!A:A')) {
        return jsonResponse({
          valueRanges: [
            { values: [[...SHEET_HEADERS.Orders]] },
            { values: remotePayload.valueRanges[tabIndex.get('Orders')!].values.map((r) => [r[0]]) },
          ],
        });
      }
      if (method === 'GET' && url.includes('/values:batchGet')) {
        return jsonResponse(remotePayload);
      }
      if (method === 'GET' && url.includes('/drive/v3/files?')) {
        return jsonResponse({ files: [] });
      }
      if (method === 'POST' && url.includes('/upload/drive/v3/files')) {
        multipartUploads += 1;
        return jsonResponse({
          id: `drv_chained_${multipartUploads}`,
          name: `01_order-screenshot.webp`,
          mimeType: 'image/webp',
          size: '4',
          webViewLink: 'https://drive.google.com/file/d/drv_chained/view',
        });
      }
      if (method === 'POST' && url.includes('/drive/v3/files?')) {
        return jsonResponse({ id: 'fld_chained_order', name: '2026-12-20_nike_NK-999' });
      }
      if (method === 'POST' && rawUrl.includes(':append')) {
        const match = url.match(/\/values\/([^!:]+)/);
        const tabName = match?.[1] ?? 'unknown';
        if (tabName === 'Orders') {
          await orderAppendGate;
        }
        const idx = tabIndex.get(tabName);
        if (idx !== undefined && init?.body) {
          const parsedBody = JSON.parse(String(init.body)) as { values?: unknown[][] };
          if (parsedBody.values) {
            remotePayload.valueRanges[idx].values.push(...parsedBody.values);
          }
        }
        return jsonResponse({ updates: { updatedRows: 1 } });
      }
      if (method === 'POST' && url.includes('/values:batchUpdate')) {
        return jsonResponse({ totalUpdatedCells: 2 });
      }
      return jsonResponse({});
    }) as unknown as typeof fetch;

    useAppStore.setState({
      isAuthenticated: true,
      sessionExpired: false,
      userProfile: { email: 'alice@gmail.com', name: 'Alice' },
      activeWorkspace: GOOGLE_WS,
      baseSnapshot: seed,
      snapshot: seed,
      syncMeta: createEmptySyncMeta(),
      unsyncedCount: 0,
      syncState: 'idle',
    });

    // 1) Optimistic addOrder fires (remote Sheets append is paused on orderAppendGate)
    const createdOrderId = await useAppStore.getState().addOrder(
      {
        merchant: 'Nike',
        order_number: 'NK-999',
        order_date: '2026-12-20',
        total_amount: 160,
        card: 'Chase Sapphire',
        items: [{ name: 'Pegasus 41', quantity: 1, unit_price: 160 }],
      },
      { awaitRemotePersist: false },
    );
    expect(createdOrderId).toBeTruthy();

    // 2) While addOrder remote write is still in-flight (not yet in baseSnapshot), queue an attachment for it
    const screenshot = makeFakeFile('nike.webp', 'image/webp', new Uint8Array([9, 8, 7, 6]));
    const queued = await useAppStore.getState().queueOfflineAttachments(createdOrderId!, [
      {
        clientDraftId: 'draft_nike_1',
        file: screenshot,
        precompressedFile: screenshot,
        targetType: 'order',
        targetId: createdOrderId!,
        category: 'order_screenshot',
      },
    ]);
    expect(queued).toBe(true);
    expect(useAppStore.getState().pendingAttachmentRecords).toHaveLength(1);

    // 3) Release orderAppendGate -> direct write finishes and MUST automatically trigger follow-up silent flush!
    releaseOrderAppend();
    for (let attempt = 0; attempt < 20; attempt++) {
      if (useAppStore.getState().unsyncedCount === 0 && useAppStore.getState().syncState === 'idle') {
        break;
      }
      await new Promise((r) => setTimeout(r, 15));
    }

    expect(multipartUploads).toBe(1);
    expect(useAppStore.getState().pendingAttachmentRecords).toHaveLength(0);
    expect(useAppStore.getState().unsyncedCount).toBe(0);
    expect(useAppStore.getState().syncState).toBe('idle');
  });

  it('persists 3-way merged cross-tab cache updates, clears in-memory pending attachments on cross-tab cache clear, and cancels mid-flight actions on signOut', async () => {
    const seed = createSeedDemoDatabase();
    const localDirty: DatabaseSnapshot = {
      ...seed,
      orders: seed.orders.map((o, idx) => (idx === 0 ? { ...o, notes: 'Tab A local edit' } : o)),
    };
    const tabBRemote: DatabaseSnapshot = {
      ...seed,
      orders: [
        {
          ...seed.orders[0],
          order_id: 'ord_from_tab_b',
          merchant: 'Apple',
          order_number: 'APL-100',
          notes: 'Synced in Tab B',
        },
        ...seed.orders,
      ],
    };

    useAppStore.setState({
      isAuthenticated: true,
      staySignedIn: true,
      userProfile: { email: 'alice@gmail.com', name: 'Alice' },
      activeWorkspace: GOOGLE_WS,
      baseSnapshot: seed,
      snapshot: localDirty,
      pendingAttachmentRecords: [
        {
          attachment_id: 'pending:q_cross_1',
          order_id: seed.orders[0].order_id,
          target_type: 'order',
          target_id: seed.orders[0].order_id,
          category: 'return_qr',
          file_name: 'qr.webp',
          mime_type: 'image/webp',
          file_size: 4,
          drive_file_id: 'pending_blob:q_cross_1',
          web_view_link: '',
          uploaded_by: 'alice@gmail.com',
          created_at: '2026-12-20T00:00:00.000Z',
          notes: '',
        },
      ],
      syncMeta: { ...createEmptySyncMeta(), pendingAttachmentCount: 1 },
      unsyncedCount: 2,
      syncState: 'pending_push',
    });

    // Tab B writes revision 50 containing ord_from_tab_b
    await saveWorkspaceCacheBundle(
      {
        version: 1,
        accountEmail: 'alice@gmail.com',
        workspace: GOOGLE_WS,
        baseSnapshot: tabBRemote,
        localSnapshot: tabBRemote,
        syncMeta: createEmptySyncMeta(),
        lastSyncedAt: '2026-12-20T02:00:00.000Z',
        revision: 50,
      },
      { isClean: true, hasUnsyncedChanges: false, staySignedIn: true },
    );

    await useAppStore.getState().applyCrossTabCacheUpdate('alice@gmail.com', GOOGLE_WS.id, 50);
    await flushPendingCacheWrites();

    // Both Tab A's local edit AND Tab B's remote order are present in memory AND persisted back to L2 cache!
    const persistedAfterMerge = await loadWorkspaceCacheBundle('alice@gmail.com', GOOGLE_WS.id);
    expect(
      persistedAfterMerge?.localSnapshot.orders.some((o) => o.order_id === 'ord_from_tab_b'),
    ).toBe(true);
    expect(
      persistedAfterMerge?.localSnapshot.orders.find((o) => o.order_id === seed.orders[0].order_id)
        ?.notes,
    ).toBe('Tab A local edit');

    // Cross-tab cache cleared event revokes pendingAttachmentRecords in memory
    useAppStore.setState({
      pendingAttachmentRecords: [
        {
          attachment_id: 'pending:q_cross_2',
          order_id: seed.orders[0].order_id,
          target_type: 'order',
          target_id: seed.orders[0].order_id,
          category: 'return_qr',
          file_name: 'qr2.webp',
          mime_type: 'image/webp',
          file_size: 4,
          drive_file_id: 'pending_blob:q_cross_2',
          web_view_link: '',
          uploaded_by: 'alice@gmail.com',
          created_at: '2026-12-20T00:00:00.000Z',
          notes: '',
        },
      ],
      syncMeta: { ...createEmptySyncMeta(), pendingAttachmentCount: 1 },
    });
    useAppStore.getState().applyCrossTabCacheCleared();
    expect(useAppStore.getState().pendingAttachmentRecords).toEqual([]);
    expect(useAppStore.getState().syncMeta.pendingAttachmentCount).toBe(0);

    // Mid-flight workspace lifecycle action cancelled when signOut bumps syncEpoch
    localStorage.setItem(
      'ordervault.google.token.v1',
      JSON.stringify({
        accessToken: 'tok_rename',
        expiresAt: Date.now() + 3_600_000,
        profile: { email: 'alice@gmail.com', name: 'Alice' },
      }),
    );
    let releaseRenameFetch!: () => void;
    const renameFetchGate = new Promise<void>((r) => {
      releaseRenameFetch = r;
    });
    globalThis.fetch = vi.fn(async () => {
      await renameFetchGate;
      return jsonResponse({ id: 'fld_ded_root', name: 'Renamed After SignOut' });
    }) as unknown as typeof fetch;

    const renamePromise = useAppStore.getState().renameWorkspace(GOOGLE_WS, 'Renamed After SignOut');
    await Promise.resolve();
    useAppStore.getState().signOut();
    releaseRenameFetch();
    const renameResult = await renamePromise;

    expect(renameResult).toBe(false);
    expect(useAppStore.getState().isAuthenticated).toBe(false);
    expect(useAppStore.getState().activeWorkspace).toBeNull();
    expect(useAppStore.getState().busyMessage).toBeNull();
  });
});
