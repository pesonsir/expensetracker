'use strict';
// Opens the app from its saved copy, so it works offline, and refreshes that copy
// in the background. A new version therefore shows up the next time the app opens.
const CACHE = 'expensetracker-v1';
const FILES = ['./', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE)
    .then(cache => cache.addAll(FILES.map(file => new Request(file, { cache: 'no-cache' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  // Other sites on the same github.io address share this storage, so only touch our own.
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('expensetracker-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const key = event.request.mode === 'navigate' ? new URL('./', self.location).href : event.request.url;
  if (!FILES.some(file => new URL(file, self.location).href === key)) return;

  const fresh = fetch(key, { cache: 'no-cache' }).then(async response => {
    if (response.ok) await (await caches.open(CACHE)).put(key, response.clone());
    return response;
  });
  event.waitUntil(fresh.catch(() => {}));
  event.respondWith(caches.open(CACHE).then(cache => cache.match(key)).then(saved => saved || fresh));
});
