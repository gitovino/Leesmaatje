const CACHE_NAME = 'leesmaatje-lezen-v15.14';
const LEGACY_CACHES = ['leesmaatje-finale-v7', 'leesmaatje-quiz-v8', 'leesmaatje-quiz-v9', 'leesmaatje-lezen-v10', 'leesmaatje-lezen-v11', 'leesmaatje-lezen-v12', 'leesmaatje-lezen-v13', 'leesmaatje-lezen-v14', 'leesmaatje-lezen-v15', 'leesmaatje-lezen-v15.1', 'leesmaatje-lezen-v15.2', 'leesmaatje-lezen-v15.3', 'leesmaatje-lezen-v15.4', 'leesmaatje-lezen-v15.5', 'leesmaatje-lezen-v15.6', 'leesmaatje-lezen-v15.7', 'leesmaatje-lezen-v15.8', 'leesmaatje-lezen-v15.9', 'leesmaatje-lezen-v15.10', 'leesmaatje-lezen-v15.11', 'leesmaatje-lezen-v15.12', 'leesmaatje-lezen-v15.13'];
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await cache.addAll(['./', './index.html', './manifest.json', './local-quiz.js'].map(url => new Request(url, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    await Promise.all(LEGACY_CACHES.map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(fetch(request, request.mode === 'navigate' ? { cache: 'no-cache' } : undefined).catch(async () => {
    const cache = await caches.open(CACHE_NAME);
    return (await cache.match(request)) || (request.mode === 'navigate' && await cache.match('./index.html')) || Response.error();
  }));
});
