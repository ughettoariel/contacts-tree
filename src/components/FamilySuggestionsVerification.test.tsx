import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryGraphRepository } from '../adapters';
import { App } from '../App';
import type { AuthService, AuthUser } from '../auth';
import { resetGoogleSessionForTests } from '../integrations';

const INFERENCE_AND_SUGGESTIONS_VCF = [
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
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Ruiz;Lucía;;;',
  'FN:Lucía Ruiz',
  'item1.X-ABRELATEDNAMES:Sergio Ruiz',
  'item1.X-ABLabel:_$!<Father>!$_',
  'item2.X-ABRELATEDNAMES:Diego Ruiz',
  'item2.X-ABLabel:_$!<Spouse>!$_',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Ruiz;Diego;;;',
  'FN:Diego Ruiz',
  'item1.X-ABRELATEDNAMES:Lucía Ruiz',
  'item1.X-ABLabel:_$!<Spouse>!$_',
  'END:VCARD',
].join('\r\n');

const MULTI_GENDER_SUGGESTIONS_VCF = [
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Ríos;Carlos;;;',
  'FN:Carlos Ríos',
  'item1.X-ABRELATEDNAMES:Martín Ríos',
  'item1.X-ABLabel:Hijo',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Gómez;Elena;;;',
  'FN:Elena Gómez',
  'item1.X-ABRELATEDNAMES:Martín Ríos',
  'item1.X-ABLabel:Hijo',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Ríos;Martín;;;',
  'FN:Martín Ríos',
  'item1.X-ABRELATEDNAMES:Carlos Ríos',
  'item1.X-ABLabel:_$!<Father>!$_',
  'item2.X-ABRELATEDNAMES:Elena Gómez',
  'item2.X-ABLabel:_$!<Mother>!$_',
  'item3.X-ABRELATEDNAMES:Clara Ríos',
  'item3.X-ABLabel:_$!<Sister>!$_',
  'END:VCARD',
  'BEGIN:VCARD',
  'VERSION:3.0',
  'N:Ríos;Clara;;;',
  'FN:Clara Ríos',
  'item1.X-ABRELATEDNAMES:Martín Ríos',
  'item1.X-ABLabel:_$!<Brother>!$_',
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

function createSignedInAuth(uid: string): AuthService {
  const signedInUser: AuthUser = {
    uid,
    displayName: 'Ariel',
    email: 'ariel@example.com',
    photoURL: null,
  };
  return {
    signInWithGoogle: vi.fn(async () => ({ user: signedInUser, accessToken: null })),
    signOut: vi.fn(async () => {}),
    onAuthStateChanged(callback) {
      callback(signedInUser);
      return () => {};
    },
  };
}

describe('Zero-context verification: family link suggestions UI and inference edge cases', () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    window.localStorage.clear();
    resetGoogleSessionForTests();
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    vi.restoreAllMocks();
  });

  it('triggers inferred sibling and in-law edges upon accepting a suggestion and ignores Cmd/Ctrl+Z inside inputs', async () => {
    const repository = new InMemoryGraphRepository();
    render(
      <App
        cloudOptions={{
          authService: createSignedInAuth('uid-inference-verify'),
          graphRepository: repository,
        }}
      />,
    );

    await importVCardText(INFERENCE_AND_SUGGESTIONS_VCF, 5);

    // 2 co-parent suggestions: Sergio -> Ariel, and María -> Lucía
    const triggerButton = screen.getByRole('button', { name: '2 sugerencias de vínculos familiares' });
    fireEvent.click(triggerButton);
    const panel = screen.getByRole('dialog', { name: 'Vínculos sugeridos' });

    // Accept Sergio Ruiz -> Ariel Ughetto.
    // Because Sergio is already father of Lucía, Ariel & Lucía become inferred siblings,
    // and Ariel & Diego (Lucía's spouse) become inferred in-laws!
    fireEvent.click(within(panel).getAllByRole('button', { name: 'Aceptar' })[0]);

    const genderPrompt = screen.queryByRole('dialog', {
      name: 'Definir género para vínculos familiares',
    });
    if (genderPrompt) {
      fireEvent.click(within(genderPrompt).getByRole('button', { name: 'Ahora no' }));
    }

    await waitFor(async () => {
      const saved = await repository.load('uid-inference-verify');
      expect(saved?.edges.some((e) => e.origin === 'inferred')).toBe(true);
      // 4 manual edges (María-Sergio, María-Ariel, Sergio-Lucía, Lucía-Diego, plus Sergio-Ariel = 5)
      // + inferred sibling (Ariel-Lucía) + inferred in-law (Ariel-Diego)
      const inferredEdges = saved?.edges.filter((e) => e.origin === 'inferred') ?? [];
      expect(inferredEdges).toHaveLength(2);
    });

    // Cmd/Ctrl+Z inside the search input must NOT trigger Undo
    const searchInput = screen.getByLabelText('Buscar contacto por nombre o empresa');
    searchInput.focus();
    fireEvent.keyDown(searchInput, { key: 'z', ctrlKey: true });

    const savedAfterInputCtrlZ = await repository.load('uid-inference-verify');
    expect(savedAfterInputCtrlZ?.edges.filter((e) => e.origin === 'inferred')).toHaveLength(2);

    // Ctrl+Z outside inputs reverts both the accepted edge and its inferred sibling/in-law edges
    fireEvent.keyDown(document, { key: 'z', ctrlKey: true });
    await waitFor(async () => {
      const savedAfterUndo = await repository.load('uid-inference-verify');
      expect(savedAfterUndo?.edges.filter((e) => e.origin === 'inferred')).toHaveLength(0);
      expect(savedAfterUndo?.edges).toHaveLength(4);
    });
  });

  it('renders and operates the suggestions control cleanly on mobile viewports', async () => {
    mockMobileMatchMedia(true);
    render(<App />);
    await importVCardText(MULTI_GENDER_SUGGESTIONS_VCF, 4);

    const triggerButton = screen.getByRole('button', {
      name: '3 sugerencias de vínculos familiares',
    });
    expect(triggerButton).toHaveClass('is-mobile');
    expect(triggerButton.closest('.canvas-suggestions-pill-mobile')).not.toBeNull();

    fireEvent.click(triggerButton);
    const panel = screen.getByRole('dialog', { name: 'Vínculos sugeridos' });
    expect(panel).toHaveClass('is-mobile');

    fireEvent.click(within(panel).getAllByRole('button', { name: 'Descartar' })[0]);
    expect(
      screen.getByRole('button', { name: '2 sugerencias de vínculos familiares' }),
    ).toBeInTheDocument();
  });

  it('resolves gendered labels on all accepted edges after completing the gender prompt for Aceptar todas', async () => {
    const repository = new InMemoryGraphRepository();
    render(
      <App
        cloudOptions={{
          authService: createSignedInAuth('uid-multi-gender-verify'),
          graphRepository: repository,
        }}
      />,
    );

    await importVCardText(MULTI_GENDER_SUGGESTIONS_VCF, 4);

    const triggerButton = screen.getByRole('button', {
      name: '3 sugerencias de vínculos familiares',
    });
    fireEvent.click(triggerButton);

    const panel = screen.getByRole('dialog', { name: 'Vínculos sugeridos' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Aceptar todas (3)' }));

    const genderPrompt = screen.getByRole('dialog', {
      name: 'Definir género para vínculos familiares',
    });

    // Set gender for each prompted contact (Carlos=Masculino, Clara=Femenino, Elena=Femenino)
    for (const fieldset of within(genderPrompt).getAllByRole('group')) {
      const legendText = fieldset.querySelector('legend')?.textContent ?? '';
      const choice = legendText.includes('Carlos') ? 'Masculino' : 'Femenino';
      fireEvent.click(within(fieldset).getByRole('radio', { name: choice }));
    }
    fireEvent.click(within(genderPrompt).getByRole('button', { name: 'Guardar género' }));

    await waitFor(async () => {
      const saved = await repository.load('uid-multi-gender-verify');
      const contactsByName = new Map(
        (saved?.contacts ?? []).map((c) => [`${c.givenName} ${c.familyName}`.trim(), c.id]),
      );
      const carlosId = contactsByName.get('Carlos Ríos');
      const elenaId = contactsByName.get('Elena Gómez');
      const claraId = contactsByName.get('Clara Ríos');

      const carlosToClara = saved?.edges.find(
        (e) =>
          (e.fromId === carlosId && e.toId === claraId) ||
          (e.fromId === claraId && e.toId === carlosId),
      );
      const elenaToClara = saved?.edges.find(
        (e) =>
          (e.fromId === elenaId && e.toId === claraId) ||
          (e.fromId === claraId && e.toId === elenaId),
      );

      expect(carlosToClara).toMatchObject({ fromLabel: 'Hija', toLabel: 'father' });
      expect(elenaToClara).toMatchObject({ fromLabel: 'Hija', toLabel: 'mother' });
    });
  });

  it('clears has-open-popover from .canvas-top-bar when the last suggestion is dismissed or accepted', async () => {
    render(<App />);
    await importVCardText(MULTI_GENDER_SUGGESTIONS_VCF, 4);

    const triggerButton = screen.getByRole('button', {
      name: '3 sugerencias de vínculos familiares',
    });
    fireEvent.click(triggerButton);

    const topBar = triggerButton.closest('.canvas-top-bar');
    expect(topBar).toHaveClass('has-open-popover');

    const panel = screen.getByRole('dialog', { name: 'Vínculos sugeridos' });
    fireEvent.click(within(panel).getByRole('button', { name: 'Aceptar todas (3)' }));

    expect(topBar).not.toHaveClass('has-open-popover');
  });
});
