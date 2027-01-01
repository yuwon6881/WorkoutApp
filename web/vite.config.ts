import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { readFileSync } from 'node:fs';
import { featureCss } from './scripts/feature-css';
import { overviewModules } from './scripts/overview-chunk';
import { pageParts } from './scripts/page-parts';
import { preloadLatinFont } from './scripts/preload-latin-font';
import { bootShell } from './scripts/boot-shell';
import { assetResponsePlugin } from './scripts/static-asset-cache';
import { hoverMedia } from './scripts/hover-media';

const packageVersion = (JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }).version;
const buildRevision = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? process.env.GITHUB_SHA?.slice(0, 7) ?? 'local';

// In production Vercel rewrites /api to Cloud Run. Locally the same paths are proxied so the
// browser always talks to one origin and the session cookie stays first-party.
const apiTarget = process.env.WORKOUT_API ?? 'http://127.0.0.1:5183';
// The shell's tab paths (app/useTabNavigation.ts) serve index.html, as vercel.json does in
// production. Everything else keeps the multi-page behaviour: an unknown path is a real 404.
const tabPaths = /^\/(?:settings(?:\/[a-z]+)?|workouts|muscles|exercises|import)\/?(?:[?#].*)?$/;
// Returns nothing on purpose: a function returned from these hooks is run as a later middleware.
function serveTabShell(server: { middlewares: { use: (handler: (req: { url?: string }, res: unknown, next: () => void) => void) => void } }): void {
  server.middlewares.use((req, _res, next) => {
    if (req.url && tabPaths.test(req.url)) req.url = '/index.html';
    next();
  });
}
const tabShell: Plugin = {
  name: 'workout-tab-shell',
  configureServer: serveTabShell,
  configurePreviewServer: serveTabShell
};
const proxy = { '/api': { target: apiTarget, changeOrigin: false }, '/health': { target: apiTarget, changeOrigin: false } };

let overview: Set<string> | null = null;

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(`${packageVersion}+${buildRevision}`) },
  appType: 'mpa',
  // Hover styles apply only where a pointer can hover, so a tap never leaves one lit (scripts/hover-media.ts).
  css: { postcss: { plugins: [hoverMedia()] } },
  server: {
    proxy,
    watch: {
      ignored: ['**/artifacts/**', '**/test-results/**', '**/playwright-report/**']
    }
  },
  preview: { proxy },
  build: {
    // These surfaces only execute inside the APK, whose dependencies are already bundled.
    modulePreload: { resolveDependencies: (filename, dependencies) => /\/nativeBridge-/.test(filename) ? [] : dependencies },
    outDir: process.env.WORKOUT_BUILD_DIRECTORY || 'dist',
    // Even small font subsets must stay same-origin files for font-src 'self'.
    assetsInlineLimit: filePath => /\.(?:woff2?|ttf|otf)$/i.test(filePath) ? false : undefined,
    minify: 'terser',
    terserOptions: { compress: { passes: 2 } },
    target: 'es2022',
    rollupOptions: {
      output: {
        // Only what is named here moves; what it needs stays where the app's first file already has it.
        onlyExplicitManualChunks: true,
        manualChunks(id, graph) {
          const normalized = id.replaceAll('\\', '/');
          if (normalized.includes('/node_modules/firebase/') || normalized.includes('/node_modules/@firebase/'))
            return 'firebase-push';
          overview ??= overviewModules(graph);
          // Named as the page it is, like every other page's file.
          return overview.has(id) ? 'Dashboard' : undefined;
        }
      }
    }
  },
  plugins: [featureCss(), react(), preloadLatinFont(), bootShell(), pageParts(), tabShell, VitePWA({
    // The app registers the worker itself (app/useAppUpdate.ts) and offers updates when idle.
    registerType: 'prompt',
    injectRegister: false,
    includeAssets: ['favicon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png', 'badge-96.png', 'rest-alert-sw.js'],
    manifest: {
      id: '/', name: 'Workout', short_name: 'Workout',
      description: 'Plan, train, and track your lifting. Your training is saved to your account.',
      theme_color: '#09090C', background_color: '#09090C', display: 'standalone', start_url: '/', scope: '/',
      orientation: 'portrait', categories: ['health', 'fitness', 'sports'],
      // A maskable icon is cropped to a circle or squircle, so it carries its own padded artwork
      // instead of sharing the "any" icon, whose glyph would be clipped.
      icons: [
        { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
      ],
      // Long-press the home-screen icon to jump straight in. /?start=today opens today's workout.
      shortcuts: [
        { name: "Start today's workout", short_name: 'Train', url: '/?start=today', icons: [{ src: '/icon-192.png', sizes: '192x192' }] },
        { name: 'Workouts', url: '/workouts', icons: [{ src: '/icon-192.png', sizes: '192x192' }] },
        { name: 'Muscle coverage', short_name: 'Muscles', url: '/muscles', icons: [{ src: '/icon-192.png', sizes: '192x192' }] }
      ]
    },
    workbox: {
      navigateFallback: '/index.html',
      // Only the static shell is precached. Training data is never cached: an API request must
      // reach the server or fail visibly, and must never be answered with the SPA document.
      // App Link (`/open`) redirects and asset links are answered by hosting, never by the shell.
      navigateFallbackDenylist: [/^\/assets\//, /^\/api\//, /^\/health$/, /^\/open(?:\/|$)/, /^\/\.well-known\//],
      globPatterns: ['**/*.{js,css,html,png,svg,woff2}'],
      globIgnores: ['**/assets/firebase-push-*.js',
        // Geist's Cyrillic and Vietnamese subsets load only for text that needs them, so they
        // are fetched on demand rather than installed with the shell.
        '**/assets/geist-cyrillic*', '**/assets/geist-vietnamese*', '**/assets/*-wght-italic*'],
      // The rest-timer notification needs a click handler in the worker itself. It is imported
      // rather than hand-written as a whole worker so Workbox keeps owning the precache.
      importScripts: ['rest-alert-sw.js'],
      cleanupOutdatedCaches: true,
      runtimeCaching: [{
        urlPattern: ({ url, sameOrigin }) => sameOrigin && /^\/assets\/[^/]+\.(?:js|css)$/.test(url.pathname),
        handler: 'CacheFirst',
        options: { cacheName: 'workout-static-assets-v1', plugins: [assetResponsePlugin],
          expiration: { maxEntries: 128, maxAgeSeconds: 30 * 24 * 60 * 60 } }
      }, {
        urlPattern: ({ url, sameOrigin }) => sameOrigin && /^\/assets\/[^/]+\.(?:woff2?|ttf|otf)$/.test(url.pathname),
        handler: 'CacheFirst',
        options: { cacheName: 'workout-static-fonts-v1', plugins: [assetResponsePlugin],
          expiration: { maxEntries: 24, maxAgeSeconds: 365 * 24 * 60 * 60 } }
      }],
      // The registration helper reloads only after the requested worker takes control.
      clientsClaim: true
    }
  })]
});
