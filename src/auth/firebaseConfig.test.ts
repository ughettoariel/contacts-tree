import { describe, expect, it, vi } from 'vitest';
import {
  formatFirebaseAuthError,
  getFirebaseRuntimeServices,
  resetFirebaseRuntimeServicesForTests,
} from './firebaseClient';
import {
  FIREBASE_HOSTING_INIT_PATH,
  parseFirebaseHostingInitConfig,
  readFirebaseConfig,
  REQUIRED_FIREBASE_ENV_KEYS,
  resolveFirebaseConfig,
} from './firebaseConfig';

const VALID_BUILD_ENV = {
  VITE_FIREBASE_API_KEY: ' key-123 ',
  VITE_FIREBASE_AUTH_DOMAIN: ' contacts-tree.firebaseapp.com ',
  VITE_FIREBASE_PROJECT_ID: ' contacts-tree ',
  VITE_FIREBASE_STORAGE_BUCKET: ' contacts-tree.appspot.com ',
  VITE_FIREBASE_MESSAGING_SENDER_ID: ' 987654321 ',
  VITE_FIREBASE_APP_ID: ' 1:987654321:web:abc ',
};

const VALID_HOSTING_INIT_PAYLOAD = {
  apiKey: 'hosting-api-key',
  authDomain: 'contacts-tree-ughetto.firebaseapp.com',
  projectId: 'contacts-tree-ughetto',
  storageBucket: 'contacts-tree-ughetto.firebasestorage.app',
  messagingSenderId: '1122334455',
  appId: '1:1122334455:web:def456',
  extraIgnoredKey: 'must-not-be-copied',
};

describe('readFirebaseConfig', () => {
  it('lists all missing VITE_FIREBASE_* keys when environment is empty', () => {
    const result = readFirebaseConfig({});

    expect(result.configured).toBe(false);
    expect(result.config).toBeNull();
    expect(result.source).toBe('none');
    expect(result.missingKeys).toEqual([...REQUIRED_FIREBASE_ENV_KEYS]);
  });

  it('lists only the missing or whitespace-only keys when partially configured', () => {
    const result = readFirebaseConfig({
      VITE_FIREBASE_API_KEY: 'api-key-value',
      VITE_FIREBASE_AUTH_DOMAIN: '   ',
      VITE_FIREBASE_PROJECT_ID: 'contacts-tree-demo',
    });

    expect(result.configured).toBe(false);
    expect(result.config).toBeNull();
    expect(result.source).toBe('none');
    expect(result.missingKeys).toEqual([
      'VITE_FIREBASE_AUTH_DOMAIN',
      'VITE_FIREBASE_STORAGE_BUCKET',
      'VITE_FIREBASE_MESSAGING_SENDER_ID',
      'VITE_FIREBASE_APP_ID',
    ]);
  });

  it('returns trimmed FirebaseOptions when every required variable is present', () => {
    const result = readFirebaseConfig(VALID_BUILD_ENV);

    expect(result.configured).toBe(true);
    expect(result.source).toBe('env');
    expect(result.missingKeys).toEqual([]);
    expect(result.config).toEqual({
      apiKey: 'key-123',
      authDomain: 'contacts-tree.firebaseapp.com',
      projectId: 'contacts-tree',
      storageBucket: 'contacts-tree.appspot.com',
      messagingSenderId: '987654321',
      appId: '1:987654321:web:abc',
    });
  });
});

