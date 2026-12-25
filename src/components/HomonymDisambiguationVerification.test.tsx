import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryGraphRepository } from '../adapters';
import { App } from '../App';
import type { AuthService, AuthUser } from '../auth';
import {
  buildHomonymLabelsById,
  inferEdgesFromRelationsWithAmbiguities,
  type Contact,
} from '../core';
import { resetGoogleSessionForTests, seedGoogleAccessToken } from '../integrations';

const CASE_WHITESPACE_VCF = [
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Gómez;Ana;;;',
  'FN:Ana Gómez',
  'item1.X-ABRELATEDNAMES:  mIgUeL gImÉnEz  ',
  'item1.X-ABLabel:_$!<Spouse>!$_',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:giménez;miguel;;;',
  'FN:  miguel giménez ',
  'ORG:Estudio Compartido',
  'TEL;TYPE=CELL:+54 11 1000-0001',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:GIMÉNEZ;MIGUEL;;;',
  'FN:MIGUEL GIMÉNEZ',
  'ORG:Estudio Compartido',
  'TEL;TYPE=CELL:+54 11 1000-0002',
  'END:VCARD',
].join('\r\n');

const MOBILE_HOMONYM_VCF = [
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Gómez;Ana;;;',
  'FN:Ana Gómez',
  'item1.X-ABRELATEDNAMES:Lucas Gómez',
  'item1.X-ABLabel:_$!<Brother>!$_',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Gómez;Lucas;;;',
  'FN:Lucas Gómez',
  'item1.X-ABRELATEDNAMES:Ana Gómez',
  'item1.X-ABLabel:_$!<Sister>!$_',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Giménez;Miguel;;;',
  'FN:Miguel Giménez',
  'NICKNAME:Migue padre',
  'ORG:Estudio Sur',
  'TEL;TYPE=CELL:+54 11 4444-1111',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Giménez;Miguel;;;',
  'FN:Miguel Giménez',
  'ORG:Taller Norte',
  'TEL;TYPE=CELL:+54 11 5555-2222',
  'END:VCARD',
].join('\r\n');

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

function createAuthService(user: AuthUser): AuthService {
  return {
    signInWithGoogle: vi.fn(async () => ({ user, accessToken: null })),
    signOut: vi.fn(async () => {}),
    onAuthStateChanged(callback) {
      callback(user);
      return () => {};
    },
  };
}

async function importVCardText(vcfText: string, expectedContactsCount: number) {
  const vcfFile = new File([vcfText], 'homonyms-verify.vcf', { type: 'text/vcard' });
  Object.defineProperty(vcfFile, 'text', { value: () => Promise.resolve(vcfText) });
  fireEvent.change(screen.getByLabelText('Seleccionar archivo Apple vCard'), {
    target: { files: [vcfFile] },
  });
  await waitFor(() => {
    expect(screen.getByText(`${expectedContactsCount} contactos`)).toBeInTheDocument();
  });
}

function makeContact(overrides: Partial<Contact> & { id: string }): Contact {
  return {
    containerName: 'Apple vCard',
    givenName: '',
    familyName: '',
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
    ...overrides,
  };
}

