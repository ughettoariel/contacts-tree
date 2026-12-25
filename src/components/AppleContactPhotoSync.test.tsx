import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryPhotoStore } from '../adapters';
import { App } from '../App';
import { resetGoogleSessionForTests, type CroppedContactPhoto } from '../integrations';
import { MobileActionsSheetContent } from './MobileActionsSheetContent';

const VALID_JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const TEST_CROPPED_PHOTO: CroppedContactPhoto = {
  bytes: VALID_JPEG_BYTES,
  dataUrl: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
  mimeType: 'image/jpeg',
  width: 512,
  height: 512,
  byteLength: VALID_JPEG_BYTES.byteLength,
};

function setupGoogleOAuthMock(accessToken = 'google-sync-token') {
  window.google = {
    accounts: {
      oauth2: {
        initTokenClient: vi.fn((config) => ({
          requestAccessToken: () => {
            config.callback({ access_token: accessToken, expires_in: 3600 });
          },
        })),
        revoke: vi.fn((_token, done) => done()),
      },
    },
  };
}

describe('Apple Contacts photo sync UI flows', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetGoogleSessionForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete window.google;
  });

  it('shows Apple Contacts promotion action in PhotosTab only for PROFILE-only Google photos and promotes on click', async () => {
    setupGoogleOAuthMock();
    const photoStore = new InMemoryPhotoStore();
    const cropPhoto = vi.fn(async () => TEST_CROPPED_PHOTO);

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('people/me/connections')) {
        return new Response(
          JSON.stringify({
            connections: [
              {
                resourceName: 'people/c-profile',
                etag: 'etag-1',
                names: [{ givenName: 'Sofía', familyName: 'Méndez' }],
                photos: [
                  {
                    url: 'https://lh3.googleusercontent.com/sofia-profile.jpg',
                    default: false,
                    metadata: { primary: true, source: { type: 'PROFILE' } },
                  },
                ],
              },
              {
                resourceName: 'people/c-contact',
                etag: 'etag-2',
                names: [{ givenName: 'Martín', familyName: 'Ríos' }],
                photos: [
                  {
                    url: 'https://lh3.googleusercontent.com/martin-contact.jpg',
                    default: false,
                    metadata: { primary: true, source: { type: 'CONTACT' } },
                  },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url === 'https://lh3.googleusercontent.com/sofia-profile.jpg') {
        return new Response(VALID_JPEG_BYTES, {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        });
      }
      if (url.includes('people/c-profile:updateContactPhoto')) {
        return new Response(
          JSON.stringify({
            person: {
              etag: 'etag-1-promoted',
              photos: [
                {
                  url: 'https://lh3.googleusercontent.com/sofia-contact-saved.jpg',
                  default: false,
                  metadata: { primary: true, source: { type: 'CONTACT' } },
                },
              ],
            },
          }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    render(<App photoStore={photoStore} cropPhoto={cropPhoto} />);

    fireEvent.change(screen.getByLabelText('Google OAuth Client ID'), {
      target: { value: 'test-client.apps.googleusercontent.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continuar con Google' }));

    await waitFor(() => {
      expect(screen.getByText('2 contactos')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('tab', { name: 'Fotos' }));

    expect(screen.getByText('Foto solo de perfil de Google')).toBeInTheDocument();
    const promoteButton = screen.getByRole('button', {
      name: 'Guardar foto para Apple Contacts',
    });
    fireEvent.click(promoteButton);

    await waitFor(() => {
      expect(
        screen.getByText(/Foto de Sofía Méndez guardada en Google Contacts para sincronizar con Apple Contacts/i),
      ).toBeInTheDocument();
    });

    expect(screen.queryByText('Foto solo de perfil de Google')).not.toBeInTheDocument();
    expect(cropPhoto).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://people.googleapis.com/v1/people/c-profile:updateContactPhoto',
      expect.objectContaining({ method: 'PATCH' }),
    );
    expect(await photoStore.listByUser('google-session')).toHaveLength(1);
  });

  it('runs bulk promotion from PhotosTab and reports partial failures cleanly in Spanish', async () => {
    setupGoogleOAuthMock();
    const photoStore = new InMemoryPhotoStore();
    const cropPhoto = vi.fn(async () => TEST_CROPPED_PHOTO);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('people/me/connections')) {
        return new Response(
          JSON.stringify({
            connections: [
              {
                resourceName: 'people/c1',
                etag: 'etag-1',
                names: [{ givenName: 'Ana', familyName: 'Pérez' }],
                photos: [
                  {
                    url: 'https://lh3.googleusercontent.com/ana-profile.jpg',
                    default: false,
                    metadata: { source: { type: 'PROFILE' } },
                  },
                ],
              },
              {
                resourceName: 'people/c2',
                etag: 'etag-2',
                names: [{ givenName: 'Bruno', familyName: 'Díaz' }],
                photos: [
                  {
                    url: 'https://lh3.googleusercontent.com/bruno-cors-fail.jpg',
                    default: false,
                    metadata: { source: { type: 'PROFILE' } },
                  },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url === 'https://lh3.googleusercontent.com/ana-profile.jpg') {
        return new Response(VALID_JPEG_BYTES, {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        });
      }
      if (url === 'https://lh3.googleusercontent.com/bruno-cors-fail.jpg') {
        throw new TypeError('Failed to fetch');
      }
      if (url.includes('people/c1:updateContactPhoto')) {
        return new Response(
          JSON.stringify({
            person: {
              etag: 'etag-1-saved',
              photos: [
                {
                  url: 'https://lh3.googleusercontent.com/ana-contact.jpg',
                  default: false,
                  metadata: { source: { type: 'CONTACT' } },
                },
              ],
            },
          }),
          { status: 200 },
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    render(<App photoStore={photoStore} cropPhoto={cropPhoto} />);

    fireEvent.change(screen.getByLabelText('Google OAuth Client ID'), {
      target: { value: 'test-client.apps.googleusercontent.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continuar con Google' }));

    await waitFor(() => {
      expect(screen.getByText('2 contactos')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('tab', { name: 'Fotos' }));

    const bulkButton = screen.getByRole('button', {
      name: 'Guardar todas para Apple Contacts (2)',
    });
    fireEvent.click(bulkButton);

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        /Se guardó 1 foto para Apple Contacts, pero 1 falló.*Bruno Díaz/i,
      );
    });

    // Ana is promoted, so only 1 profile-only contact remains.
    expect(
      screen.getByRole('button', { name: 'Guardar 1 foto para Apple Contacts' }),
    ).toBeInTheDocument();
  });

  it('embeds remote Google photoUrl contacts as JPEG base64 during .vcf export with fallback on failed fetch', async () => {
    setupGoogleOAuthMock();
    const photoStore = new InMemoryPhotoStore();
    const cropPhoto = vi.fn(async () => TEST_CROPPED_PHOTO);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('people/me/connections')) {
        return new Response(
          JSON.stringify({
            connections: [
              {
                resourceName: 'people/c1',
                etag: 'etag-1',
                names: [{ givenName: 'Sofía', familyName: 'Méndez' }],
                photos: [
                  {
                    url: 'https://lh3.googleusercontent.com/sofia.jpg',
                    default: false,
                    metadata: { source: { type: 'PROFILE' } },
                  },
                ],
              },
              {
                resourceName: 'people/c2',
                etag: 'etag-2',
                names: [{ givenName: 'Martín', familyName: 'Ríos' }],
                photos: [
                  {
                    url: 'https://lh3.googleusercontent.com/martin-fail.jpg',
                    default: false,
                    metadata: { source: { type: 'PROFILE' } },
                  },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url === 'https://lh3.googleusercontent.com/sofia.jpg') {
        return new Response(VALID_JPEG_BYTES, {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        });
      }
      if (url === 'https://lh3.googleusercontent.com/martin-fail.jpg') {
        return new Response('', { status: 500 });
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    let exportedBlob: Blob | null = null;
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn((blob: Blob | MediaSource) => {
      exportedBlob = blob instanceof Blob ? blob : null;
      return 'blob:contacts-tree-test';
    });
    URL.revokeObjectURL = vi.fn();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    try {
      render(<App photoStore={photoStore} cropPhoto={cropPhoto} />);

      fireEvent.change(screen.getByLabelText('Google OAuth Client ID'), {
        target: { value: 'test-client.apps.googleusercontent.com' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Continuar con Google' }));

      await waitFor(() => {
        expect(screen.getByText('2 contactos')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: 'Más' }));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Exportar .vcf' }));

      await waitFor(() => {
        expect(
          screen.getByText(
            /Se exportaron 2 contactos a contacts-tree\.vcf\. \(1 foto incrustada; 1 no se pudo descargar\)/i,
          ),
        ).toBeInTheDocument();
      });

      expect(exportedBlob).not.toBeNull();
      const vcfText = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(new Error('Failed to read exported blob'));
        reader.readAsText(exportedBlob!);
      });
      expect(vcfText).toContain('FN:Sofía Méndez');
      expect(vcfText).toContain('FN:Martín Ríos');
      expect(vcfText).toContain('PHOTO;ENCODING=b;TYPE=JPEG:/9j/4AAQSkZJRg==');
      // Only 1 photo embedded (Sofía), Martín fell back gracefully.
      expect(vcfText.match(/PHOTO;ENCODING=b;TYPE=JPEG:/g)).toHaveLength(1);
    } finally {
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
      clickSpy.mockRestore();
    }
  });

  it('flags expired Google session and shows reconnect action when single PROFILE photo promotion returns 401', async () => {
    let oauthCallCount = 0;
    window.google = {
      accounts: {
        oauth2: {
          initTokenClient: vi.fn((config) => ({
            requestAccessToken: () => {
              oauthCallCount += 1;
              if (oauthCallCount === 1) {
                config.callback({ access_token: 'expiring-token', expires_in: 3600 });
              } else {
                config.callback({ error: 'interaction_required' });
              }
            },
          })),
          revoke: vi.fn((_token, done) => done()),
        },
      },
    };

    const photoStore = new InMemoryPhotoStore();
    const cropPhoto = vi.fn(async () => TEST_CROPPED_PHOTO);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('people/me/connections')) {
        return new Response(
          JSON.stringify({
            connections: [
              {
                resourceName: 'people/c-expired',
                etag: 'etag-1',
                names: [{ givenName: 'Sofía', familyName: 'Méndez' }],
                photos: [
                  {
                    url: 'https://lh3.googleusercontent.com/sofia-profile.jpg',
                    default: false,
                    metadata: { primary: true, source: { type: 'PROFILE' } },
                  },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url === 'https://lh3.googleusercontent.com/sofia-profile.jpg') {
        return new Response(VALID_JPEG_BYTES, {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        });
      }
      if (url.includes('people/c-expired:updateContactPhoto')) {
        return new Response(
          JSON.stringify({ error: { code: 401, message: 'Invalid Credentials' } }),
          { status: 401 },
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    });

    render(<App photoStore={photoStore} cropPhoto={cropPhoto} />);

    fireEvent.change(screen.getByLabelText('Google OAuth Client ID'), {
      target: { value: 'test-client.apps.googleusercontent.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continuar con Google' }));

    await waitFor(() => {
      expect(screen.getByText('1 contactos')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('tab', { name: 'Fotos' }));
    fireEvent.click(screen.getByRole('button', { name: 'Guardar foto para Apple Contacts' }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(/sesión de Google venció/i);
    });
    expect(screen.getByRole('button', { name: 'Reconectar con Google' })).toBeInTheDocument();
    expect(screen.getByText('Foto solo de perfil de Google')).toBeInTheDocument();
  });

  it('triggers bulk Apple Contacts promotion from MobileActionsSheetContent when PROFILE-only photos exist', () => {
    const onPromoteAllProfilePhotos = vi.fn();

    render(
      <MobileActionsSheetContent
        activeSource="google"
        coupleBranchesEnabled={false}
        pendingDiffsCount={0}
        pendingSocialSuggestionsCount={0}
        pendingCapturesCount={0}
        profileOnlyPhotosCount={3}
        isConnectingGoogle={false}
        isPushingGoogle={false}
        isPromotingPhotos={false}
        isExportingVCard={false}
        onToggleCoupleBranches={vi.fn()}
        onAutoArrange={vi.fn()}
        onPushGoogleDiffs={vi.fn()}
        onSyncGoogle={vi.fn()}
        onPromoteAllProfilePhotos={onPromoteAllProfilePhotos}
        onOpenSocialImporter={vi.fn()}
        onOpenExtensionModal={vi.fn()}
        onImportVCard={vi.fn()}
        onExportVCard={vi.fn()}
        onDisconnect={vi.fn()}
      />,
    );

    const bulkMobileButton = screen.getByRole('button', {
      name: /Guardar fotos para Apple \(3\)/i,
    });
    fireEvent.click(bulkMobileButton);
    expect(onPromoteAllProfilePhotos).toHaveBeenCalledTimes(1);
  });
});
