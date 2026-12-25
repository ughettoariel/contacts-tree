import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CONTACT_GENDERS_STORAGE_KEY,
  DISMISSED_FAMILY_SUGGESTIONS_STORAGE_KEY,
  InMemoryGraphRepository,
  loadDismissedFamilySuggestions,
} from '../adapters';
import { App } from '../App';
import type { AuthService, AuthUser } from '../auth';
import { resetGoogleSessionForTests } from '../integrations';

const FAMILY_SUGGESTIONS_VCF = [
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:López;María;;;',
  'FN:María López',
  'item1.X-ABRELATEDNAMES:Sergio Ruiz',
  'item1.X-ABLabel:_$!<Spouse>!$_',
  'item2.X-ABRELATEDNAMES:Ariel Ughetto',
  'item2.X-ABLabel:Hijo',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Ruiz;Sergio;;;',
  'FN:Sergio Ruiz',
  'item1.X-ABRELATEDNAMES:María López',
  'item1.X-ABLabel:_$!<Spouse>!$_',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Ughetto;Ariel;;;',
  'FN:Ariel Ughetto',
  'item1.X-ABRELATEDNAMES:María López',
  'item1.X-ABLabel:_$!<Mother>!$_',
  'item2.X-ABRELATEDNAMES:Sofía Ughetto',
  'item2.X-ABLabel:_$!<Sister>!$_',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Ughetto;Sofía;;;',
  'FN:Sofía Ughetto',
  'item1.X-ABRELATEDNAMES:Ariel Ughetto',
  'item1.X-ABLabel:_$!<Brother>!$_',
  'END:VCARD',
].join('\r\n');

async function importVCardText(vcfText: string, expectedContactsCount: number) {
  const vcfFile = new File([vcfText], 'familia.vcf', { type: 'text/vcard' });
  Object.defineProperty(vcfFile, 'text', { value: () => Promise.resolve(vcfText) });
  fireEvent.change(screen.getByLabelText('Seleccionar archivo Apple vCard'), {
    target: { files: [vcfFile] },
  });
  await waitFor(() => {
    expect(screen.getByText(`${expectedContactsCount} contactos`)).toBeInTheDocument();
  });
}

