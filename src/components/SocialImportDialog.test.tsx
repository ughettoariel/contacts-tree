import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createEmptyStoredGraph,
  InMemoryGraphRepository,
  InMemoryPhotoStore,
} from '../adapters';
import { App } from '../App';
import type { AuthService, AuthUser } from '../auth';
import { exportContactsToVCard } from '../core';
import { resetGoogleSessionForTests } from '../integrations/googleContacts';
import { createSampleGraphFixture } from '../test/fixtures';

const VALID_JPEG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46,
]);

function createSignedInAuth(user: AuthUser): AuthService {
  return {
    signInWithGoogle: vi.fn(async () => ({ user, accessToken: null })),
    signOut: vi.fn(async () => {}),
    onAuthStateChanged(callback) {
      callback(user);
      return () => {};
    },
  };
}

function makeTextFile(content: string, name: string, type: string): File {
  const file = new File([content], name, { type });
  const encoded = new TextEncoder().encode(content);
  Object.defineProperty(file, 'arrayBuffer', {
    value: () => Promise.resolve(encoded.buffer),
  });
  Object.defineProperty(file, 'text', {
    value: () => Promise.resolve(content),
  });
  return file;
}

describe('Social export importer, confirmation queue, GitHub/Bluesky lookup, and inspector badges', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetGoogleSessionForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('parses local exports, presents Spanish one-click confirmation queue without auto-overwriting, persists to Firestore, and shows safe clickable badges', async () => {
    const repository = new InMemoryGraphRepository();
    const photoStore = new InMemoryPhotoStore();
    const fixture = createSampleGraphFixture();
    await repository.save('uid-social', {
      ...createEmptyStoredGraph('2026-12-16T15:00:00.000Z'),
      contacts: fixture.contacts.slice(0, 3),
      edges: fixture.edges.slice(0, 1),
      positions: {
        'contact-1': { x: 200, y: 200 },
        'contact-2': { x: 460, y: 200 },
      },
      socialLinks: {},
    });

    const authService = createSignedInAuth({
      uid: 'uid-social',
      displayName: 'Ariel',
      email: 'ariel@example.com',
      photoURL: null,
    });

    render(<App cloudOptions={{ authService, graphRepository: repository }} photoStore={photoStore} />);

    await waitFor(() => {
      expect(screen.getByText('3 contactos')).toBeInTheDocument();
    });

    // Open the lazy-loaded Social Importer dialog
    fireEvent.click(screen.getByRole('button', { name: 'Redes sociales' }));
    await waitFor(() => {
      const dialog = document.querySelector('dialog.social-dialog') as HTMLDialogElement | null;
      expect(dialog).not.toBeNull();
      expect(dialog?.hasAttribute('open')).toBe(true);
    });

    const instagramFile = makeTextFile(
      JSON.stringify({
        relationships_following: [
          {
            title: 'martin_rios',
            string_list_data: [
              {
                href: 'https://www.instagram.com/_u/martin_rios',
                value: 'martin_rios',
              },
            ],
          },
        ],
      }),
      'following.json',
      'application/json',
    );

    const linkedInFile = makeTextFile(
      'First Name,Last Name,URL,Email Address,Company,Position,Connected On\nSofía,Méndez,https://www.linkedin.com/in/sofia-mendez,sofia@example.com,Estudio,Líder,01 Oct 2025',
      'Connections.csv',
      'text/csv',
    );

    const fileInput = screen.getByLabelText('Seleccionar archivos de exportación social');
    fireEvent.change(fileInput, { target: { files: [instagramFile, linkedInFile] } });

    await waitFor(() => {
      expect(screen.getByText(/Cola de confirmación \(2\)/)).toBeInTheDocument();
    });

    // Contacts must NOT be auto-overwritten before explicit confirmation
    const savedBeforeConfirm = await repository.load('uid-social');
    expect(savedBeforeConfirm?.socialLinks).toEqual({});

    // Dismiss Sofía's suggestion without changing contacts
    fireEvent.click(screen.getByRole('button', { name: 'Descartar LinkedIn para Sofía Méndez' }));
    expect(screen.getByText(/Cola de confirmación \(1\)/)).toBeInTheDocument();

    // Confirm Martín's Instagram suggestion in one click
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar Instagram de Martín Ríos' }));
    expect(screen.getByText(/Cola de confirmación \(0\)/)).toBeInTheDocument();

    await waitFor(async () => {
      const savedAfterConfirm = await repository.load('uid-social');
      expect(savedAfterConfirm?.socialLinks['contact-1']).toHaveLength(1);
      expect(savedAfterConfirm?.socialLinks['contact-1']?.[0]).toMatchObject({
        platform: 'instagram',
        handle: 'martin_rios',
        url: 'https://www.instagram.com/martin_rios',
      });
    });

    // Close dialog and verify clickable badge inside ContactInspector
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar diálogo de redes sociales' }));

    const inspector = screen.getByRole('complementary', { name: 'Ficha del contacto' });
    const badgeLink = within(inspector).getByRole('link', {
      name: /Instagram: @martin_rios/i,
    });
    expect(badgeLink).toHaveAttribute('href', 'https://www.instagram.com/martin_rios');
    expect(badgeLink).toHaveAttribute('target', '_blank');
    expect(badgeLink).toHaveAttribute('rel', 'noopener noreferrer');

    // Remove the badge and undo via toast
    fireEvent.click(
      within(inspector).getByRole('button', { name: /Quitar perfil de Instagram/i }),
    );
    expect(
      within(inspector).queryByRole('link', { name: /Instagram: @martin_rios/i }),
    ).not.toBeInTheDocument();

    const notifications = screen.getByRole('region', { name: 'Notificaciones' });
    fireEvent.click(within(notifications).getByRole('button', { name: 'Deshacer' }));
    expect(
      within(inspector).getByRole('link', { name: /Instagram: @martin_rios/i }),
    ).toBeInTheDocument();
  });

  it('fetches GitHub public profile, archives avatar through PhotoStore without hotlinking, and persists link', async () => {
    const repository = new InMemoryGraphRepository();
    const photoStore = new InMemoryPhotoStore();
    const fixture = createSampleGraphFixture();
    const vcfText = exportContactsToVCard(fixture.contacts.slice(0, 2));
    const vcfFile = makeTextFile(vcfText, 'contacts.vcf', 'text/vcard');

    const authService = createSignedInAuth({
      uid: 'uid-lookup',
      displayName: 'Ariel',
      email: 'ariel@example.com',
      photoURL: null,
    });

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            login: 'mrios-dev',
            name: 'Martín Ríos',
            bio: 'Frontend & graphs',
            company: 'Estudio Sur',
            html_url: 'https://github.com/mrios-dev',
            avatar_url: 'https://avatars.githubusercontent.com/u/4242?v=4',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(VALID_JPEG_BYTES, {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        }),
      );

    render(<App cloudOptions={{ authService, graphRepository: repository }} photoStore={photoStore} />);

    fireEvent.change(screen.getByLabelText('Seleccionar archivo Apple vCard'), {
      target: { files: [vcfFile] },
    });

    await waitFor(() => {
      expect(screen.getByText('2 contactos')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '+ Vincular' }));
    const handleInput = await screen.findByLabelText('Handle o usuario público');
    fireEvent.change(handleInput, {
      target: { value: '@mrios-dev' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Buscar perfil público' }));

    await waitFor(() => {
      expect(screen.getByText('@mrios-dev')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Confirmar vínculo' }));

    await waitFor(async () => {
      const archivedPhotos = await photoStore.listByUser('uid-lookup');
      expect(archivedPhotos).toHaveLength(1);
      expect(archivedPhotos[0].mimeType).toBe('image/jpeg');
      expect(archivedPhotos[0].dataUrl).toMatch(/^data:image\/jpeg;base64,/);

      const saved = await repository.load('uid-lookup');
      const martin = saved?.contacts.find((contact) => contact.givenName === 'Martín');
      expect(martin?.photoUrl).toBeNull();
      expect(martin?.photoBase64).toMatch(/^data:image\/jpeg;base64,/);
      expect(saved?.socialLinks[martin!.id]?.[0]).toMatchObject({
        platform: 'github',
        handle: 'mrios-dev',
        url: 'https://github.com/mrios-dev',
      });
    });

    // Zero external CDN hotlinks anywhere in the DOM
    expect(document.querySelector('img[src*="githubusercontent.com"]')).toBeNull();
    expect(document.querySelector('img[src*="licdn.com"]')).toBeNull();
  });

  it('never renders clickable anchors for non-HTTPS or javascript: social URLs loaded from storage', async () => {
    const repository = new InMemoryGraphRepository();
    const fixture = createSampleGraphFixture();
    await repository.save('uid-xss', {
      ...createEmptyStoredGraph('2026-12-16T15:00:00.000Z'),
      contacts: fixture.contacts.slice(0, 1),
      edges: [],
      positions: { 'contact-1': { x: 200, y: 200 } },
      socialLinks: {
        'contact-1': [
          {
            platform: 'other',
            handle: 'http-unsafe',
            url: 'http://insecure.example/profile',
            verifiedAt: '2026-12-16T15:00:00.000Z',
          },
          {
            platform: 'github',
            handle: 'safeuser',
            url: 'https://github.com/safeuser',
            verifiedAt: '2026-12-16T15:00:00.000Z',
          },
        ],
      },
    });

    const authService = createSignedInAuth({
      uid: 'uid-xss',
      displayName: 'Ariel',
      email: 'ariel@example.com',
      photoURL: null,
    });

    render(<App cloudOptions={{ authService, graphRepository: repository }} />);

    await waitFor(() => {
      expect(screen.getByText('1 contactos')).toBeInTheDocument();
    });

    const inspector = screen.getByRole('complementary', { name: 'Ficha del contacto' });
    expect(within(inspector).getByText('http-unsafe')).toBeInTheDocument();
    expect(within(inspector).queryByRole('link', { name: /http-unsafe/i })).not.toBeInTheDocument();
    expect(within(inspector).getByRole('link', { name: /GitHub: @safeuser/i })).toHaveAttribute(
      'href',
      'https://github.com/safeuser',
    );
  });

  it('fetches Bluesky public profile, archives cdn.bsky.app avatar via PhotoStore without hotlinking, and renders safe badge', async () => {
    const repository = new InMemoryGraphRepository();
    const photoStore = new InMemoryPhotoStore();
    const fixture = createSampleGraphFixture();
    await repository.save('uid-bsky', {
      ...createEmptyStoredGraph('2026-12-16T15:00:00.000Z'),
      contacts: fixture.contacts.slice(0, 2),
      edges: fixture.edges.slice(0, 1),
      positions: {
        'contact-1': { x: 200, y: 200 },
        'contact-2': { x: 460, y: 200 },
      },
      socialLinks: {},
    });

    const authService = createSignedInAuth({
      uid: 'uid-bsky',
      displayName: 'Ariel',
      email: 'ariel@example.com',
      photoURL: null,
    });

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            handle: 'sofia.bsky.social',
            displayName: 'Sofía Méndez',
            description: 'Editora',
            avatar: 'https://cdn.bsky.app/img/avatar/plain/did:plc:sofia/cid@jpeg',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(VALID_JPEG_BYTES, {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        }),
      );

    render(<App cloudOptions={{ authService, graphRepository: repository }} photoStore={photoStore} />);

    await waitFor(() => {
      expect(screen.getByText('2 contactos')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: '+ Vincular' }));
    const platformSelect = await screen.findByLabelText('Red pública');
    fireEvent.change(platformSelect, { target: { value: 'bluesky' } });
    fireEvent.change(screen.getByLabelText('Handle o usuario público'), {
      target: { value: 'sofia' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Buscar perfil público' }));

    await waitFor(() => {
      expect(screen.getByText('@sofia.bsky.social')).toBeInTheDocument();
      expect(screen.getByLabelText('Contacto a vincular')).toHaveValue('contact-2');
    });

    // Matching engine pre-selects Sofía Méndez (contact-2)
    fireEvent.click(screen.getByRole('button', { name: 'Confirmar vínculo' }));

    await waitFor(async () => {
      const archived = await photoStore.listByUser('uid-bsky');
      expect(archived).toHaveLength(1);
      expect(archived[0].contactId).toBe('contact-2');

      const saved = await repository.load('uid-bsky');
      const sofia = saved?.contacts.find((contact) => contact.id === 'contact-2');
      expect(sofia?.photoUrl).toBeNull();
      expect(sofia?.photoBase64).toMatch(/^data:image\/jpeg;base64,/);
      expect(saved?.socialLinks['contact-2']?.[0]).toMatchObject({
        platform: 'bluesky',
        handle: 'sofia.bsky.social',
        url: 'https://bsky.app/profile/sofia.bsky.social',
      });
    });

    expect(document.querySelector('img[src*="cdn.bsky.app"]')).toBeNull();
  });
});
