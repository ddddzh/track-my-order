import type { DatabaseMeta, WorkspaceDescriptor } from '../types/domain';

export interface WorkspaceLinkParams {
  sheetId: string;
  folderId?: string;
  imagesFolderId?: string;
  attachmentsFolderId?: string;
  name?: string;
}

export interface ShareTargetPlan {
  /** Primary Drive resource ID whose ACL is managed (dedicated folder OR database Sheet) */
  primaryTargetId: string;
  targetType: 'folder' | 'sheet';
  /** App-owned subfolders (`images/`, `attachments/`) to share alongside a non-dedicated Sheet */
  companionFolderIds: string[];
  /** Google Drive / Sheets web URL for the primary share target */
  driveUrl: string;
}

export const PENDING_LINK_KEY = 'trackmyorder.pending_link.v1';
export const PENDING_LINK_TTL_MS = 30 * 60 * 1000; // 30 minutes
export const LAST_WORKSPACE_KEY = 'trackmyorder.last_workspace.v1';

interface StoredPendingLink extends WorkspaceLinkParams {
  savedAt: number;
}

const VALID_DRIVE_ID_RE = /^[a-zA-Z0-9_-]+$/;
const LEGACY_REMOVED_DEMO_ID = 'demo-local';
const COMPACT_TOKEN_PREFIX = 'v1';

function sanitizeParams(raw: Partial<WorkspaceLinkParams> | null | undefined): WorkspaceLinkParams | null {
  if (!raw || typeof raw !== 'object') return null;
  const sheetId = typeof raw.sheetId === 'string' ? raw.sheetId.trim() : '';
  if (!sheetId || sheetId === LEGACY_REMOVED_DEMO_ID || !VALID_DRIVE_ID_RE.test(sheetId)) {
    return null;
  }

  const result: WorkspaceLinkParams = { sheetId };

  const folderId = typeof raw.folderId === 'string' ? raw.folderId.trim() : '';
  if (folderId && VALID_DRIVE_ID_RE.test(folderId)) {
    result.folderId = folderId;
  }

  const imagesFolderId = typeof raw.imagesFolderId === 'string' ? raw.imagesFolderId.trim() : '';
  if (imagesFolderId && VALID_DRIVE_ID_RE.test(imagesFolderId)) {
    result.imagesFolderId = imagesFolderId;
  }

  const attachmentsFolderId =
    typeof raw.attachmentsFolderId === 'string' ? raw.attachmentsFolderId.trim() : '';
  if (attachmentsFolderId && VALID_DRIVE_ID_RE.test(attachmentsFolderId)) {
    result.attachmentsFolderId = attachmentsFolderId;
  }

  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (name) {
    result.name = name;
  }

  return result;
}

