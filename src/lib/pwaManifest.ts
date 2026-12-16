import type { WorkspaceLinkParams } from './workspaceUrl';
import { encodeWorkspaceToken } from './workspaceUrl';

const STATIC_MANIFEST_HREF = './manifest.json';
const DEFAULT_APP_SHORT_NAME = 'Track My Order';
const DEFAULT_APP_TITLE = 'Track My Order — Personal Order Tracker';

/**
 * Synchronizes same-origin `<link rel="manifest">`, `<meta name="apple-mobile-web-app-title">`,
 * and `document.title` for the active or pending workspace deep-link:
 * - Uses strictly same-origin `./manifest.json?open=<token>&name=<dbName>` (eliminating Chromium
 *   `data:` opaque-origin manifest warnings while letting `sw.js` emit explicit `start_url` for
 *   Chrome/Android WebAPK and falling back safely to `public/manifest.json` without `start_url`
 *   on iOS Safari before SW claims).
 * - Updates `<meta name="apple-mobile-web-app-title">` and `document.title` so iOS Safari
 *   "Add to Home Screen" names the bookmark after the specific database.
 */
export function syncDynamicWebAppManifest(
  linkParams: WorkspaceLinkParams | null,
  workspaceDisplayName?: string,
): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const cleanDbName = linkParams
    ? (workspaceDisplayName || linkParams.name || '').trim().slice(0, 64)
    : '';
  const targetShortName = cleanDbName || DEFAULT_APP_SHORT_NAME;
  const targetTitle = cleanDbName ? `${cleanDbName} — Track My Order` : DEFAULT_APP_TITLE;

  if (typeof document.title === 'string') {
    document.title = targetTitle;
  }

  const appleTitleEl = document.querySelector<HTMLMetaElement>(
    'meta[name="apple-mobile-web-app-title"]',
  );
  if (appleTitleEl && appleTitleEl.getAttribute('content') !== targetShortName) {
    appleTitleEl.setAttribute('content', targetShortName);
  }

  const linkEl = document.querySelector<HTMLLinkElement>('link[rel="manifest"]');
  if (!linkEl) return;

  if (!linkParams) {
    if (linkEl.getAttribute('href') !== STATIC_MANIFEST_HREF) {
      linkEl.setAttribute('href', STATIC_MANIFEST_HREF);
    }
    return;
  }

  try {
    const token = encodeWorkspaceToken(linkParams);
    const params = new URLSearchParams();
    params.set('open', token);
    if (cleanDbName) {
      params.set('name', cleanDbName);
    }
    const nextHref = `${STATIC_MANIFEST_HREF}?${params.toString()}`;
    if (linkEl.getAttribute('href') !== nextHref) {
      linkEl.setAttribute('href', nextHref);
    }
  } catch {
    if (linkEl.getAttribute('href') !== STATIC_MANIFEST_HREF) {
      linkEl.setAttribute('href', STATIC_MANIFEST_HREF);
    }
  }
}
