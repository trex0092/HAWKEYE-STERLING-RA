/* Hawkeye Sterling — service worker.
   Makes the three on-device screens installable and offline-capable WITHOUT
   changing the app's privacy posture: it caches only the static app shell
   (HTML + manifest + icons + the Advisor's reference data) served from this
   origin. It never caches API responses (Netlify functions are bypassed) and
   never touches the user's risk data, which lives in localStorage on-device.

   Strategy:
     • navigations  → network-first, fall back to cached page then index.html
                      (fresh when online, fully usable offline);
     • same-origin static GET → stale-while-revalidate;
     • cross-origin and non-GET → passthrough (never cached; the app is
       strictly same-origin — fonts are self-hosted under assets/fonts/);
     • Netlify functions (/.netlify/) → always network, never cached.
   Bump CACHE to invalidate the old shell on the next visit. */

const CACHE = 'hsra-shell-v7';
const SHELL = [
  './',
  './index.html',
  './console.html',
  './advisor.html',
  // Legal pages: offline, a navigation to a page missing from the cache falls back
  // to index.html, so the Privacy and Terms footer links would open the wrong page.
  './privacy-policy.html',
  './terms.html',
  './legal-footer.js',
  './manifest.webmanifest',
  './sw-register.js',
  './i18n.js',
  // Page logic + stylesheets — without these the cached HTML loads offline but
  // renders unstyled and inert (the deferred <script>/<link> would 404). Precache
  // them so a first-time offline visit is actually usable. Self-hosted fonts are
  // intentionally NOT precached (24 files); they fall back to the system stack
  // offline via fonts.css and are stale-while-revalidate cached once seen online.
  './app.js',
  './telemetry.js',
  './console.js',
  './advisor.js',
  './app.css',
  './console.css',
  './advisor.css',
  './fonts.css',
  './assets/super-data.js',
  './assets/icon.svg',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/icon-512-maskable.png',
  './assets/apple-touch-icon-180.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Cache individually so one missing optional asset never fails the install.
    await Promise.all(SHELL.map((url) => cache.add(url).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Never cache serverless function calls or cross-origin requests (the app
  // is strictly same-origin; anything cross-origin is not ours to cache).
  if (url.origin !== self.location.origin) return;
  if (url.pathname.includes('/.netlify/')) return;

  // Navigations: network-first, offline fallback to cached page / index.
  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(req);
        // Only cache a successful page — never poison the shell with a 404/500/
        // maintenance or redirect interstitial (mirrors the static-GET guard
        // below). A non-OK page is returned to the user but not stored.
        if (fresh && fresh.ok) {
          const cache = await caches.open(CACHE);
          // Keep the cache write alive after the response is delivered.
          event.waitUntil(cache.put(req, fresh.clone()).catch(() => {}));
        }
        return fresh;
      } catch (_) {
        return (await caches.match(req)) || (await caches.match('./index.html')) || Response.error();
      }
    })());
    return;
  }

  // All JavaScript must be NETWORK-FIRST, not just a short list of root scripts.
  // assets/super-data.js, telemetry.js and any new same-origin JS module must
  // agree with the network-first HTML and app.js on the first post-update visit.
  // The browser-loaded country suggestion JSON also needs current-version
  // precedence, while the cache remains a documented offline fallback.
  const currentReferenceData = url.pathname.endsWith('/data/country-score-suggested.json');
  if (url.pathname.endsWith('.js') || url.pathname.endsWith('.mjs') || currentReferenceData) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const fresh = await fetch(req);
        if (fresh && fresh.ok) {
          event.waitUntil(cache.put(req, fresh.clone()).catch(() => {}));
        }
        return fresh;
      } catch (_) {
        return (await cache.match(req)) || Response.error();
      }
    })());
    return;
  }

  // Other same-origin static GETs (CSS, fonts, icons): stale-while-revalidate.
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(req);
    const network = fetch(req).then((res) => {
      if (res && res.ok) {
        event.waitUntil(cache.put(req, res.clone()).catch(() => {}));
      }
      return res;
    }).catch(() => null);
    // Without waitUntil, returning a cached response can end the fetch event
    // before its background network revalidation even starts or finishes.
    if (cached) event.waitUntil(network);
    return cached || (await network) || Response.error();
  })());
});
