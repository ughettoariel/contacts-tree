import { describe, expect, it, vi } from 'vitest';
import serviceWorkerRaw from '../../public/sw.js?raw';

interface MockResponse {
  ok: boolean;
  status: number;
  type: ResponseType;
  headers: Headers;
  body: string;
  clone: () => MockResponse;
}

interface MockCache {
  addAll: ReturnType<typeof vi.fn>;
  put: ReturnType<typeof vi.fn>;
  match: ReturnType<typeof vi.fn>;
  keys: ReturnType<typeof vi.fn>;
  delete: ReturnType<typeof vi.fn>;
  entries: Map<string, MockResponse>;
}

function createMockResponse(
  body: string,
  options: {
    status?: number;
    type?: ResponseType;
    headers?: Record<string, string>;
  } = {},
): MockResponse {
  const status = options.status ?? 200;
  const type = options.type ?? 'basic';
  const headers = new Headers(options.headers ?? {});
  const response: MockResponse = {
    ok: status >= 200 && status < 300,
    status,
    type,
    headers,
    body,
    clone: () => createMockResponse(body, { status, type, headers: Object.fromEntries(headers.entries()) }),
  };
  return response;
}

function createServiceWorkerHarness(fetchImpl: ReturnType<typeof vi.fn>) {
  const listeners = new Map<string, (event: unknown) => void>();
  const cacheStores = new Map<string, MockCache>();

  function getOrCreateCache(name: string): MockCache {
    let store = cacheStores.get(name);
    if (!store) {
      const entries = new Map<string, MockResponse>();
      store = {
        entries,
        addAll: vi.fn(async (urls: string[]) => {
          for (const url of urls) {
            entries.set(url, createMockResponse(`cached:${url}`, { headers: { 'content-type': 'text/html' } }));
          }
        }),
        put: vi.fn(async (req: string | { url: string }, res: MockResponse) => {
          const key = typeof req === 'string' ? req : req.url;
          entries.set(key, res);
        }),
        match: vi.fn(async (req: string | { url: string }) => {
          const key = typeof req === 'string' ? req : req.url;
          return entries.get(key);
        }),
        keys: vi.fn(async () => Array.from(entries.keys()).map((url) => ({ url }))),
        delete: vi.fn(async (req: string | { url: string }) => {
          const key = typeof req === 'string' ? req : req.url;
          return entries.delete(key);
        }),
      };
      cacheStores.set(name, store);
    }
    return store;
  }

  const cachesApi = {
    open: vi.fn(async (name: string) => getOrCreateCache(name)),
    keys: vi.fn(async () => Array.from(cacheStores.keys())),
    delete: vi.fn(async (name: string) => cacheStores.delete(name)),
    match: vi.fn(async (req: string | { url: string }) => {
      const key = typeof req === 'string' ? req : req.url;
      for (const store of cacheStores.values()) {
        if (store.entries.has(key)) {
          return store.entries.get(key);
        }
      }
      return undefined;
    }),
  };

  const skipWaiting = vi.fn();
  const claim = vi.fn();

  const swSelf = {
    location: { origin: 'https://contacts-tree-ughetto.web.app' },
    addEventListener: (type: string, callback: (event: unknown) => void) => {
      listeners.set(type, callback);
    },
    skipWaiting,
    clients: { claim },
  };

  const evaluateSw = new Function('self', 'caches', 'fetch', 'Response', 'URL', serviceWorkerRaw);
  evaluateSw(swSelf, cachesApi, fetchImpl, Response, URL);

  async function dispatchLifecycle(type: 'install' | 'activate') {
    const handler = listeners.get(type);
    const promises: Promise<unknown>[] = [];
    handler?.({
      waitUntil: (promise: Promise<unknown>) => {
        promises.push(promise);
      },
    });
    await Promise.all(promises);
  }

  function dispatchFetch(request: {
    url: string;
    method?: string;
    mode?: string;
    destination?: string;
    cache?: string;
    headers?: Record<string, string>;
  }): { intercepted: boolean; responsePromise: Promise<unknown> | null } {
    const handler = listeners.get('fetch');
    let responsePromise: Promise<unknown> | null = null;
    handler?.({
      request: {
        url: request.url,
        method: request.method ?? 'GET',
        mode: request.mode ?? 'cors',
        destination: request.destination ?? '',
        cache: request.cache ?? 'default',
        headers: new Headers(request.headers ?? {}),
      },
      respondWith: (promise: Promise<unknown>) => {
        responsePromise = Promise.resolve(promise);
      },
    });
    return { intercepted: responsePromise !== null, responsePromise };
  }

  return {
    cacheStores,
    cachesApi,
    skipWaiting,
    claim,
    dispatchLifecycle,
    dispatchFetch,
  };
}

