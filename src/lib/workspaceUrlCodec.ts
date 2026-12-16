export interface WorkspaceLinkParams {
  sheetId: string;
  folderId?: string;
  imagesFolderId?: string;
  attachmentsFolderId?: string;
  name?: string;
}

const VALID_DRIVE_ID_RE = /^[a-zA-Z0-9_-]+$/;
const LEGACY_REMOVED_DEMO_ID = 'demo-local';
const COMPACT_TOKEN_PREFIX = 'v1';

export function sanitizeWorkspaceLinkParams(
  raw: Partial<WorkspaceLinkParams> | null | undefined,
): WorkspaceLinkParams | null {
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
  const clean = sanitizeWorkspaceLinkParams(params);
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
  return sanitizeWorkspaceLinkParams({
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
  return sanitizeWorkspaceLinkParams({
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
    const parsed = sanitizeWorkspaceLinkParams({ sheetId: rawId });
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
