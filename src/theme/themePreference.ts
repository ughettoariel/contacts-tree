export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'contacts-tree:theme';
export const THEME_COLOR_LIGHT = '#ffffff';
export const THEME_COLOR_DARK = '#121316';

export function isExplicitTheme(value: unknown): value is ResolvedTheme {
  return value === 'light' || value === 'dark';
}

export function readStoredThemePreference(
  storage: Pick<Storage, 'getItem'> | null | undefined =
    typeof window !== 'undefined' ? window.localStorage : undefined,
): ThemePreference {
  if (!storage) {
    return 'system';
  }
  try {
    const raw = storage.getItem(THEME_STORAGE_KEY);
    return isExplicitTheme(raw) ? raw : 'system';
  } catch {
    return 'system';
  }
}

export function persistThemePreference(
  preference: ThemePreference,
  storage: Pick<Storage, 'setItem' | 'removeItem'> | null | undefined =
    typeof window !== 'undefined' ? window.localStorage : undefined,
): void {
  if (!storage) {
    return;
  }
  try {
    if (preference === 'system') {
      storage.removeItem(THEME_STORAGE_KEY);
    } else {
      storage.setItem(THEME_STORAGE_KEY, preference);
    }
  } catch {
    // Ignore storage quota or blocked site-data errors; theme still applies in-memory.
  }
}

export function getSystemTheme(): ResolvedTheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'light';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function resolveTheme(
  preference: ThemePreference,
  systemTheme: ResolvedTheme,
): ResolvedTheme {
  return preference === 'system' ? systemTheme : preference;
}

export function cycleThemePreference(current: ThemePreference): ThemePreference {
  if (current === 'system') {
    return 'light';
  }
  if (current === 'light') {
    return 'dark';
  }
  return 'system';
}

export function applyThemeToDocument(
  preference: ThemePreference,
  resolvedTheme: ResolvedTheme,
  doc: Document | undefined = typeof document !== 'undefined' ? document : undefined,
): void {
  if (!doc) {
    return;
  }

  doc.documentElement.dataset.theme = resolvedTheme;

  const colorSchemeContent = preference === 'system' ? 'light dark' : preference;
  let colorSchemeMeta = doc.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (!colorSchemeMeta && doc.head) {
    colorSchemeMeta = doc.createElement('meta');
    colorSchemeMeta.name = 'color-scheme';
    doc.head.appendChild(colorSchemeMeta);
  }
  if (colorSchemeMeta) {
    colorSchemeMeta.content = colorSchemeContent;
  }

  const themeColorContent = resolvedTheme === 'dark' ? THEME_COLOR_DARK : THEME_COLOR_LIGHT;
  let themeColorMeta = doc.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!themeColorMeta && doc.head) {
    themeColorMeta = doc.createElement('meta');
    themeColorMeta.name = 'theme-color';
    doc.head.appendChild(themeColorMeta);
  }
  if (themeColorMeta) {
    themeColorMeta.content = themeColorContent;
  }
}
