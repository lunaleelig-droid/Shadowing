/* somedaytalks 쉐도잉 — Service Worker (offline app shell, scope ./)
 *
 * This file sits at the repository root of lunaleelig-droid/Shadowing, so its
 * scope is the site root (https://lunaleelig-droid.github.io/Shadowing/).
 * Every path is relative to this file (`./`), so the app works at any subpath.
 *
 * Playback: OS TTS (speechSynthesis) by default, or Deepgram Aura-2 streaming TTS over
 * WebSocket when the user enters their own API key. The app ships no audio files (0KB),
 * and the service worker never caches audio or Deepgram requests (they are cross-origin,
 * so the fetch handler below ignores them).
 *
 * Bump CACHE_VERSION after deploying new files so phones pick up the update.
 * On activate every other `someday-shadowing-*` cache is deleted, which also
 * wipes the retired v1.1.x neural-MP3 caches (audio/*.mp3) still sitting on
 * phones from earlier versions.
 */
const CACHE_VERSION = "v1.3.0";
const CACHE_PREFIX = "someday-shadowing-";
const CACHE_NAME = CACHE_PREFIX + CACHE_VERSION;

const APP_SHELL = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./articles.js",
  "./manifest.webmanifest",
  "./icon-192.png",
  "./icon-512.png",
  "./icon-maskable-512.png",
  "./apple-touch-icon.png"
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys
          .filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map(key => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // only our own files
  if (!url.pathname.startsWith(new URL("./", self.location.href).pathname)) return; // only under our scope

  // Page navigations: cached shell first (cache-first), then network.
  if (req.mode === "navigate") {
    event.respondWith(
      caches.match("./index.html").then(cached => {
        if (cached) return cached;
        return fetch(req).then(res => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then(cache => cache.put("./index.html", copy));
          }
          return res;
        });
      }).catch(() => caches.match("./index.html"))
    );
    return;
  }

  // Everything else: cache-first, fill the cache on a miss.
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(cached => {
      if (cached) return cached;
      return fetch(req).then(res => {
        if (res && res.status === 200 && res.type === "basic") {
          const copy = res.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(req, copy));
        }
        return res;
      }).catch(() => Response.error());
    })
  );
});
