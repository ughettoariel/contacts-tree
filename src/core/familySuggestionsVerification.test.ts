import { beforeEach, describe, expect, it } from 'vitest';
import {
  DISMISSED_FAMILY_SUGGESTIONS_STORAGE_KEY,
  loadDismissedFamilySuggestions,
  saveDismissedFamilySuggestions,
} from '../adapters';
import { reconcileInferredFamilyEdges } from './familyInference';
import {
  computeFamilyLinkSuggestions,
  makeFamilySuggestionPairKey,
} from './familySuggestions';
import type { Contact, ContactGender, RelationshipEdge } from './types';

function makeContact(
  id: string,
  givenName: string,
  familyName: string,
  gender?: ContactGender,
): Contact {
  return {
    id,
    containerName: 'Test',
    givenName,
    familyName,
    nickname: '',
    organizationName: '',
    jobTitle: '',
    birthday: '',
    gender,
    phones: [],
    emails: [],
    relations: [],
    photoUrl: null,
    photoBase64: null,
    photoRemoved: false,
    notes: '',
  };
}

describe('Zero-context verification: family link suggestions core edge cases', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('handles reversed child-to-parent edge orientation across all three suggestion rules', () => {
    const carlos = makeContact('c-carlos', 'Carlos', 'Ríos', 'male');
    const elena = makeContact('c-elena', 'Elena', 'Gómez', 'female');
    const martin = makeContact('c-martin', 'Martín', 'Ríos', 'male');
    const clara = makeContact('c-clara', 'Clara', 'Ríos', 'female');

    // Reversed orientation: child -> parent edges and child -> sibling edge
    const reversedEdges: RelationshipEdge[] = [
      { id: 'e1', fromId: 'c-martin', toId: 'c-carlos', fromLabel: 'father', toLabel: 'Hijo' },
      { id: 'e2', fromId: 'c-martin', toId: 'c-elena', fromLabel: 'mother', toLabel: 'Hijo' },
      { id: 'e3', fromId: 'c-clara', toId: 'c-martin', fromLabel: 'brother', toLabel: 'sister' },
    ];

    const suggestions = computeFamilyLinkSuggestions(
      [carlos, elena, martin, clara],
      reversedEdges,
    );

    expect(suggestions).toHaveLength(3);
    expect(suggestions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          rule: 'shared-parent-from-sibling',
          fromId: 'c-carlos',
          toId: 'c-clara',
          fromLabel: 'Hija',
          toLabel: 'father',
        }),
        expect.objectContaining({
          rule: 'shared-parent-from-sibling',
          fromId: 'c-elena',
          toId: 'c-clara',
          fromLabel: 'Hija',
          toLabel: 'mother',
        }),
        expect.objectContaining({
          rule: 'partner-from-shared-child',
          fromId: 'c-carlos',
          toId: 'c-elena',
          fromLabel: 'spouse',
          toLabel: 'spouse',
        }),
      ]),
    );
  });

  it('triggers shared-parent suggestions from inferred sibling edges', () => {
    const carlos = makeContact('c-carlos', 'Carlos', 'Ríos', 'male');
    const elena = makeContact('c-elena', 'Elena', 'Gómez', 'female');
    const martin = makeContact('c-martin', 'Martín', 'Ríos', 'male');
    const clara = makeContact('c-clara', 'Clara', 'Ríos', 'female');

    // Carlos is manual parent of Martín and Clara -> reconcileInferredFamilyEdges infers Martín <-> Clara.
    // Elena is manual parent only of Martín (and not linked to Carlos).
    const baseEdges: RelationshipEdge[] = [
      { id: 'e1', fromId: 'c-carlos', toId: 'c-martin', fromLabel: 'Hijo', toLabel: 'father' },
      { id: 'e2', fromId: 'c-carlos', toId: 'c-clara', fromLabel: 'Hija', toLabel: 'father' },
      { id: 'e3', fromId: 'c-elena', toId: 'c-martin', fromLabel: 'Hijo', toLabel: 'mother' },
    ];
    const reconciled = reconcileInferredFamilyEdges([carlos, elena, martin, clara], baseEdges);
    expect(reconciled.some((edge) => edge.origin === 'inferred')).toBe(true);

    const suggestions = computeFamilyLinkSuggestions(
      [carlos, elena, martin, clara],
      reconciled,
    );
    expect(suggestions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          rule: 'shared-parent-from-sibling',
          fromId: 'c-elena',
          toId: 'c-clara',
          fromLabel: 'Hija',
          toLabel: 'mother',
        }),
        expect.objectContaining({
          rule: 'partner-from-shared-child',
          fromId: 'c-carlos',
          toId: 'c-elena',
        }),
      ]),
    );
  });

  it('ignores self-loops and dangling edges while enforcing dismissed pairKey symmetry', () => {
    const ana = makeContact('c-ana', 'Ana', 'Paz', 'female');
    const bruno = makeContact('c-bruno', 'Bruno', 'Paz', 'male');
    const leo = makeContact('c-leo', 'Leo', 'Paz', 'male');

    const edgesWithNoise: RelationshipEdge[] = [
      { id: 'self', fromId: 'c-ana', toId: 'c-ana', fromLabel: 'spouse', toLabel: 'spouse' },
      { id: 'dangling', fromId: 'c-ana', toId: 'c-ghost', fromLabel: 'Hijo', toLabel: 'mother' },
      { id: 'e1', fromId: 'c-ana', toId: 'c-leo', fromLabel: 'Hijo', toLabel: 'mother' },
      { id: 'e2', fromId: 'c-bruno', toId: 'c-leo', fromLabel: 'Hijo', toLabel: 'father' },
    ];

    // Pair key is order-independent
    expect(makeFamilySuggestionPairKey('c-bruno', 'c-ana')).toBe('c-ana::c-bruno');

    const active = computeFamilyLinkSuggestions([ana, bruno, leo], edgesWithNoise);
    expect(active).toHaveLength(1);
    expect(active[0].pairKey).toBe('c-ana::c-bruno');

    const suppressed = computeFamilyLinkSuggestions(
      [ana, bruno, leo],
      edgesWithNoise,
      new Set(['c-ana::c-bruno']),
    );
    expect(suppressed).toHaveLength(0);
  });

  it('handles non-array localStorage values and caps dismissed suggestions at 5000 entries', () => {
    window.localStorage.setItem(
      DISMISSED_FAMILY_SUGGESTIONS_STORAGE_KEY,
      JSON.stringify({ invalid: true }),
    );
    expect(loadDismissedFamilySuggestions().size).toBe(0);

    const oversized = new Set<string>();
    for (let index = 0; index < 5100; index += 1) {
      oversized.add(`a${index}::b${index}`);
    }
    saveDismissedFamilySuggestions(oversized);
    const reloaded = loadDismissedFamilySuggestions();
    expect(reloaded.size).toBe(5000);
    expect(reloaded.has('a0::b0')).toBe(false);
    expect(reloaded.has('a5099::b5099')).toBe(true);
  });
});
