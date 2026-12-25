import { describe, expect, it } from 'vitest';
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

describe('computeFamilyLinkSuggestions', () => {
  it('suggests co-parent from spouse or partner with gender-aware labels and reason', () => {
    const maria = makeContact('c-maria', 'María', 'López', 'female');
    const sergio = makeContact('c-sergio', 'Sergio', 'Ruiz', 'male');
    const ariel = makeContact('c-ariel', 'Ariel', 'Ughetto', 'male');

    const edges: RelationshipEdge[] = [
      { id: 'e1', fromId: 'c-maria', toId: 'c-sergio', fromLabel: 'spouse', toLabel: 'spouse' },
      { id: 'e2', fromId: 'c-maria', toId: 'c-ariel', fromLabel: 'Hijo', toLabel: 'mother' },
    ];

    const suggestions = computeFamilyLinkSuggestions([maria, sergio, ariel], edges);
    expect(suggestions).toHaveLength(1);
    expect(suggestions[0]).toMatchObject({
      rule: 'co-parent-from-partner',
      fromId: 'c-sergio',
      toId: 'c-ariel',
      fromLabel: 'Hijo',
      toLabel: 'father',
      description: 'Sergio Ruiz como Padre de Ariel Ughetto',
      reason: 'Cónyuge de María López',
    });

    // Informal partner uses "Pareja de ..." and respects female / neutral parent gender
    const laura = makeContact('c-laura', 'Laura', 'Paz', 'female');
    const alex = makeContact('c-alex', 'Alex', 'Vega');
    const sofia = makeContact('c-sofia', 'Sofía', 'Paz', 'female');
    const partnerEdges: RelationshipEdge[] = [
      { id: 'e3', fromId: 'c-laura', toId: 'c-alex', fromLabel: 'partner', toLabel: 'partner' },
      { id: 'e4', fromId: 'c-laura', toId: 'c-sofia', fromLabel: 'Hija', toLabel: 'mother' },
    ];
    const partnerSuggestions = computeFamilyLinkSuggestions([laura, alex, sofia], partnerEdges);
    expect(partnerSuggestions).toHaveLength(1);
    expect(partnerSuggestions[0]).toMatchObject({
      fromId: 'c-alex',
      toId: 'c-sofia',
      fromLabel: 'Hija',
      toLabel: 'parent',
      description: 'Alex Vega como Progenitor de Sofía Paz',
      reason: 'Pareja de Laura Paz',
    });
  });

  it('suggests shared parent from sibling with female/male/neutral parent labels', () => {
    const elena = makeContact('c-elena', 'Elena', 'Ríos', 'female');
    const martin = makeContact('c-martin', 'Martín', 'Ríos', 'male');
    const clara = makeContact('c-clara', 'Clara', 'Ríos', 'female');

    const edges: RelationshipEdge[] = [
      { id: 'e1', fromId: 'c-martin', toId: 'c-clara', fromLabel: 'sister', toLabel: 'brother' },
      { id: 'e2', fromId: 'c-elena', toId: 'c-martin', fromLabel: 'Hijo', toLabel: 'mother' },
    ];

    const suggestions = computeFamilyLinkSuggestions([elena, martin, clara], edges);
    expect(suggestions).toHaveLength(1);
    expect(suggestions[0]).toMatchObject({
      rule: 'shared-parent-from-sibling',
      fromId: 'c-elena',
      toId: 'c-clara',
      fromLabel: 'Hija',
      toLabel: 'mother',
      description: 'Elena Ríos como Madre de Clara Ríos',
      reason: 'Progenitor de Martín Ríos',
    });
  });

  it('suggests spouse from shared child when two parents have no edge between them', () => {
    const carlos = makeContact('c-carlos', 'Carlos', 'Ríos', 'male');
    const elena = makeContact('c-elena', 'Elena', 'Gómez', 'female');
    const martin = makeContact('c-martin', 'Martín', 'Ríos', 'male');

    const edges: RelationshipEdge[] = [
      { id: 'e1', fromId: 'c-carlos', toId: 'c-martin', fromLabel: 'Hijo', toLabel: 'father' },
      { id: 'e2', fromId: 'c-elena', toId: 'c-martin', fromLabel: 'Hijo', toLabel: 'mother' },
    ];

    const suggestions = computeFamilyLinkSuggestions([carlos, elena, martin], edges);
    expect(suggestions).toHaveLength(1);
    expect(suggestions[0]).toMatchObject({
      rule: 'partner-from-shared-child',
      fromId: 'c-carlos',
      toId: 'c-elena',
      fromLabel: 'spouse',
      toLabel: 'spouse',
      description: 'Carlos Ríos como Cónyuge de Elena Gómez',
      reason: 'Padres de Martín Ríos',
    });
  });

  it('deduplicates pairs suggested by multiple rules or multiple shared children', () => {
    const carlos = makeContact('c-carlos', 'Carlos', 'Ríos', 'male');
    const elena = makeContact('c-elena', 'Elena', 'Gómez', 'female');
    const martin = makeContact('c-martin', 'Martín', 'Ríos', 'male');
    const clara = makeContact('c-clara', 'Clara', 'Ríos', 'female');

    // Carlos <-> Elena are spouses, Carlos is parent of Martín & Clara, Elena is parent of Martín, Martín <-> Clara are siblings.
    // Both Rule 1 (co-parent from partner) and Rule 2 (shared parent from sibling) imply Elena -> Clara.
    const edges: RelationshipEdge[] = [
      { id: 'e1', fromId: 'c-carlos', toId: 'c-elena', fromLabel: 'spouse', toLabel: 'spouse' },
      { id: 'e2', fromId: 'c-carlos', toId: 'c-martin', fromLabel: 'Hijo', toLabel: 'father' },
      { id: 'e3', fromId: 'c-carlos', toId: 'c-clara', fromLabel: 'Hija', toLabel: 'father' },
      { id: 'e4', fromId: 'c-elena', toId: 'c-martin', fromLabel: 'Hijo', toLabel: 'mother' },
      { id: 'e5', fromId: 'c-martin', toId: 'c-clara', fromLabel: 'sister', toLabel: 'brother' },
    ];

    const suggestions = computeFamilyLinkSuggestions([carlos, elena, martin, clara], edges);
    expect(suggestions).toHaveLength(1);
    expect(suggestions[0].rule).toBe('co-parent-from-partner');
    expect(suggestions[0].pairKey).toBe(makeFamilySuggestionPairKey('c-elena', 'c-clara'));

    // Two parents sharing two children produce only one partner suggestion
    const unlinkedParentsEdges: RelationshipEdge[] = [
      { id: 'e2', fromId: 'c-carlos', toId: 'c-martin', fromLabel: 'Hijo', toLabel: 'father' },
      { id: 'e3', fromId: 'c-carlos', toId: 'c-clara', fromLabel: 'Hija', toLabel: 'father' },
      { id: 'e4', fromId: 'c-elena', toId: 'c-martin', fromLabel: 'Hijo', toLabel: 'mother' },
      { id: 'e5', fromId: 'c-elena', toId: 'c-clara', fromLabel: 'Hija', toLabel: 'mother' },
    ];
    const partnerSuggestions = computeFamilyLinkSuggestions(
      [carlos, elena, martin, clara],
      unlinkedParentsEdges,
    );
    expect(partnerSuggestions).toHaveLength(1);
    expect(partnerSuggestions[0].rule).toBe('partner-from-shared-child');
  });

  it('excludes pairs that already have any edge or were dismissed', () => {
    const carlos = makeContact('c-carlos', 'Carlos', 'Ríos', 'male');
    const elena = makeContact('c-elena', 'Elena', 'Gómez', 'female');
    const martin = makeContact('c-martin', 'Martín', 'Ríos', 'male');

    // Existing non-family edge between Carlos and Elena prevents partner suggestion
    const edgesWithFriend: RelationshipEdge[] = [
      { id: 'e1', fromId: 'c-carlos', toId: 'c-martin', fromLabel: 'Hijo', toLabel: 'father' },
      { id: 'e2', fromId: 'c-elena', toId: 'c-martin', fromLabel: 'Hijo', toLabel: 'mother' },
      { id: 'e3', fromId: 'c-carlos', toId: 'c-elena', fromLabel: 'friend', toLabel: 'friend' },
    ];
    expect(computeFamilyLinkSuggestions([carlos, elena, martin], edgesWithFriend)).toHaveLength(0);

    // Dismissed pairKey suppresses the suggestion
    const edgesWithoutFriend: RelationshipEdge[] = [
      { id: 'e1', fromId: 'c-carlos', toId: 'c-martin', fromLabel: 'Hijo', toLabel: 'father' },
      { id: 'e2', fromId: 'c-elena', toId: 'c-martin', fromLabel: 'Hijo', toLabel: 'mother' },
    ];
    const dismissed = new Set([makeFamilySuggestionPairKey('c-carlos', 'c-elena')]);
    expect(
      computeFamilyLinkSuggestions([carlos, elena, martin], edgesWithoutFriend, dismissed),
    ).toHaveLength(0);
  });

  it('excludes contradictory family edges from generating implied family suggestions', () => {
    const carlos = makeContact('c-carlos', 'Carlos', 'Ríos', 'male');
    const elena = makeContact('c-elena', 'Elena', 'Gómez', 'female');
    const martin = makeContact('c-martin', 'Martín', 'Ríos', 'male');
    const clara = makeContact('c-clara', 'Clara', 'Ríos', 'female');

    const edges: RelationshipEdge[] = [
      // Contradictory partner + parent edge between Carlos and Elena must not trigger co-parent suggestions
      { id: 'e-conflict-1', fromId: 'c-carlos', toId: 'c-elena', fromLabel: 'Madre', toLabel: 'Cónyuge' },
      // Valid parent -> child
      { id: 'e-valid-child', fromId: 'c-carlos', toId: 'c-martin', fromLabel: 'Hijo', toLabel: 'father' },
      // Contradictory sibling + parent edge between Martín and Clara must not trigger shared-parent suggestions
      { id: 'e-conflict-2', fromId: 'c-martin', toId: 'c-clara', fromLabel: 'brother', toLabel: 'mother' },
    ];

    const suggestions = computeFamilyLinkSuggestions([carlos, elena, martin, clara], edges);
    expect(suggestions).toHaveLength(0);
  });
});
