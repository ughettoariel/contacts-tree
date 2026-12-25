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
import { mergePulledGoogleContacts } from '../hooks/graphHydration';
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
    },
    socialLinks: {},
  };
}

describe('Safe Google Contacts resync verification edge cases', () => {
  const originalMatchMedia = window.matchMedia;
  const originalGoogleGlobal = window.google;
  const user: AuthUser = {
    uid: 'uid-resync-verifier',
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
    window.google = originalGoogleGlobal;
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: originalMatchMedia,
    });
  });

  it('does NOT pull or overwrite local pending changes when "Guardar en Google primero" fails', async () => {
    const repository = new InMemoryGraphRepository();
    await repository.save(user.uid, buildStoredGoogleGraph());
    const authService = createSignedInAuthService(user);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            code: 409,
            status: 'FAILED_PRECONDITION',
            message: 'etag mismatch',
          },
        }),
        { status: 409 },
      ),
    );

    render(
      <App
        cloudOptions={{ authService, graphRepository: repository }}
        photoStore={new InMemoryPhotoStore()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('2 contactos')).toBeInTheDocument();
    });

    // Make a local edit on Ana so pendingDiffsCount becomes 1.
    fireEvent.click(screen.getByRole('tab', { name: 'Editar ficha' }));
    fireEvent.change(screen.getByLabelText('Apodo'), { target: { value: 'Anita sin perder' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Guardar en Google (1)' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Actualizar desde Google' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar en Google primero' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/conflicto de etag/i);
    });

    // Only the failed updateContact call was made; connections pull was NOT executed.
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain(':updateContact');
    expect(screen.getByLabelText('Apodo')).toHaveValue('Anita sin perder');
    expect(screen.getByRole('button', { name: 'Guardar en Google (1)' })).toBeInTheDocument();
  });

  it('sanitizes blocked social CDN photo URLs and unsafe photoBase64 during merge while preserving photoRef', () => {
    const merged = mergePulledGoogleContacts({
      pulledContacts: [
        {
          id: 'people/c1',
          resourceName: 'people/c1',
          etag: 'etag-c1-v2',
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
          photoUrl: 'https://media.licdn.com/dms/image/hotlink-forbidden.jpg',
          photoBase64: 'javascript:alert(1)',
          photoRemoved: false,
          notes: '',
        },
        {
          id: 'people/c4',
          resourceName: 'people/c4',
          etag: 'etag-c4-v1',
          containerName: 'Google Contacts',
          givenName: 'Sofía',
          familyName: 'Nueva',
          nickname: '',
          organizationName: '',
          jobTitle: '',
          birthday: '',
          phones: [],
          emails: [],
          relations: [],
          photoUrl: 'https://scontent.cdninstagram.com/v/t51.2885-19/blocked.jpg',
          photoBase64: 'data:text/html;base64,PHNjcmlwdD4=',
          photoRemoved: false,
          notes: '',
        },
      ],
      existingContacts: [
        {
          id: 'people/c1',
          resourceName: 'people/c1',
          etag: 'etag-c1-v1',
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
          photoUrl: 'https://lh3.googleusercontent.com/ana-v1',
          photoBase64: ARCHIVED_JPEG_DATA_URL,
          photoRef: 'gdrive://files/ana-photo-1',
          photoRemoved: false,
          notes: '',
        },
      ],
      existingEdges: [],
      existingPositions: { 'people/c1': { x: 50, y: 60 } },
      existingSocialLinks: {},
      selectedContactId: 'people/c1',
    });

    const ana = merged.contacts.find((contact) => contact.id === 'people/c1');
    const sofia = merged.contacts.find((contact) => contact.id === 'people/c4');

    // Blocked social CDN URL is sanitized to null; valid existing archived photoBase64 and photoRef are preserved.
    expect(ana?.photoUrl).toBeNull();
    expect(ana?.photoBase64).toBe(ARCHIVED_JPEG_DATA_URL);
    expect(ana?.photoRef).toBe('gdrive://files/ana-photo-1');

    // New contact's blocked CDN URL and non-image base64 are both sanitized to null.
    expect(sofia?.photoUrl).toBeNull();
    expect(sofia?.photoBase64).toBeNull();
  });

  it('dismisses ResyncConfirmDialog on Escape key and close button without pulling from Google', async () => {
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
      expect(screen.getByText('2 contactos')).toBeInTheDocument();
    });

    // Create a local pending diff.
    fireEvent.click(screen.getByRole('tab', { name: 'Editar ficha' }));
    fireEvent.change(screen.getByLabelText('Apodo'), { target: { value: 'Anita' } });
    fireEvent.click(screen.getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Guardar en Google (1)' })).toBeInTheDocument();
    });

    // Open and dismiss via Escape key.
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar desde Google' }));
    expect(
      screen.getByRole('heading', { level: 2, name: 'Tenés cambios sin guardar en Google' }),
    ).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(
      screen.queryByRole('heading', { level: 2, name: 'Tenés cambios sin guardar en Google' }),
    ).not.toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();

    // Open and dismiss via close (×) button.
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar desde Google' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar diálogo de actualización' }));
    expect(
      screen.queryByRole('heading', { level: 2, name: 'Tenés cambios sin guardar en Google' }),
    ).not.toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('shows "Actualizando…" loading state while resync is in flight and guards pending diffs on mobile topbar', async () => {
    mockMobileMatchMedia(true);
    const repository = new InMemoryGraphRepository();
    await repository.save(user.uid, buildStoredGoogleGraph());
    const authService = createSignedInAuthService(user);

    const deferredFetch: { resolve: ((response: Response) => void) | null } = { resolve: null };
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          deferredFetch.resolve = resolve;
        }),
    );

    render(
      <App
        cloudOptions={{ authService, graphRepository: repository }}
        photoStore={new InMemoryPhotoStore()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('2 contactos')).toBeInTheDocument();
    });

    // Trigger resync from mobile topbar and verify loading state ("Actualizando…") and disabled button.
    const resyncButton = screen.getByRole('button', { name: 'Actualizar desde Google' });
    fireEvent.click(resyncButton);

    await waitFor(() => {
      const loadingButton = screen.getByRole('button', { name: 'Actualizando…' });
      expect(loadingButton).toBeDisabled();
    });

    // Resolve with only Juan (Ana removed -> verifies selected contact fallback too).
    deferredFetch.resolve?.(
      new Response(
        JSON.stringify({
          connections: [
            {
              resourceName: 'people/c2',
              etag: 'etag-c2-v1',
              names: [{ givenName: 'Juan', familyName: 'Gómez' }],
              phoneNumbers: [{ formattedType: 'Móvil', value: '+54 11 2222-2222' }],
              relations: [],
            },
          ],
        }),
        { status: 200 },
      ),
    );

    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'Notificaciones' })).toHaveTextContent(
        'Se eliminó 1 contacto que ya no estaba en Google.',
      );
    });
    expect(screen.getByText('1 contactos')).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Edit Juan in mobile inspector to create a pending diff, then click mobile topbar resync -> must open confirm dialog.
    const tabBar = screen.getByRole('navigation', { name: 'Navegación principal' });
    fireEvent.click(within(tabBar).getByRole('button', { name: /Ficha/i }));
    const inspectorSheet = screen.getByRole('dialog', { name: 'Ficha' });
    fireEvent.click(within(inspectorSheet).getByRole('tab', { name: 'Editar ficha' }));
    fireEvent.change(within(inspectorSheet).getByLabelText('Apodo'), {
      target: { value: 'Juancito' },
    });
    fireEvent.click(within(inspectorSheet).getByRole('button', { name: 'Guardar cambios' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Guardar (1)' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Actualizar desde Google' }));
    expect(
      screen.getByRole('heading', { level: 2, name: 'Tenés cambios sin guardar en Google' }),
    ).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('supports safe resync in non-cloud OAuth Client ID mode without discarding local edges', async () => {
    const requestAccessTokenSpy = vi.fn();
    window.google = {
      accounts: {
        oauth2: {
          initTokenClient: vi.fn((config) => ({
            requestAccessToken: (options?: { prompt?: string }) => {
              requestAccessTokenSpy(options);
              config.callback({ access_token: 'gis-token-1', expires_in: 3600 });
            },
          })),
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
                relations: [{ type: 'partner', person: 'Juan Gómez' }],
              },
              {
                resourceName: 'people/c2',
                etag: 'etag-2',
                names: [{ givenName: 'Juan', familyName: 'Gómez' }],
                relations: [{ type: 'partner', person: 'Ana Pérez' }],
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
                resourceName: 'people/c1',
                etag: 'etag-1-v2',
                names: [{ givenName: 'Ana', familyName: 'Pérez' }],
                organizations: [{ name: 'Nueva Org' }],
                relations: [{ type: 'partner', person: 'Juan Gómez' }],
              },
              {
                resourceName: 'people/c2',
                etag: 'etag-2',
                names: [{ givenName: 'Juan', familyName: 'Gómez' }],
                relations: [{ type: 'partner', person: 'Ana Pérez' }],
              },
              {
                resourceName: 'people/c3',
                etag: 'etag-3',
                names: [{ givenName: 'Lucía', familyName: 'Nueva' }],
              },
            ],
          }),
          { status: 200 },
        ),
      );

    render(<App photoStore={new InMemoryPhotoStore()} />);

    const clientIdInput = screen.getByLabelText(/Google OAuth Client ID/i);
    fireEvent.change(clientIdInput, { target: { value: '123456-test.apps.googleusercontent.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Continuar con Google' }));

    await waitFor(() => {
      expect(screen.getByText('2 contactos')).toBeInTheDocument();
    });

    // Resync in non-cloud mode: uses silent prompt ('') and merges pulled contacts with toast summary.
    fireEvent.click(screen.getByRole('button', { name: 'Actualizar desde Google' }));

    await waitFor(() => {
      expect(screen.getByRole('region', { name: 'Notificaciones' })).toHaveTextContent(
        'Actualizado desde Google: 1 agregado, 1 actualizado.',
      );
    });
    expect(screen.getByText('3 contactos')).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(requestAccessTokenSpy).toHaveBeenNthCalledWith(1, { prompt: 'consent' });
    expect(requestAccessTokenSpy).toHaveBeenNthCalledWith(2, { prompt: '' });
  });
});
