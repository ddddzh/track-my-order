import { afterEach, describe, expect, it } from 'vitest';
import {
  buildPermissionRequestMessage,
  buildShareInviteMessage,
  buildWorkspaceAppUrl,
  buildWorkspaceHash,
  buildWorkspaceLinkParams,
  buildWorkspaceReadmeContent,
  consumePendingWorkspaceLink,
  decodeWorkspaceToken,
  encodeWorkspaceToken,
  getDriveFolderUrl,
  getLastWorkspaceLink,
  getPrimaryResourceInfo,
  getShareTargetPlan,
  getSpreadsheetEditUrl,
  getWorkspaceDisplayName,
  getWorkspaceLocationText,
  getWorkspaceResourceLinks,
  LAST_WORKSPACE_KEY,
  loadPendingWorkspaceLink,
  parseWorkspaceLinkFromLocation,
  PENDING_LINK_KEY,
  PENDING_LINK_TTL_MS,
  saveLastWorkspaceLink,
  savePendingWorkspaceLink,
  type WorkspaceLinkParams,
} from '../workspaceUrl';
import { getSavedApplicationsFolder, saveApplicationsFolder } from '../google/config';
import { isIosStandalonePwa } from '../platform';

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

describe('workspaceUrl compact token builders & backward-compatible parsers', () => {
  it('encodes full workspace link params (including Unicode names) into a single #/open/<token> segment and round-trips cleanly', () => {
    const params: WorkspaceLinkParams = {
      sheetId: '1AbCdEf_GhIjKlMnOpQrStUvWxYz-012345',
      folderId: 'fld_root_98765',
      imagesFolderId: 'fld_img_12345',
      attachmentsFolderId: 'fld_att_67890',
      name: '2026 家庭订单 Family Orders',
    };

    const url = buildWorkspaceAppUrl(
      params,
      'https://trackmyorder.app/order-tracker/?stale=1#old-hash',
    );
    expect(url).toMatch(/^https:\/\/trackmyorder\.app\/order-tracker\/#\/open\/[A-Za-z0-9_-]+$/);
    expect(url).not.toContain('?');
    expect(url).not.toContain('&');
    expect(url).not.toContain('sheet=');
    expect(url).not.toContain('folder=');
    expect(url).not.toContain('stale=1');
    expect(url).not.toContain('old-hash');

    const parsedUrl = new URL(url);
    const parsed = parseWorkspaceLinkFromLocation(parsedUrl.hash, parsedUrl.search);
    expect(parsed).toEqual(params);
  });

  it('round-trips minimal workspace link params and trims empty optional fields in the compact token', () => {
    const token = encodeWorkspaceToken({
      sheetId: 'sheet_minimal_1',
      folderId: '',
      imagesFolderId: '   ',
      name: '',
    });
    const hash = buildWorkspaceHash({
      sheetId: 'sheet_minimal_1',
      folderId: '',
      imagesFolderId: '   ',
      name: '',
    });

    expect(hash).toBe(`#/open/${token}`);
    expect(decodeWorkspaceToken(token)).toEqual({ sheetId: 'sheet_minimal_1' });
    expect(parseWorkspaceLinkFromLocation(hash)).toEqual({
      sheetId: 'sheet_minimal_1',
    });
  });

  it('remains backward-compatible with legacy #/open?sheet=... query links and #/db/<sheetId> routes while rejecting removed demo-local', () => {
    expect(
      parseWorkspaceLinkFromLocation(
        '#/open?sheet=1Sheet_Legacy_Query&folder=fld_legacy_1&img=img_1&att=att_1&name=Legacy+DB',
      ),
    ).toEqual({
      sheetId: '1Sheet_Legacy_Query',
      folderId: 'fld_legacy_1',
      imagesFolderId: 'img_1',
      attachmentsFolderId: 'att_1',
      name: 'Legacy DB',
    });

    expect(parseWorkspaceLinkFromLocation('#/db/1Sheet_Legacy-99')).toEqual({
      sheetId: '1Sheet_Legacy-99',
    });

    expect(parseWorkspaceLinkFromLocation('#/db/demo-local')).toBeNull();
    expect(parseWorkspaceLinkFromLocation('#/open?sheet=demo-local')).toBeNull();
  });

  it('supports query-string fallback (?open=<token>, ?sheet=..., and ?db=...) when hash does not match', () => {
    const token = encodeWorkspaceToken({
      sheetId: 'sheet_from_qs_token',
      folderId: 'fld_from_qs_token',
    });
    expect(parseWorkspaceLinkFromLocation('', `?open=${token}`)).toEqual({
      sheetId: 'sheet_from_qs_token',
      folderId: 'fld_from_qs_token',
    });

    expect(
      parseWorkspaceLinkFromLocation(
        '',
        '?sheet=sheet_qs_123&folder=fld_qs_456&img=img_qs_789&att=att_qs_012&name=Shared+DB',
      ),
    ).toEqual({
      sheetId: 'sheet_qs_123',
      folderId: 'fld_qs_456',
      imagesFolderId: 'img_qs_789',
      attachmentsFolderId: 'att_qs_012',
      name: 'Shared DB',
    });

    expect(parseWorkspaceLinkFromLocation('#/unknown', '?db=sheet_db_alias')).toEqual({
      sheetId: 'sheet_db_alias',
    });
  });

  it('supports db alias inside legacy #/open?... and rejects malformed tokens or invalid sheet IDs', () => {
    expect(parseWorkspaceLinkFromLocation('#/open?db=sheet_alias_42&folder=fld_42')).toEqual({
      sheetId: 'sheet_alias_42',
      folderId: 'fld_42',
    });

    expect(parseWorkspaceLinkFromLocation('#/open/not_a_valid_v1_token')).toBeNull();
    expect(parseWorkspaceLinkFromLocation('#/open?sheet=')).toBeNull();
    expect(parseWorkspaceLinkFromLocation('#/open?sheet=bad/id..!')).toBeNull();
    expect(parseWorkspaceLinkFromLocation('#/db/bad$id!')).toBeNull();
    expect(parseWorkspaceLinkFromLocation('', '?sheet=not valid id')).toBeNull();
    expect(parseWorkspaceLinkFromLocation('', '')).toBeNull();
  });
});

describe('getWorkspaceDisplayName & getWorkspaceLocationText accuracy', () => {
  it('never displays the parent folder name as the DB name for standalone non-dedicated Sheets', () => {
    const dedicated = {
      name: '2026-Orders (DB)',
      rootFolderName: '2026-Orders',
      isDedicatedRootFolder: true,
    };
    expect(getWorkspaceDisplayName(dedicated)).toBe('2026-Orders');

    const flatSheetInDocuments = {
      name: 'My-Legacy-Orders',
      rootFolderName: 'Documents',
      isDedicatedRootFolder: false,
    };
    expect(getWorkspaceDisplayName(flatSheetInDocuments)).toBe('My-Legacy-Orders');
  });

  it('computes clean human-readable Drive location paths for folder DBs, standalone Sheets, and shared DBs', () => {
    const appsFolder = { id: 'fld_apps_1', name: 'Applications' };
    const labels = {
      applicationsFolder: appsFolder,
      myDriveLabel: 'My Drive',
      sharedWithMeLabel: 'Shared with me',
    };

    expect(
      getWorkspaceLocationText(
        {
          isDedicatedRootFolder: true,
          parentFolderId: 'fld_apps_1',
          parentFolderName: 'Applications',
          isOwner: true,
          isShared: false,
        },
        labels,
      ),
    ).toBe('My Drive / Applications');

    expect(
      getWorkspaceLocationText(
        {
          isDedicatedRootFolder: false,
          rootFolderId: 'fld_docs',
          rootFolderName: 'Documents',
          isOwner: true,
          isShared: false,
        },
        labels,
      ),
    ).toBe('My Drive / Documents');

    expect(
      getWorkspaceLocationText(
        {
          isDedicatedRootFolder: true,
          isOwner: false,
          isShared: true,
        },
        labels,
      ),
    ).toBe('Shared with me');
  });
});

describe('getPrimaryResourceInfo', () => {
  it('prefers the Google Drive folder URL when folderId is provided', () => {
    const info = getPrimaryResourceInfo({
      sheetId: 'sheet_123',
      folderId: 'folder_abc',
    });

    expect(info).toEqual({
      url: 'https://drive.google.com/drive/folders/folder_abc',
      resourceType: 'folder',
      resourceId: 'folder_abc',
    });
  });

  it('falls back to the Google Sheet edit URL when folderId is absent or blank', () => {
    const info = getPrimaryResourceInfo({
      sheetId: 'sheet_123',
      folderId: '   ',
    });

    expect(info).toEqual({
      url: 'https://docs.google.com/spreadsheets/d/sheet_123/edit',
      resourceType: 'sheet',
      resourceId: 'sheet_123',
    });
  });
});

describe('H1 safe sharing & deep-link scope (dedicated folder vs flat legacy Sheet)', () => {
  it('shares the dedicated root folder and encodes folderId only when isDedicatedRootFolder is true', () => {
    const dedicatedWs = {
      id: 'sheet_dedicated_1',
      name: 'Track-My-Order',
      rootFolderId: 'fld_dedicated_root',
      rootFolderName: 'Track-My-Order',
      imagesFolderId: 'fld_img_1',
      attachmentsFolderId: 'fld_att_1',
      isDedicatedRootFolder: true,
    };

    const linkParams = buildWorkspaceLinkParams(dedicatedWs);
    expect(linkParams.folderId).toBe('fld_dedicated_root');
    const hash = buildWorkspaceHash(linkParams);
    expect(hash.startsWith('#/open/')).toBe(true);
    expect(parseWorkspaceLinkFromLocation(hash)?.folderId).toBe('fld_dedicated_root');

    const plan = getShareTargetPlan(dedicatedWs);
    expect(plan).toEqual({
      primaryTargetId: 'fld_dedicated_root',
      targetType: 'folder',
      companionFolderIds: [],
      driveUrl: 'https://drive.google.com/drive/folders/fld_dedicated_root',
    });
  });

  it('strictly targets the Sheet (never parent folder) for non-dedicated/flat databases', () => {
    const flatWs = {
      id: 'sheet_flat_1',
      name: 'Legacy Orders (DB)',
      rootFolderId: 'fld_user_my_drive_parent',
      rootFolderName: 'Personal Documents',
      imagesFolderId: 'fld_img_2',
      attachmentsFolderId: 'fld_att_2',
      isDedicatedRootFolder: false,
    };

    const linkParams = buildWorkspaceLinkParams(flatWs);
    expect(linkParams.folderId).toBeUndefined();
    expect(linkParams.sheetId).toBe('sheet_flat_1');
    expect(linkParams.name).toBe('Legacy Orders (DB)');
    expect(linkParams.imagesFolderId).toBe('fld_img_2');
    expect(linkParams.attachmentsFolderId).toBe('fld_att_2');
    const hash = buildWorkspaceHash(linkParams);
    expect(parseWorkspaceLinkFromLocation(hash)?.folderId).toBeUndefined();

    const plan = getShareTargetPlan(flatWs);
    expect(plan).toEqual({
      primaryTargetId: 'sheet_flat_1',
      targetType: 'sheet',
      companionFolderIds: ['fld_img_2', 'fld_att_2'],
      driveUrl: 'https://docs.google.com/spreadsheets/d/sheet_flat_1/edit',
    });
  });

  it('returns both folder and sheet links from getWorkspaceResourceLinks when folderId exists', () => {
    expect(
      getWorkspaceResourceLinks({ sheetId: 'sheet_1', folderId: 'fld_1' }),
    ).toEqual({
      folderUrl: 'https://drive.google.com/drive/folders/fld_1',
      sheetUrl: 'https://docs.google.com/spreadsheets/d/sheet_1/edit',
    });

    expect(getWorkspaceResourceLinks({ sheetId: 'sheet_1' })).toEqual({
      folderUrl: null,
      sheetUrl: 'https://docs.google.com/spreadsheets/d/sheet_1/edit',
    });
  });
});

describe('pending workspace link storage across OAuth (TTL & storage scoping)', () => {
  const originalSessionStorage = globalThis.sessionStorage;
  const originalLocalStorage = globalThis.localStorage;

  afterEach(() => {
    Object.defineProperty(globalThis, 'sessionStorage', {
      value: originalSessionStorage,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'localStorage', {
      value: originalLocalStorage,
      configurable: true,
      writable: true,
    });
  });

  it('writes only to sessionStorage by default, mirrors to localStorage for redirects, and enforces TTL', () => {
    const mockSession = createMemoryStorage();
    const mockLocal = createMemoryStorage();
    Object.defineProperty(globalThis, 'sessionStorage', {
      value: mockSession,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'localStorage', {
      value: mockLocal,
      configurable: true,
      writable: true,
    });

    const params: WorkspaceLinkParams = {
      sheetId: 'sheet_oauth_1',
      folderId: 'fld_oauth_1',
      name: 'Shared Orders',
    };
    const baseTime = 1_700_000_000_000;

    // Default (popup): sessionStorage only, never pollutes localStorage
    savePendingWorkspaceLink(params, { now: baseTime });
    expect(mockSession.getItem(PENDING_LINK_KEY)).toBeTruthy();
    expect(mockLocal.getItem(PENDING_LINK_KEY)).toBeNull();
    expect(loadPendingWorkspaceLink(baseTime + 1000)).toEqual(params);

    // Redirect flow: mirrors to localStorage as fallback
    savePendingWorkspaceLink(params, { persistAcrossRedirect: true, now: baseTime });
    expect(mockLocal.getItem(PENDING_LINK_KEY)).toBeTruthy();

    // Simulate redirect where sessionStorage is cleared
    mockSession.clear();
    expect(loadPendingWorkspaceLink(baseTime + 60_000)).toEqual(params);

    // Expired entry (> 30 min) is rejected and auto-cleaned
    expect(loadPendingWorkspaceLink(baseTime + PENDING_LINK_TTL_MS + 1)).toBeNull();
    expect(mockLocal.getItem(PENDING_LINK_KEY)).toBeNull();

    // Legacy entry missing savedAt is treated as expired and cleaned up (S5)
    mockSession.setItem(PENDING_LINK_KEY, JSON.stringify({ sheetId: 'sheet_no_ts' }));
    expect(loadPendingWorkspaceLink(baseTime)).toBeNull();
    expect(mockSession.getItem(PENDING_LINK_KEY)).toBeNull();

    // Re-save and verify consume clears both storages
    savePendingWorkspaceLink(params, { persistAcrossRedirect: true, now: baseTime });
    const consumed = consumePendingWorkspaceLink(baseTime + 1000);
    expect(consumed).toEqual(params);
    expect(loadPendingWorkspaceLink(baseTime + 1000)).toBeNull();
    expect(mockSession.getItem(PENDING_LINK_KEY)).toBeNull();
    expect(mockLocal.getItem(PENDING_LINK_KEY)).toBeNull();
  });

  it('isolates saved ~/Applications folder bindings per Google account email (M2)', () => {
    const mockLocal = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: mockLocal,
      configurable: true,
      writable: true,
    });

    saveApplicationsFolder({ id: 'fld_apps_alice', name: 'Applications' }, 'Alice@Gmail.com');
    saveApplicationsFolder({ id: 'fld_apps_bob', name: 'MyApps' }, 'bob@gmail.com');

    expect(getSavedApplicationsFolder('alice@gmail.com')).toEqual({
      id: 'fld_apps_alice',
      name: 'Applications',
    });
    expect(getSavedApplicationsFolder('bob@gmail.com')).toEqual({
      id: 'fld_apps_bob',
      name: 'MyApps',
    });
    expect(getSavedApplicationsFolder('charlie@gmail.com')).toBeNull();

    // Clearing Alice's binding must not wipe Bob's binding
    saveApplicationsFolder(null, 'alice@gmail.com');
    expect(getSavedApplicationsFolder('alice@gmail.com')).toBeNull();
    expect(getSavedApplicationsFolder('bob@gmail.com')).toEqual({
      id: 'fld_apps_bob',
      name: 'MyApps',
    });
  });

  it('persists and isolates last active workspace links per Google account', () => {
    const mockLocal = createMemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: mockLocal,
      configurable: true,
      writable: true,
    });

    const aliceWs: WorkspaceLinkParams = {
      sheetId: 'sheet_alice_1',
      folderId: 'fld_alice_1',
      name: 'Alice Orders',
    };
    const bobWs: WorkspaceLinkParams = {
      sheetId: 'sheet_bob_1',
      folderId: 'fld_bob_1',
      name: 'Bob Orders',
    };

    saveLastWorkspaceLink(aliceWs, 'Alice@Gmail.com');
    saveLastWorkspaceLink(bobWs, 'bob@gmail.com');

    expect(getLastWorkspaceLink('alice@gmail.com')).toEqual(aliceWs);
    expect(getLastWorkspaceLink('bob@gmail.com')).toEqual(bobWs);
    expect(getLastWorkspaceLink('charlie@gmail.com')).toBeNull();

    // Clearing Alice's last workspace leaves Bob's intact
    saveLastWorkspaceLink(null, 'alice@gmail.com');
    expect(getLastWorkspaceLink('alice@gmail.com')).toBeNull();
    expect(getLastWorkspaceLink('bob@gmail.com')).toEqual(bobWs);

    // Clearing the final entry removes the storage key cleanly
    saveLastWorkspaceLink(null, 'bob@gmail.com');
    expect(mockLocal.getItem(LAST_WORKSPACE_KEY)).toBeNull();
  });
});

