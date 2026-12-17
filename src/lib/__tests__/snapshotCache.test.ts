import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSnapshot, WorkspaceDescriptor } from '../../types/domain';
import { createSeedDemoDatabase } from '../demoData';
import { isPendingAccountSwitchRedirect, resetAuthStateForTests } from '../google/auth';
import { syncDynamicWebAppManifest } from '../pwaManifest';
import {
  ACTIVE_BOOT_STORAGE_KEY,
  clearActiveBootCache,
  cloneSyncMeta,
  createEmptySyncMeta,
  enqueuePendingAttachments,
  getCachedProductThumbnail,
  getTotalCachedUnsyncedCountForAccount,
  L1_SNAPSHOT_STORAGE_KEY,
  listPendingAttachments,
  loadWorkspaceCacheBundle,
  purgeAllPersistedCaches,
  purgeWorkspaceCache,
  putCachedProductThumbnail,
  readCachedWorkspacesIndex,
  readFrame0HydrationCandidate,
  reconcilePendingAttachmentsForSnapshot,
  resetSnapshotCacheForTests,
  saveWorkspaceCacheBundle,
  subtractConsumedDriveOps,
  type PendingDriveOp,
} from '../snapshotCache';

function createMemoryStorage(options?: { throwOnKey?: string }): Storage {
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
      if (options?.throwOnKey === key) {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      }
      store.set(key, String(value));
    },
  };
}

const TEST_WS: WorkspaceDescriptor = {
  id: 'sheet_cache_1',
  name: 'My Orders',
  mode: 'google',
  rootFolderId: 'fld_root_1',
  rootFolderName: 'My Orders',
  isDedicatedRootFolder: true,
  canEdit: true,
  isOwner: true,
  lastOpenedAt: '2026-12-15T00:00:00.000Z',
};

