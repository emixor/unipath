/*
 * UniPath service worker — the offline safety net for 3G students.
 *
 * Strategy (deliberately conservative):
 *   - navigations (page loads): network-first → cached copy → /offline.html
 *   - static assets (/_next/static, fonts, icons): cache-first (immutable)
 *   - API calls (/api/*): network only, NEVER cached (live data is the truth)
 *   - everything else: pass through untouched
 *
 * Caches are versioned by CACHE_VERSION; old caches are deleted on activate.
 */

const CACHE_VERSION = "unipath-v1";
const SHELL_CACHE = `${CACHE_VERSION}-shell`;
const PAGE_CACHE = `${CACHE_VERSION}-pages`;
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const OFFLINE_URL = "/offline.html";
const MAX_PAGES = 24;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll([OFFLINE_URL, "/icon.svg", "/manifest.webmanifest"])).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => !k.startsWith(CACHE_VERSION)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function trimCache(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length > max) {
    for (const key of keys.slice(0, keys.length - max)) await cache.delete(key);
  }
}

function isStatic(url) {
  return (
    url.pathname.startsWith("/_next/static/") ||
    url.pathname === "/icon.svg" ||
    url.pathname === "/manifest.webmanifest" ||
    /\.(woff2?|ttf|otf|png|jpe?g|webp|svg|ico)$/i.test(url.pathname)
  );
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Never intercept live data or the socket relay — a cached answer would be a lie.
  if (url.pathname.startsWith("/api/")) return;
  if (url.pathname.startsWith("/_next/webpack-hmr")) return;

  // Page navigations: try the network first so the app is always fresh when
  // online; fall back to the last good copy, then to the offline page.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(PAGE_CACHE).then((cache) => { cache.put(req, copy); trimCache(PAGE_CACHE, MAX_PAGES); });
          }
          return res;
        })
        .catch(async () => {
          const cached = await caches.match(req, { ignoreSearch: true });
          if (cached) return cached;
          const shell = await caches.match(OFFLINE_URL);
          return shell || new Response("You are offline.", { status: 503, headers: { "Content-Type": "text/plain" } });
        }),
    );
    return;
  }

  // Immutable static assets: cache-first.
  if (isStatic(url)) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res && res.ok) {
              const copy = res.clone();
              caches.open(STATIC_CACHE).then((cache) => cache.put(req, copy));
            }
            return res;
          }),
      ),
    );
  }
  // Anything else: default browser behavior.
});
