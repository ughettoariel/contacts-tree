import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyStoredGraph, InMemoryGraphRepository } from './adapters';
import { App } from './App';
import { REQUIRED_FIREBASE_ENV_KEYS, type AuthService, type AuthUser } from './auth';
import { exportContactsToVCard } from './core';
import { resetGoogleSessionForTests } from './integrations/googleContacts';
import { createSampleGraphFixture } from './test/fixtures';

function createFakeAuthService(signedInUser: AuthUser): {
  authService: AuthService;
  signInWithGoogle: ReturnType<typeof vi.fn>;
  signOut: ReturnType<typeof vi.fn>;
} {
  let listener: ((user: AuthUser | null) => void) | null = null;
  const signInWithGoogle = vi.fn(async () => {
    listener?.(signedInUser);
    return signedInUser;
  });
  const signOut = vi.fn(async () => {
    listener?.(null);
  });

  const authService: AuthService = {
    signInWithGoogle,
    signOut,
    onAuthStateChanged(callback) {
      listener = callback;
      callback(null);
      return () => {
        listener = null;
      };
    },
  };

  return { authService, signInWithGoogle, signOut };
}

describe('App account connection flows without demo data', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetGoogleSessionForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete window.google;
  });

  it('opens directly on the account connection screen with zero demo contacts', () => {
    render(<App />);

    expect(screen.getByRole('heading', { level: 1, name: 'Contacts Tree' })).toBeInTheDocument();
    expect(screen.getByText('0 contactos')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Conectá tus cuentas' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Conectar Google Contacts' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Importar archivo .vcf' })).toBeInTheDocument();
    expect(screen.queryByText(/Modo demo/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Martín Ríos')).not.toBeInTheDocument();
  });

  it('imports a real Apple vCard (.vcf) file, infers couple branches, filters, and exports', async () => {
    const fixture = createSampleGraphFixture();
    const vcfText = exportContactsToVCard(fixture.contacts);
    const vcfFile = new File([vcfText], 'icloud-contacts.vcf', { type: 'text/vcard' });
    Object.defineProperty(vcfFile, 'text', { value: () => Promise.resolve(vcfText) });

    render(<App />);

    const fileInput = screen.getByLabelText('Seleccionar archivo Apple vCard');
    fireEvent.change(fileInput, { target: { files: [vcfFile] } });

    await waitFor(() => {
      expect(screen.getByText('13 contactos')).toBeInTheDocument();
    });
    expect(screen.getByText('Apple vCard')).toBeInTheDocument();
    expect(screen.getByText(/2 ramas de pareja/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Cónyuge: Sofía Méndez/i }));
    expect(screen.getByRole('heading', { level: 2, name: 'Sofía Méndez' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('radio', { name: 'Árbol' }));
    expect(screen.getByRole('radio', { name: 'Árbol' })).toBeChecked();

    fireEvent.click(screen.getByRole('button', { name: 'Parejas: ramas' }));
    expect(screen.getByRole('button', { name: 'Parejas: directas' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    fireEvent.click(screen.getByRole('radio', { name: 'Todos' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Clínica Norte' } });
    expect(screen.getByText('Paula Gómez')).toBeInTheDocument();
    expect(screen.queryByText('Tomás Herrera')).not.toBeInTheDocument();

    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    fireEvent.click(screen.getByRole('button', { name: 'Exportar .vcf' }));
    expect(screen.getByText(/13 tarjetas en formato \.vcf|13 contactos a contacts-tree\.vcf/)).toBeInTheDocument();
    clickSpy.mockRestore();

    fireEvent.click(screen.getByRole('button', { name: 'Desconectar' }));
    expect(screen.getByRole('heading', { level: 2, name: 'Conectá tus cuentas' })).toBeInTheDocument();
  });

  it('connects to Google Contacts via OAuth and loads contacts from Google People API', async () => {
    window.google = {
      accounts: {
        oauth2: {
          initTokenClient: vi.fn((config) => ({
            requestAccessToken: () => {
              config.callback({ access_token: 'google-live-token', expires_in: 3600 });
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
              resourceName: 'people/c1',
              names: [{ givenName: 'Ana', familyName: 'Pérez' }],
              relations: [{ type: 'spouse', person: 'Bruno Díaz' }],
              photos: [{ url: 'https://media.licdn.com/dms/image/hotlink.jpg', default: false }],
            },
            {
              resourceName: 'people/c2',
              names: [{ givenName: 'Bruno', familyName: 'Díaz' }],
              relations: [{ type: 'spouse', person: 'Ana Pérez' }],
            },
          ],
        }),
        { status: 200 },
      ),
    );

    render(<App />);

    fireEvent.change(screen.getByLabelText('Google OAuth Client ID'), {
      target: { value: 'my-real-client.apps.googleusercontent.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Conectar Google Contacts' }));

    await waitFor(() => {
      expect(screen.getByText('2 contactos')).toBeInTheDocument();
    });
    expect(screen.getByText('Google Contacts')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Ana Pérez' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Cónyuge: Bruno Díaz/i })).toBeInTheDocument();
    expect(document.querySelector('img[src*="licdn.com"]')).toBeNull();
  });

  it('shows a clear Spanish Firebase configuration guide when VITE_FIREBASE_* env vars are missing', () => {
    render(<App cloudOptions={{ env: {} }} />);

    expect(screen.getByText('Configuración de Firebase pendiente')).toBeInTheDocument();
    for (const envKey of REQUIRED_FIREBASE_ENV_KEYS) {
      expect(screen.getByText(envKey)).toBeInTheDocument();
    }
    expect(screen.getByText('0 contactos')).toBeInTheDocument();
    expect(screen.queryByText(/Modo demo/i)).not.toBeInTheDocument();
  });

  it('signs in with Google via Firebase Auth, initializes an empty user graph, and persists imported contacts', async () => {
    const repository = new InMemoryGraphRepository();
    const { authService, signInWithGoogle, signOut } = createFakeAuthService({
      uid: 'uid-new-user',
      displayName: 'Ariel Ughetto',
      email: 'ariel@example.com',
      photoURL: null,
    });

    render(<App cloudOptions={{ authService, graphRepository: repository }} />);

    const signInButton = screen.getByRole('button', { name: 'Iniciar sesión con Google' });
    expect(signInButton).toBeInTheDocument();
    expect(screen.getByText('0 contactos')).toBeInTheDocument();

    fireEvent.click(signInButton);

    await waitFor(() => {
      expect(signInWithGoogle).toHaveBeenCalledTimes(1);
      expect(screen.getByText(/Sesión iniciada como/i)).toBeInTheDocument();
    });

    const initializedDoc = await repository.load('uid-new-user');
    expect(initializedDoc).not.toBeNull();
    expect(initializedDoc?.contacts).toEqual([]);

    const fixture = createSampleGraphFixture();
    const vcfText = exportContactsToVCard(fixture.contacts.slice(0, 2));
    const vcfFile = new File([vcfText], 'apple.vcf', { type: 'text/vcard' });
    Object.defineProperty(vcfFile, 'text', { value: () => Promise.resolve(vcfText) });

    fireEvent.change(screen.getByLabelText('Seleccionar archivo Apple vCard'), {
      target: { files: [vcfFile] },
    });

    await waitFor(async () => {
      const savedDoc = await repository.load('uid-new-user');
      expect(savedDoc?.contacts).toHaveLength(2);
    });

    fireEvent.click(screen.getByRole('button', { name: 'Desconectar' }));
    await waitFor(() => {
      expect(signOut).toHaveBeenCalledTimes(1);
    });
  });

  it('loads an existing persisted Firestore graph directly on Google Sign-In', async () => {
    const repository = new InMemoryGraphRepository();
    const fixture = createSampleGraphFixture();
    await repository.save('uid-existing', {
      ...createEmptyStoredGraph('2026-12-16T15:30:00.000Z'),
      contacts: fixture.contacts.slice(0, 2),
      edges: fixture.edges.slice(0, 1),
      positions: {
        'contact-1': { x: 200, y: 200 },
        'contact-2': { x: 420, y: 200 },
      },
      socialLinks: {},
    });

    const { authService } = createFakeAuthService({
      uid: 'uid-existing',
      displayName: 'Luciano Paredes',
      email: 'luciano@example.com',
      photoURL: null,
    });

    render(<App cloudOptions={{ authService, graphRepository: repository }} />);

    fireEvent.click(screen.getByRole('button', { name: 'Iniciar sesión con Google' }));

    await waitFor(() => {
      expect(screen.getByText('2 contactos')).toBeInTheDocument();
    });
    expect(screen.getByText('Firebase Firestore')).toBeInTheDocument();
    expect(screen.getByText('Luciano Paredes')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Martín Ríos' })).toBeInTheDocument();
  });
});
