/* somedaytalks 쉐도잉 — Service Worker (offline app shell, scope ./)
 *
 * This file sits at the repository root of lunaleelig-droid/Shadowing, so its
 * scope is the site root (https://lunaleelig-droid.github.io/Shadowing/).
 * Every path is relative to this file (`./`), so the app works at any subpath.
 *
 * v1.3.3: CACHE_VERSION bump for the sentence-boundary fix (the next sentence no longer starts
 *   from the previous sentence's media buffer - see MediaAudioOutput in app.js).
 *
 * v1.3.2: CACHE_VERSION bump for the ↻ refresh button, and a message listener so a
 * waiting worker can be told to take over right away (SKIP_WAITING).
 *
 * v1.3.1: NETWORK-FIRST for our own files. The phone was keeping an old cached
 * index.html while a newer app.js (or the opposite) was in the cache, so a tap on
 * 재생 could land on a page that no longer matched the script. Now every same-origin
 * GET under our scope goes to the network first (with a short timeout) and only falls
 * back to the cache when the phone is offline or the network is unusable. The fresh
 * response is written back to the cache so the offline copy stays current.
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
const CACHE_VERSION = "v1.3.3";
const CACHE_PREFIX = "someday-shadowing-";
const CACHE_NAME = CACHE_PREFIX + CACHE_VERSION;
const NETWORK_TIMEOUT_MS = 4000;

const APP_SHELL = [
  "./",
  "./index.html",
  "./styles.css?v=133",
  "./app.js?v=133",
  "./articles.js?v=133",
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

// v1.3.2: the ↻ refresh button asks a waiting worker to take over immediately.
self.addEventListener("message", event => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

// Network first; resolves with the cached copy when the network fails or is slower than
// NETWORK_TIMEOUT_MS. A late network response still refreshes the cache.
function networkFirst(req, cacheKey) {
  return caches.open(CACHE_NAME).then(cache => {
    return cache.match(cacheKey || req, { ignoreSearch: true }).then(cached => {
      return new Promise(resolve => {
        let settled = false;
        const AC = (typeof AbortController !== "undefined") ? AbortController : null;
        const controller = AC ? new AC() : null;
        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          if (controller) { try { controller.abort(); } catch (e) {} }
          resolve(cached || Response.error());
        }, NETWORK_TIMEOUT_MS);

        let request;
        try {
          if (controller && req.mode === "navigate") {
            request = new Request(req.url, { signal: controller.signal, cache: "no-cache" });
          } else if (controller) {
            request = new Request(req, { signal: controller.signal });
          } else {
            request = req;
          }
        } catch (e) {
          request = req;
        }

        fetch(request).then(res => {
          if (res && res.ok) {
            const copy = res.clone();
            cache.put(cacheKey || req, copy).catch(() => {});
          }
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          // NB: do not abort here on success - aborting the signal would cancel the response
          // body we are about to hand back to the page (ERR_FAILED).
          if (res && res.ok) resolve(res);
          else resolve(cached || res);
        }, () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(cached || Response.error());
        });
      });
    });
  }).catch(() => Response.error());
}

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // only our own files
  if (!url.pathname.startsWith(new URL("./", self.location.href).pathname)) return; // only under our scope

  // Page navigations always resolve to index.html; everything else keeps its own URL.
  if (req.mode === "navigate") {
    event.respondWith(networkFirst(req, "./index.html"));
    return;
  }

  // Same-origin app files: network first (fresh HTML/JS/CSS), cache as the offline fallback.
  event.respondWith(networkFirst(req));
});
