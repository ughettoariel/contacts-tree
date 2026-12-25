export const DISMISSED_FAMILY_SUGGESTIONS_STORAGE_KEY =
  'contacts-tree:dismissed-family-suggestions';
const MAX_DISMISSED_SUGGESTIONS = 5_000;

export function loadDismissedFamilySuggestions(): Set<string> {
  if (typeof window === 'undefined' || !window.localStorage) {
    return new Set();
  }
  try {
    const raw = window.localStorage.getItem(DISMISSED_FAMILY_SUGGESTIONS_STORAGE_KEY);
    if (!raw) {
      return new Set();
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) {
      return new Set();
    }
    const result = new Set<string>();
    for (const item of parsed) {
      if (typeof item === 'string' && item.includes('::')) {
        result.add(item);
        if (result.size >= MAX_DISMISSED_SUGGESTIONS) {
          break;
        }
      }
    }
    return result;
  } catch {
    return new Set();
  }
}

export function saveDismissedFamilySuggestions(pairKeys: ReadonlySet<string>): void {
  if (typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    const serialized = Array.from(pairKeys).filter(
      (key) => typeof key === 'string' && key.includes('::'),
    );
    const trimmed =
      serialized.length > MAX_DISMISSED_SUGGESTIONS
        ? serialized.slice(-MAX_DISMISSED_SUGGESTIONS)
        : serialized;

    if (trimmed.length === 0) {
      window.localStorage.removeItem(DISMISSED_FAMILY_SUGGESTIONS_STORAGE_KEY);
    } else {
      window.localStorage.setItem(
        DISMISSED_FAMILY_SUGGESTIONS_STORAGE_KEY,
        JSON.stringify(trimmed),
      );
    }
  } catch {
    // Ignore storage write errors in restricted browsing modes.
  }
}
