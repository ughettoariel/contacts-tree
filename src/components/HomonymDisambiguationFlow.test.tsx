import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryGraphRepository } from '../adapters';
import { App } from '../App';
import type { AuthService, AuthUser } from '../auth';
import { resetGoogleSessionForTests, seedGoogleAccessToken } from '../integrations';

const HOMONYM_AMBIGUOUS_VCF = [
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Gómez;Ana;;;',
  'FN:Ana Gómez',
  'item1.X-ABRELATEDNAMES:Miguel Giménez',
  'item1.X-ABLabel:_$!<Spouse>!$_',
  'item2.X-ABRELATEDNAMES:Lucas Gómez',
  'item2.X-ABLabel:_$!<Brother>!$_',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Gómez;Lucas;;;',
  'FN:Lucas Gómez',
  'item1.X-ABRELATEDNAMES:Ana Gómez',
  'item1.X-ABLabel:_$!<Sister>!$_',
  'item2.X-ABRELATEDNAMES:Rosa Díaz',
  'item2.X-ABLabel:_$!<Mother>!$_',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Díaz;Rosa;;;',
  'FN:Rosa Díaz',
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
  const vcfFile = new File([vcfText], 'homonimos.vcf', { type: 'text/vcard' });
  Object.defineProperty(vcfFile, 'text', { value: () => Promise.resolve(vcfText) });
  fireEvent.change(screen.getByLabelText('Seleccionar archivo Apple vCard'), {
    target: { files: [vcfFile] },
  });
  await waitFor(() => {
    expect(screen.getByText(`${expectedContactsCount} contactos`)).toBeInTheDocument();
  });
}

