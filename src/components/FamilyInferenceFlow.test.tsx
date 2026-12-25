import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CONTACT_GENDERS_STORAGE_KEY,
  InMemoryGraphRepository,
  loadLocalContactGenders,
} from '../adapters';
import { App } from '../App';
import type { AuthService, AuthUser } from '../auth';
import { exportContactsToVCard } from '../core';
import { resetGoogleSessionForTests } from '../integrations';

const FOUR_UNLINKED_CONTACTS_VCF = [
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Ríos;Carlos;;;',
  'FN:Carlos Ríos',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Ríos;Martín;;;',
  'FN:Martín Ríos',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Ríos;Clara;;;',
  'FN:Clara Ríos',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Méndez;Sofía;;;',
  'FN:Sofía Méndez',
  'END:VCARD',
].join('\r\n');

async function importVCardText(vcfText: string) {
  const vcfFile = new File([vcfText], 'familia.vcf', { type: 'text/vcard' });
  Object.defineProperty(vcfFile, 'text', { value: () => Promise.resolve(vcfText) });
  fireEvent.change(screen.getByLabelText('Seleccionar archivo Apple vCard'), {
    target: { files: [vcfFile] },
  });
  await waitFor(() => {
    expect(screen.getByText('4 contactos')).toBeInTheDocument();
  });
}