function utf8ToBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToUtf8(token: string): string | null {
  const trimmed = token.trim();
  if (!trimmed || !/^[A-Za-z0-9_-]+$/.test(trimmed)) return null;
  const mod = trimmed.length % 4;
  if (mod === 1) return null;
  const padded =
    trimmed.replace(/-/g, '+').replace(/_/g, '/') + (mod === 0 ? '' : '='.repeat(4 - mod));
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * Encodes `WorkspaceLinkParams` into a single compact Base64url token (no query-string clutter).
 */
export function encodeWorkspaceToken(params: WorkspaceLinkParams): string {
  const clean = sanitizeParams(params);
  if (!clean) {
    throw new Error('Invalid workspace link parameters.');
  }
  const fields = [
    COMPACT_TOKEN_PREFIX,
    clean.sheetId,
    clean.folderId ?? '',
    clean.imagesFolderId ?? '',
    clean.attachmentsFolderId ?? '',
    clean.name ?? '',
  ];
  while (fields.length > 2 && fields[fields.length - 1] === '') {
    fields.pop();
  }
  return utf8ToBase64Url(fields.join('\t'));
}

/**
 * Decodes a compact Base64url workspace token produced by `encodeWorkspaceToken`.
 */
export function decodeWorkspaceToken(token: string): WorkspaceLinkParams | null {
  const decoded = base64UrlToUtf8(token);
  if (!decoded) return null;
  const parts = decoded.split('\t');
  if (parts[0] !== COMPACT_TOKEN_PREFIX || parts.length < 2) return null;
  return sanitizeParams({
    sheetId: parts[1] ?? '',
    folderId: parts[2] || undefined,
    imagesFolderId: parts[3] || undefined,
    attachmentsFolderId: parts[4] || undefined,
    name: parts.slice(5).join('\t') || undefined,
  });
}

function parseParamsFromSearchParams(sp: URLSearchParams): WorkspaceLinkParams | null {
  const openToken = sp.get('open');
  if (openToken) {
    const fromToken = decodeWorkspaceToken(openToken);
    if (fromToken) return fromToken;
  }
  return sanitizeParams({
    sheetId: sp.get('sheet') ?? sp.get('db') ?? '',
    folderId: sp.get('folder') ?? undefined,
    imagesFolderId: sp.get('img') ?? undefined,
    attachmentsFolderId: sp.get('att') ?? undefined,
    name: sp.get('name') ?? undefined,
  });
}

/**
 * Builds the canonical single-segment compact hash deep-link for opening a Track My Order database:
 * `#/open/<base64url-token>`
 */
export function buildWorkspaceHash(params: WorkspaceLinkParams): string {
  return `#/open/${encodeWorkspaceToken(params)}`;
}

/**
 * Builds a complete, shareable Track My Order App URL pointing directly to a database workspace.
 * Strips any existing query string or hash from `baseUrl` before appending the deep-link hash.
 */
export function buildWorkspaceAppUrl(params: WorkspaceLinkParams, baseUrl?: string): string {
  let base = baseUrl;
  if (base === undefined) {
    if (typeof window !== 'undefined' && window.location) {
      base = `${window.location.origin}${window.location.pathname}`;
    } else {
      base = '';
    }
  }
  const cleanBase = base.split('#')[0].split('?')[0];
  return `${cleanBase}${buildWorkspaceHash(params)}`;
}

/**
 * Parses a workspace deep-link from `location.hash` and optional `location.search`.
 * Supports:
 * 1) Compact single-token `#/open/<base64url-token>`
 * 2) Legacy query-style `#/open?sheet=...&folder=...&img=...&att=...&name=...` (or `db=...`)
 * 3) Legacy `#/db/<sheetId>`
 * 4) Query string fallback `?open=<token>`, `?sheet=...`, or `?db=...`
 */
export function parseWorkspaceLinkFromLocation(
  hash: string,
  search = '',
): WorkspaceLinkParams | null {
  const trimmedHash = (hash || '').trim();

  // a) Canonical compact single-token: #/open/<token>
  const tokenMatch = trimmedHash.match(/^#?\/open\/([A-Za-z0-9_-]+)\/?(?:\?.*)?$/);
  if (tokenMatch && tokenMatch[1]) {
    const parsed = decodeWorkspaceToken(tokenMatch[1]);
    if (parsed) return parsed;
  }

  // b) Legacy query-style: #/open?...
  const openQueryMatch = trimmedHash.match(/^#?\/open\/?\?(.*)$/i);
  if (openQueryMatch && openQueryMatch[1]) {
    const parsed = parseParamsFromSearchParams(new URLSearchParams(openQueryMatch[1]));
    if (parsed) return parsed;
  }

  // c) Legacy #/db/<id>
  const legacyMatch = trimmedHash.match(/^#?\/db\/([^/?#]+)\/?(?:\?.*)?$/i);
  if (legacyMatch && legacyMatch[1]) {
    let rawId = legacyMatch[1];
    try {
      rawId = decodeURIComponent(rawId);
    } catch {
      // Keep raw value if malformed URI encoding
    }
    const parsed = sanitizeParams({ sheetId: rawId });
    if (parsed) return parsed;
  }

  // d) Query string fallback ?open=..., ?sheet=..., or ?db=...
  const trimmedSearch = (search || '').trim().replace(/^\?/, '');
  if (trimmedSearch) {
    const parsed = parseParamsFromSearchParams(new URLSearchParams(trimmedSearch));
    if (parsed) return parsed;
  }

  return null;
}

/**
 * Returns the accurate display name for a workspace:
 * - Dedicated folder DBs use the dedicated folder's name (`rootFolderName || name`).
 * - Standalone Sheet DBs strictly use the spreadsheet's own name (`name`), never the parent folder's name.
 */
export function getWorkspaceDisplayName(
  ws: Pick<WorkspaceDescriptor, 'name' | 'rootFolderName' | 'isDedicatedRootFolder'>,
): string {
  if (ws.isDedicatedRootFolder) {
    return (ws.rootFolderName?.trim() || ws.name.trim()) || 'Track-My-Order';
  }
  return ws.name.trim() || 'Track-My-Order';
}

/**
 * Returns a clean, non-geeky Google Drive storage path label for a workspace.
 */
export function getWorkspaceLocationText(
  ws: Pick<
    WorkspaceDescriptor,
    | 'rootFolderId'
    | 'rootFolderName'
    | 'parentFolderId'
    | 'parentFolderName'
    | 'isDedicatedRootFolder'
    | 'isOwner'
    | 'isShared'
  >,
  options: {
    applicationsFolder?: { id: string; name: string } | null;
    myDriveLabel: string;
    sharedWithMeLabel: string;
  },
): string {
  const { applicationsFolder, myDriveLabel, sharedWithMeLabel } = options;
  const isExternalShared = ws.isShared === true && ws.isOwner === false;
  const rootLabel = isExternalShared ? sharedWithMeLabel : myDriveLabel;

  if (ws.isDedicatedRootFolder) {
    if (applicationsFolder?.id && ws.parentFolderId === applicationsFolder.id) {
      return `${myDriveLabel} / ${applicationsFolder.name}`;
    }
    if (ws.parentFolderName?.trim()) {
      return `${rootLabel} / ${ws.parentFolderName.trim()}`;
    }
    return rootLabel;
  }

  // Standalone Sheet: `rootFolderId` / `rootFolderName` is the folder directly containing the Sheet
  if (applicationsFolder?.id && ws.rootFolderId === applicationsFolder.id) {
    return `${myDriveLabel} / ${applicationsFolder.name}`;
  }
  if (ws.rootFolderName?.trim()) {
    return `${rootLabel} / ${ws.rootFolderName.trim()}`;
  }
  return rootLabel;
}

/**
 * Builds canonical `WorkspaceLinkParams` from a workspace descriptor and optional DB metadata.
 * Security (H1): ONLY emits `folderId` when the workspace owns a dedicated app root folder
 * (`isDedicatedRootFolder === true`), preventing accidental over-sharing of general parent folders.
 */
export function buildWorkspaceLinkParams(
  ws: Pick<
    WorkspaceDescriptor,
    | 'id'
    | 'name'
    | 'rootFolderId'
    | 'rootFolderName'
    | 'imagesFolderId'
    | 'attachmentsFolderId'
    | 'isDedicatedRootFolder'
  >,
  meta?: Pick<DatabaseMeta, 'root_folder_id' | 'images_folder_id' | 'attachments_folder_id'> | null,
): WorkspaceLinkParams {
  const dedicatedFolderId =
    ws.isDedicatedRootFolder === true ? ws.rootFolderId || meta?.root_folder_id || '' : '';
  const imagesFolderId = ws.imagesFolderId || meta?.images_folder_id || '';
  const attachmentsFolderId = ws.attachmentsFolderId || meta?.attachments_folder_id || '';
  const name = getWorkspaceDisplayName(ws);

  return {
    sheetId: ws.id,
    folderId: dedicatedFolderId || undefined,
    imagesFolderId: imagesFolderId || undefined,
    attachmentsFolderId: attachmentsFolderId || undefined,
    name: name || undefined,
  };
}

export function getDriveFolderUrl(folderId: string): string {
  return `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`;
}

export function getSpreadsheetEditUrl(spreadsheetId: string): string {
  return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(spreadsheetId)}/edit`;
}

/**
 * Determines the safe Drive ACL target(s) for sharing a workspace:
 * - Dedicated root folder DBs share the dedicated folder (inheriting to Sheet, images/, attachments/, README.txt).
 * - Non-dedicated / flat DBs share ONLY the database Sheet (plus app-owned images/ and attachments/ subfolders
 *   if present), never exposing unrelated files in the parent directory.
 */
export function getShareTargetPlan(
  ws: Pick<
    WorkspaceDescriptor,
    | 'id'
    | 'rootFolderId'
    | 'imagesFolderId'
    | 'attachmentsFolderId'
    | 'isDedicatedRootFolder'
  >,
  meta?: Pick<DatabaseMeta, 'root_folder_id' | 'images_folder_id' | 'attachments_folder_id'> | null,
): ShareTargetPlan {
  const dedicatedFolderId =
    ws.isDedicatedRootFolder === true ? ws.rootFolderId || meta?.root_folder_id || '' : '';
  if (dedicatedFolderId) {
    return {
      primaryTargetId: dedicatedFolderId,
      targetType: 'folder',
      companionFolderIds: [],
      driveUrl: getDriveFolderUrl(dedicatedFolderId),
    };
  }

  const companionFolderIds = Array.from(
    new Set(
      [
        ws.imagesFolderId || meta?.images_folder_id || '',
        ws.attachmentsFolderId || meta?.attachments_folder_id || '',
      ].filter(Boolean),
    ),
  );
  return {
    primaryTargetId: ws.id,
    targetType: 'sheet',
    companionFolderIds,
    driveUrl: getSpreadsheetEditUrl(ws.id),
  };
}

/**
 * Returns the primary Google Drive resource URL to share or request access on:
 * prefers the dedicated database folder when `folderId` is present, falling back to the Sheet.
 */
export function getPrimaryResourceInfo(params: WorkspaceLinkParams): {
  url: string;
  resourceType: 'folder' | 'sheet';
  resourceId: string;
} {
  const folderId = params.folderId?.trim();
  if (folderId) {
    return {
      url: getDriveFolderUrl(folderId),
      resourceType: 'folder',
      resourceId: folderId,
    };
  }
  const sheetId = params.sheetId.trim();
  return {
    url: getSpreadsheetEditUrl(sheetId),
    resourceType: 'sheet',
    resourceId: sheetId,
  };
}

/**
 * Returns both the dedicated folder URL (if present) and the Sheet URL so AccessBlockedView
 * can present complete resource links when requesting access.
 */
export function getWorkspaceResourceLinks(params: WorkspaceLinkParams): {
  folderUrl: string | null;
  sheetUrl: string;
} {
  const folderId = params.folderId?.trim();
  const sheetId = params.sheetId.trim();
  return {
    folderUrl: folderId ? getDriveFolderUrl(folderId) : null,
    sheetUrl: getSpreadsheetEditUrl(sheetId),
  };
}

/**
 * Saves (or clears) a pending workspace deep-link with a 30-minute TTL.
 * Prefers sessionStorage; only mirrors to localStorage when `persistAcrossRedirect` is true
 * (for iOS Standalone PWA full-page OAuth redirect flows).
 */
export function savePendingWorkspaceLink(
  params: WorkspaceLinkParams | null,
  options?: { persistAcrossRedirect?: boolean; now?: number },
): void {
  const normalized = params ? sanitizeParams(params) : null;
  const payload: StoredPendingLink | null = normalized
    ? { ...normalized, savedAt: options?.now ?? Date.now() }
    : null;

  if (typeof sessionStorage !== 'undefined') {
    try {
      if (payload) {
        sessionStorage.setItem(PENDING_LINK_KEY, JSON.stringify(payload));
      } else {
        sessionStorage.removeItem(PENDING_LINK_KEY);
      }
    } catch {
      // Ignore storage access errors
    }
  }

  if (typeof localStorage !== 'undefined') {
    try {
      if (payload && options?.persistAcrossRedirect) {
        localStorage.setItem(PENDING_LINK_KEY, JSON.stringify(payload));
      } else {
        localStorage.removeItem(PENDING_LINK_KEY);
      }
    } catch {
      // Ignore storage access errors
    }
  }
}

/**
 * Reads a non-expired pending workspace deep-link (checks sessionStorage first, then localStorage).
 * Expired entries (> 30 min) are automatically cleared.
 */
export function loadPendingWorkspaceLink(now = Date.now()): WorkspaceLinkParams | null {
  const tryRead = (storage: Storage | undefined): WorkspaceLinkParams | null => {
    if (!storage) return null;
    try {
      const raw = storage.getItem(PENDING_LINK_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<StoredPendingLink>;
      const savedAt = typeof parsed?.savedAt === 'number' ? parsed.savedAt : null;
      if (savedAt === null || now - savedAt > PENDING_LINK_TTL_MS) {
        storage.removeItem(PENDING_LINK_KEY);
        return null;
      }
      return sanitizeParams(parsed);
    } catch {
      return null;
    }
  };

  const fromSession =
    typeof sessionStorage !== 'undefined' ? tryRead(sessionStorage) : null;
  if (fromSession) return fromSession;

  const fromLocal =
    typeof localStorage !== 'undefined' ? tryRead(localStorage) : null;
  return fromLocal;
}

/**
 * Reads and clears any non-expired pending workspace deep-link saved before OAuth sign-in.
 */
export function consumePendingWorkspaceLink(now = Date.now()): WorkspaceLinkParams | null {
  const link = loadPendingWorkspaceLink(now);
  savePendingWorkspaceLink(null);
  return link;
}

function normalizeWorkspaceAccountKey(accountEmail?: string | null): string {
  const clean = (accountEmail ?? '').trim().toLowerCase();
  return clean || '__default__';
}

function readLastWorkspaceMap(): Record<string, WorkspaceLinkParams> {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(LAST_WORKSPACE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, Partial<WorkspaceLinkParams>>;
    if (!parsed || typeof parsed !== 'object') return {};
    const map: Record<string, WorkspaceLinkParams> = {};
    for (const [k, v] of Object.entries(parsed)) {
      const clean = sanitizeParams(v);
      if (clean) {
        map[k] = clean;
      }
    }
    return map;
  } catch {
    return {};
  }
}

/**
 * Remembers (or clears) the last opened workspace link per Google account so reopening
 * the app after closing the browser restores the user directly into their database.
 */
export function saveLastWorkspaceLink(
  params: WorkspaceLinkParams | null,
  accountEmail?: string | null,
): void {
  if (typeof localStorage === 'undefined') return;
  try {
    const key = normalizeWorkspaceAccountKey(accountEmail);
    const map = readLastWorkspaceMap();
    const normalized = params ? sanitizeParams(params) : null;
    if (!normalized) {
      delete map[key];
      if (Object.keys(map).length === 0) {
        localStorage.removeItem(LAST_WORKSPACE_KEY);
      } else {
        localStorage.setItem(LAST_WORKSPACE_KEY, JSON.stringify(map));
      }
      return;
    }
    map[key] = normalized;
    localStorage.setItem(LAST_WORKSPACE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage access errors
  }
}

/**
 * Reads the last opened workspace link for a given Google account (if any).
 */
export function getLastWorkspaceLink(accountEmail?: string | null): WorkspaceLinkParams | null {
  const key = normalizeWorkspaceAccountKey(accountEmail);
  const map = readLastWorkspaceMap();
  return map[key] ?? null;
}

/**
 * Builds a ready-to-send share invitation message containing the Track My Order App URL.
 */
export function buildShareInviteMessage(options: {
  dbName: string;
  appUrl: string;
  role?: 'reader' | 'writer';
  locale: 'en' | 'zh-CN';
}): string {
  const { dbName, appUrl, role = 'writer', locale } = options;
  if (locale === 'zh-CN') {
    const roleLabel = role === 'reader' ? '只读' : '编辑';
    return `我把「${dbName}」订单数据库文件夹分享给你啦（${roleLabel}权限）。你可以直接打开下面链接，使用 Track My Order App 一起追踪订单：\n${appUrl}`;
  }
  const roleLabel = role === 'reader' ? 'Viewer' : 'Editor';
  return `I shared the "${dbName}" order database folder with you (${roleLabel} access). Open this link to track orders together in Track My Order:\n${appUrl}`;
}

/**
 * Builds a clear bilingual message asking the sharer to grant Google Drive access to the user's email.
 */
export function buildPermissionRequestMessage(options: {
  dbName?: string;
  resourceUrl: string;
  resourceType: 'folder' | 'sheet';
  userEmail: string;
  desiredRole?: 'reader' | 'writer';
  locale: 'en' | 'zh-CN';
}): string {
  const { dbName, resourceUrl, resourceType, userEmail, desiredRole = 'writer', locale } = options;
  const trimmedName = dbName?.trim() ?? '';

  if (locale === 'zh-CN') {
    const roleLabel = desiredRole === 'reader' ? '只读（查看者）' : '编辑者';
    const resourceLabel = resourceType === 'folder' ? 'Google Drive 文件夹' : 'Google Sheet';
    const namePart = trimmedName ? `「${trimmedName}」` : '';
    return `你好！我想打开${namePart}Track My Order 订单数据库，但当前账号（${userEmail}）还没有访问权限。麻烦帮我给这个 ${resourceLabel} 授予「${roleLabel}」权限：\n${resourceUrl}`;
  }

  const roleLabel = desiredRole === 'reader' ? 'Viewer (read-only)' : 'Editor';
  const resourceLabel = resourceType === 'folder' ? 'Google Drive folder' : 'Google Sheet';
  const namePart = trimmedName ? ` "${trimmedName}"` : '';
  return `Hi! I tried to open the${namePart} Track My Order database, but my account (${userEmail}) doesn't have access yet. Could you please grant ${roleLabel} access to this ${resourceLabel}?\n${resourceUrl}`;
}

/**
 * Builds the concise, bilingual `README.txt` content stored inside each Track My Order database folder.
 */
export function buildWorkspaceReadmeContent(options: {
  dbName: string;
  appUrl: string;
  sheetUrl: string;
  folderUrl: string;
  createdAt: string;
}): string {
  const { dbName, appUrl, sheetUrl, folderUrl, createdAt } = options;
  return [
    'Track My Order — Serverless Order Database',
    'Track My Order — 无服务器订单数据库',
    '==================================================',
    '',
    `Database / 数据库名称: ${dbName}`,
    `Created / 创建时间: ${createdAt}`,
    '',
    'Open in Track My Order App / 在 Track My Order App 中直接打开:',
    appUrl,
    '',
    'Google Drive Links / 云端硬盘链接:',
    `- Folder / 数据库文件夹: ${folderUrl}`,
    `- Spreadsheet / 数据库表格: ${sheetUrl}`,
    '',
    'Folder Structure / 文件夹结构说明:',
    `- ${dbName} (DB).gsheet — Main 6-tab order database / 核心 6 表订单数据库（Orders, Items, Shipments, Returns, Attachments, _Meta）`,
    '- images/               — Compressed product thumbnails / 压缩后的商品缩略图',
    '- attachments/          — Order invoices, receipts & return labels / 订单发票、收据与退货面单附件',
    '- README.txt            — This guide & quick-open App link / 本说明文件与 App 快捷打开链接',
    '',
    'Good to Know / 提示:',
    '- Moving or renaming this folder in Google Drive will NOT break the Track My Order App or any shared URLs (links rely on permanent Google Drive IDs).',
    '- 在 Google Drive 中移动或重命名此文件夹，不会影响 Track My Order App 或已分享链接的正常使用（链接基于永久 Google Drive ID）。',
    '- To collaborate, share this folder in Google Drive (Viewer or Editor) and send the App link above.',
    '- 如需多人协作，请在 Google Drive 中将此文件夹共享给对方（查看者或编辑者），并发送上方的 App 链接。',
    '',
  ].join('\n');
}
