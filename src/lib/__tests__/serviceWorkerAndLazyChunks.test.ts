import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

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

import App from '../../App';
import { lazyComponent } from '../../components/ui/LazyBoundary';
import { useAppStore } from '../../store/useAppStore';
import { createSeedDemoDatabase } from '../demoData';
import { createEmptySyncMeta } from '../snapshotCache';

const REPO_ROOT = resolve(__dirname, '../../..');
const SW_SOURCE = readFileSync(resolve(REPO_ROOT, 'public/sw.js'), 'utf8');

interface MockFetchEvent {
  request: Request;
  responsePromise: Promise<Response> | null;
  waitUntilPromises: Promise<unknown>[];
  respondWith: (res: Response | Promise<Response>) => void;
  waitUntil: (p: Promise<unknown>) => void;
}

function createServiceWorkerHarness(options: {
  scopeUrl: string;
  fetchImpl: (req: Request) => Promise<Response>;
}) {
  const scopeParsed = new URL(options.scopeUrl);
  const listeners = new Map<string, Array<(event: unknown) => void>>();
  const cacheBuckets = new Map<string, Map<string, Response>>();

  const normalizeCacheKey = (key: RequestInfo | URL): string => {
    if (typeof key === 'string') return new URL(key, scopeParsed.origin).href;
    if (key instanceof URL) return key.href;
    return key.url;
  };

  const cachesMock = {
    async open(name: string) {
      let bucket = cacheBuckets.get(name);
      if (!bucket) {
        bucket = new Map<string, Response>();
        cacheBuckets.set(name, bucket);
      }
      return {
        async match(key: RequestInfo | URL) {
          const hit = bucket!.get(normalizeCacheKey(key));
          return hit ? hit.clone() : undefined;
        },
        async put(key: RequestInfo | URL, res: Response) {
          bucket!.set(normalizeCacheKey(key), res.clone());
        },
        async delete(key: RequestInfo | URL) {
          return bucket!.delete(normalizeCacheKey(key));
        },
        async keys() {
          return Array.from(bucket!.keys()).map((u) => new Request(u));
        },
      };
    },
    async keys() {
      return Array.from(cacheBuckets.keys());
    },
    async delete(name: string) {
      return cacheBuckets.delete(name);
    },
  };

  const selfObj = {
    location: {
      origin: scopeParsed.origin,
      href: options.scopeUrl,
    },
    registration: {
      scope: options.scopeUrl,
    },
    skipWaiting: vi.fn(),
    clients: {
      claim: vi.fn(async () => undefined),
    },
    addEventListener(type: string, handler: (event: unknown) => void) {
      const list = listeners.get(type) ?? [];
      list.push(handler);
      listeners.set(type, list);
    },
  };

  const context = vm.createContext({
    self: selfObj,
    caches: cachesMock,
    fetch: (input: RequestInfo | URL, init?: RequestInit) => {
      const req = input instanceof Request ? input : new Request(String(input), init);
      return options.fetchImpl(req);
    },
    Request,
    Response,
    URL,
    URLSearchParams,
  });

  vm.runInContext(SW_SOURCE, context, { filename: 'public/sw.js' });

  return {
    cacheBuckets,
    extractSameOriginAssetUrls: context.extractSameOriginAssetUrls as (
      htmlText: string,
      baseUrl: string,
    ) => string[],
    isHashedBuildAsset: context.isHashedBuildAsset as (
      pathname: string,
      scopePath: string,
    ) => boolean,
    async dispatchInstall() {
      const waitUntilPromises: Promise<unknown>[] = [];
      const event = {
        waitUntil(p: Promise<unknown>) {
          waitUntilPromises.push(p);
        },
      };
      for (const fn of listeners.get('install') ?? []) fn(event);
      await Promise.all(waitUntilPromises);
    },
    async dispatchFetch(req: Request) {
      const waitUntilPromises: Promise<unknown>[] = [];
      const event: MockFetchEvent = {
        request: req,
        responsePromise: null,
        waitUntilPromises,
        respondWith(res) {
          this.responsePromise = Promise.resolve(res);
        },
        waitUntil(p) {
          waitUntilPromises.push(p);
        },
      };
      for (const fn of listeners.get('fetch') ?? []) fn(event);
      const response = event.responsePromise ? await event.responsePromise : null;
      await Promise.all(waitUntilPromises);
      return response;
    },
  };
}