describe('Family link suggestions canvas UI and graph integration', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetGoogleSessionForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete window.google;
  });

  it('shows compact suggestions badge, opens/closes with Escape and outside click, accepts one, dismisses persistently, and supports Cmd/Ctrl+Z undo', async () => {
    const repository = new InMemoryGraphRepository();
    const signedInUser: AuthUser = {
      uid: 'uid-suggestions-flow',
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
    await importVCardText(FAMILY_SUGGESTIONS_VCF, 4);

    // Initially 2 suggestions:
    // 1) Co-parent from partner: Sergio Ruiz -> Ariel Ughetto (Cónyuge de María López)
    // 2) Shared parent from sibling: María López -> Sofía Ughetto (Progenitor de Ariel Ughetto)
    const triggerButton = screen.getByRole('button', { name: '2 sugerencias de vínculos familiares' });
    expect(triggerButton).toHaveTextContent('2 sugerencias');

    // Open panel and verify Escape closes it and restores focus
    fireEvent.click(triggerButton);
    const panel = screen.getByRole('dialog', { name: 'Vínculos sugeridos' });
    expect(within(panel).getByText(/Sergio Ruiz como Progenitor de Ariel Ughetto/)).toBeInTheDocument();
    expect(within(panel).getByText('Cónyuge de María López')).toBeInTheDocument();
    expect(within(panel).getByText(/María López como Progenitor de Sofía Ughetto/)).toBeInTheDocument();
    expect(within(panel).getByText('Progenitor de Ariel Ughetto')).toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Vínculos sugeridos' })).not.toBeInTheDocument();
    expect(document.activeElement).toBe(triggerButton);

    // Reopen and close by clicking outside
    fireEvent.click(triggerButton);
    expect(screen.getByRole('dialog', { name: 'Vínculos sugeridos' })).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('dialog', { name: 'Vínculos sugeridos' })).not.toBeInTheDocument();

    // Reopen and accept the first suggestion (Sergio Ruiz -> Ariel Ughetto)
    fireEvent.click(triggerButton);
    const openPanel = screen.getByRole('dialog', { name: 'Vínculos sugeridos' });
    const acceptButtons = within(openPanel).getAllByRole('button', { name: 'Aceptar' });
    fireEvent.click(acceptButtons[0]);

    // Dismiss gender prompt if it appears (since Sergio/Ariel have no saved gender yet)
    const genderPrompt = screen.queryByRole('dialog', {
      name: 'Definir género para vínculos familiares',
    });
    if (genderPrompt) {
      fireEvent.click(within(genderPrompt).getByRole('button', { name: 'Ahora no' }));
    }

    // Cloud repository persisted the new edge between Sergio and Ariel
    await waitFor(async () => {
      const saved = await repository.load('uid-suggestions-flow');
      expect(saved?.edges).toHaveLength(4);
    });

    // Undo via Ctrl+Z reverts the accepted suggestion cleanly
    fireEvent.keyDown(document, { key: 'z', ctrlKey: true });
    await waitFor(async () => {
      const saved = await repository.load('uid-suggestions-flow');
      expect(saved?.edges).toHaveLength(3);
    });
    expect(
      screen.getByRole('button', { name: '2 sugerencias de vínculos familiares' }),
    ).toBeInTheDocument();

    // Dismiss the first suggestion and confirm it persists in localStorage
    const dismissButtons = within(
      screen.getByRole('dialog', { name: 'Vínculos sugeridos' }),
    ).getAllByRole('button', { name: 'Descartar' });
    fireEvent.click(dismissButtons[0]);

    expect(loadDismissedFamilySuggestions().size).toBe(1);
    expect(window.localStorage.getItem(DISMISSED_FAMILY_SUGGESTIONS_STORAGE_KEY)).toBeTruthy();
    expect(
      screen.getByRole('button', { name: '1 sugerencia de vínculo familiar' }),
    ).toHaveTextContent('1 sugerencia');

    // Accept remaining suggestion (María López -> Sofía Ughetto).
    // That newly unlocks Sergio Ruiz -> Sofía Ughetto while the dismissed Sergio -> Ariel stays hidden!
    const remainingAcceptButton = within(
      screen.getByRole('dialog', { name: 'Vínculos sugeridos' }),
    ).getByRole('button', { name: 'Aceptar' });
    fireEvent.click(remainingAcceptButton);

    const updatedPanel = screen.getByRole('dialog', { name: 'Vínculos sugeridos' });
    expect(
      within(updatedPanel).queryByText(/Sergio Ruiz como Progenitor de Ariel Ughetto/),
    ).not.toBeInTheDocument();
    expect(
      within(updatedPanel).getByText(/Sergio Ruiz como Progenitor de Sofía Ughetto/),
    ).toBeInTheDocument();

    // Dismiss the newly unlocked suggestion -> badge disappears completely
    fireEvent.click(within(updatedPanel).getByRole('button', { name: 'Descartar' }));
    expect(
      screen.queryByRole('button', { name: /sugerencia.*vínculo/i }),
    ).not.toBeInTheDocument();
  });

  it('supports Aceptar todas with gender-aware labels, Google pending diffs, and single Undo', async () => {
    window.google = {
      accounts: {
        oauth2: {
          initTokenClient: vi.fn((config) => ({
            requestAccessToken: () => {
              config.callback({ access_token: 'google-suggestions-token', expires_in: 3600 });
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
              resourceName: 'people/carlos',
              etag: 'e-carlos',
              names: [{ givenName: 'Carlos', familyName: 'Ríos' }],
              relations: [{ type: 'Hijo', person: 'Martín Ríos' }],
            },
            {
              resourceName: 'people/elena',
              etag: 'e-elena',
              names: [{ givenName: 'Elena', familyName: 'Gómez' }],
              relations: [{ type: 'Hijo', person: 'Martín Ríos' }],
            },
            {
              resourceName: 'people/martin',
              etag: 'e-martin',
              names: [{ givenName: 'Martín', familyName: 'Ríos' }],
              relations: [
                { type: 'father', person: 'Carlos Ríos' },
                { type: 'mother', person: 'Elena Gómez' },
                { type: 'sister', person: 'Clara Ríos' },
              ],
            },
            {
              resourceName: 'people/clara',
              etag: 'e-clara',
              names: [{ givenName: 'Clara', familyName: 'Ríos' }],
              relations: [{ type: 'brother', person: 'Martín Ríos' }],
            },
          ],
        }),
        { status: 200 },
      ),
    );

    window.localStorage.setItem(
      CONTACT_GENDERS_STORAGE_KEY,
      JSON.stringify({
        'people/carlos': 'male',
        'people/elena': 'female',
        'people/martin': 'male',
        'people/clara': 'female',
      }),
    );

    render(<App />);
    fireEvent.change(screen.getByLabelText('Google OAuth Client ID'), {
      target: { value: 'suggestions-sync.apps.googleusercontent.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Continuar con Google' }));

    await waitFor(() => {
      expect(screen.getByText('4 contactos')).toBeInTheDocument();
    });

    // 3 implied suggestions:
    // - Carlos Ríos como Padre de Clara Ríos (Progenitor de Martín Ríos)
    // - Elena Gómez como Madre de Clara Ríos (Progenitor de Martín Ríos)
    // - Carlos Ríos como Cónyuge de Elena Gómez (Padres de Martín Ríos)
    const triggerButton = screen.getByRole('button', {
      name: '3 sugerencias de vínculos familiares',
    });
    fireEvent.click(triggerButton);

    const panel = screen.getByRole('dialog', { name: 'Vínculos sugeridos' });
    expect(within(panel).getByText('Carlos Ríos como Padre de Clara Ríos')).toBeInTheDocument();
    expect(within(panel).getByText('Elena Gómez como Madre de Clara Ríos')).toBeInTheDocument();
    expect(within(panel).getByText('Carlos Ríos como Cónyuge de Elena Gómez')).toBeInTheDocument();
    expect(within(panel).getByText('Padres de Martín Ríos')).toBeInTheDocument();

    // Accept all 3 at once
    fireEvent.click(within(panel).getByRole('button', { name: 'Aceptar todas (3)' }));

    // Panel closes, badge disappears, and Google Contacts pending diffs appear for Carlos, Elena, Clara (3 contacts)
    expect(screen.queryByRole('dialog', { name: 'Vínculos sugeridos' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /sugerencia/i })).not.toBeInTheDocument();
    expect(screen.getByText('3 pendientes')).toBeInTheDocument();

    // Single Undo reverts all 3 accepted suggestions at once!
    const notifications = screen.getByRole('region', { name: 'Notificaciones' });
    fireEvent.click(within(notifications).getByRole('button', { name: 'Deshacer' }));

    expect(screen.queryByText('3 pendientes')).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: '3 sugerencias de vínculos familiares' }),
    ).toBeInTheDocument();
  });
});
