import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyStoredGraph, InMemoryGraphRepository } from '../adapters';
import { App } from '../App';
import { resetGoogleSessionForTests } from '../integrations';
import type { AuthService, AuthUser, GoogleSignInOptions, GoogleSignInResult } from './firebaseClient';

function createSwitchableAuthService(initialUser: AuthUser, nextUser?: AuthUser) {
  let listener: ((user: AuthUser | null) => void) | null = null;
  let calls = 0;

  const signInWithGoogle = vi.fn(
    async (optionsArg?: GoogleSignInOptions): Promise<GoogleSignInResult> => {
      void optionsArg;
      calls += 1;
      const user = calls === 1 || !nextUser ? initialUser : nextUser;
      const accessToken = `token-call-${calls}-${user.uid}`;
      listener?.(user);
      return { user, accessToken };
    },
  );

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

describe('Unified Google Sign-In verification edge cases', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetGoogleSessionForTests();
    delete window.google;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetGoogleSessionForTests();
    delete window.google;
  });

  it('does not fall back to legacy GIS initTokenClient on 401 in unified Firebase mode when localStorage still has a stale Google Client ID', async () => {
    window.localStorage.setItem(
      'contacts-tree:google-client-id',
      'stale-legacy-client.apps.googleusercontent.com',
    );

    const gisInitSpy = vi.fn((config: { callback: (res: { access_token: string; expires_in: number }) => void }) => ({
      requestAccessToken: () => {
        config.callback({ access_token: 'wrong-gis-account-token', expires_in: 3600 });
      },
    }));

    window.google = {
      accounts: {
        oauth2: {
          initTokenClient: gisInitSpy,
          revoke: vi.fn((_token, done) => done()),
        },
      },
    };

    const repository = new InMemoryGraphRepository();
    const { authService } = createSwitchableAuthService({
      uid: 'uid-alice',
      displayName: 'Alice',
      email: 'alice@example.com',
      photoURL: null,
    });

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            connections: [
              {
                resourceName: 'people/a1',
                etag: 'etag-a1',
                names: [{ givenName: 'Ana', familyName: 'Pérez' }],
              },
              {
                resourceName: 'people/a2',
                etag: 'etag-a2',
                names: [{ givenName: 'Bruno', familyName: 'Díaz' }],
              },
            ],
          }),
          { status: 200 },
        ),
      )
      // Simulate expired Firebase OAuth token on push
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 401, message: 'Invalid Credentials' } }), {
          status: 401,
        }),
      )
      // Fallback mock so any unexpected retry with a legacy GIS token never touches the network
      .mockResolvedValue(
        new Response(JSON.stringify({ resourceName: 'people/a1', etag: 'etag-a1-wrong-account' }), {
          status: 200,
        }),
      );

    render(<App cloudOptions={{ authService, graphRepository: repository }} />);

    fireEvent.click(screen.getByRole('button', { name: 'Continuar con Google' }));
    await waitFor(() => {
      expect(screen.getByText('2 contactos')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '+ Nuevo' }));
    fireEvent.change(screen.getByLabelText('Contacto'), { target: { value: 'people/a2' } });
    fireEvent.change(screen.getByLabelText('Tipo de vínculo'), { target: { value: 'friend' } });
    fireEvent.click(screen.getByRole('button', { name: 'Crear vínculo' }));

    fireEvent.click(screen.getByRole('button', { name: 'Guardar en Google (2)' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Reconectar con Google' })).toBeInTheDocument();
    });
    expect(gisInitSpy).not.toHaveBeenCalled();
  });

  it('preserves existing Firestore verified socialLinks during unified sign-in + immediate Google Contacts pull', async () => {
    const repository = new InMemoryGraphRepository();
    const existingSocialLinks = {
      'people/a1': [
        {
          platform: 'github' as const,
          handle: 'anaperez',
          url: 'https://github.com/anaperez',
          verifiedAt: '2026-12-20T10:00:00.000Z',
        },
      ],
    };

    await repository.save('uid-alice', {
      ...createEmptyStoredGraph('2026-12-20T10:00:00.000Z'),
      contacts: [
        {
          id: 'people/a1',
          resourceName: 'people/a1',
          etag: 'etag-a1',
          containerName: 'Google Contacts',
          givenName: 'Ana',
          familyName: 'Pérez',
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
      positions: { 'people/a1': { x: 120, y: 240 } },
      socialLinks: existingSocialLinks,
    });

    const { authService } = createSwitchableAuthService({
      uid: 'uid-alice',
      displayName: 'Alice',
      email: 'alice@example.com',
      photoURL: null,
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          connections: [
            {
              resourceName: 'people/a1',
              etag: 'etag-a1',
              names: [{ givenName: 'Ana', familyName: 'Pérez' }],
            },
          ],
        }),
        { status: 200 },
      ),
    );

    render(<App cloudOptions={{ authService, graphRepository: repository }} />);

    fireEvent.click(screen.getByRole('button', { name: 'Continuar con Google' }));

    await waitFor(() => {
      expect(screen.getByText('1 contactos')).toBeInTheDocument();
    });

    const savedAfterPull = await repository.load('uid-alice');
    expect(savedAfterPull?.socialLinks).toEqual(existingSocialLinks);
  });

  it('clears the previous user contacts when switching to another Google account with an empty Firestore graph during token refresh', async () => {
    const repository = new InMemoryGraphRepository();
    const alice: AuthUser = {
      uid: 'uid-alice',
      displayName: 'Alice',
      email: 'alice@example.com',
      photoURL: null,
    };
    const bob: AuthUser = {
      uid: 'uid-bob',
      displayName: 'Bob',
      email: 'bob@example.com',
      photoURL: null,
    };

    const { authService } = createSwitchableAuthService(alice, bob);

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            connections: [
              {
                resourceName: 'people/a1',
                etag: 'etag-a1',
                names: [{ givenName: 'Ana', familyName: 'Secreta' }],
              },
              {
                resourceName: 'people/a2',
                etag: 'etag-a2',
                names: [{ givenName: 'Bruno', familyName: 'Privado' }],
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 401, message: 'Invalid Credentials' } }), {
          status: 401,
        }),
      );

    render(<App cloudOptions={{ authService, graphRepository: repository }} />);

    fireEvent.click(screen.getByRole('button', { name: 'Continuar con Google' }));
    await waitFor(() => {
      expect(screen.getByText('2 contactos')).toBeInTheDocument();
    });

    // Trigger a pending diff and hit 401 to expose "Reconectar con Google"
    fireEvent.click(screen.getByRole('button', { name: '+ Nuevo' }));
    fireEvent.change(screen.getByLabelText('Contacto'), { target: { value: 'people/a2' } });
    fireEvent.change(screen.getByLabelText('Tipo de vínculo'), { target: { value: 'friend' } });
    fireEvent.click(screen.getByRole('button', { name: 'Crear vínculo' }));

    fireEvent.click(screen.getByRole('button', { name: 'Guardar en Google (2)' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Reconectar con Google' })).toBeInTheDocument();
    });

    // Reconnect picks Bob (whose Firestore graph is empty)
    fireEvent.click(screen.getByRole('button', { name: 'Reconectar con Google' }));

    await waitFor(() => {
      expect(screen.queryByRole('heading', { level: 2, name: 'Ana Secreta' })).not.toBeInTheDocument();
    });
    expect(screen.getByText('0 contactos')).toBeInTheDocument();
    const bobDoc = await repository.load('uid-bob');
    expect(bobDoc?.contacts ?? []).toEqual([]);
  });

  it('does not leak the previous account socialLinks or positions into the new account when switching accounts during Sincronizar', async () => {
    const repository = new InMemoryGraphRepository();
    const aliceSocialLinks = {
      'people/a1': [
        {
          platform: 'github' as const,
          handle: 'alicesecret',
          url: 'https://github.com/alicesecret',
          verifiedAt: '2026-12-20T10:00:00.000Z',
        },
      ],
    };

    await repository.save('uid-alice', {
      ...createEmptyStoredGraph('2026-12-20T10:00:00.000Z'),
      contacts: [
        {
          id: 'people/a1',
          resourceName: 'people/a1',
          etag: 'etag-a1',
          containerName: 'Google Contacts',
          givenName: 'Ana',
          familyName: 'Secreta',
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
      positions: { 'people/a1': { x: 111, y: 222 } },
      socialLinks: aliceSocialLinks,
    });

    const alice: AuthUser = {
      uid: 'uid-alice',
      displayName: 'Alice',
      email: 'alice@example.com',
      photoURL: null,
    };
    const bob: AuthUser = {
      uid: 'uid-bob',
      displayName: 'Bob',
      email: 'bob@example.com',
      photoURL: null,
    };

    const { authService } = createSwitchableAuthService(alice, bob);

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            connections: [
              {
                resourceName: 'people/a1',
                etag: 'etag-a1',
                names: [{ givenName: 'Ana', familyName: 'Secreta' }],
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            connections: [
              {
                resourceName: 'people/b1',
                etag: 'etag-b1',
                names: [{ givenName: 'Beto', familyName: 'Nuevo' }],
              },
            ],
          }),
          { status: 200 },
        ),
      );

    render(<App cloudOptions={{ authService, graphRepository: repository }} />);

    fireEvent.click(screen.getByRole('button', { name: 'Continuar con Google' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Ana Secreta' })).toBeInTheDocument();
    });

    // Simulate the 1-hour OAuth access token expiring while Firebase Auth remains signed in as Alice.
    resetGoogleSessionForTests();

    // User clicks "Actualizar desde Google" and selects Bob in the Google consent popup.
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar desde Google' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Beto Nuevo' })).toBeInTheDocument();
    });

    const bobDoc = await repository.load('uid-bob');
    expect(bobDoc?.contacts.map((contact) => contact.id)).toEqual(['people/b1']);
    expect(bobDoc?.socialLinks).toEqual({});
    expect(bobDoc?.positions).not.toHaveProperty('people/a1');
  });
});
