import { afterEach, describe, expect, it } from 'vitest';
import {
  THEME_COLOR_DARK,
  THEME_COLOR_LIGHT,
  THEME_STORAGE_KEY,
  applyThemeToDocument,
  cycleThemePreference,
  persistThemePreference,
  readStoredThemePreference,
  resolveTheme,
} from './themePreference';

describe('themePreference utilities', () => {
  afterEach(() => {
    window.localStorage.clear();
    delete document.documentElement.dataset.theme;
    document.head.querySelectorAll('meta[name="color-scheme"], meta[name="theme-color"]').forEach((node) => {
      node.remove();
    });
  });

  it('defaults to system when storage is empty or has an invalid value', () => {
    expect(readStoredThemePreference()).toBe('system');
    window.localStorage.setItem(THEME_STORAGE_KEY, 'sepia');
    expect(readStoredThemePreference()).toBe('system');
  });

  it('persists explicit light and dark preferences and removes the key for system', () => {
    persistThemePreference('dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(readStoredThemePreference()).toBe('dark');

    persistThemePreference('light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    expect(readStoredThemePreference()).toBe('light');

    persistThemePreference('system');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
    expect(readStoredThemePreference()).toBe('system');
  });

  it('handles storage errors without throwing', () => {
    const throwingStorage = {
      getItem: () => {
        throw new Error('Blocked');
      },
      setItem: () => {
        throw new Error('Blocked');
      },
      removeItem: () => {
        throw new Error('Blocked');
      },
    };

    expect(readStoredThemePreference(throwingStorage)).toBe('system');
    expect(() => persistThemePreference('dark', throwingStorage)).not.toThrow();
    expect(() => persistThemePreference('system', throwingStorage)).not.toThrow();
  });

  it('resolves theme from preference and OS color scheme', () => {
    expect(resolveTheme('system', 'dark')).toBe('dark');
    expect(resolveTheme('system', 'light')).toBe('light');
    expect(resolveTheme('light', 'dark')).toBe('light');
    expect(resolveTheme('dark', 'light')).toBe('dark');
  });

  it('cycles theme preferences in system -> light -> dark -> system order', () => {
    expect(cycleThemePreference('system')).toBe('light');
    expect(cycleThemePreference('light')).toBe('dark');
    expect(cycleThemePreference('dark')).toBe('system');
  });

  it('applies data-theme, color-scheme meta, and theme-color meta to the document', () => {
    applyThemeToDocument('system', 'dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.content).toBe(
      'light dark',
    );
    expect(document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content).toBe(
      THEME_COLOR_DARK,
    );

    applyThemeToDocument('light', 'light');
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.content).toBe(
      'light',
    );
    expect(document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content).toBe(
      THEME_COLOR_LIGHT,
    );

    applyThemeToDocument('dark', 'dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.content).toBe(
      'dark',
    );
    expect(document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content).toBe(
      THEME_COLOR_DARK,
    );
  });
});