describe('resolveFirebaseConfig and /__/firebase/init.json fallback', () => {
  it('prefers build-time VITE_FIREBASE_* config over /__/firebase/init.json without calling fetch', async () => {
    const fetchMock = vi.fn<typeof fetch>();

    const result = await resolveFirebaseConfig({
      env: VALID_BUILD_ENV,
      fetchImpl: fetchMock,
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.configured).toBe(true);
    expect(result.source).toBe('env');
    expect(result.config?.projectId).toBe('contacts-tree');
  });

  it('loads Firebase config from /__/firebase/init.json when VITE_FIREBASE_* vars are absent and allowlists known keys', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify(VALID_HOSTING_INIT_PAYLOAD), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const result = await resolveFirebaseConfig({
      env: {},
      fetchImpl: fetchMock,
    });

    expect(fetchMock).toHaveBeenCalledWith(
      FIREBASE_HOSTING_INIT_PATH,
      expect.objectContaining({
        cache: 'no-store',
        credentials: 'same-origin',
      }),
    );
    expect(result.configured).toBe(true);
    expect(result.source).toBe('hosting-init');
    expect(result.missingKeys).toEqual([]);
    expect(result.config).toEqual({
      apiKey: 'hosting-api-key',
      authDomain: 'contacts-tree-ughetto.firebaseapp.com',
      projectId: 'contacts-tree-ughetto',
      storageBucket: 'contacts-tree-ughetto.firebasestorage.app',
      messagingSenderId: '1122334455',
      appId: '1:1122334455:web:def456',
    });
    expect(result.config).not.toHaveProperty('extraIgnoredKey');
  });

  it('accepts /__/firebase/init.json when optional storageBucket is omitted on Spark projects', async () => {
    const { storageBucket: _omitted, ...sparkPayload } = VALID_HOSTING_INIT_PAYLOAD;
    void _omitted;
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify(sparkPayload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const result = await resolveFirebaseConfig({
      env: {},
      fetchImpl: fetchMock,
    });

    expect(result.configured).toBe(true);
    expect(result.source).toBe('hosting-init');
    expect(result.config).toEqual({
      apiKey: 'hosting-api-key',
      authDomain: 'contacts-tree-ughetto.firebaseapp.com',
      projectId: 'contacts-tree-ughetto',
      messagingSenderId: '1122334455',
      appId: '1:1122334455:web:def456',
    });
  });

  it('falls back gracefully when /__/firebase/init.json returns 404, network error, HTML SPA fallback, or malformed JSON', async () => {
    const notFoundFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('Not found', { status: 404 }));
    const notFoundResult = await resolveFirebaseConfig({ env: {}, fetchImpl: notFoundFetch });
    expect(notFoundResult.configured).toBe(false);
    expect(notFoundResult.source).toBe('none');
    expect(notFoundResult.missingKeys).toEqual([...REQUIRED_FIREBASE_ENV_KEYS]);

    const networkErrorFetch = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new Error('offline'));
    const networkResult = await resolveFirebaseConfig({ env: {}, fetchImpl: networkErrorFetch });
    expect(networkResult.configured).toBe(false);
    expect(networkResult.source).toBe('none');

    const htmlFallbackFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response('<!doctype html><html><body>SPA</body></html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }),
    );
    const htmlResult = await resolveFirebaseConfig({ env: {}, fetchImpl: htmlFallbackFetch });
    expect(htmlResult.configured).toBe(false);
    expect(htmlResult.source).toBe('none');

    const malformedJsonFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response('{not-valid-json', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const malformedResult = await resolveFirebaseConfig({ env: {}, fetchImpl: malformedJsonFetch });
    expect(malformedResult.configured).toBe(false);
    expect(malformedResult.source).toBe('none');
  });

  it('rejects incomplete, non-object, or unsafe /__/firebase/init.json payloads', () => {
    expect(parseFirebaseHostingInitConfig(null)).toBeNull();
    expect(parseFirebaseHostingInitConfig([])).toBeNull();
    expect(parseFirebaseHostingInitConfig({ apiKey: 'only-key' })).toBeNull();
    expect(
      parseFirebaseHostingInitConfig({
        ...VALID_HOSTING_INIT_PAYLOAD,
        authDomain: 'https://evil.example/path',
      }),
    ).toBeNull();
    expect(
      parseFirebaseHostingInitConfig({
        ...VALID_HOSTING_INIT_PAYLOAD,
        authDomain: 'evil.com@contacts-tree.firebaseapp.com',
      }),
    ).toBeNull();
    expect(
      parseFirebaseHostingInitConfig({
        ...VALID_HOSTING_INIT_PAYLOAD,
        authDomain: 'contacts..firebaseapp.com',
      }),
    ).toBeNull();
    expect(
      parseFirebaseHostingInitConfig({
        ...VALID_HOSTING_INIT_PAYLOAD,
        storageBucket: '   ',
      }),
    ).toEqual({
      apiKey: 'hosting-api-key',
      authDomain: 'contacts-tree-ughetto.firebaseapp.com',
      projectId: 'contacts-tree-ughetto',
      messagingSenderId: '1122334455',
      appId: '1:1122334455:web:def456',
    });
    expect(
      parseFirebaseHostingInitConfig({
        ...VALID_HOSTING_INIT_PAYLOAD,
        projectId: 'bad\nproject',
      }),
    ).toBeNull();
    expect(
      parseFirebaseHostingInitConfig({
        ...VALID_HOSTING_INIT_PAYLOAD,
        storageBucket: 12345,
      }),
    ).toBeNull();
  });

  it('skips fetching /__/firebase/init.json when allowHostingInitFallback is false', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const result = await resolveFirebaseConfig({
      env: {},
      fetchImpl: fetchMock,
      allowHostingInitFallback: false,
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.configured).toBe(false);
  });

  it('rejects oversized, empty, overlong-field, and prototype-polluting /__/firebase/init.json payloads', async () => {
    const oversizedBody = JSON.stringify({
      ...VALID_HOSTING_INIT_PAYLOAD,
      padding: 'x'.repeat(20_000),
    });
    const oversizedFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(oversizedBody, {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const oversizedResult = await resolveFirebaseConfig({ env: {}, fetchImpl: oversizedFetch });
    expect(oversizedResult.configured).toBe(false);
    expect(oversizedResult.source).toBe('none');

    const emptyFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response('', {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const emptyResult = await resolveFirebaseConfig({ env: {}, fetchImpl: emptyFetch });
    expect(emptyResult.configured).toBe(false);
    expect(emptyResult.source).toBe('none');

    const protoPayload = JSON.stringify({
      ...VALID_HOSTING_INIT_PAYLOAD,
      __proto__: { polluted: true },
      constructor: 'ignored',
      databaseURL: 'https://ignored.firebaseio.com',
    });
    const protoFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(protoPayload, {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const protoResult = await resolveFirebaseConfig({ env: {}, fetchImpl: protoFetch });
    expect(protoResult.configured).toBe(true);
    expect(protoResult.source).toBe('hosting-init');
    expect(Object.keys(protoResult.config ?? {}).sort()).toEqual([
      'apiKey',
      'appId',
      'authDomain',
      'messagingSenderId',
      'projectId',
      'storageBucket',
    ]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    expect(
      parseFirebaseHostingInitConfig({
        ...VALID_HOSTING_INIT_PAYLOAD,
        apiKey: 'a'.repeat(300),
      }),
    ).toBeNull();
    expect(
      parseFirebaseHostingInitConfig({
        ...VALID_HOSTING_INIT_PAYLOAD,
        authDomain: '.leading-dot.firebaseapp.com',
      }),
    ).toBeNull();
  });

  it('preserves partial missingKeys from build env when /__/firebase/init.json fallback fails', async () => {
    const partialEnv = {
      VITE_FIREBASE_API_KEY: 'partial-key',
      VITE_FIREBASE_PROJECT_ID: 'partial-project',
    };
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('Not found', { status: 404 }));

    const result = await resolveFirebaseConfig({
      env: partialEnv,
      fetchImpl: fetchMock,
    });

    expect(result.configured).toBe(false);
    expect(result.source).toBe('none');
    expect(result.missingKeys).toEqual([
      'VITE_FIREBASE_AUTH_DOMAIN',
      'VITE_FIREBASE_STORAGE_BUCKET',
      'VITE_FIREBASE_MESSAGING_SENDER_ID',
      'VITE_FIREBASE_APP_ID',
    ]);
  });
});

describe('firebaseClient helpers', () => {
  it('returns null runtime services safely when config is missing', async () => {
    resetFirebaseRuntimeServicesForTests();
    expect(await getFirebaseRuntimeServices({}, { allowHostingInitFallback: false })).toBeNull();
  });

  it('maps Firebase error codes to Spanish messages without exposing internal details', () => {
    expect(formatFirebaseAuthError({ code: 'auth/popup-closed-by-user' })).toContain(
      'Se cerró la ventana',
    );
    expect(formatFirebaseAuthError({ code: 'auth/popup-blocked' })).toContain(
      'ventana emergente',
    );
    expect(formatFirebaseAuthError({ code: 'permission-denied' })).toContain('permisos');
    expect(formatFirebaseAuthError(new Error('internal stack detail'))).toBe(
      'No se pudo completar el inicio de sesión con Google en Firebase.',
    );
  });
});
