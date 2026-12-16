import {
  sanitizeWorkspaceLinkParams,
  type WorkspaceLinkParams,
} from './workspaceUrlCodec';

export const PENDING_LINK_KEY = 'trackmyorder.pending_link.v1';
export const PENDING_LINK_TTL_MS = 30 * 60 * 1000; // 30 minutes
export const LAST_WORKSPACE_KEY = 'trackmyorder.last_workspace.v1';

interface StoredPendingLink extends WorkspaceLinkParams {
  savedAt: number;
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
  const normalized = params ? sanitizeWorkspaceLinkParams(params) : null;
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
      return sanitizeWorkspaceLinkParams(parsed);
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
      const clean = sanitizeWorkspaceLinkParams(v);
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
    const normalized = params ? sanitizeWorkspaceLinkParams(params) : null;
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