describe('share, permission request, and README message builders', () => {
  it('builds localized share invite messages in en and zh-CN', () => {
    const appUrl = 'https://trackmyorder.app/#/open?sheet=s1&folder=f1';

    const enWriter = buildShareInviteMessage({
      dbName: 'Family Orders',
      appUrl,
      role: 'writer',
      locale: 'en',
    });
    expect(enWriter).toBe(
      `I shared the "Family Orders" order database folder with you (Editor access). Open this link to track orders together in Track My Order:\n${appUrl}`,
    );

    const enReader = buildShareInviteMessage({
      dbName: 'Family Orders',
      appUrl,
      role: 'reader',
      locale: 'en',
    });
    expect(enReader).toContain('(Viewer access)');
    expect(enReader).toContain(appUrl);

    const zhWriter = buildShareInviteMessage({
      dbName: '家庭订单',
      appUrl,
      role: 'writer',
      locale: 'zh-CN',
    });
    expect(zhWriter).toBe(
      `我把「家庭订单」订单数据库文件夹分享给你啦（编辑权限）。你可以直接打开下面链接，使用 Track My Order App 一起追踪订单：\n${appUrl}`,
    );

    const zhReader = buildShareInviteMessage({
      dbName: '家庭订单',
      appUrl,
      role: 'reader',
      locale: 'zh-CN',
    });
    expect(zhReader).toContain('（只读权限）');
    expect(zhReader).toContain(appUrl);
  });

  it('builds localized permission request messages in en and zh-CN for folder and sheet', () => {
    const folderUrl = 'https://drive.google.com/drive/folders/fld_123';
    const sheetUrl = 'https://docs.google.com/spreadsheets/d/sheet_123/edit';

    const enFolder = buildPermissionRequestMessage({
      dbName: 'Family Orders',
      resourceUrl: folderUrl,
      resourceType: 'folder',
      userEmail: 'alice@example.com',
      desiredRole: 'writer',
      locale: 'en',
    });
    expect(enFolder).toContain('Family Orders');
    expect(enFolder).toContain('alice@example.com');
    expect(enFolder).toContain('Editor');
    expect(enFolder).toContain('Google Drive folder');
    expect(enFolder).toContain(folderUrl);

    const enSheetReader = buildPermissionRequestMessage({
      resourceUrl: sheetUrl,
      resourceType: 'sheet',
      userEmail: 'bob@example.com',
      desiredRole: 'reader',
      locale: 'en',
    });
    expect(enSheetReader).toContain('bob@example.com');
    expect(enSheetReader).toContain('Viewer');
    expect(enSheetReader).toContain('Google Sheet');
    expect(enSheetReader).toContain(sheetUrl);

    const zhFolder = buildPermissionRequestMessage({
      dbName: '家庭订单',
      resourceUrl: folderUrl,
      resourceType: 'folder',
      userEmail: 'alice@example.com',
      desiredRole: 'writer',
      locale: 'zh-CN',
    });
    expect(zhFolder).toContain('「家庭订单」');
    expect(zhFolder).toContain('alice@example.com');
    expect(zhFolder).toContain('编辑者');
    expect(zhFolder).toContain('Google Drive 文件夹');
    expect(zhFolder).toContain(folderUrl);

    const zhSheetReader = buildPermissionRequestMessage({
      resourceUrl: sheetUrl,
      resourceType: 'sheet',
      userEmail: 'bob@example.com',
      desiredRole: 'reader',
      locale: 'zh-CN',
    });
    expect(zhSheetReader).toContain('bob@example.com');
    expect(zhSheetReader).toContain('只读');
    expect(zhSheetReader).toContain('Google Sheet');
    expect(zhSheetReader).toContain(sheetUrl);
  });

  it('builds concise bilingual README.txt content with folder structure and move/rename note', () => {
    const readme = buildWorkspaceReadmeContent({
      dbName: 'Track-My-Order',
      appUrl: 'https://trackmyorder.app/#/open?sheet=s1&folder=f1',
      sheetUrl: 'https://docs.google.com/spreadsheets/d/s1/edit',
      folderUrl: 'https://drive.google.com/drive/folders/f1',
      createdAt: '2026-12-09T08:00:00.000Z',
    });

    expect(readme).toContain('Track My Order');
    expect(readme).toContain('https://trackmyorder.app/#/open?sheet=s1&folder=f1');
    expect(readme).toContain('https://docs.google.com/spreadsheets/d/s1/edit');
    expect(readme).toContain('https://drive.google.com/drive/folders/f1');
    expect(readme).toContain('2026-12-09T08:00:00.000Z');
    expect(readme).toContain('Track-My-Order (DB).gsheet');
    expect(readme).toContain('images/');
    expect(readme).toContain('attachments/');
    expect(readme).toContain('README.txt');
    expect(readme).toContain('Moving or renaming');
    expect(readme).toContain('移动或重命名');
  });

  it('builds encoded Drive folder & Spreadsheet edit URLs and detects iOS standalone PWA cleanly', () => {
    expect(getDriveFolderUrl('fld_123/abc')).toBe(
      'https://drive.google.com/drive/folders/fld_123%2Fabc',
    );
    expect(getSpreadsheetEditUrl('sht_456')).toBe(
      'https://docs.google.com/spreadsheets/d/sht_456/edit',
    );

    const origWindow = globalThis.window;
    const origNavigator = globalThis.navigator;
    try {
      Object.defineProperty(globalThis, 'window', {
        value: { matchMedia: () => ({ matches: true }) },
        configurable: true,
      });
      Object.defineProperty(globalThis, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', platform: 'iPhone', maxTouchPoints: 5 },
        configurable: true,
      });
      expect(isIosStandalonePwa()).toBe(true);

      Object.defineProperty(globalThis, 'window', {
        value: { matchMedia: () => ({ matches: false }) },
        configurable: true,
      });
      expect(isIosStandalonePwa()).toBe(false);
    } finally {
      Object.defineProperty(globalThis, 'window', { value: origWindow, configurable: true });
      Object.defineProperty(globalThis, 'navigator', { value: origNavigator, configurable: true });
    }
  });
});
