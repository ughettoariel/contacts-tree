import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createEmptyStoredGraph,
  type GraphRepository,
  type StoredContactGraph,
} from '../adapters';
import { App } from '../App';
import { resetGoogleSessionForTests } from '../integrations';
import * as firebaseClient from './firebaseClient';
import type { AuthService, AuthUser } from './firebaseClient';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createAsyncAuthService() {
  let listener: ((user: AuthUser | null) => void) | null = null;

  const authService: AuthService = {
    signInWithGoogle: vi.fn(),
    signOut: vi.fn(async () => {
      listener?.(null);
    }),
    onAuthStateChanged(callback) {
      listener = callback;
      return () => {
        listener = null;
      };
    },
  };

  return {
    authService,
    emitAuthState(user: AuthUser | null) {
      listener?.(user);
    },
    hasSubscriber() {
      return listener !== null;
    },
  };
}

function createMockRepository(loadOrInitializeImpl?: GraphRepository['loadOrInitialize']): GraphRepository {
  return {
    kind: 'firestore',
    load: vi.fn(async () => null),
    loadOrInitialize:
      loadOrInitializeImpl ??
      vi.fn(async () => ({
        graph: createEmptyStoredGraph('2026-12-25T12:00:00.000Z'),
        initialized: true,
      })),
    save: vi.fn(async () => {}),
    subscribe: vi.fn(() => () => {}),
    clear: vi.fn(async () => {}),
  };
}

const HOSTING_INIT_RESPONSE_BODY = JSON.stringify({
  apiKey: 'hosting-key',
  authDomain: 'contacts-tree-ughetto.firebaseapp.com',
  projectId: 'contacts-tree-ughetto',
  messagingSenderId: '123456',
  appId: '1:123456:web:abc',
});

