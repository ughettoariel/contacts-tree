import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createEmptyStoredGraph,
  type GraphRepository,
  type StoredContactGraph,
} from '../adapters/graphRepository';
import {
  getGoogleSessionStatus,
  GOOGLE_DRIVE_FILE_SCOPE,
  GOOGLE_PEOPLE_SCOPE,
  hasActiveGoogleToken,
  resetGoogleSessionForTests,
} from '../integrations/googleContacts';
import * as firebaseClient from './firebaseClient';
import type { AuthService, AuthUser, GoogleSignInOptions, GoogleSignInResult } from './firebaseClient';
import { useCloudGraph } from './useCloudGraph';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createControllableAuthService() {
  let listener: ((user: AuthUser | null) => void) | null = null;
  const signInWithGoogle = vi.fn<(options?: GoogleSignInOptions) => Promise<GoogleSignInResult>>();
  const signOut = vi.fn(async () => {
    listener?.(null);
  });

  const authService: AuthService = {
    signInWithGoogle,
    signOut,
    onAuthStateChanged(callback) {
      listener = callback;
      callback(null);
      return () => {
        listener = null;
      };
    },
  };

  return {
    authService,
    signInWithGoogle,
    signOut,
    emitAuthState(user: AuthUser | null) {
      listener?.(user);
    },
  };
}

function createMockCloudRepository(): GraphRepository {
  return {
    kind: 'firestore',
    load: vi.fn(async () => null),
    loadOrInitialize: vi.fn(async () => ({
      graph: createEmptyStoredGraph('2026-12-16T15:00:00.000Z'),
      initialized: true,
    })),
    save: vi.fn(async () => {}),
    subscribe: vi.fn(() => () => {}),
    clear: vi.fn(async () => {}),
  };
}

