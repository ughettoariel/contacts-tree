import { beforeEach, describe, expect, it } from 'vitest';
import {
  DISMISSED_FAMILY_SUGGESTIONS_STORAGE_KEY,
  loadDismissedFamilySuggestions,
  saveDismissedFamilySuggestions,
} from './dismissedSuggestionsStorage';

describe('dismissedSuggestionsStorage', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('persists and reloads valid pair keys while filtering invalid entries', () => {
    saveDismissedFamilySuggestions(new Set(['a::b', 'c::d']));
    expect(Array.from(loadDismissedFamilySuggestions())).toEqual(['a::b', 'c::d']);

    window.localStorage.setItem(
      DISMISSED_FAMILY_SUGGESTIONS_STORAGE_KEY,
      JSON.stringify(['x::y', 42, 'invalid-key', null]),
    );
    expect(Array.from(loadDismissedFamilySuggestions())).toEqual(['x::y']);

    saveDismissedFamilySuggestions(new Set());
    expect(window.localStorage.getItem(DISMISSED_FAMILY_SUGGESTIONS_STORAGE_KEY)).toBeNull();
  });

  it('returns an empty set when localStorage contains malformed JSON', () => {
    window.localStorage.setItem(DISMISSED_FAMILY_SUGGESTIONS_STORAGE_KEY, '{not-json');
    expect(loadDismissedFamilySuggestions().size).toBe(0);
  });
});
