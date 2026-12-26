import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CloudGraphController } from '../auth';
import { useThemePreference } from '../hooks/useThemePreference';
import {
  THEME_COLOR_DARK,
  THEME_COLOR_LIGHT,
  THEME_STORAGE_KEY,
} from '../theme/themePreference';
import { AccountConnectView } from './AccountConnectView';
import { MobileActionsSheetContent } from './MobileActionsSheetContent';
import { ThemeCycleButton, ThemeSegmentedControl } from './ThemeSwitcher';
import { WorkspaceTopbar } from './WorkspaceTopbar';

interface MockMediaQueryController {
  setMatches: (next: boolean) => void;
}

function installMatchMediaMock(initialMatches: boolean): MockMediaQueryController {
  let matches = initialMatches;
  const listeners = new Set<(event: MediaQueryListEvent) => void>();

  const mediaQueryList = {
    get matches() {
      return matches;
    },
    media: '(prefers-color-scheme: dark)',
    onchange: null,
    addEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
      listeners.add(listener);
    },
    removeEventListener: (_type: string, listener: (event: MediaQueryListEvent) => void) => {
      listeners.delete(listener);
    },
    addListener: (listener: (event: MediaQueryListEvent) => void) => {
      listeners.add(listener);
    },
    removeListener: (listener: (event: MediaQueryListEvent) => void) => {
      listeners.delete(listener);
    },
    dispatchEvent: () => true,
  } as unknown as MediaQueryList;

  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => mediaQueryList),
  );

  return {
    setMatches(next: boolean) {
      matches = next;
      const event = { matches: next, media: '(prefers-color-scheme: dark)' } as MediaQueryListEvent;
      for (const listener of listeners) {
        listener(event);
      }
    },
  };
}

function ThemeHarness() {
  const theme = useThemePreference();
  return (
    <div>
      <ThemeCycleButton
        preference={theme.preference}
        resolvedTheme={theme.resolvedTheme}
        onCycle={theme.cyclePreference}
        showLabel
      />
      <ThemeSegmentedControl
        preference={theme.preference}
        resolvedTheme={theme.resolvedTheme}
        onChange={theme.setPreference}
      />
    </div>
  );
}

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
    signInWithGoogle: vi.fn(async () => null),
    refreshGoogleAccessToken: vi.fn(async () => true),
    signOut: vi.fn(async () => {}),
    saveGraph: vi.fn(async () => true),
  };
}

describe('Theme switching and preference persistence', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    window.localStorage.clear();
    delete document.documentElement.dataset.theme;
    document.head.querySelectorAll('meta[name="color-scheme"], meta[name="theme-color"]').forEach((node) => {
      node.remove();
    });
  });

  it('tracks live prefers-color-scheme changes when set to system and preserves explicit overrides', () => {
    const media = installMatchMediaMock(false);

    render(<ThemeHarness />);

    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content).toBe(
      THEME_COLOR_LIGHT,
    );

    act(() => {
      media.setMatches(true);
    });

    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.content).toBe(
      'light dark',
    );
    expect(document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content).toBe(
      THEME_COLOR_DARK,
    );

    // Pin explicit dark mode; later OS changes must keep the stored override intact.
    fireEvent.click(screen.getByRole('radio', { name: 'Oscuro' }));
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.content).toBe(
      'dark',
    );

    act(() => {
      media.setMatches(false);
    });

    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('cycles theme modes from the cycle button and syncs cross-tab storage events', () => {
    installMatchMediaMock(false);

    render(<ThemeHarness />);

    const cycleButton = screen.getByRole('button', { name: /Tema: Sistema \(claro\)/i });
    fireEvent.click(cycleButton);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');

    fireEvent.click(screen.getByRole('button', { name: /Tema: Claro\. Cambiar a Oscuro/i }));
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content).toBe(
      THEME_COLOR_DARK,
    );

    fireEvent.click(screen.getByRole('button', { name: /Tema: Oscuro\. Cambiar a Sistema/i }));
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(document.documentElement.dataset.theme).toBe('light');

    // Cross-tab update via storage event
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: 'dark' }),
      );
    });
    expect(document.documentElement.dataset.theme).toBe('dark');
  });

  it('renders theme controls in AccountConnectView, WorkspaceTopbar, and MobileActionsSheetContent', () => {
    const onThemeChange = vi.fn();
    const onCycle = vi.fn();

    const { unmount } = render(
      <AccountConnectView
        cloud={createMockCloudController()}
        googleClientId=""
        isConnectingGoogle={false}
        themePreference="system"
        resolvedTheme="light"
        onThemePreferenceChange={onThemeChange}
        onGoogleClientIdChange={vi.fn()}
        onConnectGoogle={vi.fn()}
        onTriggerVCardImport={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('radio', { name: 'Oscuro' }));
    expect(onThemeChange).toHaveBeenCalledWith('dark');
    unmount();

    const topbarRender = render(
      <WorkspaceTopbar
        contactsCount={4}
        hasContacts
        isMobileViewport={false}
        activeSource="vcard"
        sourceLabel="Apple vCard"
        layoutMode="graph"
        coupleBranchesEnabled
        pendingDiffsCount={0}
        pendingSocialSuggestionsCount={0}
        pendingCapturesCount={0}
        isConnectingGoogle={false}
        isPushingGoogle={false}
        googleTokenExpired={false}
        googleConflictDetected={false}
        activeErrorMessage=""
        cloud={createMockCloudController()}
        themePreference="dark"
        resolvedTheme="dark"
        onCycleThemePreference={onCycle}
        onSelectLayoutMode={vi.fn()}
        onToggleCoupleBranches={vi.fn()}
        onPushGoogleDiffs={vi.fn()}
        onSyncGoogle={vi.fn()}
        onReconnectGoogle={vi.fn()}
        onPrefetchSocialDialog={vi.fn()}
        onOpenSocialImporter={vi.fn()}
        onPrefetchExtensionPanel={vi.fn()}
        onOpenExtensionModal={vi.fn()}
        onTriggerVCardImport={vi.fn()}
        onExportVCard={vi.fn()}
        onDisconnect={vi.fn()}
        onDismissError={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Tema: Oscuro\. Cambiar a Sistema/i }));
    expect(onCycle).toHaveBeenCalledTimes(1);
    topbarRender.unmount();

    render(
      <MobileActionsSheetContent
        activeSource="vcard"
        coupleBranchesEnabled
        pendingDiffsCount={0}
        pendingSocialSuggestionsCount={0}
        pendingCapturesCount={0}
        isConnectingGoogle={false}
        isPushingGoogle={false}
        themePreference="light"
        resolvedTheme="light"
        onThemePreferenceChange={onThemeChange}
        onToggleCoupleBranches={vi.fn()}
        onAutoArrange={vi.fn()}
        onPushGoogleDiffs={vi.fn()}
        onSyncGoogle={vi.fn()}
        onOpenSocialImporter={vi.fn()}
        onOpenExtensionModal={vi.fn()}
        onImportVCard={vi.fn()}
        onExportVCard={vi.fn()}
        onDisconnect={vi.fn()}
      />,
    );
    expect(screen.getByRole('region', { name: 'Apariencia' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Sistema' }));
    expect(onThemeChange).toHaveBeenCalledWith('system');
  });
});
