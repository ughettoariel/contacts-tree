import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  createEmptyStoredGraph,
  type GraphRepository,
  type StoredContactGraph,
} from '../adapters/graphRepository';
import type { AuthService, AuthUser } from './firebaseClient';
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
  const signInWithGoogle = vi.fn<() => Promise<AuthUser>>();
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
});
