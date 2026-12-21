import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

function readPackageVersion(): string {
  const raw = readFileSync(new URL('./package.json', import.meta.url), 'utf8');
  const parsed = JSON.parse(raw) as { version?: unknown };
  return typeof parsed.version === 'string' && parsed.version.trim()
    ? parsed.version.trim()
    : '0.0.0';
}

const APP_VERSION = readPackageVersion();

/**
 * Injects a zero-runtime-overhead `<meta name="trackmyorder-precache-assets" ...>` manifest of all
 * emitted `./assets/*.{js,css}` chunks into `dist/index.html` so `public/sw.js` can atomically
 * pre-cache and prune both initial App-Shell bundles and on-demand lazy chunks across deploys.
 */
function swBuildAssetsManifestPlugin(): Plugin {
  return {
    name: 'trackmyorder-sw-build-assets',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml: {
      enforce: 'post',
      transform(html, ctx) {
        if (!ctx.bundle) return html;
        const assetUrls = Object.keys(ctx.bundle)
          .filter((fileName) => fileName.startsWith('assets/') && /\.(js|css)$/.test(fileName))
          .sort()
          .map((fileName) => `./${fileName}`);
        if (assetUrls.length === 0) return html;
        const metaTag = `    <meta name="trackmyorder-precache-assets" content="${assetUrls.join(',')}" />\n`;
        return html.replace('</head>', `${metaTag}  </head>`);
      },
    },
  };
}

// Use relative base so builds work cleanly on any GitHub Pages repository subpath
export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(APP_VERSION),
  },
  plugins: [react(), swBuildAssetsManifestPlugin()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/')) {
            if (
              id.includes('/react/') ||
              id.includes('/react-dom/') ||
              id.includes('/scheduler/') ||
              id.includes('/zustand/') ||
              id.includes('/use-sync-external-store/')
            ) {
              return 'vendor-react';
            }
            if (id.includes('/lucide-react/')) {
              return 'vendor-icons';
            }
          }
          if (id.includes('/src/i18n/')) {
            return 'i18n';
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: false,
  },
  test: {
    setupFiles: ['./src/lib/__tests__/vitestStorageBootstrap.ts'],
  },
});
