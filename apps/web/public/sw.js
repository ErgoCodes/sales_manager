// Service worker of the installed app. It stores only the offline page and its assets: pages and data carry
// private business information, so they always come from the network and nothing remains after a logout.
const CACHE = 'sales-manager-offline-v1';
const OFFLINE_URL = '/offline.html';
const ASSETS = [OFFLINE_URL, '/offline.css', '/icons/icon-192.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.mode === 'navigate' && request.method === 'GET') {
    event.respondWith(fetch(request).catch(() => caches.match(OFFLINE_URL)));
    return;
  }
  // The offline page's own assets; everything else goes to the network untouched.
  const { origin, pathname } = new URL(request.url);
  if (origin === self.location.origin && ASSETS.includes(pathname)) {
    event.respondWith(fetch(request).catch(() => caches.match(pathname)));
  }
});
