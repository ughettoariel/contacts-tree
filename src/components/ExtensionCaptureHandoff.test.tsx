import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  encodeBytesToBase64,
  InMemoryGraphRepository,
  InMemoryPhotoStore,
} from '../adapters';
import { App } from '../App';
import type { AuthService, AuthUser } from '../auth';
import { exportContactsToVCard } from '../core';
import {
  EXTENSION_BULK_CAPTURE_MESSAGE_TYPE,
  EXTENSION_CAPTURE_MESSAGE_SOURCE,
  EXTENSION_CAPTURE_MESSAGE_TYPE,
  EXTENSION_CAPTURE_VERSION,
  resetGoogleSessionForTests,
} from '../integrations';
import { createSampleGraphFixture } from '../test/fixtures';

const TEST_JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const TEST_JPEG_DATA_URL = `data:image/jpeg;base64,${encodeBytesToBase64(TEST_JPEG_BYTES)}`;

function dispatchExtensionCaptureMessage(
  payload: Record<string, unknown>,
  options: { origin?: string; source?: MessageEventSource | null } = {},
) {
  const event = new MessageEvent('message', {
    origin: options.origin ?? window.location.origin,
    source: options.source === undefined ? window : options.source,
    data: {
      source: EXTENSION_CAPTURE_MESSAGE_SOURCE,
      type: EXTENSION_CAPTURE_MESSAGE_TYPE,
      version: EXTENSION_CAPTURE_VERSION,
      payload,
    },
  });
  act(() => {
    window.dispatchEvent(event);
  });
}

function createFakeAuthService(
  signedInUser: AuthUser,
  accessToken: string | null = 'extension-google-token',
): AuthService {
  let listener: ((user: AuthUser | null) => void) | null = null;
  return {
    async signInWithGoogle() {
      listener?.(signedInUser);
      return { user: signedInUser, accessToken };
    },
    async signOut() {
      listener?.(null);
    },
    onAuthStateChanged(callback) {
      listener = callback;
      callback(null);
      return () => {
        listener = null;
      };
    },
  };
}

