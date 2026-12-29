/* somedaytalks 쉐도잉 — Service Worker (offline app shell, scope ./)
 *
 * This file sits at the repository root of lunaleelig-droid/Shadowing, so its
 * scope is the site root (https://lunaleelig-droid.github.io/Shadowing/).
 * Every path is relative to this file (`./`), so the app works at any subpath.
 *
 * Bump CACHE_VERSION after deploying new files so phones pick up the update.
 *
 * Neural MP3 audio (audio/*.mp3) is NOT pre-cached with the app shell: it is
 * cached on demand the first time a sentence is played, and any range request
 * (audio elements ask for `Range: bytes=...`) is answered from that cached
 * copy with a proper 206 Partial Content response. Deleting an article from
 * the library removes its cached MP3s via caches.delete()/cache.delete() in app.js.
 */
const CACHE_VERSION = "v1.1.1";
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

function isAudioRequest(url) {
  return /\/audio\/[^/]+\.mp3$/i.test(url.pathname);
}

function audioKey(url) {
  return url.origin + url.pathname;
}

async function handleAudio(request, url) {
  const key = audioKey(url);
  const cache = await caches.open(CACHE_NAME);
  let full = await cache.match(key);
  if (!full) {
    try {
      const net = await fetch(url.href, { cache: "no-store" });
      if (!net || net.status !== 200) return net || Response.error();
      await cache.put(key, net.clone());
      full = net;
    } catch (e) {
      return Response.error();
    }
  }
  const range = request.headers.get("range");
  if (!range) return full;
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  if (!m) return full;
  const buf = await full.arrayBuffer();
  const total = buf.byteLength;
  let start = m[1] ? parseInt(m[1], 10) : 0;
  let end = m[2] ? parseInt(m[2], 10) : total - 1;
  if (isNaN(start) || isNaN(end)) start = 0, end = total - 1;
  end = Math.min(end, total - 1);
  if (start > end || start >= total) {
    return new Response(null, { status: 416, headers: { "Content-Range": "bytes */" + total } });
  }
  const chunk = buf.slice(start, end + 1);
  return new Response(chunk, {
    status: 206,
    statusText: "Partial Content",
    headers: {
      "Content-Type": "audio/mpeg",
      "Content-Range": "bytes " + start + "-" + end + "/" + total,
      "Content-Length": String(chunk.byteLength),
      "Accept-Ranges": "bytes"
    }
  });
}

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // only our own files
  if (!url.pathname.startsWith(new URL("./", self.location.href).pathname)) return; // only under our scope

  // Neural MP3: on-demand cache (range-aware), never pre-cached.
  if (isAudioRequest(url)) {
    event.respondWith(handleAudio(req, url).catch(() => Response.error()));
    return;
  }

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
