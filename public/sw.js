const SHELL_CACHE_NAME = 'contacts-tree-shell-v2';
const ASSETS_CACHE_NAME = 'contacts-tree-assets-v2';
const ACTIVE_CACHE_NAMES = [SHELL_CACHE_NAME, ASSETS_CACHE_NAME];
const MAX_ASSET_CACHE_ENTRIES = 60;

const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/theme-init.js',
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

const NEVER_CACHE_HOSTS = [
  'googleapis.com',
  'google.com',
  'firebaseio.com',
  'firebaseapp.com',
  'gstatic.com',
  'api.github.com',
  'bsky.app',
  'githubusercontent.com',
];

const CACHEABLE_STATIC_DESTINATIONS = new Set(['script', 'style', 'image', 'font', 'manifest']);

function isNeverCacheHost(hostname) {
  const normalized = String(hostname || '')
    .toLowerCase()
    .replace(/\.+$/, '');
  return NEVER_CACHE_HOSTS.some(
    (blockedHost) => normalized === blockedHost || normalized.endsWith(`.${blockedHost}`),
  );
}

function shouldBypassCache(request, requestUrl) {
  if (request.method !== 'GET') {
    return true;
  }
  if (requestUrl.origin !== self.location.origin) {
    return true;
  }
  if (isNeverCacheHost(requestUrl.hostname)) {
    return true;
  }
  if (requestUrl.pathname === '/sw.js' || requestUrl.pathname.startsWith('/__/')) {
    return true;
  }
  if (request.cache === 'no-store') {
    return true;
  }
  if (
    request.headers &&
    typeof request.headers.has === 'function' &&
    request.headers.has('authorization')
  ) {
    return true;
  }
  return false;
}

function readContentType(response) {
  return response && response.headers && typeof response.headers.get === 'function'
    ? String(response.headers.get('content-type') || '').toLowerCase()
    : '';
}

function isCacheableStaticResponse(response) {
  if (!response || !response.ok || response.type !== 'basic') {
    return false;
  }
  const cacheControl =
    response.headers && typeof response.headers.get === 'function'
      ? String(response.headers.get('cache-control') || '').toLowerCase()
      : '';
  if (cacheControl.includes('no-store') || cacheControl.includes('private')) {
    return false;
  }
  return true;
}

// Reject HTML SPA fallback responses from being cached under /assets/* or other non-navigation static keys.
function isCacheableNonHtmlStaticResponse(response) {
  if (!isCacheableStaticResponse(response)) {
    return false;
  }
  const contentType = readContentType(response);
  if (contentType.includes('text/html') || contentType.includes('application/xhtml+xml')) {
    return false;
  }
  return true;
}

function createOfflineResponse() {
  return new Response('Sin conexión. Abrí Contacts Tree cuando recuperes internet.', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

async function trimCache(cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length <= maxEntries) {
    return;
  }
  const overflowCount = keys.length - maxEntries;
  await Promise.all(keys.slice(0, overflowCount).map((key) => cache.delete(key)));
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((cacheNames) =>
        Promise.all(
          cacheNames
            .filter((name) => !ACTIVE_CACHE_NAMES.includes(name))
            .map((name) => caches.delete(name)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  let requestUrl;
  try {
    requestUrl = new URL(request.url);
  } catch {
    return;
  }

  if (shouldBypassCache(request, requestUrl)) {
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const contentType = readContentType(response);
          if (
            isCacheableStaticResponse(response) &&
            (!contentType || contentType.includes('text/html'))
          ) {
            const copy = response.clone();
            void caches.open(SHELL_CACHE_NAME).then((cache) => cache.put('/index.html', copy));
          }
          return response;
        })
        .catch(async () => {
          const cachedShell = await caches.match('/index.html');
          return cachedShell || createOfflineResponse();
        }),
    );
    return;
  }

  // Immutable hashed Vite bundles use Cache-First with bounded eviction.
  if (requestUrl.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.open(ASSETS_CACHE_NAME).then(async (cache) => {
        const cachedAsset = await cache.match(request);
        if (cachedAsset) {
          return cachedAsset;
        }
        try {
          const networkResponse = await fetch(request);
          if (isCacheableNonHtmlStaticResponse(networkResponse)) {
            await cache.put(request, networkResponse.clone());
            void trimCache(ASSETS_CACHE_NAME, MAX_ASSET_CACHE_ENTRIES);
          }
          return networkResponse;
        } catch {
          return createOfflineResponse();
        }
      }),
    );
    return;
  }

  const isKnownStaticAsset =
    CACHEABLE_STATIC_DESTINATIONS.has(request.destination) ||
    requestUrl.pathname.startsWith('/icons/') ||
    requestUrl.pathname === '/manifest.webmanifest';

  if (!isKnownStaticAsset) {
    return;
  }

  event.respondWith(
    caches.open(SHELL_CACHE_NAME).then(async (cache) => {
      const cachedResponse = await cache.match(request);
      const networkFetch = fetch(request)
        .then((response) => {
          if (isCacheableNonHtmlStaticResponse(response)) {
            void cache.put(request, response.clone());
          }
          return response;
        })
        .catch(() => cachedResponse || createOfflineResponse());

      return cachedResponse ?? networkFetch;
    }),
  );
});
