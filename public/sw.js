// CACHE_NAME is substituted at build time (see ../build.mjs) with a hash of
// the actual built assets, so every real change gets a new cache name --
// the existing `activate` cleanup below then actually deletes the old one,
// instead of silently reusing a stale cache forever under an unchanging name.
const CACHE_NAME = 'pmd-tools-pwa-__BUILD_ID__';
const ASSETS_TO_CACHE = [
  './',
  './index.html',
  './app.js',
  './styles.css',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS_TO_CACHE)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Network-first: always try to get the latest when online (this app ships
// real updates often), only falling back to the cached copy when the
// network request fails -- e.g. truly offline. A successful network
// response also refreshes the cache, so the offline fallback stays current.
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') {
    return;
  }
  event.respondWith(
    fetch(event.request, { cache: 'no-store' })
      .then((response) => {
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        return response;
      })
      .catch(() => caches.match(event.request)),
  );
});
