import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import { exportContactsToVCard } from './core';
import { resetGoogleSessionForTests } from './integrations/googleContacts';
import { createSampleGraphFixture } from './test/fixtures';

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
  });
});
