import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createEmptyStoredGraph,
  InMemoryGraphRepository,
  InMemoryPhotoStore,
  type StoredContactGraph,
} from '../adapters';
import { App } from '../App';
import type { AuthService, AuthUser } from '../auth';
import { resetGoogleSessionForTests, seedGoogleAccessToken } from '../integrations';

const ARCHIVED_JPEG_DATA_URL = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA==';

function mockMobileMatchMedia(matches: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn((query: string) => ({
      matches,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

function createSignedInAuthService(user: AuthUser): AuthService {
  let listener: ((nextUser: AuthUser | null) => void) | null = null;
  return {
    signInWithGoogle: vi.fn(async () => ({
      user,
      accessToken: 'fresh-google-token',
    })),
    signOut: vi.fn(async () => {
      listener?.(null);
    }),
    onAuthStateChanged(callback) {
      listener = callback;
      callback(user);
      return () => {
        listener = null;
      };
    },
  };
}

function buildStoredGoogleGraph(): StoredContactGraph {
  return {
    ...createEmptyStoredGraph('2026-12-24T10:00:00.000Z'),
    contacts: [
      {
        id: 'people/c1',
        resourceName: 'people/c1',
        etag: 'etag-c1-v1',
        containerName: 'Google Contacts',
        givenName: 'Ana',
        familyName: 'Pérez',
        nickname: '',
        organizationName: 'Estudio Sur',
        jobTitle: 'Diseñadora',
        birthday: '',
        gender: 'female',
        phones: [{ label: 'Móvil', value: '+54 11 1111-1111' }],
        emails: [{ label: 'Personal', value: 'ana@example.com' }],
        relations: [{ label: 'partner', value: 'Juan Gómez', linkedId: 'people/c2', edgeId: 'edge-fs-1' }],
        photoUrl: 'https://lh3.googleusercontent.com/ana-v1',
        photoBase64: ARCHIVED_JPEG_DATA_URL,
        photoRef: 'gdrive://files/ana-photo-1',
        photoRemoved: false,
        notes: 'Nota previa',
      },
      {
        id: 'people/c2',
        resourceName: 'people/c2',
        etag: 'etag-c2-v1',
        containerName: 'Google Contacts',
        givenName: 'Juan',
        familyName: 'Gómez',
        nickname: '',
        organizationName: '',
        jobTitle: '',
        birthday: '',
        gender: 'male',
        phones: [{ label: 'Móvil', value: '+54 11 2222-2222' }],
        emails: [],
        relations: [{ label: 'partner', value: 'Ana Pérez', linkedId: 'people/c1', edgeId: 'edge-fs-1' }],
        photoUrl: null,
        photoBase64: null,
        photoRemoved: false,
        notes: '',
      },
      {
        id: 'people/c3',
        resourceName: 'people/c3',
        etag: 'etag-c3-v1',
        containerName: 'Google Contacts',
        givenName: 'Carlos',
        familyName: 'Viejo',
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
    edges: [
      {
        id: 'edge-fs-1',
        fromId: 'people/c1',
        toId: 'people/c2',
        fromLabel: 'partner',
        toLabel: 'partner',
        origin: 'manual',
      },
    ],
    positions: {
      'people/c1': { x: 120, y: 240 },
      'people/c2': { x: 460, y: 240 },
      'people/c3': { x: 800, y: 240 },
    },
    socialLinks: {
      'people/c1': [
        {
          platform: 'github',
          handle: 'anaperez',
          url: 'https://github.com/anaperez',
          verifiedAt: '2026-12-20T10:00:00.000Z',
        },
      ],
      'people/c3': [
        {
          platform: 'instagram',
          handle: 'carlosviejo',
          url: 'https://instagram.com/carlosviejo',
          verifiedAt: '2026-12-20T10:00:00.000Z',
        },
      ],
    },
  };
}

describe('Safe Google Contacts resync flow', () => {
  const originalMatchMedia = window.matchMedia;
  const user: AuthUser = {
    uid: 'uid-resync-user',
    displayName: 'Ariel',
    email: 'ariel@example.com',
    photoURL: null,
  };

  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetGoogleSessionForTests();
    seedGoogleAccessToken('active-google-token');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetGoogleSessionForTests();
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: originalMatchMedia,
    });
  });

  it('resyncs from Google on desktop, merges updates/additions/deletions, preserves Firestore metadata, persists to Firestore, and shows a toast summary', async () => {
    const repository = new InMemoryGraphRepository();
    await repository.save(user.uid, buildStoredGoogleGraph());
    const authService = createSignedInAuthService(user);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          connections: [
            {
              resourceName: 'people/c1',
              etag: 'etag-c1-v2',
              names: [{ givenName: 'Ana', familyName: 'Pérez' }],
              organizations: [{ name: 'Estudio Norte', title: 'Directora' }],
              phoneNumbers: [{ formattedType: 'Móvil', value: '+54 11 9999-0000' }],
              emailAddresses: [{ formattedType: 'Personal', value: 'ana@example.com' }],
              photos: [{ url: 'https://lh3.googleusercontent.com/ana-v1' }],
              biographies: [{ value: 'Nota actualizada en Google' }],
              relations: [],
            },
            {
              resourceName: 'people/c2',
              etag: 'etag-c2-v1',
              names: [{ givenName: 'Juan', familyName: 'Gómez' }],
              phoneNumbers: [{ formattedType: 'Móvil', value: '+54 11 2222-2222' }],
              relations: [],
            },
            {
              resourceName: 'people/c4',
              etag: 'etag-c4-v1',
              names: [{ givenName: 'Sofía', familyName: 'Nueva' }],
              relations: [{ type: 'friend', person: 'Ana Pérez' }],
            },
          ],
        }),
        { status: 200 },
      ),
    );

    render(
      <App
        cloudOptions={{ authService, graphRepository: repository }}
        photoStore={new InMemoryPhotoStore()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('3 contactos')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Actualizar desde Google' }));

    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'Notificaciones' })).toHaveTextContent(
        'Actualizado desde Google: 1 agregado, 1 actualizado, 1 eliminado.',
      );
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const savedGraph = await repository.load(user.uid);
    expect(savedGraph?.contacts.map((contact) => contact.id)).toEqual([
      'people/c1',
      'people/c2',
      'people/c4',
    ]);

    const updatedAna = savedGraph?.contacts.find((contact) => contact.id === 'people/c1');
    expect(updatedAna?.organizationName).toBe('Estudio Norte');
    expect(updatedAna?.phones[0]?.value).toBe('+54 11 9999-0000');
    expect(updatedAna?.gender).toBe('female');
    expect(updatedAna?.photoRef).toBe('gdrive://files/ana-photo-1');
    expect(updatedAna?.photoBase64).toBe(ARCHIVED_JPEG_DATA_URL);

    // Preserved Firestore-only edge + newly inferred Google relation from Sofía -> Ana.
    expect(savedGraph?.edges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'edge-fs-1',
          fromId: 'people/c1',
          toId: 'people/c2',
          fromLabel: 'partner',
          toLabel: 'partner',
        }),
        expect.objectContaining({
          fromId: 'people/c4',
          toId: 'people/c1',
          fromLabel: 'friend',
        }),
      ]),
    );
    expect(savedGraph?.positions['people/c1']).toEqual({ x: 120, y: 240 });
    expect(savedGraph?.positions['people/c3']).toBeUndefined();
    expect(savedGraph?.socialLinks['people/c1']).toHaveLength(1);
    expect(savedGraph?.socialLinks['people/c3']).toBeUndefined();
  });

  it('shows the up-to-date toast when Google Contacts has no changes', async () => {
    const repository = new InMemoryGraphRepository();
    await repository.save(user.uid, buildStoredGoogleGraph());
    const authService = createSignedInAuthService(user);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          connections: [
            {
              resourceName: 'people/c1',
              etag: 'etag-c1-v1',
              names: [{ givenName: 'Ana', familyName: 'Pérez' }],
              organizations: [{ name: 'Estudio Sur', title: 'Diseñadora' }],
              phoneNumbers: [{ formattedType: 'Móvil', value: '+54 11 1111-1111' }],
              emailAddresses: [{ formattedType: 'Personal', value: 'ana@example.com' }],
              photos: [{ url: 'https://lh3.googleusercontent.com/ana-v1' }],
              biographies: [{ value: 'Nota previa' }],
              relations: [],
            },
            {
              resourceName: 'people/c2',
              etag: 'etag-c2-v1',
              names: [{ givenName: 'Juan', familyName: 'Gómez' }],
              phoneNumbers: [{ formattedType: 'Móvil', value: '+54 11 2222-2222' }],
              relations: [],
            },
            {
              resourceName: 'people/c3',
              etag: 'etag-c3-v1',
              names: [{ givenName: 'Carlos', familyName: 'Viejo' }],
              relations: [],
            },
          ],
        }),
        { status: 200 },
      ),
    );

    render(
      <App
        cloudOptions={{ authService, graphRepository: repository }}
        photoStore={new InMemoryPhotoStore()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('3 contactos')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Actualizar desde Google' }));

    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'Notificaciones' })).toHaveTextContent(
        'Tus contactos ya estaban al día con Google.',
      );
    });
  });

  it('guards pending local changes with Cancel, Push first, and Resync anyway options', async () => {
    const repository = new InMemoryGraphRepository();
    await repository.save(user.uid, buildStoredGoogleGraph());
    const authService = createSignedInAuthService(user);

    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    render(
      <App
        cloudOptions={{ authService, graphRepository: repository }}
        photoStore={new InMemoryPhotoStore()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('3 contactos')).toBeInTheDocument();
    });

    // Make a local edit on Ana so pendingDiffsCount becomes 1.
    fireEvent.click(screen.getByRole('tab', { name: 'Editar ficha' }));
    const nicknameInput = screen.getByLabelText('Apodo');
    fireEvent.change(nicknameInput, { target: { value: 'Anita local' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Guardar en Google (1)' })).toBeInTheDocument();
    });

    // 1. Cancel closes the confirmation dialog without calling Google People API.
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar desde Google' }));
    const confirmDialog = screen.getByRole('heading', {
      level: 1,
      name: 'Tenés cambios sin guardar en Google',
    }).closest('dialog')!;
    expect(confirmDialog).toHaveAttribute('open');
    expect(within(confirmDialog).getByText(/1 cambio pendiente/i)).toBeInTheDocument();

    fireEvent.click(within(confirmDialog).getByRole('button', { name: 'Cancelar' }));
    expect(
      screen.queryByRole('heading', { level: 1, name: 'Tenés cambios sin guardar en Google' }),
    ).not.toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();

    // 2. Push first pushes local changes then pulls fresh Google contacts.
    fetchSpy
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            resourceName: 'people/c1',
            etag: 'etag-c1-v2',
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            person: {
              etag: 'etag-c1-v2',
              photos: [{ url: 'https://lh3.googleusercontent.com/ana-v1' }],
            },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            connections: [
              {
                resourceName: 'people/c1',
                etag: 'etag-c1-v2',
                names: [{ givenName: 'Ana', familyName: 'Pérez' }],
                nicknames: [{ value: 'Anita local' }],
                organizations: [{ name: 'Estudio Sur', title: 'Diseñadora' }],
                phoneNumbers: [{ formattedType: 'Móvil', value: '+54 11 1111-1111' }],
                emailAddresses: [{ formattedType: 'Personal', value: 'ana@example.com' }],
                photos: [{ url: 'https://lh3.googleusercontent.com/ana-v1' }],
                biographies: [{ value: 'Nota previa' }],
                relations: [{ type: 'partner', person: 'Juan Gómez' }],
              },
              {
                resourceName: 'people/c2',
                etag: 'etag-c2-v1',
                names: [{ givenName: 'Juan', familyName: 'Gómez' }],
                phoneNumbers: [{ formattedType: 'Móvil', value: '+54 11 2222-2222' }],
                relations: [{ type: 'partner', person: 'Ana Pérez' }],
              },
              {
                resourceName: 'people/c3',
                etag: 'etag-c3-v1',
                names: [{ givenName: 'Carlos', familyName: 'Viejo' }],
              },
            ],
          }),
          { status: 200 },
        ),
      );

    fireEvent.click(screen.getByRole('button', { name: 'Actualizar desde Google' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar en Google primero' }));

    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'Notificaciones' })).toHaveTextContent(
        'Tus contactos ya estaban al día con Google.',
      );
    });
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain(':updateContact');
    expect(String(fetchSpy.mock.calls[1]?.[0])).toContain(':updateContactPhoto');
    expect(String(fetchSpy.mock.calls[2]?.[0])).toContain('/v1/people/me/connections');

    // 3. Make another local edit and choose "Actualizar igual" (pull anyway).
    fireEvent.change(screen.getByLabelText('Apodo'), { target: { value: 'Descartable' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Guardar en Google (1)' })).toBeInTheDocument();
    });

    fetchSpy.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          connections: [
            {
              resourceName: 'people/c1',
              etag: 'etag-c1-v3',
              names: [{ givenName: 'Ana', familyName: 'Pérez' }],
              nicknames: [{ value: 'Apodo desde Google' }],
              organizations: [{ name: 'Estudio Sur', title: 'Diseñadora' }],
              phoneNumbers: [{ formattedType: 'Móvil', value: '+54 11 1111-1111' }],
              emailAddresses: [{ formattedType: 'Personal', value: 'ana@example.com' }],
              photos: [{ url: 'https://lh3.googleusercontent.com/ana-v1' }],
              biographies: [{ value: 'Nota previa' }],
              relations: [{ type: 'partner', person: 'Juan Gómez' }],
            },
            {
              resourceName: 'people/c2',
              etag: 'etag-c2-v1',
              names: [{ givenName: 'Juan', familyName: 'Gómez' }],
              phoneNumbers: [{ formattedType: 'Móvil', value: '+54 11 2222-2222' }],
              relations: [{ type: 'partner', person: 'Ana Pérez' }],
            },
            {
              resourceName: 'people/c3',
              etag: 'etag-c3-v1',
              names: [{ givenName: 'Carlos', familyName: 'Viejo' }],
            },
          ],
        }),
        { status: 200 },
      ),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Actualizar desde Google' }));
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar igual' }));

    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'Notificaciones' })).toHaveTextContent('Se actualizó 1 contacto desde Google.');
    });
    expect(screen.getByLabelText('Apodo')).toHaveValue('Apodo desde Google');
  });

  it('exposes the resync button on mobile topbar and mobile actions sheet', async () => {
    mockMobileMatchMedia(true);
    const repository = new InMemoryGraphRepository();
    await repository.save(user.uid, buildStoredGoogleGraph());
    const authService = createSignedInAuthService(user);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          connections: [
            {
              resourceName: 'people/c1',
              etag: 'etag-c1-v1',
              names: [{ givenName: 'Ana', familyName: 'Pérez' }],
              organizations: [{ name: 'Estudio Sur', title: 'Diseñadora' }],
              phoneNumbers: [{ formattedType: 'Móvil', value: '+54 11 1111-1111' }],
              emailAddresses: [{ formattedType: 'Personal', value: 'ana@example.com' }],
              photos: [{ url: 'https://lh3.googleusercontent.com/ana-v1' }],
              biographies: [{ value: 'Nota previa' }],
            },
            {
              resourceName: 'people/c2',
              etag: 'etag-c2-v1',
              names: [{ givenName: 'Juan', familyName: 'Gómez' }],
              phoneNumbers: [{ formattedType: 'Móvil', value: '+54 11 2222-2222' }],
            },
            {
              resourceName: 'people/c3',
              etag: 'etag-c3-v1',
              names: [{ givenName: 'Carlos', familyName: 'Viejo' }],
            },
          ],
        }),
        { status: 200 },
      ),
    );

    render(
      <App
        cloudOptions={{ authService, graphRepository: repository }}
        photoStore={new InMemoryPhotoStore()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('3 contactos')).toBeInTheDocument();
    });

    // Directly visible in mobile topbar controls.
    const mobileTopbarResync = screen.getByRole('button', { name: 'Actualizar desde Google' });
    fireEvent.click(mobileTopbarResync);

    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'Notificaciones' })).toHaveTextContent(
        'Tus contactos ya estaban al día con Google.',
      );
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Also accessible inside the mobile Sincronizar/Acciones bottom sheet.
    const tabBar = screen.getByRole('navigation', { name: 'Navegación principal' });
    fireEvent.click(within(tabBar).getByRole('button', { name: /Sincronizar/i }));
    const actionsSheet = screen.getByRole('dialog', { name: 'Sincronizar y acciones' });
    fireEvent.click(within(actionsSheet).getByRole('button', { name: /Actualizar desde Google/i }));

    // Because Ana <-> Juan is a Firestore-only edge not yet in Google, the confirmation guard opens.
    await waitFor(() => {
      expect(
        screen.getByRole('heading', { level: 1, name: 'Tenés cambios sin guardar en Google' }),
      ).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar igual' }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });
  });
});