describe('Web app browser extension capture handoff flow', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetGoogleSessionForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete window.google;
  });

  it('links an extension capture, saves a candidate photo archived via PhotoStore, and applies it to Google Contacts in one click', async () => {
    window.google = {
      accounts: {
        oauth2: {
          initTokenClient: vi.fn((config) => ({
            requestAccessToken: () => {
              config.callback({ access_token: 'extension-google-token', expires_in: 3600 });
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
        new Response(
          JSON.stringify({
            person: {
              resourceName: 'people/c2',
              etag: 'etag-bruno-photo-1',
              photos: [{ url: 'https://lh3.googleusercontent.com/bruno-512.jpg', default: false }],
            },
          }),
          { status: 200 },
        ),
      );

    const photoStore = new InMemoryPhotoStore();
    const graphRepository = new InMemoryGraphRepository();
    const authService = createFakeAuthService({
      uid: 'uid-ext-user',
      displayName: 'Ariel',
      email: 'ariel@example.com',
      photoURL: null,
    });

    render(
      <App
        photoStore={photoStore}
        cloudOptions={{ authService, graphRepository }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Continuar con Google' }));
    await waitFor(() => {
      expect(screen.getByText('2 contactos')).toBeInTheDocument();
    });

    // Deliver a valid same-origin extension capture for Bruno Díaz from LinkedIn.
    dispatchExtensionCaptureMessage({
      type: EXTENSION_CAPTURE_MESSAGE_TYPE,
      version: EXTENSION_CAPTURE_VERSION,
      platform: 'linkedin',
      displayName: 'Bruno Díaz',
      handle: 'bruno-diaz',
      profileUrl: 'https://www.linkedin.com/in/bruno-diaz/?trk=profile',
      capturedAt: '2026-12-16T18:10:00.000Z',
      photo: {
        dataUrl: TEST_JPEG_DATA_URL,
        mimeType: 'image/jpeg',
        width: 512,
        height: 512,
        byteLength: TEST_JPEG_BYTES.byteLength,
      },
    });

    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'Extensión del navegador' })).toBeInTheDocument();
    });
    expect(screen.getByText('@bruno-diaz')).toBeInTheDocument();
    expect(screen.getByText(/Sugerencia automática: Bruno Díaz/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Contacto destino')).toHaveValue('people/c2');

    // Step 1: Save as candidate photo (archives in PhotoStore and persists verified social link).
    fireEvent.click(screen.getByRole('button', { name: 'Guardar como foto candidata' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Extensión del navegador' })).not.toBeInTheDocument();
    });

    const archivedPhoto = await photoStore.get('uid-ext-user', 'photo-people_c2');
    expect(archivedPhoto).not.toBeNull();
    expect(archivedPhoto?.width).toBe(512);
    expect(archivedPhoto?.mimeType).toBe('image/jpeg');

    const storedGraph = await graphRepository.load('uid-ext-user');
    expect(storedGraph?.socialLinks['people/c2']).toEqual([
      expect.objectContaining({
        platform: 'linkedin',
        handle: 'bruno-diaz',
        url: 'https://www.linkedin.com/in/bruno-diaz/',
      }),
    ]);

    // Verify linked LinkedIn profile appears in the unified social links badge and candidate photo appears in Fotos tab.
    expect(screen.getByRole('link', { name: /LinkedIn/i })).toHaveAttribute(
      'href',
      'https://www.linkedin.com/in/bruno-diaz/',
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Fotos' }));
    expect(screen.getByText('Fotos candidatas (1)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Aplicar en Google Contacts' }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(screen.queryByText('Fotos candidatas (1)')).not.toBeInTheDocument();
    });
    expect(String(fetchSpy.mock.calls[1]?.[0])).toBe(
      'https://people.googleapis.com/v1/people/c2:updateContactPhoto',
    );
    expect(document.querySelector('img[src*="licdn.com"]')).toBeNull();
  });

  it('rejects cross-origin messages and payloads containing blocked social CDN photo URLs', async () => {
    const fixture = createSampleGraphFixture();
    const vcfText = exportContactsToVCard(fixture.contacts.slice(0, 2));
    const vcfFile = new File([vcfText], 'apple.vcf', { type: 'text/vcard' });
    Object.defineProperty(vcfFile, 'text', { value: () => Promise.resolve(vcfText) });

    render(<App />);
    fireEvent.change(screen.getByLabelText('Seleccionar archivo Apple vCard'), {
      target: { files: [vcfFile] },
    });
    await waitFor(() => {
      expect(screen.getByText('2 contactos')).toBeInTheDocument();
    });

    // Cross-origin message must be silently ignored.
    dispatchExtensionCaptureMessage(
      {
        type: EXTENSION_CAPTURE_MESSAGE_TYPE,
        version: EXTENSION_CAPTURE_VERSION,
        platform: 'instagram',
        displayName: 'Ataque Externo',
        handle: 'evil',
        profileUrl: 'https://www.instagram.com/evil/',
        photo: null,
      },
      { origin: 'https://malicious.example' },
    );
    expect(screen.queryByRole('dialog', { name: 'Extensión del navegador' })).not.toBeInTheDocument();

    // Same-origin tampered payload containing a CDN photoUrl must be rejected with an alert.
    dispatchExtensionCaptureMessage({
      type: EXTENSION_CAPTURE_MESSAGE_TYPE,
      version: EXTENSION_CAPTURE_VERSION,
      platform: 'instagram',
      displayName: 'Sofía Méndez',
      handle: 'sofia.mendez',
      profileUrl: 'https://www.instagram.com/sofia.mendez/',
      photoUrl: 'https://scontent.cdninstagram.com/v/expiring.jpg',
      photo: null,
    });

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/URLs externas/i);
    });
    expect(screen.queryByRole('dialog', { name: 'Extensión del navegador' })).not.toBeInTheDocument();
  });

  it('queues captures arriving before account connection and supports manual JSON paste handoff', async () => {
    const photoStore = new InMemoryPhotoStore();
    render(<App photoStore={photoStore} />);

    // Capture arrives while zero contacts are loaded (no demo data exists).
    dispatchExtensionCaptureMessage({
      type: EXTENSION_CAPTURE_MESSAGE_TYPE,
      version: EXTENSION_CAPTURE_VERSION,
      platform: 'x',
      displayName: 'Sofía Méndez',
      handle: 'sofiamendez',
      profileUrl: 'https://x.com/sofiamendez',
      capturedAt: '2026-12-16T18:20:00.000Z',
      photo: {
        dataUrl: TEST_JPEG_DATA_URL,
        mimeType: 'image/jpeg',
        width: 512,
        height: 512,
        byteLength: TEST_JPEG_BYTES.byteLength,
      },
    });

    const captureDialog = screen.getByRole('dialog', { name: 'Extensión del navegador' });
    expect(
      within(captureDialog).getByText(/La captura queda guardada en memoria mientras conectás/i),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Cerrar panel de extensión' }));
    expect(screen.getByText(/esperando que conectes tu cuenta/i)).toBeInTheDocument();

    // Import real vCard contacts and apply the queued capture directly in one click.
    const fixture = createSampleGraphFixture();
    const vcfText = exportContactsToVCard(fixture.contacts.slice(0, 2));
    const vcfFile = new File([vcfText], 'apple.vcf', { type: 'text/vcard' });
    Object.defineProperty(vcfFile, 'text', { value: () => Promise.resolve(vcfText) });
    fireEvent.change(screen.getByLabelText('Seleccionar archivo Apple vCard'), {
      target: { files: [vcfFile] },
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Capturas (1)' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Capturas (1)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Vincular y aplicar foto' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Extensión del navegador' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Extensión' })).toBeInTheDocument();
    });

    // Also verify manual JSON paste fallback works end-to-end.
    fireEvent.click(screen.getByRole('button', { name: 'Extensión' }));
    const manualInput = screen.getByLabelText(
      'Alternativa manual: pegar captura (JSON) de la extensión',
    );
    fireEvent.change(manualInput, {
      target: {
        value: JSON.stringify({
          type: EXTENSION_CAPTURE_MESSAGE_TYPE,
          version: EXTENSION_CAPTURE_VERSION,
          platform: 'facebook',
          displayName: 'Martín Ríos',
          handle: 'martin.rios',
          profileUrl: 'https://www.facebook.com/martin.rios',
          capturedAt: '2026-12-16T18:30:00.000Z',
          photo: null,
        }),
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cargar captura pegada' }));
    expect(screen.getByText('@martin.rios')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Vincular perfil social' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Extensión del navegador' })).not.toBeInTheDocument();
    });
  });

  it('opens bulk match review for CONTACTS_TREE_BULK_PROFILE_CAPTURE, lets the user skip an item, and applies matched links and photos in bulk via PhotoStore', async () => {
    const fixture = createSampleGraphFixture();
    const contactsSubset = fixture.contacts.slice(0, 3);
    const vcfText = exportContactsToVCard(contactsSubset);
    const vcfFile = new File([vcfText], 'apple.vcf', { type: 'text/vcard' });
    Object.defineProperty(vcfFile, 'text', { value: () => Promise.resolve(vcfText) });

    const photoStore = new InMemoryPhotoStore();
    const archiveSpy = vi.spyOn(photoStore, 'archive');
    const graphRepository = new InMemoryGraphRepository();
    const authService = createFakeAuthService(
      {
        uid: 'uid-bulk-user',
        displayName: 'Ariel',
        email: 'ariel@example.com',
        photoURL: null,
      },
      null,
    );

    render(<App photoStore={photoStore} cloudOptions={{ authService, graphRepository }} />);

    fireEvent.change(screen.getByLabelText('Seleccionar archivo Apple vCard'), {
      target: { files: [vcfFile] },
    });
    await waitFor(() => {
      expect(screen.getByText('3 contactos')).toBeInTheDocument();
    });

    const firstContact = contactsSubset[0]!;
    const secondContact = contactsSubset[1]!;

    const bulkEvent = new MessageEvent('message', {
      origin: window.location.origin,
      source: window,
      data: {
        source: EXTENSION_CAPTURE_MESSAGE_SOURCE,
        type: EXTENSION_BULK_CAPTURE_MESSAGE_TYPE,
        version: EXTENSION_CAPTURE_VERSION,
        payload: {
          type: EXTENSION_BULK_CAPTURE_MESSAGE_TYPE,
          version: EXTENSION_CAPTURE_VERSION,
          platform: 'instagram',
          listKind: 'following',
          sourceUrl: 'https://www.instagram.com/ariel/following/',
          capturedAt: '2026-12-25T18:10:00.000Z',
          profiles: [
            {
              platform: 'instagram',
              displayName: `${firstContact.givenName} ${firstContact.familyName}`.trim(),
              handle: 'first_contact_ig',
              profileUrl: 'https://www.instagram.com/first_contact_ig/',
              photo: {
                dataUrl: TEST_JPEG_DATA_URL,
                mimeType: 'image/jpeg',
                width: 512,
                height: 512,
                byteLength: TEST_JPEG_BYTES.byteLength,
              },
            },
            {
              platform: 'instagram',
              displayName: `${secondContact.givenName} ${secondContact.familyName}`.trim(),
              handle: 'second_contact_ig',
              profileUrl: 'https://www.instagram.com/second_contact_ig/',
              photo: null,
            },
            {
              platform: 'instagram',
              displayName: 'Sin Coincidencia Real',
              handle: 'unmatched_user_99',
              profileUrl: 'https://www.instagram.com/unmatched_user_99/',
              photo: null,
            },
          ],
        },
      },
    });
    act(() => {
      window.dispatchEvent(bulkEvent);
    });

    const dialog = await screen.findByRole('dialog', { name: 'Extensión del navegador' });
    expect(within(dialog).getByText('Seguidos')).toBeInTheDocument();
    expect(within(dialog).getByText(/2 coincidencias encontradas/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/Perfiles sin coincidencia \(1\)/i)).toBeInTheDocument();

    // Skip the second matched profile individually.
    const secondCheckbox = within(dialog).getByRole('checkbox', {
      name: new RegExp(`Incluir a ${secondContact.givenName}`, 'i'),
    });
    fireEvent.click(secondCheckbox);

    fireEvent.click(
      within(dialog).getByRole('button', { name: /Aplicar 1 coincidencias \(1 fotos\)/i }),
    );

    await waitFor(() => {
      expect(archiveSpy).toHaveBeenCalledTimes(1);
    });
    expect(archiveSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        mimeType: 'image/jpeg',
        width: 512,
        height: 512,
      }),
    );
    expect(
      screen.getAllByText(/1 perfil vinculado y 1 foto 512×512 aplicada/i).length,
    ).toBeGreaterThan(0);
    expect(document.querySelector('img[src*="cdninstagram.com"]')).toBeNull();
  });
});
