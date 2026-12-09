export interface WorkspaceLinkParams {
  sheetId: string;
  folderId?: string;
  imagesFolderId?: string;
  attachmentsFolderId?: string;
  name?: string;
}

export const PENDING_LINK_KEY = 'trackmyorder.pending_link.v1';

const VALID_DRIVE_ID_RE = /^[a-zA-Z0-9_-]+$/;

function sanitizeParams(raw: Partial<WorkspaceLinkParams> | null | undefined): WorkspaceLinkParams | null {
  if (!raw || typeof raw !== 'object') return null;
  const sheetId = typeof raw.sheetId === 'string' ? raw.sheetId.trim() : '';
  if (!sheetId || !VALID_DRIVE_ID_RE.test(sheetId)) return null;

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

function parseParamsFromSearchParams(sp: URLSearchParams): WorkspaceLinkParams | null {
  return sanitizeParams({
    sheetId: sp.get('sheet') ?? sp.get('db') ?? '',
    folderId: sp.get('folder') ?? undefined,
    imagesFolderId: sp.get('img') ?? undefined,
    attachmentsFolderId: sp.get('att') ?? undefined,
    name: sp.get('name') ?? undefined,
  });
}

/**
 * Builds the canonical hash deep-link for opening a Track My Order database:
 * `#/open?sheet=...&folder=...&img=...&att=...&name=...` (omitting empty optional fields).
 */
export function buildWorkspaceHash(params: WorkspaceLinkParams): string {
  const qs = new URLSearchParams();
  qs.set('sheet', params.sheetId.trim());
  if (params.folderId?.trim()) qs.set('folder', params.folderId.trim());
  if (params.imagesFolderId?.trim()) qs.set('img', params.imagesFolderId.trim());
  if (params.attachmentsFolderId?.trim()) qs.set('att', params.attachmentsFolderId.trim());
  if (params.name?.trim()) qs.set('name', params.name.trim());
  return `#/open?${qs.toString()}`;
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
 * 1) Modern `#/open?sheet=...&folder=...&img=...&att=...&name=...` (or `db=...`)
 * 2) Legacy `#/db/<id>` (including `#/db/demo-local`)
 * 3) Query string fallback `?sheet=...` or `?db=...`
 */
export function parseWorkspaceLinkFromLocation(
  hash: string,
  search = '',
): WorkspaceLinkParams | null {
  const trimmedHash = (hash || '').trim();

  // a) #/open?...
  const openMatch = trimmedHash.match(/^#?\/open\/?\?(.*)$/i);
  if (openMatch && openMatch[1]) {
    const parsed = parseParamsFromSearchParams(new URLSearchParams(openMatch[1]));
    if (parsed) return parsed;
  }

  // b) Legacy #/db/<id>
  const legacyMatch = trimmedHash.match(/^#?\/db\/([^/?#]+)\/?(?:\?.*)?$/i);
  if (legacyMatch && legacyMatch[1]) {
    let rawId = legacyMatch[1];
    try {
      rawId = decodeURIComponent(rawId);
    } catch {
      // Keep raw value if malformed URI encoding
    }
    const sheetId = rawId.trim();
    if (sheetId && VALID_DRIVE_ID_RE.test(sheetId)) {
      return { sheetId };
    }
  }

  // c) Query string fallback ?sheet=... or ?db=...
  const trimmedSearch = (search || '').trim().replace(/^\?/, '');
  if (trimmedSearch) {
    const parsed = parseParamsFromSearchParams(new URLSearchParams(trimmedSearch));
    if (parsed) return parsed;
  }

  return null;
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
      url: `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`,
      resourceType: 'folder',
      resourceId: folderId,
    };
  }
  const sheetId = params.sheetId.trim();
  return {
    url: `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/edit`,
    resourceType: 'sheet',
    resourceId: sheetId,
  };
}

/**
 * Saves (or clears) a pending workspace deep-link across OAuth redirect/popup flows
 * in both sessionStorage and localStorage.
 */
export function savePendingWorkspaceLink(params: WorkspaceLinkParams | null): void {
  const normalized = params ? sanitizeParams(params) : null;

  if (typeof sessionStorage !== 'undefined') {
    try {
      if (normalized) {
        sessionStorage.setItem(PENDING_LINK_KEY, JSON.stringify(normalized));
      } else {
        sessionStorage.removeItem(PENDING_LINK_KEY);
      }
    } catch {
      // Ignore storage access errors
    }
  }

  if (typeof localStorage !== 'undefined') {
    try {
      if (normalized) {
        localStorage.setItem(PENDING_LINK_KEY, JSON.stringify(normalized));
      } else {
        localStorage.removeItem(PENDING_LINK_KEY);
      }
    } catch {
      // Ignore storage access errors
    }
  }
}

/**
 * Reads a pending workspace deep-link without removing it (checks sessionStorage first, then localStorage).
 */
export function loadPendingWorkspaceLink(): WorkspaceLinkParams | null {
  const tryRead = (storage: Storage | undefined): WorkspaceLinkParams | null => {
    if (!storage) return null;
    try {
      const raw = storage.getItem(PENDING_LINK_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<WorkspaceLinkParams>;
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
 * Reads and clears any pending workspace deep-link saved before OAuth sign-in.
 */
export function consumePendingWorkspaceLink(): WorkspaceLinkParams | null {
  const link = loadPendingWorkspaceLink();
  savePendingWorkspaceLink(null);
  return link;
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
