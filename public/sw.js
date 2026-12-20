// Track My Order — Lightweight Atomic App-Shell Service Worker
// Neutralizes GitHub Pages 10-minute (max-age=600) HTTP cache revalidation delay on iOS PWA cold resumes
// while strictly bypassing all Google API / OAuth origins and preventing HTML/asset chunk skew.

const CACHE_NAME = 'trackmyorder-shell-v1';
const VALID_OPEN_TOKEN_RE = /^[A-Za-z0-9_-]{1,512}$/;

function getScopePathname() {
  try {
    return new URL(self.registration.scope).pathname;
  } catch {
    return '/';
  }
}

function isHashedBuildAsset(pathname, scopePath) {
  const assetsPrefix = (scopePath.endsWith('/') ? scopePath : scopePath + '/') + 'assets/';
  return pathname.startsWith(assetsPrefix);
}

function extractSameOriginAssetUrls(htmlText, baseUrl) {
  const urls = new Set();
  const scopePath = getScopePathname();
  const addCandidate = (raw) => {
    const trimmed = (raw || '').trim();
    if (!trimmed || trimmed.startsWith('data:')) return;
    try {
      const resolved = new URL(trimmed, baseUrl);
      if (
        resolved.origin === self.location.origin &&
        isHashedBuildAsset(resolved.pathname, scopePath)
      ) {
        urls.add(resolved.href);
      }
    } catch {
      // ignore malformed URLs
    }
  };

  const attrRe = /\b(?:src|href)=["']([^"']+)["']/gi;
  let match;
  while ((match = attrRe.exec(htmlText)) !== null) {
    addCandidate(match[1]);
  }

  // Also include all code-split lazy chunks declared by the Vite build precache manifest meta tag
  const precacheMetaRe = /<meta\b[^>]*\bname=["']trackmyorder-precache-assets["'][^>]*>/gi;
  let metaMatch;
  while ((metaMatch = precacheMetaRe.exec(htmlText)) !== null) {
    const contentMatch = /\bcontent=["']([^"']*)["']/i.exec(metaMatch[0]);
    if (contentMatch && contentMatch[1]) {
      const parts = contentMatch[1].split(',');
      for (let i = 0; i < parts.length; i += 1) {
        addCandidate(parts[i]);
      }
    }
  }

  return Array.from(urls);
}

function buildSameOriginManifestResponse(requestUrl) {
  const scopeHref = self.registration.scope;
  const rawOpen = (requestUrl.searchParams.get('open') || '').trim();
  const validOpen = VALID_OPEN_TOKEN_RE.test(rawOpen) ? rawOpen : '';
  const rawName = (requestUrl.searchParams.get('name') || '').trim().slice(0, 64);

  const startUrl = validOpen ? scopeHref + '#/open/' + validOpen : scopeHref;
  const icon192Url = new URL('./icon-192.png', scopeHref).href;
  const icon512Url = new URL('./icon-512.png', scopeHref).href;
  const iconMaskableUrl = new URL('./icon-maskable-512.png', scopeHref).href;
  const iconSvgUrl = new URL('./favicon.svg', scopeHref).href;

  // Keep static fields (`description`, `background_color`, `theme_color`, `icons`) in sync with `public/manifest.json`.
  const manifest = {
    name: rawName ? rawName + ' — Track My Order' : 'Track My Order — Personal Order Tracker',
    short_name: rawName || 'Track My Order',
    description:
      'Serverless personal order, multi-shipment logistics, and credit-card return/refund tracker backed by Google Drive & Google Sheets.',
    start_url: startUrl,
    scope: scopeHref,
    display: 'standalone',
    orientation: 'portrait-primary',
    background_color: '#F2F2F7',
    theme_color: '#F2F2F7',
    icons: [
      {
        src: icon192Url,
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: icon512Url,
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: iconMaskableUrl,
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
      {
        src: iconSvgUrl,
        sizes: 'any',
        type: 'image/svg+xml',
        purpose: 'any',
      },
    ],
  };

  return new Response(JSON.stringify(manifest), {
    status: 200,
    headers: {
      'Content-Type': 'application/manifest+json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

/**
 * Atomically refreshes the cached index HTML ONLY after pre-caching all hashed `./assets/*`
 * bundles referenced by the new HTML, eliminating white-screen chunk mismatch across deploys.
 * Always fetches via a clean URL Request (`redirect: 'follow'`) rather than a `mode: 'navigate'`
 * Request (`redirect: 'manual'`), and prunes stale hashed chunks older than previous+current HTML.
 */
async function refreshIndexHtmlAtomically(scopeKey) {
  const freshReq = new Request(scopeKey, { cache: 'no-cache', redirect: 'follow' });
  const freshRes = await fetch(freshReq);
  if (!freshRes || !freshRes.ok) {
    return freshRes;
  }

  const cloneForParse = freshRes.clone();
  const cloneForCache = freshRes.clone();

  try {
    const htmlText = await cloneForParse.text();
    const assetUrls = extractSameOriginAssetUrls(htmlText, scopeKey);
    const cache = await caches.open(CACHE_NAME);

    // Capture previous generation's assets before overwriting HTML so open tabs remain valid
    let prevAssetUrls = [];
    try {
      const prevHtmlRes = await cache.match(scopeKey);
      if (prevHtmlRes) {
        const prevHtmlText = await prevHtmlRes.clone().text();
        prevAssetUrls = extractSameOriginAssetUrls(prevHtmlText, scopeKey);
      }
    } catch {
      // ignore
    }

    if (assetUrls.length > 0) {
      await Promise.all(
        assetUrls.map(async (assetUrl) => {
          const existing = await cache.match(assetUrl);
          if (existing) return;
          const assetRes = await fetch(new Request(assetUrl, { redirect: 'follow' }));
          if (!assetRes || !assetRes.ok) {
            throw new Error('Asset prefetch failed: ' + assetUrl);
          }
          await cache.put(assetUrl, assetRes);
        }),
      );
    }

    await cache.put(scopeKey, cloneForCache);

    // Prune hashed `/assets/*` entries older than previous + current generation
    if (assetUrls.length > 0) {
      const keepSet = new Set([...assetUrls, ...prevAssetUrls]);
      const scopePath = getScopePathname();
      const cachedRequests = await cache.keys();
      await Promise.all(
        cachedRequests.map((cachedReq) => {
          try {
            const parsed = new URL(cachedReq.url);
            if (isHashedBuildAsset(parsed.pathname, scopePath) && !keepSet.has(parsed.href)) {
              return cache.delete(cachedReq);
            }
          } catch {
            // ignore
          }
          return Promise.resolve(false);
        }),
      );
    }
  } catch {
    // Keep previous consistent cached HTML + assets if offline or asset prefetch failed mid-deploy
  }

  return freshRes;
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    (async () => {
      try {
        await refreshIndexHtmlAtomically(self.registration.scope);
      } catch {
        // Best-effort install warm-up
      }
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        await Promise.all(
          keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)),
        );
      } catch {
        // ignore
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  // Strictly ignore cross-origin traffic (Google OAuth, Drive API, Sheets API, GIS scripts)
  if (url.origin !== self.location.origin) return;

  const scopePath = getScopePathname();
  if (!url.pathname.startsWith(scopePath)) return;

  // 1. Dynamic same-origin Web App Manifest (preserves `#/open/<token>` + satisfies Chrome/Android start_url)
  if (url.pathname.endsWith('/manifest.json')) {
    event.respondWith(buildSameOriginManifestResponse(url));
    return;
  }

  // 2. Navigation / App-Shell HTML: Serve cached shell immediately (0ms), revalidate atomically in background
  if (req.mode === 'navigate' || url.pathname === scopePath || url.pathname.endsWith('/index.html')) {
    const scopeKey = self.registration.scope;
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(scopeKey);
        const networkPromise = refreshIndexHtmlAtomically(scopeKey);

        if (cached) {
          event.waitUntil(networkPromise.catch(() => {}));
          return cached;
        }

        try {
          return await networkPromise;
        } catch {
          return Response.error();
        }
      })(),
    );
    return;
  }

  // 3. Vite content-hashed immutable bundles (`/<scope>/assets/*`): Cache-First with offline catch
  if (isHashedBuildAsset(url.pathname, scopePath)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached = (await cache.match(req)) || (await cache.match(url.href));
        if (cached) return cached;

        try {
          const res = await fetch(req);
          if (res && res.ok) {
            await cache.put(url.href, res.clone());
          }
          return res;
        } catch {
          return Response.error();
        }
      })(),
    );
    return;
  }

  // 4. Static shell icons (`.svg` and `.png`): Stale-While-Revalidate
  if (url.pathname.endsWith('.svg') || url.pathname.endsWith('.png')) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(req);
        const fetchPromise = fetch(req)
          .then(async (res) => {
            if (res && res.ok) {
              await cache.put(req, res.clone());
            }
            return res;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(fetchPromise);
          return cached;
        }
        const net = await fetchPromise;
        return net || Response.error();
      })(),
    );
  }
});