function buildHtmlForGeneration(gen: string, extraLazyChunks: string[]): string {
  const allAssets = [
    `./assets/index-${gen}.js`,
    `./assets/vendor-react-${gen}.js`,
    `./assets/index-${gen}.css`,
    ...extraLazyChunks.map((name) => `./assets/${name}-${gen}.js`),
  ];
  return [
    '<!doctype html><html><head>',
    `<script type="module" crossorigin src="./assets/index-${gen}.js"></script>`,
    `<link rel="modulepreload" crossorigin href="./assets/vendor-react-${gen}.js">`,
    `<link rel="stylesheet" href="./assets/index-${gen}.css">`,
    `<script src="https://accounts.google.com/gsi/client" async></script>`,
    `<meta name="trackmyorder-precache-assets" content="${allAssets.join(',')}" />`,
    '</head><body><div id="root"></div></body></html>',
  ].join('\n');
}

describe('Service Worker Code-Split Precache, Offline Lazy Loading & Rolling Deploy Safety', () => {
  it('extracts both initial and on-demand lazy ./assets/* chunks while ignoring cross-origin and data URLs', () => {
    const harness = createServiceWorkerHarness({
      scopeUrl: 'https://ddddzh.github.io/track-my-order/',
      fetchImpl: async () => new Response('ok'),
    });

    const html = buildHtmlForGeneration('v1', [
      'EntitiesManagerPanel',
      'ShareWorkspaceModal',
      'DatabaseInspector',
      'OnboardingSvgGuides',
    ]);
    const extracted = harness.extractSameOriginAssetUrls(
      html,
      'https://ddddzh.github.io/track-my-order/',
    );

    expect(extracted).toEqual([
      'https://ddddzh.github.io/track-my-order/assets/index-v1.js',
      'https://ddddzh.github.io/track-my-order/assets/vendor-react-v1.js',
      'https://ddddzh.github.io/track-my-order/assets/index-v1.css',
      'https://ddddzh.github.io/track-my-order/assets/EntitiesManagerPanel-v1.js',
      'https://ddddzh.github.io/track-my-order/assets/ShareWorkspaceModal-v1.js',
      'https://ddddzh.github.io/track-my-order/assets/DatabaseInspector-v1.js',
      'https://ddddzh.github.io/track-my-order/assets/OnboardingSvgGuides-v1.js',
    ]);
    expect(
      harness.isHashedBuildAsset(
        '/track-my-order/assets/ShareWorkspaceModal-v1.js',
        '/track-my-order/',
      ),
    ).toBe(true);
    expect(harness.isHashedBuildAsset('/other-repo/assets/index-v1.js', '/track-my-order/')).toBe(
      false,
    );
  });

  it('pre-caches lazy chunks on install, serves them offline, preserves N-1 + N across deploys, and aborts atomically on partial deploy 404', async () => {
    const scopeUrl = 'https://ddddzh.github.io/track-my-order/';
    let activeGen = 'g1';
    let isOffline = false;
    let failChunkSubstring: string | null = null;

    const lazyNames = ['ShareWorkspaceModal', 'DatabaseInspector', 'SetupGuidePanel'];

    const harness = createServiceWorkerHarness({
      scopeUrl,
      fetchImpl: async (req) => {
        if (isOffline) {
          throw new TypeError('Failed to fetch (offline)');
        }
        const url = new URL(req.url);
        if (failChunkSubstring && url.pathname.includes(failChunkSubstring)) {
          return new Response('Not Found', { status: 404 });
        }
        if (url.href === scopeUrl || url.pathname.endsWith('/index.html')) {
          return new Response(buildHtmlForGeneration(activeGen, lazyNames), {
            status: 200,
            headers: { 'Content-Type': 'text/html' },
          });
        }
        if (url.pathname.includes('/assets/')) {
          return new Response(`/* bundle:${url.pathname} */`, {
            status: 200,
            headers: { 'Content-Type': 'application/javascript' },
          });
        }
        return new Response('Not Found', { status: 404 });
      },
    });

    // 1. SW install pre-caches g1 HTML + all g1 lazy chunks
    await harness.dispatchInstall();

    // Go completely offline and request a dynamic lazy chunk that was never opened while online!
    isOffline = true;
    const offlineLazyRes = await harness.dispatchFetch(
      new Request(`${scopeUrl}assets/DatabaseInspector-g1.js`),
    );
    expect(offlineLazyRes?.status).toBe(200);
    expect(await offlineLazyRes?.text()).toContain('DatabaseInspector-g1.js');

    // 2. Deploy g2 while online -> navigation serves cached g1 immediately and atomically pre-caches g2 in background
    isOffline = false;
    activeGen = 'g2';
    const navRes1 = await harness.dispatchFetch(
      new Request(scopeUrl, { headers: { Accept: 'text/html' } }),
    );
    expect(await navRes1?.text()).toContain('index-g1.js');

    const bucketAfterG2 = harness.cacheBuckets.get('trackmyorder-shell-v1')!;
    // Both g1 (open tab safety) and g2 (next reload) lazy chunks remain cached!
    expect(bucketAfterG2.has(`${scopeUrl}assets/ShareWorkspaceModal-g1.js`)).toBe(true);
    expect(bucketAfterG2.has(`${scopeUrl}assets/ShareWorkspaceModal-g2.js`)).toBe(true);

    // 3. Mid-deploy partial 404 on g3 lazy chunk -> atomic rollback keeps g2 HTML + g2 chunks intact!
    activeGen = 'g3';
    failChunkSubstring = 'SetupGuidePanel-g3.js';
    await harness.dispatchFetch(new Request(scopeUrl));
    const cachedHtmlDuringPartialDeploy = await bucketAfterG2.get(scopeUrl)?.clone().text();
    expect(cachedHtmlDuringPartialDeploy).toContain('index-g2.js');

    // 4. Deploy g3 completes cleanly -> g1 lazy chunks are pruned while g2 + g3 lazy chunks remain!
    failChunkSubstring = null;
    await harness.dispatchFetch(new Request(scopeUrl));
    expect(bucketAfterG2.has(`${scopeUrl}assets/ShareWorkspaceModal-g1.js`)).toBe(false);
    expect(bucketAfterG2.has(`${scopeUrl}assets/ShareWorkspaceModal-g2.js`)).toBe(true);
    expect(bucketAfterG2.has(`${scopeUrl}assets/ShareWorkspaceModal-g3.js`)).toBe(true);
  });

  it('keeps dynamic SW manifest icons in sync with public/manifest.json, verifies on-disk assets, and caches PNG/SVG shell icons offline', async () => {
    const scopeUrl = 'https://ddddzh.github.io/track-my-order/';
    let isOffline = false;
    const harness = createServiceWorkerHarness({
      scopeUrl,
      fetchImpl: async (req) => {
        if (isOffline) {
          throw new TypeError('Failed to fetch (offline)');
        }
        return new Response('icon-bytes', {
          status: 200,
          headers: { 'Content-Type': req.url.endsWith('.svg') ? 'image/svg+xml' : 'image/png' },
        });
      },
    });

    const staticManifest = JSON.parse(
      readFileSync(resolve(REPO_ROOT, 'public/manifest.json'), 'utf8'),
    ) as {
      icons: Array<{ src: string; sizes: string; type: string; purpose: string }>;
    };
    const indexHtml = readFileSync(resolve(REPO_ROOT, 'index.html'), 'utf8');

    // Every icon declared in public/manifest.json must exist in public/
    for (const icon of staticManifest.icons) {
      const fileName = icon.src.replace(/^\.\//, '');
      expect(existsSync(resolve(REPO_ROOT, 'public', fileName))).toBe(true);
    }

    // iOS Safari requires PNG apple-touch-icon (not SVG) and file must exist in public/
    expect(indexHtml).toContain('href="./apple-touch-icon.png"');
    expect(existsSync(resolve(REPO_ROOT, 'public/apple-touch-icon.png'))).toBe(true);
    expect(existsSync(resolve(REPO_ROOT, 'public/favicon-32.png'))).toBe(true);

    // Dynamic manifest served by SW must mirror public/manifest.json icon entries
    const dynamicRes = await harness.dispatchFetch(
      new Request(`${scopeUrl}manifest.json?open=tok123&name=Family`),
    );
    expect(dynamicRes?.status).toBe(200);
    const dynamicManifest = (await dynamicRes!.json()) as {
      icons: Array<{ src: string; sizes: string; type: string; purpose: string }>;
    };
    expect(dynamicManifest.icons).toEqual(
      staticManifest.icons.map((icon) => ({
        ...icon,
        src: new URL(icon.src, scopeUrl).href,
      })),
    );

    // Static PNG shell icon is cached via SWR and served cleanly offline
    const onlinePng = await harness.dispatchFetch(new Request(`${scopeUrl}icon-192.png`));
    expect(onlinePng?.status).toBe(200);
    isOffline = true;
    const offlinePng = await harness.dispatchFetch(new Request(`${scopeUrl}icon-192.png`));
    expect(offlinePng?.status).toBe(200);
    expect(await offlinePng?.text()).toBe('icon-bytes');
  });
});

describe('LazyBoundary Resilience & Frame-0 Cached Boot Synchronous Guarantee', () => {
  it('renders Suspense fallback while pending, resets rejected chunk promises cleanly for retry, and renders synchronously once resolved', async () => {
    let shouldFail = true;
    let loadAttempts = 0;
    const TestLazy = lazyComponent<{ label: string }>(
      async () => {
        loadAttempts += 1;
        if (shouldFail) {
          throw new Error('ChunkLoadError: simulated network drop');
        }
        return ({ label }) => createElement('div', { 'data-lazy-ok': 'true' }, label);
      },
      {
        eagerInTest: false,
        fallback: createElement('span', { 'data-lazy-pending': 'true' }, 'Loading panel'),
      },
    );

    // 1. Failed chunk fetch resets pending promise instead of caching permanent failure
    await expect(TestLazy.preload()).rejects.toThrow('ChunkLoadError');
    expect(loadAttempts).toBe(1);

    // 2. Network recovers -> next render shows Suspense fallback while in flight, then resolves cleanly
    shouldFail = false;
    const pendingHtml = renderToStaticMarkup(createElement(TestLazy, { label: 'Entities' }));
    expect(pendingHtml).toContain('data-lazy-pending="true"');

    await TestLazy.preload();
    expect(loadAttempts).toBe(2);
    const resolvedHtml = renderToStaticMarkup(createElement(TestLazy, { label: 'Entities' }));
    expect(resolvedHtml).toContain('data-lazy-ok="true"');
    expect(resolvedHtml).toContain('Entities');
  });

  it('keeps Frame-0 cold start 100% synchronous with zero loading skeleton flash for cached workspaces', () => {
    const seed = createSeedDemoDatabase();
    useAppStore.setState({
      isAuthenticated: true,
      activeTab: 'inbox',
      activeWorkspace: {
        id: 'sheet_frame0_test',
        name: 'Cached Tracker',
        mode: 'google',
        rootFolderId: 'fld_1',
        attachmentsFolderId: 'fld_att',
        imagesFolderId: 'fld_img',
        canEdit: true,
        lastOpenedAt: '2026-12-15T00:00:00.000Z',
      },
      snapshot: seed,
      baseSnapshot: seed,
      isHydratingCache: false,
      syncMeta: createEmptySyncMeta(),
      selectedOrderId: null,
      activeShipmentId: null,
      activeReturnId: null,
      newOrderSheetOpen: false,
      shareModalOpen: false,
    });

    const frame0Html = renderToStaticMarkup(createElement(App));
    expect(frame0Html).toContain('data-inbox-view="true"');
    expect(frame0Html).not.toContain('aria-busy="true"');
  });
});