describe('Reload hydration single loading state', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetGoogleSessionForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetGoogleSessionForTests();
  });

  it('shows a single loading state and transitions directly to the workspace for a restored session with saved contacts without flashing AccountConnectView', async () => {
    const deferredHostingInit = createDeferred<Response>();
    const deferredRuntimeServices = createDeferred<firebaseClient.FirebaseRuntimeServices>();
    const deferredGraphLoad = createDeferred<{ graph: StoredContactGraph; initialized: boolean }>();

    const fetchFirebaseInit = vi.fn<typeof fetch>().mockReturnValueOnce(deferredHostingInit.promise);
    const { authService, emitAuthState, hasSubscriber } = createAsyncAuthService();
    const graphRepository = createMockRepository(vi.fn(() => deferredGraphLoad.promise));

    vi.spyOn(firebaseClient, 'getFirebaseRuntimeServices').mockReturnValueOnce(
      deferredRuntimeServices.promise,
    );

    render(
      <App
        cloudOptions={{
          env: {},
          fetchFirebaseInit,
          allowHostingInitFallback: true,
        }}
      />,
    );

    // Stage 1: Resolving Firebase Hosting init.json
    expect(screen.getByRole('status')).toHaveTextContent('Cargando tu mapa…');
    expect(screen.queryByRole('heading', { name: 'Conectá tus cuentas' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Continuar con Google' })).not.toBeInTheDocument();

    // Stage 2: Hosting config resolved, Firebase runtime services still initializing
    await act(async () => {
      deferredHostingInit.resolve(
        new Response(HOSTING_INIT_RESPONSE_BODY, {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
      await Promise.resolve();
    });

    expect(screen.getByRole('status')).toHaveTextContent('Cargando tu mapa…');
    expect(screen.queryByRole('heading', { name: 'Conectá tus cuentas' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Continuar con Google' })).not.toBeInTheDocument();

    // Stage 3: Runtime services initialized, waiting for first onAuthStateChanged callback
    await act(async () => {
      deferredRuntimeServices.resolve({
        app: {} as firebaseClient.FirebaseRuntimeServices['app'],
        auth: {} as firebaseClient.FirebaseRuntimeServices['auth'],
        getFirestore: vi.fn(),
        authService,
        graphRepository,
      });
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(hasSubscriber()).toBe(true);
    });
    expect(screen.getByRole('status')).toHaveTextContent('Cargando tu mapa…');
    expect(screen.queryByRole('heading', { name: 'Conectá tus cuentas' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Continuar con Google' })).not.toBeInTheDocument();

    // Stage 4: Persisted session restored, Firestore graph still loading
    act(() => {
      emitAuthState({
        uid: 'uid-ariel',
        displayName: 'Ariel Ughetto',
        email: 'ariel@example.com',
        photoURL: null,
      });
    });

    expect(screen.getByRole('status')).toHaveTextContent('Cargando tu mapa…');
    expect(screen.queryByRole('heading', { name: 'Conectá tus cuentas' })).not.toBeInTheDocument();
    expect(screen.queryByText('Cargando tu mapa guardado…')).not.toBeInTheDocument();

    // Stage 5: Firestore graph resolves with saved contacts -> directly to workspace
    await act(async () => {
      deferredGraphLoad.resolve({
        graph: {
          ...createEmptyStoredGraph('2026-12-25T12:00:00.000Z'),
          contacts: [
            {
              id: 'people/c1',
              resourceName: 'people/c1',
              etag: 'etag-c1',
              containerName: 'Google Contacts',
              givenName: 'Sofía',
              familyName: 'Méndez',
              nickname: '',
              organizationName: '',
              jobTitle: '',
              birthday: '',
              phones: [],
              emails: [],
              relations: [],
              photoUrl: null,
              photoBase64: null,
              photoRemoved: false,
              notes: '',
            },
          ],
          positions: { 'people/c1': { x: 160, y: 120 } },
        },
        initialized: false,
      });
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Sofía Méndez' })).toBeInTheDocument();
    });
    expect(screen.queryByText('Cargando tu mapa…')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Conectá tus cuentas' })).not.toBeInTheDocument();
  });

  it('transitions cleanly to signed-in AccountConnectView when a restored session has zero saved contacts', async () => {
    const deferredGraphLoad = createDeferred<{ graph: StoredContactGraph; initialized: boolean }>();
    const { authService, emitAuthState } = createAsyncAuthService();
    const graphRepository = createMockRepository(vi.fn(() => deferredGraphLoad.promise));

    render(<App cloudOptions={{ authService, graphRepository }} />);

    expect(screen.getByRole('status')).toHaveTextContent('Cargando tu mapa…');
    expect(screen.queryByRole('heading', { name: 'Conectá tus cuentas' })).not.toBeInTheDocument();

    act(() => {
      emitAuthState({
        uid: 'uid-empty',
        displayName: 'Lucía Gómez',
        email: 'lucia@example.com',
        photoURL: null,
      });
    });

    expect(screen.getByRole('status')).toHaveTextContent('Cargando tu mapa…');
    expect(screen.queryByRole('heading', { name: 'Conectá tus cuentas' })).not.toBeInTheDocument();

    await act(async () => {
      deferredGraphLoad.resolve({
        graph: createEmptyStoredGraph('2026-12-25T12:00:00.000Z'),
        initialized: true,
      });
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Conectá tus cuentas' })).toBeInTheDocument();
    });
    expect(screen.getByText('Cuenta conectada')).toBeInTheDocument();
    expect(screen.getAllByText('Lucía Gómez').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('button', { name: 'Sincronizar Google Contacts' })).toBeInTheDocument();
    expect(screen.queryByText('Cargando tu mapa…')).not.toBeInTheDocument();
  });

  it('transitions cleanly to signed-out AccountConnectView when auth initializes with no active session', async () => {
    const { authService, emitAuthState } = createAsyncAuthService();
    const graphRepository = createMockRepository();

    render(<App cloudOptions={{ authService, graphRepository }} />);

    expect(screen.getByRole('status')).toHaveTextContent('Cargando tu mapa…');
    expect(screen.queryByRole('heading', { name: 'Conectá tus cuentas' })).not.toBeInTheDocument();

    act(() => {
      emitAuthState(null);
    });

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Conectá tus cuentas' })).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Continuar con Google' })).toBeInTheDocument();
    expect(screen.queryByText('Cargando tu mapa…')).not.toBeInTheDocument();
  });

  it('transitions cleanly to local AccountConnectView when Firebase Hosting init is unavailable and renders immediately in unconfigured local mode', async () => {
    const deferredFetch = createDeferred<Response>();
    const fetchFirebaseInit = vi.fn<typeof fetch>().mockReturnValueOnce(deferredFetch.promise);

    const { unmount } = render(
      <App
        cloudOptions={{
          env: {},
          fetchFirebaseInit,
          allowHostingInitFallback: true,
        }}
      />,
    );

    expect(screen.getByRole('status')).toHaveTextContent('Cargando tu mapa…');
    expect(screen.queryByRole('heading', { name: 'Conectá tus cuentas' })).not.toBeInTheDocument();

    await act(async () => {
      deferredFetch.resolve(new Response('Not Found', { status: 404 }));
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Conectá tus cuentas' })).toBeInTheDocument();
    });
    expect(screen.getByText('Modo local: respaldo en la nube desactivado')).toBeInTheDocument();
    expect(screen.queryByText('Cargando tu mapa…')).not.toBeInTheDocument();

    unmount();

    // Unconfigured local mode without hosting fallback skips the loading screen completely.
    render(<App cloudOptions={{ env: {}, allowHostingInitFallback: false }} />);

    expect(screen.getByRole('heading', { name: 'Conectá tus cuentas' })).toBeInTheDocument();
    expect(screen.getByText('Modo local: respaldo en la nube desactivado')).toBeInTheDocument();
    expect(screen.queryByText('Cargando tu mapa…')).not.toBeInTheDocument();
  });

  it('shows a single loading state in env-configured mode and hydrates without caching PII in web storage', async () => {
    const deferredRuntimeServices = createDeferred<firebaseClient.FirebaseRuntimeServices>();
    const deferredGraphLoad = createDeferred<{ graph: StoredContactGraph; initialized: boolean }>();
    const { authService, emitAuthState, hasSubscriber } = createAsyncAuthService();
    const graphRepository = createMockRepository(vi.fn(() => deferredGraphLoad.promise));

    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    vi.spyOn(firebaseClient, 'getFirebaseRuntimeServices').mockReturnValueOnce(
      deferredRuntimeServices.promise,
    );

    render(
      <App
        cloudOptions={{
          env: {
            VITE_FIREBASE_API_KEY: 'env-key',
            VITE_FIREBASE_AUTH_DOMAIN: 'example.firebaseapp.com',
            VITE_FIREBASE_PROJECT_ID: 'example-project',
            VITE_FIREBASE_STORAGE_BUCKET: 'example.appspot.com',
            VITE_FIREBASE_MESSAGING_SENDER_ID: '123456',
            VITE_FIREBASE_APP_ID: '1:123456:web:env',
          },
        }}
      />,
    );

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('Cargando tu mapa…');
    expect(screen.queryByRole('heading', { name: 'Conectá tus cuentas' })).not.toBeInTheDocument();

    await act(async () => {
      deferredRuntimeServices.resolve({
        app: {} as firebaseClient.FirebaseRuntimeServices['app'],
        auth: {} as firebaseClient.FirebaseRuntimeServices['auth'],
        getFirestore: vi.fn(),
        authService,
        graphRepository,
      });
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(hasSubscriber()).toBe(true);
    });
    expect(screen.getByRole('status')).toHaveTextContent('Cargando tu mapa…');
    expect(screen.queryByRole('heading', { name: 'Conectá tus cuentas' })).not.toBeInTheDocument();

    act(() => {
      emitAuthState({
        uid: 'uid-env-user',
        displayName: 'Ariel Env',
        email: 'ariel-env@example.com',
        photoURL: null,
      });
    });

    expect(screen.getByRole('status')).toHaveTextContent('Cargando tu mapa…');
    expect(screen.queryByRole('heading', { name: 'Conectá tus cuentas' })).not.toBeInTheDocument();

    await act(async () => {
      deferredGraphLoad.resolve({
        graph: {
          ...createEmptyStoredGraph('2026-12-25T12:00:00.000Z'),
          contacts: [
            {
              id: 'people/env-1',
              resourceName: 'people/env-1',
              etag: 'etag-env-1',
              containerName: 'Google Contacts',
              givenName: 'Martín',
              familyName: 'Acosta',
              nickname: '',
              organizationName: '',
              jobTitle: '',
              birthday: '',
              phones: [{ label: 'móvil', value: '+54 9 11 5555-0101' }],
              emails: [{ label: 'personal', value: 'martin@example.com' }],
              relations: [],
              photoUrl: null,
              photoBase64: null,
              photoRemoved: false,
              notes: '',
            },
          ],
          positions: { 'people/env-1': { x: 100, y: 100 } },
        },
        initialized: false,
      });
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Martín Acosta' })).toBeInTheDocument();
    });
    expect(screen.queryByText('Cargando tu mapa…')).not.toBeInTheDocument();
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  it('exits loading and shows a localized error banner when Firestore load fails during reload hydration', async () => {
    const deferredGraphLoad = createDeferred<{ graph: StoredContactGraph; initialized: boolean }>();
    const { authService, emitAuthState } = createAsyncAuthService();
    const graphRepository = createMockRepository(vi.fn(() => deferredGraphLoad.promise));

    render(<App cloudOptions={{ authService, graphRepository }} />);

    expect(screen.getByRole('status')).toHaveTextContent('Cargando tu mapa…');

    act(() => {
      emitAuthState({
        uid: 'uid-error',
        displayName: 'Elena Ruiz',
        email: 'elena@example.com',
        photoURL: null,
      });
    });

    expect(screen.getByRole('status')).toHaveTextContent('Cargando tu mapa…');

    await act(async () => {
      deferredGraphLoad.reject(
        Object.assign(new Error('Missing or insufficient permissions.'), {
          code: 'permission-denied',
        }),
      );
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'No tenés permisos para acceder a este documento en Firestore.',
      );
    });
    expect(screen.queryByText('Cargando tu mapa…')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Conectá tus cuentas' })).toBeInTheDocument();
    expect(screen.getByText('Cuenta conectada')).toBeInTheDocument();
    expect(screen.getByRole('alert')).not.toHaveTextContent('Missing or insufficient');
  });

  it('ignores late Firestore graph results when the session signs out mid-hydration', async () => {
    const deferredGraphLoad = createDeferred<{ graph: StoredContactGraph; initialized: boolean }>();
    const { authService, emitAuthState } = createAsyncAuthService();
    const graphRepository = createMockRepository(vi.fn(() => deferredGraphLoad.promise));

    render(<App cloudOptions={{ authService, graphRepository }} />);

    act(() => {
      emitAuthState({
        uid: 'uid-race',
        displayName: 'Carlos Vega',
        email: 'carlos@example.com',
        photoURL: null,
      });
    });

    expect(screen.getByRole('status')).toHaveTextContent('Cargando tu mapa…');

    act(() => {
      emitAuthState(null);
    });

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Conectá tus cuentas' })).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: 'Continuar con Google' })).toBeInTheDocument();
    expect(screen.queryByText('Cargando tu mapa…')).not.toBeInTheDocument();

    await act(async () => {
      deferredGraphLoad.resolve({
        graph: {
          ...createEmptyStoredGraph('2026-12-25T12:00:00.000Z'),
          contacts: [
            {
              id: 'people/leaked',
              resourceName: 'people/leaked',
              etag: 'etag-leaked',
              containerName: 'Google Contacts',
              givenName: 'Contacto',
              familyName: 'Filtrado',
              nickname: '',
              organizationName: '',
              jobTitle: '',
              birthday: '',
              phones: [],
              emails: [],
              relations: [],
              photoUrl: null,
              photoBase64: null,
              photoRemoved: false,
              notes: '',
            },
          ],
          positions: { 'people/leaked': { x: 100, y: 100 } },
        },
        initialized: false,
      });
      await Promise.resolve();
    });

    expect(screen.getByRole('heading', { name: 'Conectá tus cuentas' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continuar con Google' })).toBeInTheDocument();
    expect(screen.queryByText('Contacto Filtrado')).not.toBeInTheDocument();
  });
});
