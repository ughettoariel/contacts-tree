import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { REQUIRED_FIREBASE_ENV_KEYS, type CloudGraphController } from '../auth';
import { resetGoogleSessionForTests } from '../integrations';
import { AccountConnectView } from './AccountConnectView';

function createMockCloudController(
  overrides: Partial<CloudGraphController> = {},
): CloudGraphController {
  return {
    isConfigured: true,
    isResolvingConfig: false,
    missingEnvKeys: [],
    user: null,
    syncState: 'signed-out',
    lastSyncedAt: null,
    cloudError: '',
    repositoryKind: 'memory',
    clearCloudError: vi.fn(),
    signInWithGoogle: vi.fn(async () => null),
    refreshGoogleAccessToken: vi.fn(async () => true),
    signOut: vi.fn(async () => {}),
    saveGraph: vi.fn(async () => true),
    ...overrides,
  };
}

describe('AccountConnectView unified Google card and local developer fallback', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    window.localStorage.clear();
    resetGoogleSessionForTests();
    delete window.google;
  });

  it('renders a single unified Google account card alongside Apple .vcf with no Firebase Spark or users/{uid} jargon when cloud auth is configured', () => {
    const onConnectGoogle = vi.fn((event) => event.preventDefault());
    const onTriggerVCardImport = vi.fn();

    render(
      <AccountConnectView
        cloud={createMockCloudController({ isConfigured: true })}
        googleClientId=""
        isGoogleClientIdConfigured={false}
        isConnectingGoogle={false}
        onGoogleClientIdChange={vi.fn()}
        onConnectGoogle={onConnectGoogle}
        onTriggerVCardImport={onTriggerVCardImport}
      />,
    );

    expect(screen.getByRole('heading', { level: 3, name: 'Cuenta de Google' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 3, name: 'Apple Contacts / iCloud (.vcf)' }),
    ).toBeInTheDocument();
    expect(screen.getAllByRole('article')).toHaveLength(2);

    expect(screen.queryByText(/Firebase Spark/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/users\/\{uid\}/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Google OAuth Client ID')).not.toBeInTheDocument();
    expect(screen.queryByText(/VITE_GOOGLE_CLIENT_ID/)).not.toBeInTheDocument();
    expect(screen.queryByText(/localStorage/)).not.toBeInTheDocument();

    const googleButtons = screen.getAllByRole('button', { name: 'Continuar con Google' });
    expect(googleButtons).toHaveLength(1);
    fireEvent.click(googleButtons[0]!);
    expect(onConnectGoogle).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Importar archivo .vcf' }));
    expect(onTriggerVCardImport).toHaveBeenCalledTimes(1);
  });

  it('shows signed-in controls inside the single Google card when authenticated with zero contacts', () => {
    const signOut = vi.fn(async () => {});
    const onConnectGoogle = vi.fn((event) => event.preventDefault());

    render(
      <AccountConnectView
        cloud={createMockCloudController({
          isConfigured: true,
          user: {
            uid: 'uid-1',
            displayName: 'Ariel Ughetto',
            email: 'ariel@example.com',
            photoURL: null,
          },
          syncState: 'ready',
          signOut,
        })}
        googleClientId=""
        isGoogleClientIdConfigured={false}
        isConnectingGoogle={false}
        onGoogleClientIdChange={vi.fn()}
        onConnectGoogle={onConnectGoogle}
        onTriggerVCardImport={vi.fn()}
      />,
    );

    expect(screen.getByText('Cuenta conectada')).toBeInTheDocument();
    expect(screen.getByText('Ariel Ughetto')).toBeInTheDocument();
    expect(screen.queryByText(/Firebase Spark/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/users\/\{uid\}/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Sincronizar Google Contacts' }));
    expect(onConnectGoogle).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Cerrar sesión' }));
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it('hides the manual Google OAuth Client ID input in local fallback mode when VITE_GOOGLE_CLIENT_ID is configured', () => {
    const onConnectGoogle = vi.fn((event) => event.preventDefault());

    render(
      <AccountConnectView
        cloud={createMockCloudController({
          isConfigured: false,
          missingEnvKeys: [...REQUIRED_FIREBASE_ENV_KEYS],
          syncState: 'unconfigured',
        })}
        googleClientId="1234567890-configured.apps.googleusercontent.com"
        isGoogleClientIdConfigured={true}
        isConnectingGoogle={false}
        onGoogleClientIdChange={vi.fn()}
        onConnectGoogle={onConnectGoogle}
        onTriggerVCardImport={vi.fn()}
      />,
    );

    expect(screen.queryByLabelText('Google OAuth Client ID')).not.toBeInTheDocument();
    expect(screen.queryByText(/VITE_GOOGLE_CLIENT_ID/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Firebase Spark/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/users\/\{uid\}/i)).not.toBeInTheDocument();

    const connectButton = screen.getByRole('button', { name: 'Continuar con Google' });
    fireEvent.click(connectButton);
    expect(onConnectGoogle).toHaveBeenCalledTimes(1);
  });

  it('shows the manual Google OAuth Client ID input and developer env guide only when local Firebase config is absent', () => {
    const onConnectGoogle = vi.fn((event) => event.preventDefault());
    const onGoogleClientIdChange = vi.fn();

    render(
      <AccountConnectView
        cloud={createMockCloudController({
          isConfigured: false,
          missingEnvKeys: [...REQUIRED_FIREBASE_ENV_KEYS],
          syncState: 'unconfigured',
        })}
        googleClientId=""
        isGoogleClientIdConfigured={false}
        isConnectingGoogle={false}
        onGoogleClientIdChange={onGoogleClientIdChange}
        onConnectGoogle={onConnectGoogle}
        onTriggerVCardImport={vi.fn()}
      />,
    );

    const input = screen.getByLabelText('Google OAuth Client ID');
    expect(input).toBeInTheDocument();
    expect(screen.getByText(/VITE_GOOGLE_CLIENT_ID/)).toBeInTheDocument();
    expect(screen.getByText('Modo local: respaldo en la nube desactivado')).toBeInTheDocument();
    expect(screen.queryByText(/Firebase Spark/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/users\/\{uid\}/i)).not.toBeInTheDocument();

    fireEvent.change(input, { target: { value: 'manual-id.apps.googleusercontent.com' } });
    expect(onGoogleClientIdChange).toHaveBeenCalledWith('manual-id.apps.googleusercontent.com');

    fireEvent.click(screen.getByRole('button', { name: 'Continuar con Google' }));
    expect(onConnectGoogle).toHaveBeenCalledTimes(1);
  });

  it('connects Google Contacts in one click via App in local fallback when VITE_GOOGLE_CLIENT_ID is set at build time', async () => {
    const buildTimeClientId = '9876543210-buildtime.apps.googleusercontent.com';
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', buildTimeClientId);

    const initTokenClient = vi.fn(
      (config: {
        client_id: string;
        callback: (res: { access_token: string; expires_in: number }) => void;
      }) => ({
        requestAccessToken: () => {
          config.callback({ access_token: 'google-buildtime-token', expires_in: 3600 });
        },
      }),
    );

    window.google = {
      accounts: {
        oauth2: {
          initTokenClient,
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
              names: [{ givenName: 'Clara', familyName: 'Vega' }],
            },
          ],
        }),
        { status: 200 },
      ),
    );

    render(<App />);

    expect(screen.queryByLabelText('Google OAuth Client ID')).not.toBeInTheDocument();
    expect(screen.queryByText(/VITE_GOOGLE_CLIENT_ID/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Continuar con Google' }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Clara Vega' })).toBeInTheDocument();
    });
    expect(screen.getByText('Google Contacts')).toBeInTheDocument();
    expect(initTokenClient).toHaveBeenCalledWith(
      expect.objectContaining({ client_id: buildTimeClientId }),
    );
    expect(window.localStorage.getItem('contacts-tree:google-client-id')).toBeNull();
  });

  it('shows the manual input in App when Firebase config is absent and VITE_GOOGLE_CLIENT_ID is whitespace-only', () => {
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', '   ');

    render(<App />);

    expect(screen.getByLabelText('Google OAuth Client ID')).toBeInTheDocument();
    expect(screen.getByText(/VITE_GOOGLE_CLIENT_ID/)).toBeInTheDocument();
  });

  it('prefers build-time VITE_GOOGLE_CLIENT_ID over a stale localStorage value without overwriting it', async () => {
    const staleStoredId = 'stale-local.apps.googleusercontent.com';
    const buildTimeClientId = 'fresh-buildtime.apps.googleusercontent.com';
    window.localStorage.setItem('contacts-tree:google-client-id', staleStoredId);
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', `  ${buildTimeClientId}  `);

    const initTokenClient = vi.fn(
      (config: {
        client_id: string;
        callback: (res: { access_token: string; expires_in: number }) => void;
      }) => ({
        requestAccessToken: () => {
          config.callback({ access_token: 'google-buildtime-token', expires_in: 3600 });
        },
      }),
    );

    window.google = {
      accounts: {
        oauth2: {
          initTokenClient,
          revoke: vi.fn((_token, done) => done()),
        },
      },
    };

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          connections: [
            {
              resourceName: 'people/c2',
              names: [{ givenName: 'Mateo', familyName: 'Paz' }],
            },
          ],
        }),
        { status: 200 },
      ),
    );

    render(<App />);

    expect(screen.queryByLabelText('Google OAuth Client ID')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continuar con Google' }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Mateo Paz' })).toBeInTheDocument();
    });

    expect(initTokenClient).toHaveBeenCalledWith(
      expect.objectContaining({ client_id: buildTimeClientId }),
    );
    expect(window.localStorage.getItem('contacts-tree:google-client-id')).toBe(staleStoredId);
  });

  it('shows a clean Spanish loading state while Firebase Hosting config is resolving', () => {
    render(
      <AccountConnectView
        cloud={createMockCloudController({
          isConfigured: false,
          isResolvingConfig: true,
          missingEnvKeys: [...REQUIRED_FIREBASE_ENV_KEYS],
          syncState: 'unconfigured',
        })}
        googleClientId=""
        isGoogleClientIdConfigured={false}
        isConnectingGoogle={false}
        onGoogleClientIdChange={vi.fn()}
        onConnectGoogle={vi.fn()}
        onTriggerVCardImport={vi.fn()}
      />,
    );

    expect(screen.getByText('Cargando acceso con Google…')).toBeInTheDocument();
    expect(screen.queryByText(/Modo local:/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Google OAuth Client ID')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Continuar con Google' })).not.toBeInTheDocument();
  });
});
