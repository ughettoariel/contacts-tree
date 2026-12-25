import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyStoredGraph, InMemoryGraphRepository, InMemoryPhotoStore } from './adapters';
import { App } from './App';
import {
  REQUIRED_FIREBASE_ENV_KEYS,
  type AuthService,
  type AuthUser,
  type GoogleSignInOptions,
  type GoogleSignInResult,
} from './auth';
import { exportContactsToVCard } from './core';
import {
  hasActiveGoogleToken,
  resetGoogleSessionForTests,
  type CroppedContactPhoto,
} from './integrations';
import { createSampleGraphFixture } from './test/fixtures';

const TEST_CROPPED_PHOTO: CroppedContactPhoto = {
  bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]),
  dataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
  mimeType: 'image/jpeg',
  width: 512,
  height: 512,
  byteLength: 10,
};

function createFakeAuthService(
  signedInUser: AuthUser,
  options: { accessToken?: string | null; refreshAccessToken?: string | null } = {},
): {
  authService: AuthService;
  signInWithGoogle: ReturnType<typeof vi.fn<(opts?: GoogleSignInOptions) => Promise<GoogleSignInResult>>>;
  signOut: ReturnType<typeof vi.fn<() => Promise<void>>>;
} {
  let listener: ((user: AuthUser | null) => void) | null = null;
  let calls = 0;
  const signInWithGoogle = vi.fn(async (optionsArg?: GoogleSignInOptions) => {
    void optionsArg;
    calls += 1;
    const token =
      calls === 1
        ? (options.accessToken ?? null)
        : (options.refreshAccessToken ?? options.accessToken ?? null);
    listener?.(signedInUser);
    return { user: signedInUser, accessToken: token };
  });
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

  return { authService, signInWithGoogle, signOut };
}