describe('useCloudGraph security and race-condition guards', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetGoogleSessionForTests();
  });
  it('never writes to the cloud GraphRepository while signed out', async () => {
    const cloudRepository = createMockCloudRepository();
    const { authService } = createControllableAuthService();

    const { result } = renderHook(() =>
      useCloudGraph({ authService, graphRepository: cloudRepository }),
    );

    expect(result.current.user).toBeNull();
    expect(result.current.repositoryKind).toBe('memory');

    const saved = await act(() =>
      result.current.saveGraph({ contacts: [], edges: [], positions: {} }),
    );
    expect(saved).toBe(true);
    expect(cloudRepository.save).not.toHaveBeenCalled();
  });

  it('ignores stale loadOrInitialize results that resolve after sign-out', async () => {
    const deferredLoad = createDeferred<{ graph: StoredContactGraph; initialized: boolean }>();
    const cloudRepository = createMockCloudRepository();
    vi.mocked(cloudRepository.loadOrInitialize).mockReturnValueOnce(deferredLoad.promise);

    const { authService, emitAuthState } = createControllableAuthService();
    const onRemoteGraphLoaded = vi.fn();

    const { result } = renderHook(() =>
      useCloudGraph({
        authService,
        graphRepository: cloudRepository,
        onRemoteGraphLoaded,
      }),
    );

    act(() => {
      emitAuthState({
        uid: 'uid-alice',
        displayName: 'Alice',
        email: 'alice@example.com',
        photoURL: null,
      });
    });

    expect(result.current.syncState).toBe('loading');

    await act(async () => {
      await result.current.signOut();
    });
    expect(result.current.syncState).toBe('signed-out');

    await act(async () => {
      deferredLoad.resolve({
        graph: {
          ...createEmptyStoredGraph('2026-12-16T16:00:00.000Z'),
          contacts: [
            {
              id: 'c1',
              containerName: 'Cloud',
              givenName: 'Leaked',
              familyName: 'Contact',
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
        },
        initialized: false,
      });
      await Promise.resolve();
    });

    expect(onRemoteGraphLoaded).not.toHaveBeenCalled();
    expect(result.current.syncState).toBe('signed-out');
    expect(result.current.lastSyncedAt).toBeNull();
  });

  it('maps raw English FirebaseError failures to Spanish messages without leaking SDK text', async () => {
    const cloudRepository = createMockCloudRepository();
    const permissionError = Object.assign(new Error('Missing or insufficient permissions.'), {
      code: 'permission-denied',
    });
    vi.mocked(cloudRepository.loadOrInitialize).mockRejectedValueOnce(permissionError);

    const { authService, emitAuthState } = createControllableAuthService();

    const { result } = renderHook(() =>
      useCloudGraph({ authService, graphRepository: cloudRepository }),
    );

    act(() => {
      emitAuthState({
        uid: 'uid-blocked',
        displayName: 'Blocked',
        email: 'blocked@example.com',
        photoURL: null,
      });
    });

    await waitFor(() => {
      expect(result.current.syncState).toBe('error');
    });
    expect(result.current.cloudError).toBe(
      'No tenés permisos para acceder a este documento en Firestore.',
    );
    expect(result.current.cloudError).not.toContain('Missing or insufficient');
  });

  it('stays unconfigured safely when /__/firebase/init.json fallback is unavailable', async () => {
    const fetchFirebaseInit = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('Not Found', { status: 404 }));

    const { result } = renderHook(() =>
      useCloudGraph({
        env: {},
        fetchFirebaseInit,
        allowHostingInitFallback: true,
      }),
    );

    await waitFor(() => {
      expect(result.current.isResolvingConfig).toBe(false);
    });

    expect(fetchFirebaseInit).toHaveBeenCalledWith(
      '/__/firebase/init.json',
      expect.objectContaining({ cache: 'no-store', credentials: 'same-origin' }),
    );
    expect(result.current.isConfigured).toBe(false);
    expect(result.current.syncState).toBe('unconfigured');
    expect(result.current.missingEnvKeys.length).toBeGreaterThan(0);
  });

  it('transitions from resolving to signed-out when /__/firebase/init.json returns valid Firebase Hosting config', async () => {
    const { authService } = createControllableAuthService();
    const cloudRepository = createMockCloudRepository();
    const runtimeSpy = vi
      .spyOn(firebaseClient, 'getFirebaseRuntimeServices')
      .mockResolvedValueOnce({
        app: {} as firebaseClient.FirebaseRuntimeServices['app'],
        auth: {} as firebaseClient.FirebaseRuntimeServices['auth'],
        getFirestore: vi.fn(),
        authService,
        graphRepository: cloudRepository,
      });

    const deferredFetch = createDeferred<Response>();
    const fetchFirebaseInit = vi.fn<typeof fetch>().mockReturnValueOnce(deferredFetch.promise);

    const { result } = renderHook(() =>
      useCloudGraph({
        env: {},
        fetchFirebaseInit,
        allowHostingInitFallback: true,
      }),
    );

    expect(result.current.isResolvingConfig).toBe(true);
    expect(result.current.isConfigured).toBe(false);
    expect(result.current.syncState).toBe('unconfigured');

    await act(async () => {
      deferredFetch.resolve(
        new Response(
          JSON.stringify({
            apiKey: 'hosting-key',
            authDomain: 'contacts-tree-ughetto.firebaseapp.com',
            projectId: 'contacts-tree-ughetto',
            messagingSenderId: '123456',
            appId: '1:123456:web:abc',
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      );
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(result.current.isResolvingConfig).toBe(false);
      expect(result.current.isConfigured).toBe(true);
      expect(result.current.syncState).toBe('signed-out');
    });

    expect(result.current.missingEnvKeys).toEqual([]);
    expect(runtimeSpy).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        allowHostingInitFallback: false,
        config: expect.objectContaining({
          projectId: 'contacts-tree-ughetto',
        }),
      }),
    );
  });

  it('ignores late /__/firebase/init.json responses that settle after unmount', async () => {
    const runtimeSpy = vi.spyOn(firebaseClient, 'getFirebaseRuntimeServices');
    const deferredFetch = createDeferred<Response>();
    const fetchFirebaseInit = vi.fn<typeof fetch>().mockReturnValueOnce(deferredFetch.promise);

    const { unmount } = renderHook(() =>
      useCloudGraph({
        env: {},
        fetchFirebaseInit,
        allowHostingInitFallback: true,
      }),
    );

    unmount();

    await act(async () => {
      deferredFetch.resolve(
        new Response(
          JSON.stringify({
            apiKey: 'hosting-key',
            authDomain: 'contacts-tree-ughetto.firebaseapp.com',
            projectId: 'contacts-tree-ughetto',
            messagingSenderId: '123456',
            appId: '1:123456:web:abc',
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      );
      await Promise.resolve();
    });

    expect(runtimeSpy).not.toHaveBeenCalled();
  });

  it('seeds the in-memory Google access token on unified sign-in, refreshes on consent, and clears on sign-out or account switch', async () => {
    const cloudRepository = createMockCloudRepository();
    const { authService, signInWithGoogle, emitAuthState } = createControllableAuthService();
    const alice: AuthUser = {
      uid: 'uid-alice',
      displayName: 'Alice',
      email: 'alice@example.com',
      photoURL: null,
    };

    signInWithGoogle
      .mockResolvedValueOnce({
        user: alice,
        accessToken: 'unified-memory-token-1',
      })
      .mockResolvedValueOnce({
        user: alice,
        accessToken: 'unified-memory-token-2',
      });

    const { result } = renderHook(() =>
      useCloudGraph({ authService, graphRepository: cloudRepository }),
    );

    const outcome = await act(() => result.current.signInWithGoogle());
    expect(outcome?.user).toEqual(alice);
    expect(outcome?.hasGoogleAccessToken).toBe(true);
    expect(hasActiveGoogleToken()).toBe(true);
    expect(getGoogleSessionStatus().grantedScopes).toEqual([
      GOOGLE_PEOPLE_SCOPE,
      GOOGLE_DRIVE_FILE_SCOPE,
    ]);
    // Verify the OAuth access token is never stored in web storage or AuthUser state.
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    expect(JSON.stringify(result.current.user)).not.toContain('unified-memory-token-1');

    const refreshed = await act(() => result.current.refreshGoogleAccessToken());
    expect(refreshed).toBe(true);
    expect(signInWithGoogle).toHaveBeenLastCalledWith({
      prompt: 'consent',
      loginHint: 'alice@example.com',
    });
    expect(hasActiveGoogleToken()).toBe(true);

    // Switching to another user via onAuthStateChanged clears the previous user's in-memory token.
    act(() => {
      emitAuthState({
        uid: 'uid-bob',
        displayName: 'Bob',
        email: 'bob@example.com',
        photoURL: null,
      });
    });
    expect(hasActiveGoogleToken()).toBe(false);

    // Signing out explicitly also clears any active in-memory Google token.
    signInWithGoogle.mockResolvedValueOnce({
      user: alice,
      accessToken: 'unified-memory-token-3',
    });
    await act(() => result.current.signInWithGoogle());
    expect(hasActiveGoogleToken()).toBe(true);

    await act(async () => {
      await result.current.signOut();
    });
    expect(hasActiveGoogleToken()).toBe(false);
  });

  it('tracks isInitializingAuth through hosting config, runtime initialization, and first onAuthStateChanged callback', async () => {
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
    const cloudRepository = createMockCloudRepository();
    const deferredRuntimeServices = createDeferred<firebaseClient.FirebaseRuntimeServices>();
    vi.spyOn(firebaseClient, 'getFirebaseRuntimeServices').mockReturnValueOnce(
      deferredRuntimeServices.promise,
    );

    const deferredFetch = createDeferred<Response>();
    const fetchFirebaseInit = vi.fn<typeof fetch>().mockReturnValueOnce(deferredFetch.promise);

    const { result } = renderHook(() =>
      useCloudGraph({
        env: {},
        fetchFirebaseInit,
        allowHostingInitFallback: true,
      }),
    );

    expect(result.current.isInitializingAuth).toBe(true);
    expect(result.current.isResolvingConfig).toBe(true);

    await act(async () => {
      deferredFetch.resolve(
        new Response(
          JSON.stringify({
            apiKey: 'hosting-key',
            authDomain: 'contacts-tree-ughetto.firebaseapp.com',
            projectId: 'contacts-tree-ughetto',
            messagingSenderId: '123456',
            appId: '1:123456:web:abc',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(result.current.isResolvingConfig).toBe(false);
    });
    // Still initializing while runtime services load.
    expect(result.current.isInitializingAuth).toBe(true);

    await act(async () => {
      deferredRuntimeServices.resolve({
        app: {} as firebaseClient.FirebaseRuntimeServices['app'],
        auth: {} as firebaseClient.FirebaseRuntimeServices['auth'],
        getFirestore: vi.fn(),
        authService,
        graphRepository: cloudRepository,
      });
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(listener).not.toBeNull();
    });
    // Still initializing until first onAuthStateChanged fires.
    expect(result.current.isInitializingAuth).toBe(true);

    act(() => {
      listener?.(null);
    });

    expect(result.current.isInitializingAuth).toBe(false);
    expect(result.current.syncState).toBe('signed-out');
  });

  it('clears isInitializingAuth immediately in unconfigured local mode or when runtime initialization fails', async () => {
    const { result: localResult } = renderHook(() =>
      useCloudGraph({
        env: {},
        allowHostingInitFallback: false,
      }),
    );
    expect(localResult.current.isInitializingAuth).toBe(false);
    expect(localResult.current.syncState).toBe('unconfigured');

    vi.spyOn(firebaseClient, 'getFirebaseRuntimeServices').mockRejectedValueOnce(
      new Error('Failed to initialize'),
    );

    const { result: failedResult } = renderHook(() =>
      useCloudGraph({
        env: {
          VITE_FIREBASE_API_KEY: 'key',
          VITE_FIREBASE_AUTH_DOMAIN: 'example.firebaseapp.com',
          VITE_FIREBASE_PROJECT_ID: 'example',
          VITE_FIREBASE_STORAGE_BUCKET: 'example.appspot.com',
          VITE_FIREBASE_MESSAGING_SENDER_ID: '123',
          VITE_FIREBASE_APP_ID: '1:123:web:abc',
        },
      }),
    );

    expect(failedResult.current.isInitializingAuth).toBe(true);

    await waitFor(() => {
      expect(failedResult.current.isInitializingAuth).toBe(false);
    });
    expect(failedResult.current.syncState).toBe('error');
  });
});
