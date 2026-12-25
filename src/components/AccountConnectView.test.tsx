import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import type { CloudGraphController } from '../auth';
import { resetGoogleSessionForTests } from '../integrations';
import { AccountConnectView } from './AccountConnectView';

function createMockCloudController(): CloudGraphController {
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
    signInWithGoogle: vi.fn(async () => {}),
    signOut: vi.fn(async () => {}),
    saveGraph: vi.fn(async () => true),
  };
}

describe('AccountConnectView Google OAuth Client ID visibility', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    window.localStorage.clear();
    resetGoogleSessionForTests();
    delete window.google;
  });

  it('hides the manual Google OAuth Client ID input and developer hint when configured at build time', () => {
    const onConnectGoogle = vi.fn((event) => event.preventDefault());
    const onGoogleClientIdChange = vi.fn();

    render(
      <AccountConnectView
        cloud={createMockCloudController()}
        googleClientId="1234567890-configured.apps.googleusercontent.com"
        isGoogleClientIdConfigured={true}
        isConnectingGoogle={false}
        onGoogleClientIdChange={onGoogleClientIdChange}
        onConnectGoogle={onConnectGoogle}
        onTriggerVCardImport={vi.fn()}
      />,
    );

    expect(screen.queryByLabelText('Google OAuth Client ID')).not.toBeInTheDocument();
    expect(screen.queryByText(/VITE_GOOGLE_CLIENT_ID/)).not.toBeInTheDocument();
    expect(screen.queryByText(/localStorage/)).not.toBeInTheDocument();

    const connectButton = screen.getByRole('button', { name: 'Conectar Google Contacts' });
    expect(connectButton).toBeInTheDocument();

    fireEvent.click(connectButton);
    expect(onConnectGoogle).toHaveBeenCalledTimes(1);
  });

  it('shows the manual Google OAuth Client ID input and hint when VITE_GOOGLE_CLIENT_ID is empty', () => {
    const onConnectGoogle = vi.fn((event) => event.preventDefault());
    const onGoogleClientIdChange = vi.fn();

    render(
      <AccountConnectView
        cloud={createMockCloudController()}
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

    fireEvent.change(input, { target: { value: 'manual-id.apps.googleusercontent.com' } });
    expect(onGoogleClientIdChange).toHaveBeenCalledWith('manual-id.apps.googleusercontent.com');

    fireEvent.click(screen.getByRole('button', { name: 'Conectar Google Contacts' }));
    expect(onConnectGoogle).toHaveBeenCalledTimes(1);
  });

  it('connects Google Contacts in one click via App when VITE_GOOGLE_CLIENT_ID is set at build time', async () => {
    const buildTimeClientId = '9876543210-buildtime.apps.googleusercontent.com';
    vi.stubEnv('VITE_GOOGLE_CLIENT_ID', buildTimeClientId);

    const initTokenClient = vi.fn((config: { client_id: string; callback: (res: { access_token: string; expires_in: number }) => void }) => ({
      requestAccessToken: () => {
        config.callback({ access_token: 'google-buildtime-token', expires_in: 3600 });
      },
    }));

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

    fireEvent.click(screen.getByRole('button', { name: 'Conectar Google Contacts' }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { level: 2, name: 'Clara Vega' })).toBeInTheDocument();
    });
    expect(screen.getByText('Google Contacts')).toBeInTheDocument();
    expect(initTokenClient).toHaveBeenCalledWith(
      expect.objectContaining({ client_id: buildTimeClientId }),
    );
    expect(window.localStorage.getItem('contacts-tree:google-client-id')).toBeNull();
  });
});