describe('App account connection flows without demo data', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetGoogleSessionForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete window.google;
  });

  it('opens directly on the account connection screen with zero demo contacts', () => {
    render(<App />);

    expect(screen.getByRole('heading', { level: 1, name: 'Contacts Tree' })).toBeInTheDocument();
    expect(screen.getByText('0 contactos')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Conectá tus cuentas' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Continuar con Google' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Importar archivo .vcf' })).toBeInTheDocument();
    expect(screen.queryByText(/Firebase Spark/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/users\/\{uid\}/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Modo demo/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Martín Ríos')).not.toBeInTheDocument();
  });

  it('imports a real Apple vCard (.vcf) file, infers couple branches, filters, and exports', async () => {
    const fixture = createSampleGraphFixture();
    const vcfText = exportContactsToVCard(fixture.contacts);
    const vcfFile = new File([vcfText], 'icloud-contacts.vcf', { type: 'text/vcard' });
    Object.defineProperty(vcfFile, 'text', { value: () => Promise.resolve(vcfText) });

    render(<App />);

    const fileInput = screen.getByLabelText('Seleccionar archivo Apple vCard');
    fireEvent.change(fileInput, { target: { files: [vcfFile] } });

    await waitFor(() => {
      expect(screen.getByText('13 contactos')).toBeInTheDocument();
    });
    expect(screen.getByText('Apple vCard')).toBeInTheDocument();
    expect(screen.getByText(/2 ramas de pareja/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Cónyuge: Sofía Méndez/i }));
    expect(screen.getByRole('heading', { level: 2, name: 'Sofía Méndez' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: 'Árbol' }));
    expect(screen.getByRole('radio', { name: 'Árbol' })).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Parejas: ramas' }));
    expect(screen.getByRole('button', { name: 'Parejas: directas' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    fireEvent.click(screen.getByRole('radio', { name: 'Todos' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Clínica Norte' } });
    expect(screen.getByText('Paula Gómez')).toBeInTheDocument();
    expect(screen.queryByText('Tomás Herrera')).not.toBeInTheDocument();

    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    fireEvent.click(screen.getByRole('button', { name: 'Más' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Exportar .vcf' }));
    expect(screen.getByText(/13 tarjetas en formato \.vcf|13 contactos a contacts-tree\.vcf/)).toBeInTheDocument();
    clickSpy.mockRestore();

    fireEvent.click(screen.getByRole('button', { name: 'Más' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Desconectar' }));
    expect(screen.getByRole('heading', { level: 2, name: 'Conectá tus cuentas' })).toBeInTheDocument();
  });

  it('connects to Google Contacts via OAuth and loads contacts from Google People API', async () => {
    window.google = {
      accounts: {
        oauth2: {
          initTokenClient: vi.fn((config) => ({
            requestAccessToken: () => {
              config.callback({ access_token: 'google-live-token', expires_in: 3600 });
            },
          })),
          revoke: vi.fn((_token, done) => done()),
        },
      },
    };

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          connections: [
            {
              resourceName: 'people/c1',
              names: [{ givenName: 'Ana', familyName: 'Pérez' }],
              relations: [{ type: 'spouse', person: 'Bruno Díaz' }],
              photos: [{ url: 'https://media.licdn.com/dms/image/hotlink.jpg', default: false }],
            },
            {
              resourceName: 'people/c2',
              names: [{ givenName: 'Bruno', familyName: 'Díaz' }],
              relations: [{ type: 'spouse', person: 'Ana Pérez' }],
            },
          ],
        }),
        { status: 200 },
      ),
    );

    render(<App />);

    fireEvent.change(screen.getByLabelText('Google OAuth Client ID'), {
      target: { value: 'my-real-client.apps.googleusercontent.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continuar con Google' }));

    await waitFor(() => {
      expect(screen.getByText('2 contactos')).toBeInTheDocument();
    });
    expect(screen.getByText('Google Contacts')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Ana Pérez' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Cónyuge: Bruno Díaz/i })).toBeInTheDocument();
    expect(document.querySelector('img[src*="licdn.com"]')).toBeNull();
  });

  it('shows a clear Spanish local configuration guide when VITE_FIREBASE_* env vars are missing', () => {
    render(<App cloudOptions={{ env: {} }} />);

    expect(screen.getByText('Modo local: respaldo en la nube desactivado')).toBeInTheDocument();
    for (const envKey of REQUIRED_FIREBASE_ENV_KEYS) {
      expect(screen.getByText(envKey)).toBeInTheDocument();
    }
    expect(screen.getByText('0 contactos')).toBeInTheDocument();
    expect(screen.queryByText(/Firebase Spark/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Modo demo/i)).not.toBeInTheDocument();
  });

  it('signs in with Google via Firebase Auth, initializes an empty user graph, and persists imported contacts', async () => {
    const repository = new InMemoryGraphRepository();
    const { authService, signInWithGoogle, signOut } = createFakeAuthService({
      uid: 'uid-new-user',
      displayName: 'Ariel Ughetto',
      email: 'ariel@example.com',
      photoURL: null,
    });

    render(<App cloudOptions={{ authService, graphRepository: repository }} />);

    const signInButton = screen.getByRole('button', { name: 'Continuar con Google' });
    expect(signInButton).toBeInTheDocument();
    expect(screen.getByText('0 contactos')).toBeInTheDocument();

    fireEvent.click(signInButton);

    await waitFor(() => {
      expect(signInWithGoogle).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/Sesión iniciada como/i)).toBeInTheDocument();
    });

    const initializedDoc = await repository.load('uid-new-user');
    expect(initializedDoc).not.toBeNull();
    expect(initializedDoc?.contacts).toEqual([]);

    const fixture = createSampleGraphFixture();
    const vcfText = exportContactsToVCard(fixture.contacts.slice(0, 2));
    const vcfFile = new File([vcfText], 'apple.vcf', { type: 'text/vcard' });
    Object.defineProperty(vcfFile, 'text', { value: () => Promise.resolve(vcfText) });

    fireEvent.change(screen.getByLabelText('Seleccionar archivo Apple vCard'), {
      target: { files: [vcfFile] },
    });

    await waitFor(async () => {
      const savedDoc = await repository.load('uid-new-user');
      expect(savedDoc?.contacts).toHaveLength(2);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Más' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Desconectar' }));
    await waitFor(() => {
      expect(signOut).toHaveBeenCalledTimes(1);
    });
  });

  it('loads an existing persisted Firestore graph directly on Google Sign-In', async () => {
    const repository = new InMemoryGraphRepository();
    const fixture = createSampleGraphFixture();
    await repository.save('uid-existing', {
      ...createEmptyStoredGraph('2026-12-16T15:30:00.000Z'),
      contacts: fixture.contacts.slice(0, 2),
      edges: fixture.edges.slice(0, 1),
      positions: {
        'contact-1': { x: 200, y: 200 },
        'contact-2': { x: 420, y: 200 },
      },
      socialLinks: {},
    });

    const { authService } = createFakeAuthService({
      uid: 'uid-existing',
      displayName: 'Luciano Paredes',
      email: 'luciano@example.com',
      photoURL: null,
    });

    render(<App cloudOptions={{ authService, graphRepository: repository }} />);

    fireEvent.click(screen.getByRole('button', { name: 'Continuar con Google' }));

    await waitFor(() => {
      expect(screen.getByText('2 contactos')).toBeInTheDocument();
    });
    expect(screen.getByText('Cuenta en la nube')).toBeInTheDocument();
    expect(screen.getByText('Luciano Paredes')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Martín Ríos' })).toBeInTheDocument();
  });

  it('unifies Google Sign-In, pulls Google Contacts, archives Drive photos, renews expired tokens, and clears tokens on disconnect in one flow', async () => {
    const repository = new InMemoryGraphRepository();
    const { authService, signInWithGoogle, signOut } = createFakeAuthService(
      {
        uid: 'uid-unified-flow',
        displayName: 'Ariel Ughetto',
        email: 'ariel@example.com',
        photoURL: null,
      },
      {
        accessToken: 'unified-oauth-token-1',
        refreshAccessToken: 'unified-oauth-token-2',
      },
    );

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      // 1. Initial pull after single-click unified Google sign-in
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            connections: [
              {
                resourceName: 'people/u1',
                etag: 'etag-u1-1',
                names: [{ givenName: 'Ana', familyName: 'Pérez' }],
              },
              {
                resourceName: 'people/u2',
                etag: 'etag-u2-1',
                names: [{ givenName: 'Bruno', familyName: 'Díaz' }],
              },
            ],
          }),
          { status: 200 },
        ),
      )
      // 2. First push fails with 401 (expired 1-hour OAuth access token while Firebase Auth stays signed in)
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 401, message: 'Invalid Credentials' } }), {
          status: 401,
        }),
      )
      // 3-4. Push succeeds after clicking Reconectar con Google with refreshed in-memory token
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ resourceName: 'people/u1', etag: 'etag-u1-2' }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ resourceName: 'people/u2', etag: 'etag-u2-2' }), {
          status: 200,
        }),
      )
      // 5-7. Google Drive photo archive (folder lookup, existing file lookup, multipart upload)
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ files: [{ id: 'drive_folder_unified' }] }), { status: 200 }),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify({ files: [] }), { status: 200 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'drive_photo_unified',
            modifiedTime: '2026-12-25T18:00:00.000Z',
          }),
          { status: 200 },
        ),
      )
      // 8. People API updateContactPhoto
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            person: {
              resourceName: 'people/u1',
              etag: 'etag-u1-3',
              photos: [
                { url: 'https://lh3.googleusercontent.com/ana-unified.jpg', default: false },
              ],
            },
          }),
          { status: 200 },
        ),
      );

    const cropPhotoSpy = vi.fn(async () => TEST_CROPPED_PHOTO);
    render(
      <App
        cropPhoto={cropPhotoSpy}
        cloudOptions={{ authService, graphRepository: repository }}
      />,
    );

    // Only one Google sign-in button and zero Client ID / Firebase Spark jargon.
    expect(screen.queryByLabelText('Google OAuth Client ID')).not.toBeInTheDocument();
    expect(screen.queryByText(/Firebase Spark/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Continuar con Google' }));

    await waitFor(() => {
      expect(screen.getByText('2 contactos')).toBeInTheDocument();
    });
    expect(signInWithGoogle).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Google Contacts')).toBeInTheDocument();
    expect(screen.getByText('Ariel Ughetto')).toBeInTheDocument();
    expect(hasActiveGoogleToken()).toBe(true);

    // Verify contacts persisted to Firestore AND no OAuth token leaked into web storage or Firestore.
    await waitFor(async () => {
      const savedDoc = await repository.load('uid-unified-flow');
      expect(savedDoc?.contacts).toHaveLength(2);
      expect(JSON.stringify(savedDoc)).not.toContain('unified-oauth-token-1');
    });
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);

    // Add a bidirectional relationship and push -> hits 401 token expiry.
    fireEvent.click(screen.getByRole('button', { name: '+ Nuevo' }));
    fireEvent.change(screen.getByLabelText('Contacto'), { target: { value: 'people/u2' } });
    fireEvent.change(screen.getByLabelText('Tipo de vínculo'), { target: { value: 'friend' } });
    fireEvent.click(screen.getByRole('button', { name: 'Crear vínculo' }));
    expect(screen.getByText('2 pendientes')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Guardar en Google (2)' }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/sesión de Google venció/i);
    });
    expect(hasActiveGoogleToken()).toBe(false);

    // Reconnect refreshes the in-memory token cleanly via Firebase Auth with consent prompt.
    fireEvent.click(screen.getByRole('button', { name: 'Reconectar con Google' }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Reconectar con Google' })).not.toBeInTheDocument();
    });
    expect(signInWithGoogle).toHaveBeenLastCalledWith({
      prompt: 'consent',
      loginHint: 'ariel@example.com',
    });
    expect(hasActiveGoogleToken()).toBe(true);

    // Push again now succeeds with the refreshed Bearer token.
    fireEvent.click(screen.getByRole('button', { name: 'Guardar en Google (2)' }));
    await waitFor(() => {
      expect(screen.queryByText('2 pendientes')).not.toBeInTheDocument();
    });
    expect((fetchSpy.mock.calls[2]?.[1]?.headers as Headers | undefined)?.get('Authorization')).toBe(
      'Bearer unified-oauth-token-2',
    );

    // Upload a photo -> archives in Google Drive and updates Google Contacts using the unified in-memory token.
    fireEvent.click(screen.getByRole('tab', { name: 'Fotos' }));
    const photoFile = new File([new Uint8Array(TEST_CROPPED_PHOTO.bytes)], 'ana.jpg', {
      type: 'image/jpeg',
    });
    fireEvent.change(screen.getByLabelText('Subir foto para Ana Pérez'), {
      target: { files: [photoFile] },
    });

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(8);
    });
    expect(String(fetchSpy.mock.calls[6]?.[0])).toContain(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
    );
    expect((fetchSpy.mock.calls[6]?.[1]?.headers as Headers | undefined)?.get('Authorization')).toBe(
      'Bearer unified-oauth-token-2',
    );
    expect(String(fetchSpy.mock.calls[7]?.[0])).toBe(
      'https://people.googleapis.com/v1/people/u1:updateContactPhoto',
    );

    // Disconnecting clears both Firebase Auth and the in-memory Google OAuth token.
    fireEvent.click(screen.getByRole('button', { name: 'Más' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Desconectar' }));
    await waitFor(() => {
      expect(signOut).toHaveBeenCalledTimes(1);
    });
    expect(hasActiveGoogleToken()).toBe(false);
    expect(screen.getByRole('heading', { level: 2, name: 'Conectá tus cuentas' })).toBeInTheDocument();
  });

  it('queues bidirectional relationship edits across both Google contacts and pushes with etags', async () => {
    window.google = {
      accounts: {
        oauth2: {
          initTokenClient: vi.fn((config) => ({
            requestAccessToken: () => {
              config.callback({ access_token: 'google-sync-token', expires_in: 3600 });
            },
          })),
          revoke: vi.fn((_token, done) => done()),
        },
      },
    };

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            connections: [
              {
                resourceName: 'people/c1',
                etag: 'etag-ana-1',
                names: [{ givenName: 'Ana', familyName: 'Pérez' }],
              },
              {
                resourceName: 'people/c2',
                etag: 'etag-bruno-1',
                names: [{ givenName: 'Bruno', familyName: 'Díaz' }],
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ resourceName: 'people/c1', etag: 'etag-ana-2' }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ resourceName: 'people/c2', etag: 'etag-bruno-2' }), {
          status: 200,
        }),
      );

    render(<App />);

    fireEvent.change(screen.getByLabelText('Google OAuth Client ID'), {
      target: { value: 'real-client.apps.googleusercontent.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continuar con Google' }));

    await waitFor(() => {
      expect(screen.getByText('2 contactos')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '+ Nuevo' }));
    fireEvent.change(screen.getByLabelText('Contacto'), { target: { value: 'people/c2' } });
    fireEvent.change(screen.getByLabelText('Tipo de vínculo'), { target: { value: 'manager' } });
    fireEvent.click(screen.getByRole('button', { name: 'Crear vínculo' }));

    expect(screen.getByText('2 pendientes')).toBeInTheDocument();
    expect(screen.getByText('Cambios sin sincronizar')).toBeInTheDocument();
    expect(screen.getByText('Pendiente de guardar en Google')).toBeInTheDocument();

    // Verify AgendaTray and TreeCanvas also surface pending badges in Google mode.
    fireEvent.click(screen.getByRole('radio', { name: 'Todos' }));
    const tray = screen.getByRole('complementary', { name: 'Bandeja de agenda' });
    expect(within(tray).getAllByText('Pendiente')).toHaveLength(2);
    const canvas = screen.getByRole('main');
    expect(within(canvas).getAllByText('Sin sincronizar')).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: 'Guardar en Google (2)' }));

    await waitFor(() => {
      expect(screen.queryByText('2 pendientes')).not.toBeInTheDocument();
    });

    expect(fetchSpy).toHaveBeenCalledTimes(3);
    const firstPatch = JSON.parse(String(fetchSpy.mock.calls[1]?.[1]?.body)) as {
      etag: string;
      relations: Array<{ type: string; person: string }>;
    };
    const secondPatch = JSON.parse(String(fetchSpy.mock.calls[2]?.[1]?.body)) as {
      etag: string;
      relations: Array<{ type: string; person: string }>;
    };
    expect(firstPatch.etag).toBe('etag-ana-1');
    expect(firstPatch.relations).toEqual([{ type: 'manager', person: 'Bruno Díaz' }]);
    expect(secondPatch.etag).toBe('etag-bruno-1');
    expect(secondPatch.relations).toEqual([{ type: 'assistant', person: 'Ana Pérez' }]);
  });

  it('shows Spanish error feedback and recovery controls on etag conflict and expired token', async () => {
    let tokenCalls = 0;
    window.google = {
      accounts: {
        oauth2: {
          initTokenClient: vi.fn((config) => ({
            requestAccessToken: () => {
              tokenCalls += 1;
              if (tokenCalls === 1 || tokenCalls === 3) {
                config.callback({ access_token: `token-${tokenCalls}`, expires_in: 3600 });
              } else {
                config.callback({ error: 'interaction_required' });
              }
            },
          })),
          revoke: vi.fn((_token, done) => done()),
        },
      },
    };

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            connections: [
              {
                resourceName: 'people/c1',
                etag: 'etag-1',
                names: [{ givenName: 'Ana', familyName: 'Pérez' }],
                relations: [{ type: 'spouse', person: 'Bruno Díaz' }],
              },
              {
                resourceName: 'people/c2',
                etag: 'etag-2',
                names: [{ givenName: 'Bruno', familyName: 'Díaz' }],
                relations: [{ type: 'spouse', person: 'Ana Pérez' }],
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 412, message: 'Precondition failed' } }), {
          status: 412,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 412, message: 'Precondition failed' } }), {
          status: 412,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 401, message: 'Invalid Credentials' } }), {
          status: 401,
        }),
      );

    render(<App />);

    fireEvent.change(screen.getByLabelText('Google OAuth Client ID'), {
      target: { value: 'real-client.apps.googleusercontent.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continuar con Google' }));
    await waitFor(() => {
      expect(screen.getByText('2 contactos')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Quitar vínculo con Bruno Díaz' }));
    expect(screen.getByText('2 pendientes')).toBeInTheDocument();

    // First push hits 412 etag conflict.
    fireEvent.click(screen.getByRole('button', { name: 'Guardar en Google (2)' }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/conflicto de etag/i);
    });
    expect(screen.getByRole('button', { name: 'Recargar desde Google' })).toBeInTheDocument();

    // Second push hits 401 expired token and surfaces reconnect button without losing pending edits.
    fireEvent.click(screen.getByRole('button', { name: 'Guardar en Google (2)' }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/sesión de Google venció/i);
    });
    const reconnectButton = screen.getByRole('button', { name: 'Reconectar con Google' });
    expect(reconnectButton).toBeInTheDocument();
    fireEvent.click(reconnectButton);

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Reconectar con Google' })).not.toBeInTheDocument();
    });
    expect(screen.getByText('2 pendientes')).toBeInTheDocument();
  });

  it('crops uploaded, camera-captured, and pasted images to 512x512 JPEG, archives in PhotoStore, and calls updateContactPhoto', async () => {
    window.google = {
      accounts: {
        oauth2: {
          initTokenClient: vi.fn((config) => ({
            requestAccessToken: () => {
              config.callback({ access_token: 'photo-sync-token', expires_in: 3600 });
            },
          })),
          revoke: vi.fn((_token, done) => done()),
        },
      },
    };

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            connections: [
              {
                resourceName: 'people/c1',
                etag: 'etag-1',
                names: [{ givenName: 'Ana', familyName: 'Pérez' }],
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            person: {
              resourceName: 'people/c1',
              etag: 'etag-photo-1',
              photos: [{ url: 'https://lh3.googleusercontent.com/uploaded-1.jpg', default: false }],
            },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            person: {
              resourceName: 'people/c1',
              etag: 'etag-photo-2',
              photos: [{ url: 'https://lh3.googleusercontent.com/pasted-2.jpg', default: false }],
            },
          }),
          { status: 200 },
        ),
      );

    const photoStore = new InMemoryPhotoStore();
    const cropPhotoSpy = vi.fn(async () => TEST_CROPPED_PHOTO);

    render(<App photoStore={photoStore} cropPhoto={cropPhotoSpy} />);

    fireEvent.change(screen.getByLabelText('Google OAuth Client ID'), {
      target: { value: 'real-client.apps.googleusercontent.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continuar con Google' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Ana Pérez' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('tab', { name: 'Fotos' }));

    // Verify mobile camera capture input is present and uploads through the same 512x512 pipeline.
    const cameraInput = screen.getByLabelText('Sacar foto con cámara para Ana Pérez');
    expect(cameraInput).toHaveAttribute('capture', 'user');

    // Upload a file via the file input.
    const uploadFile = new File([new Uint8Array(TEST_CROPPED_PHOTO.bytes)], 'ana.jpg', {
      type: 'image/jpeg',
    });
    fireEvent.change(screen.getByLabelText('Subir foto para Ana Pérez'), {
      target: { files: [uploadFile] },
    });

    await waitFor(() => {
      expect(cropPhotoSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(screen.getByRole('button', { name: 'Subir foto' })).not.toBeDisabled();
    });
    expect(String(fetchSpy.mock.calls[1]?.[0])).toBe(
      'https://people.googleapis.com/v1/people/c1:updateContactPhoto',
    );
    expect(await photoStore.get('google-session', 'photo-people_c1')).not.toBeNull();

    // Capture a photo via the mobile camera input.
    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          person: {
            resourceName: 'people/c1',
            etag: 'etag-photo-camera',
            photos: [{ url: 'https://lh3.googleusercontent.com/camera-1.jpg', default: false }],
          },
        }),
        { status: 200 },
      ),
    );
    const cameraFile = new File([new Uint8Array(TEST_CROPPED_PHOTO.bytes)], 'camera.jpg', {
      type: 'image/jpeg',
    });
    fireEvent.change(cameraInput, {
      target: { files: [cameraFile] },
    });

    await waitFor(() => {
      expect(cropPhotoSpy).toHaveBeenCalledTimes(2);
      expect(fetchSpy).toHaveBeenCalledTimes(3);
      expect(screen.getByRole('button', { name: 'Subir foto' })).not.toBeDisabled();
    });
    expect(String(fetchSpy.mock.calls[2]?.[0])).toBe(
      'https://people.googleapis.com/v1/people/c1:updateContactPhoto',
    );

    // Paste an image via Ctrl+V (window paste event).
    const pastedFile = new File([new Uint8Array(TEST_CROPPED_PHOTO.bytes)], 'clipboard.jpg', {
      type: 'image/jpeg',
    });
    const pasteEvent = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(pasteEvent, 'clipboardData', {
      value: {
        items: [{ kind: 'file', type: 'image/jpeg', getAsFile: () => pastedFile }],
        files: [pastedFile],
      },
    });
    fireEvent(window, pasteEvent);

    await waitFor(() => {
      expect(cropPhotoSpy).toHaveBeenCalledTimes(3);
      expect(fetchSpy).toHaveBeenCalledTimes(4);
      expect(screen.getByRole('button', { name: 'Subir foto' })).not.toBeDisabled();
    });
    expect(String(fetchSpy.mock.calls[3]?.[0])).toBe(
      'https://people.googleapis.com/v1/people/c1:updateContactPhoto',
    );
  });

  it('edits an existing relationship symmetrically, pushes updated etags, and archives photos through Google Drive by default', async () => {
    window.google = {
      accounts: {
        oauth2: {
          initTokenClient: vi.fn((config) => ({
            requestAccessToken: () => {
              config.callback({ access_token: 'drive-and-people-token', expires_in: 3600 });
            },
          })),
          revoke: vi.fn((_token, done) => done()),
        },
      },
    };

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      // 1. Pull contacts
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            connections: [
              {
                resourceName: 'people/c1',
                etag: 'etag-ana-1',
                names: [{ givenName: 'Ana', familyName: 'Pérez' }],
                relations: [{ type: 'spouse', person: 'Bruno Díaz' }],
              },
              {
                resourceName: 'people/c2',
                etag: 'etag-bruno-1',
                names: [{ givenName: 'Bruno', familyName: 'Díaz' }],
                relations: [{ type: 'spouse', person: 'Ana Pérez' }],
              },
            ],
          }),
          { status: 200 },
        ),
      )
      // 2-3. Push edited relationship on both contacts
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ resourceName: 'people/c1', etag: 'etag-ana-2' }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ resourceName: 'people/c2', etag: 'etag-bruno-2' }), {
          status: 200,
        }),
      )
      // 4. Drive folder lookup (found)
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ files: [{ id: 'drive_folder_1' }] }), { status: 200 }),
      )
      // 5. Drive existing photo lookup (none)
      .mockResolvedValueOnce(new Response(JSON.stringify({ files: [] }), { status: 200 }))
      // 6. Drive multipart upload
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'drive_photo_1',
            modifiedTime: '2026-12-16T19:00:00.000Z',
          }),
          { status: 200 },
        ),
      )
      // 7. People API updateContactPhoto
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            person: {
              resourceName: 'people/c1',
              etag: 'etag-ana-3',
              photos: [{ url: 'https://lh3.googleusercontent.com/ana-drive.jpg', default: false }],
            },
          }),
          { status: 200 },
        ),
      );

    const cropPhotoSpy = vi.fn(async () => TEST_CROPPED_PHOTO);
    render(<App cropPhoto={cropPhotoSpy} />);

    fireEvent.change(screen.getByLabelText('Google OAuth Client ID'), {
      target: { value: 'real-client.apps.googleusercontent.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continuar con Google' }));
    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Ana Pérez' })).toBeInTheDocument();
    });

    // Edit the existing relationship via the interactive EdgeEditPopover.
    fireEvent.click(screen.getByRole('button', { name: 'Editar vínculo con Bruno Díaz' }));
    const editDialog = screen.getByRole('dialog', { name: 'Editar vínculo' });
    fireEvent.change(editDialog.querySelector('select')!, { target: { value: 'mother' } });

    expect(screen.getByText('2 pendientes')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Guardar en Google (2)' }));

    await waitFor(() => {
      expect(screen.queryByText('2 pendientes')).not.toBeInTheDocument();
    });

    const firstPatch = JSON.parse(String(fetchSpy.mock.calls[1]?.[1]?.body)) as {
      etag: string;
      relations: Array<{ type: string; person: string }>;
    };
    const secondPatch = JSON.parse(String(fetchSpy.mock.calls[2]?.[1]?.body)) as {
      etag: string;
      relations: Array<{ type: string; person: string }>;
    };
    expect(firstPatch.etag).toBe('etag-ana-1');
    expect(firstPatch.relations).toEqual([{ type: 'child', person: 'Bruno Díaz' }]);
    expect(secondPatch.etag).toBe('etag-bruno-1');
    expect(secondPatch.relations).toEqual([{ type: 'mother', person: 'Ana Pérez' }]);

    // Switch to Fotos tab and upload a photo without an injected PhotoStore so the default GoogleDrivePhotoStore runs.
    fireEvent.click(screen.getByRole('tab', { name: 'Fotos' }));
    const uploadFile = new File([new Uint8Array(TEST_CROPPED_PHOTO.bytes)], 'ana.jpg', {
      type: 'image/jpeg',
    });
    fireEvent.change(screen.getByLabelText('Subir foto para Ana Pérez'), {
      target: { files: [uploadFile] },
    });

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(7);
      expect(screen.getByRole('button', { name: 'Subir foto' })).not.toBeDisabled();
    });

    expect(String(fetchSpy.mock.calls[3]?.[0])).toContain('https://www.googleapis.com/drive/v3/files');
    expect(String(fetchSpy.mock.calls[5]?.[0])).toContain(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
    );
    expect(String(fetchSpy.mock.calls[6]?.[0])).toBe(
      'https://people.googleapis.com/v1/people/c1:updateContactPhoto',
    );

    // Ensure token never leaked to localStorage, sessionStorage, or any request URL.
    expect(window.localStorage.getItem('contacts-tree:google-client-id')).toBe(
      'real-client.apps.googleusercontent.com',
    );
    expect(window.sessionStorage.length).toBe(0);
    for (const [url] of fetchSpy.mock.calls) {
      expect(String(url)).not.toContain('drive-and-people-token');
    }
  });

  it('never displays Google pending sync warnings in Apple vCard mode and surfaces reconnect on silent Sincronizar expiry', async () => {
    const fixture = createSampleGraphFixture();
    const vcfText = exportContactsToVCard(fixture.contacts.slice(0, 2));
    const vcfFile = new File([vcfText], 'apple.vcf', { type: 'text/vcard' });
    Object.defineProperty(vcfFile, 'text', { value: () => Promise.resolve(vcfText) });

    const { unmount } = render(<App />);
    fireEvent.change(screen.getByLabelText('Seleccionar archivo Apple vCard'), {
      target: { files: [vcfFile] },
    });
    await waitFor(() => {
      expect(screen.getByText('2 contactos')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '+ Nuevo' }));
    fireEvent.change(screen.getByLabelText('Contacto'), { target: { value: fixture.contacts[1].id } });
    fireEvent.click(screen.getByRole('button', { name: 'Crear vínculo' }));

    expect(screen.queryByText('Pendiente de guardar en Google')).not.toBeInTheDocument();
    expect(screen.queryByText('Sin sincronizar')).not.toBeInTheDocument();
    expect(screen.queryByText('Cambios sin sincronizar')).not.toBeInTheDocument();
    unmount();

    // Now test silent Sincronizar returning interaction_required surfaces Reconectar con Google.
    let tokenCalls = 0;
    window.google = {
      accounts: {
        oauth2: {
          initTokenClient: vi.fn((config) => ({
            requestAccessToken: () => {
              tokenCalls += 1;
              if (tokenCalls === 1) {
                config.callback({ access_token: 'initial-token', expires_in: 3600 });
              } else {
                config.callback({ error: 'interaction_required' });
              }
            },
          })),
          revoke: vi.fn((_token, done) => done()),
        },
      },
    };
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          connections: [
            { resourceName: 'people/c1', etag: 'etag-1', names: [{ givenName: 'Ana', familyName: 'Pérez' }] },
          ],
        }),
        { status: 200 },
      ),
    );

    render(<App />);
    fireEvent.change(screen.getByLabelText('Google OAuth Client ID'), {
      target: { value: 'real-client.apps.googleusercontent.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continuar con Google' }));
    await waitFor(() => {
      expect(screen.getByText('1 contactos')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Actualizar desde Google' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Reconectar con Google' })).toBeInTheDocument();
    });
  });
});