describe('Family inference, gender prompt, inspector gender editing, and sync flows', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetGoogleSessionForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete window.google;
  });

  it('prompts once in Rioplatense Spanish for unset contact gender, resolves sibling/in-law labels, edits gender in inspector, and prunes on delete', async () => {
    const repository = new InMemoryGraphRepository();
    const signedInUser: AuthUser = {
      uid: 'uid-family-flow',
      displayName: 'Ariel',
      email: 'ariel@example.com',
      photoURL: null,
    };
    const authService: AuthService = {
      signInWithGoogle: vi.fn(async () => ({ user: signedInUser, accessToken: null })),
      signOut: vi.fn(async () => {}),
      onAuthStateChanged(callback) {
        callback(signedInUser);
        return () => {};
      },
    };

    render(<App cloudOptions={{ authService, graphRepository: repository }} />);
    await importVCardText(FOUR_UNLINKED_CONTACTS_VCF);

    // Bring Carlos, Martín, Clara, Sofía to canvas
    fireEvent.click(screen.getByRole('button', { name: 'Traer a Carlos Ríos al mapa' }));
    fireEvent.click(screen.getByRole('button', { name: 'Traer a Martín Ríos al mapa' }));
    fireEvent.click(screen.getByRole('button', { name: 'Traer a Clara Ríos al mapa' }));
    fireEvent.click(screen.getByRole('button', { name: 'Traer a Sofía Méndez al mapa' }));

    const canvas = screen.getByRole('main');

    // 1. Connect Carlos -> Martín as Progenitor -> triggers one-time gender prompt for Carlos & Martín
    fireEvent.click(screen.getByRole('button', { name: 'Conectar a Carlos Ríos con otro contacto' }));
    fireEvent.click(within(canvas).getByRole('button', { name: /^Martín Ríos/i }));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Nuevo vínculo' })).getByRole('button', {
        name: 'Progenitor',
      }),
    );

    const firstPrompt = screen.getByRole('dialog', {
      name: 'Definir género para vínculos familiares',
    });
    const carlosGroup = within(firstPrompt).getByRole('group', { name: 'Carlos Ríos' });
    const martinGroup = within(firstPrompt).getByRole('group', { name: 'Martín Ríos' });
    fireEvent.click(within(carlosGroup).getByRole('radio', { name: 'Masculino' }));
    fireEvent.click(within(martinGroup).getByRole('radio', { name: 'Masculino' }));
    fireEvent.click(within(firstPrompt).getByRole('button', { name: 'Guardar género' }));

    expect(
      screen.queryByRole('dialog', { name: 'Definir género para vínculos familiares' }),
    ).not.toBeInTheDocument();

    // Verify localStorage + Firestore persisted Carlos & Martín genders
    const storedLocalGenders = loadLocalContactGenders();
    expect(Object.values(storedLocalGenders)).toEqual(['male', 'male']);
    expect(window.localStorage.getItem(CONTACT_GENDERS_STORAGE_KEY)).toBeTruthy();

    await waitFor(async () => {
      const saved = await repository.load('uid-family-flow');
      const carlos = saved?.contacts.find((contact) => contact.givenName === 'Carlos');
      const martin = saved?.contacts.find((contact) => contact.givenName === 'Martín');
      expect(carlos?.gender).toBe('male');
      expect(martin?.gender).toBe('male');
    });

    // 2. Connect Martín <-> Sofía as Cónyuge (no siblings yet -> no gender prompt!)
    fireEvent.click(screen.getByRole('button', { name: 'Conectar a Martín Ríos con otro contacto' }));
    fireEvent.click(within(canvas).getByRole('button', { name: /^Sofía Méndez/i }));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Nuevo vínculo' })).getByRole('button', {
        name: 'Cónyuge',
      }),
    );
    expect(
      screen.queryByRole('dialog', { name: 'Definir género para vínculos familiares' }),
    ).not.toBeInTheDocument();

    // 3. Connect Carlos -> Clara as Progenitor -> infers sibling (Martín <-> Clara) and in-law (Clara <-> Sofía)
    // Prompt should ask ONLY for Clara and Sofía (never re-asking Carlos or Martín!)
    fireEvent.click(screen.getByRole('button', { name: 'Conectar a Carlos Ríos con otro contacto' }));
    fireEvent.click(within(canvas).getByRole('button', { name: /^Clara Ríos/i }));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Nuevo vínculo' })).getByRole('button', {
        name: 'Progenitor',
      }),
    );

    const secondPrompt = screen.getByRole('dialog', {
      name: 'Definir género para vínculos familiares',
    });
    expect(
      within(secondPrompt).queryByRole('group', { name: 'Carlos Ríos' }),
    ).not.toBeInTheDocument();
    expect(
      within(secondPrompt).queryByRole('group', { name: 'Martín Ríos' }),
    ).not.toBeInTheDocument();

    const claraGroup = within(secondPrompt).getByRole('group', { name: 'Clara Ríos' });
    const sofiaGroup = within(secondPrompt).getByRole('group', { name: 'Sofía Méndez' });
    fireEvent.click(within(claraGroup).getByRole('radio', { name: 'Femenino' }));
    fireEvent.click(within(sofiaGroup).getByRole('radio', { name: 'Sin especificar' }));
    fireEvent.click(within(secondPrompt).getByRole('button', { name: 'Guardar género' }));

    // Select Clara Ríos and inspect ConnectionsTab: Padre (Carlos), Hermano (Martín, Automático), Cuñado/a (Sofía, Automático)
    fireEvent.click(within(canvas).getByRole('button', { name: /^Clara Ríos/i }));
    const inspector = screen.getByRole('complementary', { name: 'Ficha del contacto' });
    expect(within(inspector).getByText('Vínculos bidireccionales (3)')).toBeInTheDocument();
    expect(within(inspector).getByText(/Padre: Carlos Ríos/)).toBeInTheDocument();
    expect(within(inspector).getByText(/Hermano: Martín Ríos/)).toBeInTheDocument();
    expect(within(inspector).getByText(/Cuñado\/a: Sofía Méndez/)).toBeInTheDocument();
    expect(within(inspector).getAllByText('Automático')).toHaveLength(2);

    // 4. Edit Sofía's gender from Sin especificar -> Femenino in Editar ficha tab -> inferred in-law updates to Cuñada!
    fireEvent.click(within(canvas).getByRole('button', { name: /^Sofía Méndez/i }));
    fireEvent.click(within(inspector).getByRole('tab', { name: 'Editar ficha' }));
    const genderFieldset = within(inspector).getByRole('group', { name: 'Género' });
    expect(within(genderFieldset).getByRole('radio', { name: 'Sin especificar' })).toBeChecked();
    fireEvent.click(within(genderFieldset).getByRole('radio', { name: 'Femenino' }));
    fireEvent.click(within(inspector).getByRole('button', { name: 'Guardar cambios' }));

    fireEvent.click(within(canvas).getByRole('button', { name: /^Clara Ríos/i }));
    fireEvent.click(within(inspector).getByRole('tab', { name: 'Conexiones' }));
    expect(within(inspector).getByText(/Cuñada: Sofía Méndez/)).toBeInTheDocument();

    // 5. Delete Carlos -> Clara parent link -> both inferred sibling (Martín) and inferred in-law (Sofía) are pruned automatically!
    fireEvent.click(within(inspector).getByRole('button', { name: 'Quitar vínculo con Carlos Ríos' }));
    expect(within(inspector).getByText('Vínculos bidireccionales (0)')).toBeInTheDocument();

    // Undo restores parent link AND inferred sibling + in-law links!
    const notifications = screen.getByRole('region', { name: 'Notificaciones' });
    fireEvent.click(within(notifications).getByRole('button', { name: 'Deshacer' }));
    expect(within(inspector).getByText('Vínculos bidireccionales (3)')).toBeInTheDocument();

    // 6. Promote inferred sibling edge (Clara <-> Martín) to manual via EdgeEditPopover -> survives deleting Carlos -> Clara!
    fireEvent.click(within(inspector).getByRole('button', { name: 'Editar vínculo con Martín Ríos' }));
    const editDialog = screen.getByRole('dialog', { name: 'Editar vínculo' });
    expect(within(editDialog).getByText(/Vínculo inferido automáticamente/i)).toBeInTheDocument();
    fireEvent.click(within(editDialog).getByRole('button', { name: 'Guardar' }));

    // Now Martín <-> Clara is manual (only 1 Automático badge remains on Sofía), and deleting Carlos -> Clara preserves Martín AND Sofía (because Martín <-> Clara is a manual sibling)!
    expect(within(inspector).getAllByText('Automático')).toHaveLength(1);
    fireEvent.click(within(inspector).getByRole('button', { name: 'Quitar vínculo con Carlos Ríos' }));
    expect(within(inspector).getByText('Vínculos bidireccionales (2)')).toBeInTheDocument();
    expect(within(inspector).getByText(/Hermano: Martín Ríos/)).toBeInTheDocument();
    expect(within(inspector).getByText(/Cuñada: Sofía Méndez/)).toBeInTheDocument();
  });

  it('queues inferred sibling and in-law relations for Google Contacts sync and exports them to vCard', async () => {
    window.google = {
      accounts: {
        oauth2: {
          initTokenClient: vi.fn((config) => ({
            requestAccessToken: () => {
              config.callback({ access_token: 'google-inlaw-token', expires_in: 3600 });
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
                resourceName: 'people/p1',
                etag: 'etag-p1',
                names: [{ givenName: 'Carlos', familyName: 'Ríos' }],
                relations: [
                  { type: 'Hijo', person: 'Martín Ríos' },
                  { type: 'Hija', person: 'Clara Ríos' },
                ],
              },
              {
                resourceName: 'people/m1',
                etag: 'etag-m1',
                names: [{ givenName: 'Martín', familyName: 'Ríos' }],
                relations: [
                  { type: 'father', person: 'Carlos Ríos' },
                  { type: 'spouse', person: 'Sofía Méndez' },
                ],
              },
              {
                resourceName: 'people/c1',
                etag: 'etag-c1',
                names: [{ givenName: 'Clara', familyName: 'Ríos' }],
                relations: [{ type: 'father', person: 'Carlos Ríos' }],
              },
              {
                resourceName: 'people/s1',
                etag: 'etag-s1',
                names: [{ givenName: 'Sofía', familyName: 'Méndez' }],
                relations: [{ type: 'spouse', person: 'Martín Ríos' }],
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockImplementation(async (input) => {
        const url = String(input);
        const match = url.match(/(people\/[A-Za-z0-9_-]+)/);
        return new Response(
          JSON.stringify({ resourceName: match?.[1] ?? 'people/ok', etag: 'etag-updated' }),
          { status: 200 },
        );
      });

    // Pre-seed localStorage genders to verify localStorage persistence hydrates Google Contacts pulls cleanly!
    window.localStorage.setItem(
      CONTACT_GENDERS_STORAGE_KEY,
      JSON.stringify({
        'people/m1': 'male',
        'people/c1': 'female',
        'people/s1': 'female',
      }),
    );

    render(<App />);
    fireEvent.change(screen.getByLabelText('Google OAuth Client ID'), {
      target: { value: 'family-sync.apps.googleusercontent.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continuar con Google' }));

    await waitFor(() => {
      expect(screen.getByText('4 contactos')).toBeInTheDocument();
    });

    // Hydration inferred Martín <-> Clara (brother/sister) and Clara <-> Sofía (sisterInLaw/sisterInLaw),
    // generating 3 pending Google Contacts diffs (Martín, Clara, Sofía)!
    expect(screen.getByText('3 pendientes')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Guardar en Google (3)' }));
    await waitFor(() => {
      expect(screen.queryByText('3 pendientes')).not.toBeInTheDocument();
    });

    const patchPayloads = fetchSpy.mock.calls
      .slice(1)
      .map((call) => JSON.parse(String(call[1]?.body)) as { relations: Array<{ person: string; type: string }> });
    const allPushedRelations = patchPayloads.flatMap((payload) => payload.relations);
    expect(allPushedRelations).toContainEqual({ person: 'Clara Ríos', type: 'sister' });
    expect(allPushedRelations).toContainEqual({ person: 'Martín Ríos', type: 'brother' });
    expect(allPushedRelations).toContainEqual({ person: 'Sofía Méndez', type: 'Cuñada' });
    expect(allPushedRelations).toContainEqual({ person: 'Clara Ríos', type: 'Cuñada' });

    // Also verify vCard export contains the inferred relations cleanly
    const exportedVcf = exportContactsToVCard([
      {
        id: 'people/c1',
        containerName: 'Google Contacts',
        givenName: 'Clara',
        familyName: 'Ríos',
        nickname: '',
        organizationName: '',
        jobTitle: '',
        birthday: '',
        gender: 'female',
        phones: [],
        emails: [],
        relations: [
          { label: 'brother', value: 'Martín Ríos' },
          { label: 'sisterInLaw', value: 'Sofía Méndez' },
        ],
        photoUrl: null,
        photoBase64: null,
        photoRemoved: false,
        notes: '',
      },
    ]);
    expect(exportedVcf).toContain('X-ABRELATEDNAMES:Sofía Méndez');
    expect(exportedVcf).toContain('X-ABLabel:_$!<SisterInLaw>!$_');
  });
});
