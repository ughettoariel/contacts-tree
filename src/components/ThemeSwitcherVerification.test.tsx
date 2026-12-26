import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import firebaseConfigRaw from '../../firebase.json?raw';
import indexHtmlRaw from '../../index.html?raw';
import themeInitScriptRaw from '../../public/theme-init.js?raw';
import { App } from '../App';
import { exportContactsToVCard } from '../core';
import { resetGoogleSessionForTests } from '../integrations';
import { createSampleGraphFixture } from '../test/fixtures';
import {
  THEME_COLOR_DARK,
  THEME_COLOR_LIGHT,
  THEME_STORAGE_KEY,
} from '../theme/themePreference';

function mockMatchMedia(options: { isDark?: boolean; isMobile?: boolean } = {}) {
  const isDark = options.isDark ?? false;
  const isMobile = options.isMobile ?? false;
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn((query: string) => ({
      matches: query.includes('prefers-color-scheme: dark')
        ? isDark
        : query.includes('max-width')
          ? isMobile
          : false,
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

function resetDocumentThemeMetas() {
  delete document.documentElement.dataset.theme;
  document.head
    .querySelectorAll('meta[name="color-scheme"], meta[name="theme-color"]')
    .forEach((node) => node.remove());

  const colorScheme = document.createElement('meta');
  colorScheme.name = 'color-scheme';
  colorScheme.content = 'light dark';
  document.head.appendChild(colorScheme);

  const themeColor = document.createElement('meta');
  themeColor.name = 'theme-color';
  themeColor.content = THEME_COLOR_LIGHT;
  document.head.appendChild(themeColor);
}

describe('Zero-context verification for Material dark theme & FOUC bootstrap', () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    window.localStorage.clear();
    resetGoogleSessionForTests();
    resetDocumentThemeMetas();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.localStorage.clear();
    delete document.documentElement.dataset.theme;
    document.head
      .querySelectorAll('meta[name="color-scheme"], meta[name="theme-color"]')
      .forEach((node) => node.remove());
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: originalMatchMedia,
    });
  });

  it('executes the synchronous /theme-init.js bootstrap script before paint for explicit, system, and storage-error themes', () => {
    expect(indexHtmlRaw).toMatch(/<script\s+src="\/theme-init\.js"\s*><\/script>/i);
    const runBootstrap = () => {
      new Function(themeInitScriptRaw)();
    };

    mockMatchMedia({ isDark: true });
    runBootstrap();
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.content).toBe(
      'light dark',
    );
    expect(document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content).toBe(
      THEME_COLOR_DARK,
    );

    resetDocumentThemeMetas();
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    runBootstrap();
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.content).toBe(
      'light',
    );
    expect(document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content).toBe(
      THEME_COLOR_LIGHT,
    );

    resetDocumentThemeMetas();
    mockMatchMedia({ isDark: false });
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    runBootstrap();
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.content).toBe(
      'dark',
    );
    expect(document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content).toBe(
      THEME_COLOR_DARK,
    );

    // Fallback when localStorage throws still sets data-theme and theme-color from OS preference.
    resetDocumentThemeMetas();
    mockMatchMedia({ isDark: true });
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('Blocked');
    });
    runBootstrap();
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content).toBe(
      THEME_COLOR_DARK,
    );
  });

  it('updates theme across App connect screen, desktop topbar, and mobile actions sheet', async () => {
    mockMatchMedia({ isDark: false, isMobile: false });
    render(<App />);

    const darkRadio = screen.getByRole('radio', { name: 'Oscuro' });
    fireEvent.click(darkRadio);
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');

    const fixture = createSampleGraphFixture();
    const vcfText = exportContactsToVCard(fixture.contacts);
    const vcfFile = new File([vcfText], 'contacts.vcf', { type: 'text/vcard' });
    Object.defineProperty(vcfFile, 'text', { value: () => Promise.resolve(vcfText) });

    fireEvent.change(screen.getByLabelText('Seleccionar archivo Apple vCard'), {
      target: { files: [vcfFile] },
    });

    await waitFor(() => {
      expect(screen.getByText('13 contactos')).toBeInTheDocument();
    });

    const cycleButton = screen.getByRole('button', { name: /Tema: Oscuro\. Cambiar a Sistema/i });
    fireEvent.click(cycleButton);
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });

  it('switches theme from MobileActionsSheetContent inside App on mobile viewport', async () => {
    mockMatchMedia({ isDark: false, isMobile: true });
    render(<App />);

    const fixture = createSampleGraphFixture();
    const vcfText = exportContactsToVCard(fixture.contacts);
    const vcfFile = new File([vcfText], 'contacts.vcf', { type: 'text/vcard' });
    Object.defineProperty(vcfFile, 'text', { value: () => Promise.resolve(vcfText) });

    fireEvent.change(screen.getByLabelText('Seleccionar archivo Apple vCard'), {
      target: { files: [vcfFile] },
    });

    await waitFor(() => {
      expect(screen.getByText('13 contactos')).toBeInTheDocument();
    });

    const tabBar = screen.getByRole('navigation', { name: 'Navegación principal' });
    fireEvent.click(within(tabBar).getByRole('button', { name: /Acciones/i }));

    const actionsSheet = screen.getByRole('dialog', { name: 'Acciones' });
    fireEvent.click(within(actionsSheet).getByRole('radio', { name: 'Oscuro' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
  });

  it('allows the index.html theme bootstrap script under Firebase Hosting CSP script-src', () => {
    const firebaseConfig = JSON.parse(firebaseConfigRaw) as {
      hosting: { headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }> };
    };
    const globalHeaders = firebaseConfig.hosting.headers.find((entry) => entry.source === '**');
    const csp = globalHeaders?.headers.find((header) => header.key === 'Content-Security-Policy')?.value ?? '';
    const scriptSrc = csp
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith('script-src'));

    expect(scriptSrc).toBeDefined();

    // If index.html embeds an inline <script> without src=, script-src must authorize it via hash/nonce or use an external 'self' script.
    const inlineScripts = [...indexHtmlRaw.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
    if (inlineScripts.length > 0) {
      expect(scriptSrc).toMatch(/'(unsafe-inline|sha256-[^']+|nonce-[^']+)'/);
    }
  });
});