describe('public/sw.js runtime caching and security behavior', () => {
  it('precaches shell assets on install and cleans up old caches on activate', async () => {
    const fetchMock = vi.fn();
    const harness = createServiceWorkerHarness(fetchMock);

    await harness.cachesApi.open('contacts-tree-shell-v1');
    await harness.cachesApi.open('obsolete-cache');

    await harness.dispatchLifecycle('install');
    expect(harness.skipWaiting).toHaveBeenCalledTimes(1);
    expect(harness.cacheStores.get('contacts-tree-shell-v2')?.entries.has('/index.html')).toBe(true);

    await harness.dispatchLifecycle('activate');
    expect(harness.claim).toHaveBeenCalledTimes(1);
    expect(harness.cacheStores.has('contacts-tree-shell-v1')).toBe(false);
    expect(harness.cacheStores.has('obsolete-cache')).toBe(false);
    expect(harness.cacheStores.has('contacts-tree-shell-v2')).toBe(true);
  });

  it('never intercepts or caches external API, OAuth, Firestore, GitHub, Bluesky, or authenticated requests', async () => {
    const fetchMock = vi.fn();
    const harness = createServiceWorkerHarness(fetchMock);

    const neverCacheUrls = [
      'https://people.googleapis.com/v1/people/me/connections',
      'https://www.googleapis.com/drive/v3/files',
      'https://firestore.googleapis.com/v1/projects/demo/databases/(default)/documents',
      'https://accounts.google.com/gsi/client',
      'https://identitytoolkit.googleapis.com/v1/accounts:lookup',
      'https://securetoken.googleapis.com/v1/token',
      'https://demo.firebaseio.com/users.json',
      'https://api.github.com/users/octocat',
      'https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=test.bsky.social',
      'https://cdn.bsky.app/img/avatar/plain/did:plc:123/cid@jpeg',
      'https://contacts-tree-ughetto.web.app/sw.js',
      'https://contacts-tree-ughetto.web.app/__/auth/handler',
      'https://contacts-tree-ughetto.web.app/__/firebase/init.json',
      'https://contacts-tree-ughetto.web.app/api/private-data',
    ];

    for (const url of neverCacheUrls) {
      const result = harness.dispatchFetch({ url, method: 'GET', destination: '' });
      expect(result.intercepted, `expected ${url} to bypass SW cache`).toBe(false);
    }

    // Authenticated same-origin request must never be cached
    const authResult = harness.dispatchFetch({
      url: 'https://contacts-tree-ughetto.web.app/assets/index-abc.js',
      method: 'GET',
      destination: 'script',
      headers: { Authorization: 'Bearer secret-token' },
    });
    expect(authResult.intercepted).toBe(false);

    // Non-GET and no-store requests must never be cached
    expect(
      harness.dispatchFetch({
        url: 'https://contacts-tree-ughetto.web.app/assets/index-abc.js',
        method: 'POST',
        destination: 'script',
      }).intercepted,
    ).toBe(false);
    expect(
      harness.dispatchFetch({
        url: 'https://contacts-tree-ughetto.web.app/assets/index-abc.js',
        method: 'GET',
        destination: 'script',
        cache: 'no-store',
      }).intercepted,
    ).toBe(false);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses Network-First for navigation to avoid stale HTML and falls back cleanly when offline', async () => {
    const freshHtml = createMockResponse('<html>fresh-build</html>', {
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(freshHtml)
      .mockRejectedValueOnce(new Error('offline'));
    const harness = createServiceWorkerHarness(fetchMock);
    await harness.dispatchLifecycle('install');

    // Online navigation returns fresh HTML and updates shell cache
    const onlineNav = harness.dispatchFetch({
      url: 'https://contacts-tree-ughetto.web.app/',
      mode: 'navigate',
      destination: 'document',
    });
    expect(onlineNav.intercepted).toBe(true);
    const onlineResponse = (await onlineNav.responsePromise) as MockResponse;
    expect(onlineResponse.body).toBe('<html>fresh-build</html>');

    // Allow microtask cache.put to flush
    await Promise.resolve();
    expect(harness.cacheStores.get('contacts-tree-shell-v2')?.entries.get('/index.html')?.body).toBe(
      '<html>fresh-build</html>',
    );

    // Offline navigation serves the latest cached HTML
    const offlineNav = harness.dispatchFetch({
      url: 'https://contacts-tree-ughetto.web.app/any-route',
      mode: 'navigate',
      destination: 'document',
    });
    const offlineResponse = (await offlineNav.responsePromise) as MockResponse;
    expect(offlineResponse.body).toBe('<html>fresh-build</html>');
  });

  it('serves hashed /assets/ Cache-First and refuses to cache opaque, error, or private responses', async () => {
    const assetResponse = createMockResponse('console.log("ok")', {
      headers: { 'content-type': 'application/javascript', 'cache-control': 'public, max-age=31536000, immutable' },
    });
    const opaqueResponse = createMockResponse('', { type: 'opaque', status: 200 });
    const privateResponse = createMockResponse('secret', {
      headers: { 'cache-control': 'private, max-age=60' },
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(assetResponse)
      .mockResolvedValueOnce(opaqueResponse)
      .mockResolvedValueOnce(privateResponse);

    const harness = createServiceWorkerHarness(fetchMock);

    const first = harness.dispatchFetch({
      url: 'https://contacts-tree-ughetto.web.app/assets/index-123.js',
      destination: 'script',
    });
    expect(((await first.responsePromise) as MockResponse).body).toBe('console.log("ok")');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Second fetch hits Cache-First without network round-trip
    const second = harness.dispatchFetch({
      url: 'https://contacts-tree-ughetto.web.app/assets/index-123.js',
      destination: 'script',
    });
    expect(((await second.responsePromise) as MockResponse).body).toBe('console.log("ok")');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Opaque and Cache-Control: private responses must never be stored in cache
    const opaqueFetch = harness.dispatchFetch({
      url: 'https://contacts-tree-ughetto.web.app/assets/opaque.js',
      destination: 'script',
    });
    await opaqueFetch.responsePromise;
    expect(
      harness.cacheStores
        .get('contacts-tree-assets-v2')
        ?.entries.has('https://contacts-tree-ughetto.web.app/assets/opaque.js'),
    ).toBe(false);

    const privateFetch = harness.dispatchFetch({
      url: 'https://contacts-tree-ughetto.web.app/assets/private.js',
      destination: 'script',
    });
    await privateFetch.responsePromise;
    expect(
      harness.cacheStores
        .get('contacts-tree-assets-v2')
        ?.entries.has('https://contacts-tree-ughetto.web.app/assets/private.js'),
    ).toBe(false);
  });

  it('never caches HTML SPA fallback responses under /assets/ or static asset keys and avoids resolving undefined offline', async () => {
    const htmlFallbackResponse = createMockResponse('<!doctype html><html>spa</html>', {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(htmlFallbackResponse)
      .mockRejectedValueOnce(new Error('offline'));

    const harness = createServiceWorkerHarness(fetchMock);

    // Missing hashed asset rewritten to /index.html by Firebase Hosting SPA fallback must not poison /assets/ cache.
    const rewrittenAsset = harness.dispatchFetch({
      url: 'https://contacts-tree-ughetto.web.app/assets/stale-chunk-999.js',
      destination: 'script',
    });
    await rewrittenAsset.responsePromise;
    expect(
      harness.cacheStores
        .get('contacts-tree-assets-v2')
        ?.entries.has('https://contacts-tree-ughetto.web.app/assets/stale-chunk-999.js'),
    ).toBe(false);

    // Uncached static asset failing offline must either reject or resolve to a valid Response, never undefined.
    const uncachedOfflineIcon = harness.dispatchFetch({
      url: 'https://contacts-tree-ughetto.web.app/icons/icon-maskable-512.png',
      destination: 'image',
    });
    expect(uncachedOfflineIcon.intercepted).toBe(true);
    let resolvedValue: unknown = null;
    let rejected = false;
    try {
      resolvedValue = await uncachedOfflineIcon.responsePromise;
    } catch {
      rejected = true;
    }
    if (!rejected) {
      expect(resolvedValue).toBeInstanceOf(Response);
    }
  });
});