describe('Homonym disambiguation, ambiguous queue, labels, and Google sync warning', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetGoogleSessionForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete window.google;
  });

  it('queues ambiguous homonym relations above family suggestions, shows inspector notices, shows homonym labels across UI, and resolves on pick', async () => {
    const repository = new InMemoryGraphRepository();
    const user: AuthUser = {
      uid: 'uid-homonyms-ui',
      displayName: 'Ariel',
      email: 'ariel@example.com',
      photoURL: null,
    };

    render(<App cloudOptions={{ authService: createAuthService(user), graphRepository: repository }} />);
    await importVCardText(HOMONYM_AMBIGUOUS_VCF, 5);

    // 1) Homonym labels appear automatically in the Agenda tray (both Migue padre and Taller Norte are unlinked initially)
    const tray = screen.getByRole('complementary', { name: 'Bandeja de agenda' });
    const trayHomonymTags = Array.from(tray.querySelectorAll('.homonym-tag')).map(
      (element) => element.textContent,
    );
    expect(trayHomonymTags).toContain('Migue padre');
    expect(trayHomonymTags).toContain('Taller Norte');

    // 2) Inspector for Ana Gómez shows the subtle ambiguity notice and disambiguated options in the relation selector
    const inspector = screen.getByRole('complementary', { name: 'Ficha del contacto' });
    expect(within(inspector).getByRole('note', { name: 'Vínculos ambiguos' })).toHaveTextContent(
      /Cónyuge de "Miguel Giménez" coincide con 2 contactos/,
    );

    fireEvent.click(within(inspector).getByRole('button', { name: '+ Nuevo' }));
    const targetSelect = within(inspector).getByLabelText('Contacto');
    expect(within(targetSelect).getByRole('option', { name: 'Miguel Giménez (Migue padre)' })).toBeInTheDocument();
    expect(within(targetSelect).getByRole('option', { name: 'Miguel Giménez (Taller Norte)' })).toBeInTheDocument();

    // 3) Canvas suggestions popover shows ambiguous relations in a priority section ABOVE family suggestions
    const triggerButton = screen.getByRole('button', {
      name: /1 vínculo ambiguo por confirmar y 1 sugerencia de vínculo familiar/,
    });
    fireEvent.click(triggerButton);

    const dialog = screen.getByRole('dialog', { name: 'Confirmaciones y sugerencias' });
    const prioritySection = within(dialog).getByRole('region', {
      name: 'Vínculos ambiguos por confirmar',
    });
    const suggestionsSection = within(dialog).getByRole('region', {
      name: 'Vínculos familiares sugeridos',
    });
    expect(
      prioritySection.compareDocumentPosition(suggestionsSection) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    expect(within(prioritySection).getByText(/Apodo: Migue padre · Estudio Sur/)).toBeInTheDocument();
    expect(within(prioritySection).getByText(/Taller Norte · \+54 11 5555-2222/)).toBeInTheDocument();

    // 4) Pick Migue padre -> creates the edge, clears the ambiguity notice, and shows the homonym label on the canvas card
    const pickButton = within(prioritySection).getByRole('button', {
      name: /Elegir a Miguel Giménez \(Apodo: Migue padre/,
    });
    fireEvent.click(pickButton);

    await waitFor(() => {
      expect(within(inspector).queryByRole('note', { name: 'Vínculos ambiguos' })).not.toBeInTheDocument();
    });

    // Canvas card for Miguel Giménez (Migue padre) displays its homonym differentiator
    const canvas = screen.getByRole('main', { name: 'Mapa visual de contactos' });
    expect(within(canvas).getByText('Migue padre')).toBeInTheDocument();
  });

  it('dismisses an ambiguous relation without creating an edge', async () => {
    const repository = new InMemoryGraphRepository();
    const user: AuthUser = {
      uid: 'uid-homonyms-dismiss',
      displayName: 'Ariel',
      email: 'ariel@example.com',
      photoURL: null,
    };

    render(<App cloudOptions={{ authService: createAuthService(user), graphRepository: repository }} />);
    await importVCardText(HOMONYM_AMBIGUOUS_VCF, 5);

    const triggerButton = screen.getByRole('button', {
      name: /1 vínculo ambiguo por confirmar/,
    });
    fireEvent.click(triggerButton);

    const dialog = screen.getByRole('dialog', { name: 'Confirmaciones y sugerencias' });
    const prioritySection = within(dialog).getByRole('region', {
      name: 'Vínculos ambiguos por confirmar',
    });
    fireEvent.click(within(prioritySection).getByRole('button', { name: 'Descartar' }));

    await waitFor(() => {
      expect(
        screen.queryByRole('region', { name: 'Vínculos ambiguos por confirmar' }),
      ).not.toBeInTheDocument();
    });

    // Neither Miguel Giménez should be linked on the canvas
    const canvas = screen.getByRole('main', { name: 'Mapa visual de contactos' });
    expect(within(canvas).queryByText('Miguel Giménez')).not.toBeInTheDocument();
  });

  it('shows a non-blocking informational warning when pushing Google Contacts updates with homonyms without mutating names', async () => {
    const repository = new InMemoryGraphRepository();
    const user: AuthUser = {
      uid: 'uid-google-homonym-warning',
      displayName: 'Ariel',
      email: 'ariel@example.com',
      photoURL: null,
    };

    seedGoogleAccessToken('test-google-token');

    const capturedUpdateBodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

      if (url.includes('/v1/people/me/connections')) {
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
                resourceName: 'people/c-miguel-sr',
                etag: 'etag-sr',
                names: [{ givenName: 'Miguel', familyName: 'Giménez' }],
                nicknames: [{ value: 'Migue padre' }],
                relations: [],
              },
              {
                resourceName: 'people/c-miguel-jr',
                etag: 'etag-jr',
                names: [{ givenName: 'Miguel', familyName: 'Giménez' }],
                organizations: [{ name: 'Taller Norte' }],
                relations: [],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      if (url.includes(':updateContact')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        capturedUpdateBodies.push(body);
        const resourceName = url.includes('c-ana') ? 'people/c-ana' : 'people/c-miguel-sr';
        return new Response(
          JSON.stringify({
            resourceName,
            etag: `${resourceName}-v2`,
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

    render(<App cloudOptions={{ authService: createAuthService(user), graphRepository: repository }} />);

    // Trigger Google Contacts sync from connect view once initial cloud hydration settles
    const connectButton = await screen.findByRole('button', {
      name: /Sincronizar Google Contacts|Conectar Google Contacts|Sincronizar contactos/i,
    });
    fireEvent.click(connectButton);
    await waitFor(() => {
      expect(screen.getByText('3 contactos')).toBeInTheDocument();
    });

    // Resolve the ambiguous relation by picking Migue padre
    fireEvent.click(screen.getByRole('button', { name: '1 vínculo ambiguo por confirmar' }));
    const dialog = screen.getByRole('dialog', { name: 'Confirmaciones y sugerencias' });
    fireEvent.click(
      within(dialog).getByRole('button', { name: /Elegir a Miguel Giménez \(Apodo: Migue padre/ }),
    );

    // Push pending diffs to Google Contacts
    const saveButton = await screen.findByRole('button', { name: /Guardar en Google/i });
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(
        screen.getByText(/Se sincronizaron los cambios sin modificar nombres/i),
      ).toBeInTheDocument();
    });

    // Verify Google People API payloads kept exact names and relation strings with no parenthetical suffixes
    expect(capturedUpdateBodies.length).toBeGreaterThan(0);
    for (const payload of capturedUpdateBodies) {
      const names = payload.names as Array<{ givenName?: string; familyName?: string }> | undefined;
      for (const name of names ?? []) {
        expect(name.givenName ?? '').not.toContain('(');
        expect(name.familyName ?? '').not.toContain('(');
      }
      const relations = payload.relations as Array<{ person?: string }> | undefined;
      for (const relation of relations ?? []) {
        expect(relation.person ?? '').not.toContain('(');
      }
    }

    fetchMock.mockRestore();
  });
});