describe('snapshotCache dual-tier L1/L2 persistence, quota safety, and pending attachments', () => {
  const origLocalStorage = globalThis.localStorage;
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
      writable: true,
    });
    resetSnapshotCacheForTests();
    resetAuthStateForTests();
  });

  afterEach(() => {
    resetSnapshotCacheForTests();
    resetAuthStateForTests();
    Object.defineProperty(globalThis, 'localStorage', {
      value: origLocalStorage,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: origWindow,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'document', {
      value: origDocument,
      configurable: true,
      writable: true,
    });
  });

  it('hydrates L1 synchronously at Frame 0, deduplicates clean JSON to single snapshot copy, and isolates accounts', async () => {
    const snap = createSeedDemoDatabase();

    const saveRes = await saveWorkspaceCacheBundle(
      {
        version: 1,
        accountEmail: 'Alice@Gmail.com',
        workspace: TEST_WS,
        baseSnapshot: snap,
        localSnapshot: snap,
        syncMeta: createEmptySyncMeta(),
        lastSyncedAt: '2026-12-15T01:00:00.000Z',
        activeTab: 'orders',
        revision: 10,
      },
      {
        isClean: true,
        hasUnsyncedChanges: false,
        staySignedIn: true,
      },
    );

    expect(saveRes.wroteL1).toBe(true);
    expect(saveRes.wroteL2).toBe(true);

    // Verify clean L1 payload omits duplicate `baseSnapshot` key to halve localStorage footprint
    const rawL1 = JSON.parse(localStorage.getItem(L1_SNAPSHOT_STORAGE_KEY)!);
    expect(rawL1.clean).toBe(true);
    expect(rawL1.baseSnapshot).toBeUndefined();

    // Frame 0 synchronous hydration succeeds for matching account (case-insensitive)
    const hydrated = readFrame0HydrationCandidate({
      expectedAccountEmail: 'alice@gmail.com',
      staySignedIn: true,
    });
    expect(hydrated?.kind).toBe('full');
    if (hydrated?.kind === 'full') {
      expect(hydrated.bundle.workspace.id).toBe('sheet_cache_1');
      expect(hydrated.bundle.activeTab).toBe('orders');
      expect(hydrated.bundle.localSnapshot.orders.length).toBe(snap.orders.length);
      // Cloned baseSnapshot does not share reference with localSnapshot
      expect(hydrated.bundle.baseSnapshot).not.toBe(hydrated.bundle.localSnapshot);
    }

    // Wrong account, staySignedIn=false, or skipForAccountSwitch=true must never bleed orders
    expect(
      readFrame0HydrationCandidate({
        expectedAccountEmail: 'bob@gmail.com',
        staySignedIn: true,
      }),
    ).toBeNull();
    expect(
      readFrame0HydrationCandidate({
        expectedAccountEmail: 'alice@gmail.com',
        staySignedIn: false,
      }),
    ).toBeNull();
    expect(
      readFrame0HydrationCandidate({
        expectedAccountEmail: 'alice@gmail.com',
        staySignedIn: true,
        skipForAccountSwitch: true,
      }),
    ).toBeNull();
  });

  it('spills gracefully to L2 pointer_only when L1 exceeds cap or throws QuotaExceededError', async () => {
    const baseSnap = createSeedDemoDatabase();
    const dirtyLocal: DatabaseSnapshot = {
      ...baseSnap,
      orders: baseSnap.orders.map((o, idx) =>
        idx === 0 ? { ...o, notes: 'Edited offline on plane' } : o,
      ),
    };

    // 1. Tight maxL1Chars forces L1 eviction while preserving active_boot pointer + full L2 bundle
    const tightRes = await saveWorkspaceCacheBundle(
      {
        version: 1,
        accountEmail: 'alice@gmail.com',
        workspace: TEST_WS,
        baseSnapshot: baseSnap,
        localSnapshot: dirtyLocal,
        syncMeta: createEmptySyncMeta(),
        lastSyncedAt: '2026-12-15T01:05:00.000Z',
        revision: 20,
      },
      {
        isClean: false,
        hasUnsyncedChanges: true,
        staySignedIn: true,
        maxL1Chars: 200, // Force L1 size overflow
      },
    );

    expect(tightRes.wroteL1).toBe(false);
    expect(tightRes.wroteL2).toBe(true);
    expect(localStorage.getItem(L1_SNAPSHOT_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem(ACTIVE_BOOT_STORAGE_KEY)).toBeTruthy();

    const candidate = readFrame0HydrationCandidate({
      expectedAccountEmail: 'alice@gmail.com',
      staySignedIn: true,
    });
    expect(candidate?.kind).toBe('pointer_only');
    if (candidate?.kind === 'pointer_only') {
      expect(candidate.pointer.hasUnsyncedChanges).toBe(true);
    }

    const fromL2 = await loadWorkspaceCacheBundle('alice@gmail.com', TEST_WS.id);
    expect(fromL2?.localSnapshot.orders[0].notes).toBe('Edited offline on plane');
    expect(fromL2?.baseSnapshot.orders[0].notes).toBe(baseSnap.orders[0].notes);

    // 2. Simulated QuotaExceededError on L1_SNAPSHOT_STORAGE_KEY still writes pointer & L2 cleanly
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage({ throwOnKey: L1_SNAPSHOT_STORAGE_KEY }),
      configurable: true,
      writable: true,
    });
    const quotaRes = await saveWorkspaceCacheBundle(
      {
        version: 1,
        accountEmail: 'alice@gmail.com',
        workspace: TEST_WS,
        baseSnapshot: baseSnap,
        localSnapshot: dirtyLocal,
        syncMeta: createEmptySyncMeta(),
        lastSyncedAt: '2026-12-15T01:10:00.000Z',
        revision: 21,
      },
      {
        isClean: false,
        hasUnsyncedChanges: true,
        staySignedIn: true,
      },
    );
    expect(quotaRes.wroteL1).toBe(false);
    expect(quotaRes.wroteL2).toBe(true);
    expect(localStorage.getItem(ACTIVE_BOOT_STORAGE_KEY)).toBeTruthy();
  });

  it('distinguishes clearActiveBootCache (Switch DB) from purgeWorkspaceCache and purgeAllPersistedCaches', async () => {
    const snap = createSeedDemoDatabase();
    await saveWorkspaceCacheBundle(
      {
        version: 1,
        accountEmail: 'alice@gmail.com',
        workspace: TEST_WS,
        baseSnapshot: snap,
        localSnapshot: snap,
        syncMeta: createEmptySyncMeta(),
        lastSyncedAt: '2026-12-15T01:00:00.000Z',
        revision: 1,
      },
      { isClean: true, hasUnsyncedChanges: false, staySignedIn: true },
    );
    await putCachedProductThumbnail(
      'alice@gmail.com',
      'drv_thumb_1',
      new Uint8Array([9, 8, 7]).buffer,
      'image/webp',
    );

    // Switch DB clears Frame-0 pointer so user sees ConnectScreen, but L2 bundle survives for instant re-open
    clearActiveBootCache();
    expect(
      readFrame0HydrationCandidate({ expectedAccountEmail: 'alice@gmail.com', staySignedIn: true }),
    ).toBeNull();
    expect(await loadWorkspaceCacheBundle('alice@gmail.com', TEST_WS.id)).not.toBeNull();
    expect(await getCachedProductThumbnail('alice@gmail.com', 'drv_thumb_1')).not.toBeNull();

    // Trashing a single workspace purges its L2 entry without wiping thumbnails
    await purgeWorkspaceCache('alice@gmail.com', TEST_WS.id);
    expect(await loadWorkspaceCacheBundle('alice@gmail.com', TEST_WS.id)).toBeNull();
    expect(await getCachedProductThumbnail('alice@gmail.com', 'drv_thumb_1')).not.toBeNull();

    // Sign-out / turning Stay Signed In off wipes EVERYTHING including thumbnails & queued attachments
    await purgeAllPersistedCaches();
    expect(await getCachedProductThumbnail('alice@gmail.com', 'drv_thumb_1')).toBeNull();
  });

  it('queues ArrayBuffer attachments, prunes deleted orders, and reparents orphaned child targets to order', async () => {
    const snap = createSeedDemoDatabase();
    const ordKeep = snap.orders[0];
    const ordDeleted = snap.orders[1];
    const shpDropped = snap.shipments.find((s) => s.order_id === ordKeep.order_id)!;

    await enqueuePendingAttachments([
      {
        queueId: 'q_1',
        accountEmail: 'alice@gmail.com',
        workspaceId: TEST_WS.id,
        orderId: ordKeep.order_id,
        targetType: 'shipment',
        targetId: shpDropped.shipment_id,
        category: 'delivery_proof',
        fileName: 'proof1.webp',
        mimeType: 'image/webp',
        fileSize: 4,
        buffer: new Uint8Array([1, 2, 3, 4]).buffer,
        createdAt: '2026-12-15T01:00:00.000Z',
      },
      {
        queueId: 'q_2',
        accountEmail: 'alice@gmail.com',
        workspaceId: TEST_WS.id,
        orderId: ordDeleted.order_id,
        targetType: 'order',
        targetId: ordDeleted.order_id,
        category: 'order_screenshot',
        fileName: 'proof2.webp',
        mimeType: 'image/webp',
        fileSize: 4,
        buffer: new Uint8Array([5, 6, 7, 8]).buffer,
        createdAt: '2026-12-15T01:01:00.000Z',
      },
    ]);

    // Simulate ordDeleted removed and shpDropped removed during merge while ordKeep survives
    const postMergeSnap: DatabaseSnapshot = {
      ...snap,
      orders: snap.orders.filter((o) => o.order_id !== ordDeleted.order_id),
      shipments: snap.shipments.filter((s) => s.shipment_id !== shpDropped.shipment_id),
    };

    const surviving = await reconcilePendingAttachmentsForSnapshot(
      'alice@gmail.com',
      TEST_WS.id,
      postMergeSnap,
    );
    expect(surviving).toBe(1);

    const remaining = await listPendingAttachments('alice@gmail.com', TEST_WS.id);
    expect(remaining).toHaveLength(1);
    expect(remaining[0].queueId).toBe('q_1');
    expect(remaining[0].targetType).toBe('order');
    expect(remaining[0].targetId).toBe(ordKeep.order_id);
  });

  it('detects account-switch OAuth redirect before Frame 0 and preserves deep-link start_url in PWA manifests', () => {
    // 1. Static manifest omits start_url so iOS Safari Add-to-Home-Screen keeps current #/open/<token> URL
    const manifestPath = resolve(__dirname, '../../../public/manifest.json');
    const staticManifest = JSON.parse(readFileSync(manifestPath, 'utf-8'));
    expect(staticManifest.start_url).toBeUndefined();
    expect(staticManifest.display).toBe('standalone');

    // 2. Dynamic manifest writes same-origin `./manifest.json?open=...` & updates apple-mobile-web-app-title
    let currentHref = './manifest.json';
    let currentAppleTitle = 'Track My Order';
    const mockLinkEl = {
      getAttribute: (attr: string) => (attr === 'href' ? currentHref : null),
      setAttribute: (attr: string, val: string) => {
        if (attr === 'href') currentHref = val;
      },
    };
    const mockAppleMetaEl = {
      getAttribute: (attr: string) => (attr === 'content' ? currentAppleTitle : null),
      setAttribute: (attr: string, val: string) => {
        if (attr === 'content') currentAppleTitle = val;
      },
    };
    Object.defineProperty(globalThis, 'window', {
      value: {
        location: {
          origin: 'https://ddddzh.github.io',
          pathname: '/track-my-order/',
          hash: '#access_token=tok_new&state=st_1',
        },
      },
      configurable: true,
    });
    const fakeDoc = {
      title: 'Track My Order',
      querySelector: (sel: string) => {
        if (sel === 'link[rel="manifest"]') return mockLinkEl;
        if (sel === 'meta[name="apple-mobile-web-app-title"]') return mockAppleMetaEl;
        return null;
      },
    };
    Object.defineProperty(globalThis, 'document', {
      value: fakeDoc,
      configurable: true,
    });

    syncDynamicWebAppManifest({ sheetId: 'sheet_xyz', name: 'Family Orders' }, 'Family Orders');
    expect(currentHref.startsWith('./manifest.json?open=')).toBe(true);
    expect(currentHref).toContain('name=Family+Orders');
    expect(currentAppleTitle).toBe('Family Orders');
    expect(fakeDoc.title).toBe('Family Orders — Track My Order');

    syncDynamicWebAppManifest(null);
    expect(currentHref).toBe('./manifest.json');
    expect(currentAppleTitle).toBe('Track My Order');

    // 3. Switch-account OAuth redirect detection prevents flashing old account's orders on Frame 0
    localStorage.setItem(
      'ordervault.google.oauth_state.v1',
      JSON.stringify({ state: 'st_1', silent: false, switchAccount: true, createdAt: Date.now() }),
    );
    expect(isPendingAccountSwitchRedirect()).toBe(true);

    localStorage.setItem(
      'ordervault.google.oauth_state.v1',
      JSON.stringify({ state: 'st_1', silent: false, switchAccount: false, createdAt: Date.now() }),
    );
    expect(isPendingAccountSwitchRedirect()).toBe(false);
  });

  it('protects dirty workspaces from L2 LRU eviction, tracks cross-workspace unsynced counts, and hydrates non-L1 deep links at Frame 0', async () => {
    const base = createSeedDemoDatabase();
    const dirtyWs: WorkspaceDescriptor = { ...TEST_WS, id: 'sheet_dirty_0', name: 'Dirty DB 0' };

    // Save 1 dirty workspace first (oldest timestamp)
    await saveWorkspaceCacheBundle(
      {
        version: 1,
        accountEmail: 'alice@gmail.com',
        workspace: dirtyWs,
        baseSnapshot: base,
        localSnapshot: {
          ...base,
          orders: base.orders.map((o, idx) => (idx === 0 ? { ...o, notes: 'Unsynced' } : o)),
        },
        syncMeta: createEmptySyncMeta(),
        lastSyncedAt: '2026-12-15T01:00:00.000Z',
        revision: 1,
      },
      { isClean: false, hasUnsyncedChanges: true, unsyncedCount: 3, staySignedIn: true },
    );

    // Save 9 clean workspaces afterwards -> clean ones are evicted while dirtyWs is protected!
    for (let i = 1; i <= 9; i += 1) {
      const cleanWs: WorkspaceDescriptor = {
        ...TEST_WS,
        id: `sheet_clean_${i}`,
        name: `Clean DB ${i}`,
      };
      await saveWorkspaceCacheBundle(
        {
          version: 1,
          accountEmail: 'alice@gmail.com',
          workspace: cleanWs,
          baseSnapshot: base,
          localSnapshot: base,
          syncMeta: createEmptySyncMeta(),
          lastSyncedAt: '2026-12-15T02:00:00.000Z',
          revision: i + 1,
        },
        { isClean: true, hasUnsyncedChanges: false, unsyncedCount: 0, staySignedIn: true },
      );
    }

    // Dirty DB 0 MUST survive eviction even though 9 newer clean DBs were opened!
    const loadedDirty = await loadWorkspaceCacheBundle('alice@gmail.com', 'sheet_dirty_0');
    expect(loadedDirty?.localSnapshot.orders[0].notes).toBe('Unsynced');
    // Oldest clean DB 1 was evicted instead
    expect(await loadWorkspaceCacheBundle('alice@gmail.com', 'sheet_clean_1')).toBeNull();

    // Cross-workspace unsynced total reports 3 even when active workspace is Clean DB 9!
    expect(
      getTotalCachedUnsyncedCountForAccount('alice@gmail.com', {
        workspaceId: 'sheet_clean_9',
        unsyncedCount: 0,
      }),
    ).toBe(3);

    // Frame-0 hydration candidate hits `pointer_only` for L2-cached DB (`sheet_dirty_0`) even when L1 holds `sheet_clean_9`!
    const frame0NonL1 = readFrame0HydrationCandidate({
      expectedAccountEmail: 'alice@gmail.com',
      targetSheetId: 'sheet_dirty_0',
      staySignedIn: true,
    });
    expect(frame0NonL1?.kind).toBe('pointer_only');
    if (frame0NonL1?.kind === 'pointer_only') {
      expect(frame0NonL1.pointer.workspace.id).toBe('sheet_dirty_0');
      expect(frame0NonL1.pointer.unsyncedCount).toBe(3);
    }
  });

  it('subtracts PendingDriveOps by value semantics across cloneSyncMeta and preserves dirty workspaces above >12 clean workspaces in index', async () => {
    const opA: PendingDriveOp = {
      kind: 'trash_order_folder',
      orderId: 'ord_1',
      folderId: 'fld_1',
    };
    const opB: PendingDriveOp = {
      kind: 'rename_attachment_file',
      attachmentId: 'att_2',
      fileId: 'drv_2',
    };
    const clonedConsumed = cloneSyncMeta({
      splitLineage: {},
      pendingDriveOps: [opA],
      pendingAttachmentCount: 0,
    });
    // `cloneSyncMeta` creates new object references; value-semantic subtraction MUST still remove `opA` while keeping `opB`!
    const remainingOps = subtractConsumedDriveOps([opA, opB], clonedConsumed.pendingDriveOps);
    expect(remainingOps).toEqual([opB]);

    // Dirty workspace saved first, followed by 15 clean workspaces (> MAX_IDB_WORKSPACES + 4 = 12)
    const base = createSeedDemoDatabase();
    const dirtyWs: WorkspaceDescriptor = { ...TEST_WS, id: 'sheet_dirty_keep', name: 'Dirty Keep' };
    await saveWorkspaceCacheBundle(
      {
        version: 1,
        accountEmail: 'alice@gmail.com',
        workspace: dirtyWs,
        baseSnapshot: base,
        localSnapshot: {
          ...base,
          orders: base.orders.map((o, idx) => (idx === 0 ? { ...o, notes: 'Dirty' } : o)),
        },
        syncMeta: createEmptySyncMeta(),
        lastSyncedAt: '2026-12-15T01:00:00.000Z',
        revision: 1,
      },
      { isClean: false, hasUnsyncedChanges: true, unsyncedCount: 2, staySignedIn: true },
    );

    for (let i = 1; i <= 15; i += 1) {
      await saveWorkspaceCacheBundle(
        {
          version: 1,
          accountEmail: 'alice@gmail.com',
          workspace: { ...TEST_WS, id: `sheet_clean_idx_${i}`, name: `Clean ${i}` },
          baseSnapshot: base,
          localSnapshot: base,
          syncMeta: createEmptySyncMeta(),
          lastSyncedAt: '2026-12-15T02:00:00.000Z',
          revision: i + 10,
        },
        { isClean: true, hasUnsyncedChanges: false, unsyncedCount: 0, staySignedIn: true },
      );
    }

    const index = readCachedWorkspacesIndex();
    expect(index.some((item) => item.workspace.id === 'sheet_dirty_keep')).toBe(true);
    expect(getTotalCachedUnsyncedCountForAccount('alice@gmail.com')).toBe(2);
  });

  it('M4: normalizes legacy v1.5 cached snapshots on both Frame-0 L1 and IndexedDB L2 load (populating 6 structured EntityRecord fields and stripping legacy properties)', async () => {
    const base = createSeedDemoDatabase();
    // Simulate a legacy v1.5 cached snapshot stored before Schema 2.0 upgrade
    const legacyV15Snapshot = {
      meta: {
        ...base.meta,
        schema_version: '1.5',
        saved_cards: ['Amex 1003'],
        saved_merchants: ['nike.com'],
        saved_carriers: ['UPS'],
        ignored_unlinked: ['merchant:old'],
      },
      orders: base.orders.map((o) => ({ ...o, merchant_raw: o.merchant, card_raw: o.card })),
      items: base.items,
      shipments: base.shipments.map((s) => ({ ...s, carrier_raw: s.carrier })),
      returns: base.returns.map((r) => ({ ...r, carrier_raw: r.carrier })),
      attachments: base.attachments,
      entities: [
        {
          entity_id: 'ent_mer_legacy',
          entity_type: 'merchant',
          name: 'nike.com',
          normalized_name: 'nike.com',
          status: 'active',
          notes: '',
          created_at: '2026-11-01T00:00:00.000Z',
          updated_at: '2026-11-01T00:00:00.000Z',
        },
        {
          entity_id: 'ent_crd_legacy',
          entity_type: 'payment_card',
          name: 'Amex 1003',
          normalized_name: 'amex 1003',
          status: 'active',
          notes: '',
          created_at: '2026-11-01T00:00:00.000Z',
          updated_at: '2026-11-01T00:00:00.000Z',
        },
      ],
      hasEntitiesTab: true,
    } as unknown as DatabaseSnapshot;

    await saveWorkspaceCacheBundle(
      {
        version: 1,
        accountEmail: 'alice@gmail.com',
        workspace: { ...TEST_WS, id: 'sheet_v15_cache' },
        baseSnapshot: legacyV15Snapshot,
        localSnapshot: legacyV15Snapshot,
        syncMeta: createEmptySyncMeta(),
        lastSyncedAt: '2026-12-15T03:00:00.000Z',
        revision: 99,
      },
      { isClean: true, hasUnsyncedChanges: false, staySignedIn: true },
    );

    const assertNormalizedV2Shape = (snap: DatabaseSnapshot) => {
      expect('saved_cards' in snap.meta).toBe(false);
      expect('saved_merchants' in snap.meta).toBe(false);
      expect('ignored_unlinked' in snap.meta).toBe(false);
      expect('hasEntitiesTab' in (snap as unknown as Record<string, unknown>)).toBe(false);
      expect('merchant_raw' in (snap.orders[0] as unknown as Record<string, unknown>)).toBe(false);
      expect('carrier_raw' in (snap.shipments[0] as unknown as Record<string, unknown>)).toBe(false);
      expect(snap.entities[0]).toMatchObject({
        entity_id: 'ent_mer_legacy',
        default_return_window_days: null,
        default_return_window_anchor: '',
        card_issuer: '',
        card_product: '',
        card_last_digits: '',
        card_holder: '',
      });
    };

    const l1Candidate = readFrame0HydrationCandidate({
      expectedAccountEmail: 'alice@gmail.com',
      staySignedIn: true,
    });
    expect(l1Candidate?.kind).toBe('full');
    if (l1Candidate?.kind === 'full') {
      assertNormalizedV2Shape(l1Candidate.bundle.localSnapshot);
      assertNormalizedV2Shape(l1Candidate.bundle.baseSnapshot);
    }

    const l2Bundle = await loadWorkspaceCacheBundle('alice@gmail.com', 'sheet_v15_cache');
    expect(l2Bundle).not.toBeNull();
    assertNormalizedV2Shape(l2Bundle!.localSnapshot);
    assertNormalizedV2Shape(l2Bundle!.baseSnapshot);
  });
});
