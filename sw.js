/**
 * LittleVoice — 100% Offline-First Service Worker.
 * - Pre-caches all static app files so the app launches in Airplane Mode.
 * - Strictly blocks any cross-origin request; only serves same-origin cached assets.
 */

const CACHE_NAME = 'littlevoice-offline-v1';

const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './js/app.js',
  './js/cryAnalyzer.js',
  './js/demoSimulator.js',
  './js/recorder.js',
  './js/speechTracker.js',
  './js/storage.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Privacy guard: NEVER proxy or fetch cross-origin URLs
  if (url.origin !== self.location.origin) {
    event.respondWith(new Response('Blocked by LittleVoice Offline Guard', { status: 403 }));
    return;
  }

  // Cache-first for instant offline startup (works in Airplane Mode)
  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((cached) => {
      if (cached) {
        return cached;
      }
      return fetch(request)
        .then((response) => {
          if (response && response.ok && response.type === 'basic') {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return response;
        })
        .catch(() => {
          if (request.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return new Response('Offline', { status: 503 });
        });
    })
  );
});