describe('Zero-context verification edge cases for issue #46', () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    window.localStorage.clear();
    resetGoogleSessionForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete window.google;
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: originalMatchMedia,
    });
  });

  it('normalizes case and outer whitespace for homonym detection, unique detail fallback, and ambiguous queueing', () => {
    const ana = makeContact({
      id: 'ana',
      givenName: 'Ana',
      familyName: 'Gómez',
      relations: [{ label: 'spouse', value: '  mIgUeL gImÉnEz  ' }],
    });
    const miguelOne = makeContact({
      id: 'm1',
      givenName: '  miguel',
      familyName: 'giménez ',
      organizationName: 'Estudio Compartido',
      phones: [{ label: 'Móvil', value: '+54 11 1000-0001' }],
    });
    const miguelTwo = makeContact({
      id: 'm2',
      givenName: 'MIGUEL',
      familyName: 'GIMÉNEZ',
      organizationName: 'Estudio Compartido',
      phones: [{ label: 'Móvil', value: '+54 11 1000-0002' }],
    });

    const result = inferEdgesFromRelationsWithAmbiguities([ana, miguelOne, miguelTwo]);
    expect(result.edges).toEqual([]);
    expect(result.ambiguousRelations).toHaveLength(1);
    expect(result.ambiguousRelations[0]?.candidateContactIds).toEqual(['m1', 'm2']);

    const labelsById = buildHomonymLabelsById([ana, miguelOne, miguelTwo]);
    expect(labelsById.get('m1')).toBe('+54 11 1000-0001');
    expect(labelsById.get('m2')).toBe('+54 11 1000-0002');
  });

  it('shows subtle inspector notices for candidate homonyms, clears them on resolution, and displays phone differentiators in tray search and relation popovers', async () => {
    const repository = new InMemoryGraphRepository();
    const user: AuthUser = {
      uid: 'uid-verify-candidate-inspector',
      displayName: 'Ariel',
      email: 'ariel@example.com',
      photoURL: null,
    };

    render(<App cloudOptions={{ authService: createAuthService(user), graphRepository: repository }} />);
    await importVCardText(CASE_WHITESPACE_VCF, 3);

    const tray = screen.getByRole('complementary', { name: 'Bandeja de agenda' });
    const searchInput = within(tray).getByPlaceholderText('Buscar por nombre o empresa');
    fireEvent.change(searchInput, { target: { value: '1000-0002' } });

    const trayRowsAfterSearch = within(tray).getAllByRole('listitem');
    expect(trayRowsAfterSearch).toHaveLength(1);
    expect(within(trayRowsAfterSearch[0]).getByText('+54 11 1000-0002')).toBeInTheDocument();

    // Select the candidate homonym in the tray and verify its inspector ambiguity notice
    const candidateCardBtn = trayRowsAfterSearch[0].querySelector('button.tray-card-main');
    expect(candidateCardBtn).not.toBeNull();
    fireEvent.click(candidateCardBtn as HTMLElement);
    const inspector = screen.getByRole('complementary', { name: 'Ficha del contacto' });
    const candidateNotice = within(inspector).getByRole('note', { name: 'Vínculos ambiguos' });
    expect(candidateNotice).toHaveTextContent(
      /Aparece como candidato en "Cónyuge" desde Ana Gómez\./,
    );

    // Clear search, resolve the ambiguity by picking the first candidate (+54 11 1000-0001)
    fireEvent.change(searchInput, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /1 vínculo ambiguo por confirmar/i }));
    const dialog = screen.getByRole('dialog', { name: 'Confirmaciones y sugerencias' });
    fireEvent.click(
      within(dialog).getByRole('button', {
        name: /Elegir a miguel giménez \(Estudio Compartido · \+54 11 1000-0001\)/i,
      }),
    );

    // Unpicked candidate's inspector notice should clear immediately too
    await waitFor(() => {
      expect(within(inspector).queryByRole('note', { name: 'Vínculos ambiguos' })).not.toBeInTheDocument();
    });

    // Switch to Ana Gómez and inspect the resolved link and EdgeEditPopover homonym formatting
    const canvas = screen.getByRole('main', { name: 'Mapa visual de contactos' });
    const anaNodeBtn = Array.from(canvas.querySelectorAll('button.contact-node')).find((btn) =>
      btn.textContent?.includes('Ana Gómez'),
    );
    expect(anaNodeBtn).toBeDefined();
    fireEvent.click(anaNodeBtn as HTMLElement);
    expect(within(inspector).getByText('+54 11 1000-0001')).toBeInTheDocument();

    fireEvent.click(within(inspector).getByRole('button', { name: /Editar vínculo con miguel giménez/i }));
    const editPopover = await screen.findByRole('dialog', { name: 'Editar vínculo' });
    expect(editPopover).toHaveTextContent(/miguel giménez \(\+54 11 1000-0001\)/);
  });

  it('shows differentiating homonym tags in MobileSelectedContactBar and MobileQuickConnectSheet on mobile', async () => {
    mockMobileMatchMedia(true);
    const repository = new InMemoryGraphRepository();
    const user: AuthUser = {
      uid: 'uid-verify-mobile-homonyms',
      displayName: 'Ariel',
      email: 'ariel@example.com',
      photoURL: null,
    };

    render(<App cloudOptions={{ authService: createAuthService(user), graphRepository: repository }} />);
    await importVCardText(MOBILE_HOMONYM_VCF, 4);

    // Open Agenda sheet, bring Miguel Giménez (Migue padre) to canvas, and select him
    const nav = screen.getByRole('navigation', { name: 'Navegación principal' });
    fireEvent.click(within(nav).getByRole('button', { name: /Agenda/i }));

    const agendaDialog = screen.getByRole('dialog', { name: 'Agenda' });
    const miguelButtons = within(agendaDialog).getAllByRole('button', {
      name: /Miguel Giménez, traer al mapa/i,
    });
    const miguelPadreBtn = miguelButtons.find((btn) =>
      within(btn).queryByText('Migue padre'),
    );
    expect(miguelPadreBtn).toBeDefined();
    fireEvent.click(miguelPadreBtn as HTMLElement);

    // Close Agenda sheet to inspect MobileSelectedContactBar
    fireEvent.click(within(agendaDialog).getByRole('button', { name: 'Cerrar Agenda' }));
    const selectedBar = screen.getByRole('region', { name: 'Contacto seleccionado' });
    expect(within(selectedBar).getByText('Migue padre')).toBeInTheDocument();

    // Open MobileQuickConnectSheet and verify the other Miguel homonym displays "Taller Norte"
    fireEvent.click(
      within(selectedBar).getByRole('button', { name: 'Conectar a Miguel Giménez' }),
    );
    const quickConnectDialog = screen.getByRole('dialog', {
      name: 'Conectar contacto',
    });
    const tallerNorteCandidate = within(quickConnectDialog).getByRole('button', {
      name: /Miguel Giménez.*Taller Norte/i,
    });
    expect(tallerNorteCandidate.querySelector('.homonym-tag')).toHaveTextContent('Taller Norte');
    fireEvent.click(tallerNorteCandidate);

    expect(quickConnectDialog.querySelector('.homonym-tag')).toHaveTextContent('Taller Norte');
  });

  it('allows dismissing the Google homonym sync warning and omits the warning when no homonyms exist', async () => {
    const repository = new InMemoryGraphRepository();
    const user: AuthUser = {
      uid: 'uid-verify-google-no-homonyms',
      displayName: 'Ariel',
      email: 'ariel@example.com',
      photoURL: null,
    };

    seedGoogleAccessToken('test-google-token');

    let scenario: 'with-homonyms' | 'without-homonyms' = 'with-homonyms';
    const capturedPayloads: Array<Record<string, unknown>> = [];

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

      if (url.includes('/v1/people/me/connections')) {
        if (scenario === 'with-homonyms') {
          return new Response(
            JSON.stringify({
              connections: [
                {
                  resourceName: 'people/c-ana',
                  etag: 'etag-ana',
                  names: [{ givenName: 'Ana', familyName: 'Gómez' }],
                  relations: [{ type: 'spouse', person: 'Miguel Giménez' }],
                },
                {
                  resourceName: 'people/c-m1',
                  etag: 'etag-m1',
                  names: [{ givenName: 'Miguel', familyName: 'Giménez' }],
                  nicknames: [{ value: 'Migue padre' }],
                  relations: [],
                },
                {
                  resourceName: 'people/c-m2',
                  etag: 'etag-m2',
                  names: [{ givenName: 'Miguel', familyName: 'Giménez' }],
                  organizations: [{ name: 'Taller Norte' }],
                  relations: [],
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        return new Response(
          JSON.stringify({
            connections: [
              {
                resourceName: 'people/c-ana',
                etag: 'etag-ana-2',
                names: [{ givenName: 'Ana', familyName: 'Gómez' }],
                relations: [],
              },
              {
                resourceName: 'people/c-bruno',
                etag: 'etag-bruno-2',
                names: [{ givenName: 'Bruno', familyName: 'Díaz' }],
                relations: [],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.includes(':updateContact')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        capturedPayloads.push(body);
        const resourceName = url.includes('c-bruno')
          ? 'people/c-bruno'
          : url.includes('c-m1')
            ? 'people/c-m1'
            : url.includes('c-m2')
              ? 'people/c-m2'
              : 'people/c-ana';
        return new Response(
          JSON.stringify({
            resourceName,
            etag: `${resourceName}-updated`,
            names: body.names,
            nicknames: body.nicknames,
            organizations: body.organizations,
            relations: body.relations,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const { unmount } = render(
      <App cloudOptions={{ authService: createAuthService(user), graphRepository: repository }} />,
    );

    const connectBtn = await screen.findByRole('button', {
      name: /Sincronizar Google Contacts|Conectar Google Contacts|Sincronizar contactos/i,
    });
    fireEvent.click(connectBtn);
    await waitFor(() => {
      expect(screen.getByText('3 contactos')).toBeInTheDocument();
    });

    // Resolve ambiguity and push
    fireEvent.click(screen.getByRole('button', { name: '1 vínculo ambiguo por confirmar' }));
    const dialog = screen.getByRole('dialog', { name: 'Confirmaciones y sugerencias' });
    fireEvent.click(
      within(dialog).getByRole('button', { name: /Elegir a Miguel Giménez \(Apodo: Migue padre/ }),
    );

    fireEvent.click(await screen.findByRole('button', { name: /Guardar en Google/i }));

    const warningText = await screen.findByText(
      /Se sincronizaron los cambios sin modificar nombres\. Como tenés contactos con el mismo nombre/i,
    );
    const warningBanner = warningText.closest('.sync-warning-banner');
    expect(warningBanner).not.toBeNull();
    if (warningBanner) {
      fireEvent.click(within(warningBanner as HTMLElement).getByRole('button', { name: 'Cerrar' }));
    }
    expect(
      screen.queryByText(/Se sincronizaron los cambios sin modificar nombres/i),
    ).not.toBeInTheDocument();

    // Ensure persisted cloud graph keeps edge by ID
    const saved = await repository.load(user.uid);
    expect(saved?.edges).toHaveLength(1);
    expect(saved?.edges[0]).toMatchObject({ fromId: 'people/c-ana', toId: 'people/c-m1' });

    for (const payload of capturedPayloads) {
      expect(JSON.stringify(payload)).not.toContain('Migue padre)');
      expect(JSON.stringify(payload)).not.toContain('Taller Norte)');
    }

    unmount();

    // Now test without homonyms: edit Ana and push -> no warning banner
    scenario = 'without-homonyms';
    const repoNoHomonyms = new InMemoryGraphRepository();
    render(
      <App
        cloudOptions={{
          authService: createAuthService({ ...user, uid: 'uid-no-homonyms' }),
          graphRepository: repoNoHomonyms,
        }}
      />,
    );

    const connectBtn2 = await screen.findByRole('button', {
      name: /Sincronizar Google Contacts|Conectar Google Contacts|Sincronizar contactos/i,
    });
    fireEvent.click(connectBtn2);
    await waitFor(() => {
      expect(screen.getByText('2 contactos')).toBeInTheDocument();
    });

    const inspector = screen.getByRole('complementary', { name: 'Ficha del contacto' });
    fireEvent.click(within(inspector).getByRole('button', { name: '+ Nuevo' }));
    fireEvent.change(within(inspector).getByLabelText('Contacto'), {
      target: { value: 'people/c-bruno' },
    });
    fireEvent.click(within(inspector).getByRole('button', { name: 'Crear vínculo' }));

    fireEvent.click(await screen.findByRole('button', { name: /Guardar en Google/i }));
    await waitFor(() => {
      expect(
        screen.getAllByText(/Se sincronizaron 2 contactos con Google Contacts/i).length,
      ).toBeGreaterThan(0);
    });
    expect(
      screen.queryByText(/Se sincronizaron los cambios sin modificar nombres/i),
    ).not.toBeInTheDocument();

    fetchMock.mockRestore();
  });
});
