// public/sw.js
// Golden Grace Legacy & Honey - Hardened Offline Service Worker

const STATIC_CACHE = 'golden-grace-static-v2';
const RUNTIME_CACHE = 'golden-grace-runtime-v2';
const ACTIVE_CACHES = new Set([STATIC_CACHE, RUNTIME_CACHE]);

const PRECACHE_ASSETS = ['/', '/index.html', '/favicon.svg', '/site.webmanifest'];

const OFFLINE_FALLBACK_HTML =
  '<!doctype html><html lang="en-ZA"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline • Golden Grace</title><body style="background:#050505;color:#fff;font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;text-align:center"><main><h1 style="color:#f59e0b;margin:0 0 12px">Offline Reserve</h1><p style="color:#d1d5db;max-width:420px;margin:0">Reconnect to complete checkout or refresh the Golden Grace harvest catalogue.</p></main></body></html>';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(STATIC_CACHE).then((cache) => cache.addAll(PRECACHE_ASSETS)));
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(
          cacheNames.filter((name) => !ACTIVE_CACHES.has(name)).map((name) => caches.delete(name))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isStaticAssetPath(pathname) {
  return (
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/images/') ||
    /\.(?:webp|svg|png|jpe?g|ico)$/i.test(pathname)
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (
    request.method !== 'GET' ||
    !url.protocol.startsWith('http') ||
    url.origin !== self.location.origin ||
    url.hostname.endsWith('supabase.co') ||
    url.pathname.startsWith('/api/')
  ) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const copy = networkResponse.clone();
            caches.open(RUNTIME_CACHE).then((cache) => cache.put(request, copy));
          }
          return networkResponse;
        })
        .catch(async () => {
          const cached = (await caches.match(request)) || (await caches.match('/'));
          return (
            cached ||
            new Response(OFFLINE_FALLBACK_HTML, {
              status: 503,
              headers: { 'Content-Type': 'text/html; charset=utf-8' },
            })
          );
        })
    );
    return;
  }

  if (isStaticAssetPath(url.pathname)) {
    event.respondWith(
      caches.match(request).then((cachedResponse) => {
        if (cachedResponse) return cachedResponse;
        return fetch(request)
          .then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              const copy = networkResponse.clone();
              caches.open(RUNTIME_CACHE).then((cache) => cache.put(request, copy));
            }
            return networkResponse;
          })
          .catch(() => caches.match('/favicon.svg'));
      })
    );
  }
});
