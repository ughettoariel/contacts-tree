import { describe, expect, it } from 'vitest';
import {
  areInverseRelationsCompatible,
  buildHomonymLabelsById,
  formatContactDisplayName,
  getAmbiguousCandidateDetails,
  hasHomonymContacts,
  inferEdgesFromRelations,
  inferEdgesFromRelationsWithAmbiguities,
  type Contact,
} from './index';

function makeContact(overrides: Partial<Contact> & { id: string }): Contact {
  return {
    containerName: 'Apple vCard',
    givenName: '',
    familyName: '',
    nickname: '',
    organizationName: '',
    jobTitle: '',
    birthday: '',
    phones: [],
    emails: [],
    relations: [],
    photoUrl: null,
    photoBase64: null,
    photoRemoved: false,
    notes: '',
    ...overrides,
  };
}

describe('areInverseRelationsCompatible', () => {
  it('accepts compatible family, partner, work, social, and custom inverse pairs', () => {
    expect(areInverseRelationsCompatible('spouse', 'spouse')).toBe(true);
    expect(areInverseRelationsCompatible('spouse', 'Pareja')).toBe(true);
    expect(areInverseRelationsCompatible('father', 'Hijo')).toBe(true);
    expect(areInverseRelationsCompatible('mother', 'child')).toBe(true);
    expect(areInverseRelationsCompatible('Hija', 'Madre')).toBe(true);
    expect(areInverseRelationsCompatible('brother', 'sister')).toBe(true);
    expect(areInverseRelationsCompatible('brotherInLaw', 'sisterInLaw')).toBe(true);
    expect(areInverseRelationsCompatible('manager', 'assistant')).toBe(true);
    expect(areInverseRelationsCompatible('referredBy', 'Presentó a')).toBe(true);
    expect(areInverseRelationsCompatible('friend', 'Amigo/a')).toBe(true);
    expect(areInverseRelationsCompatible('Vecino', 'Vecino')).toBe(true);
  });

  it('rejects contradictory or mismatched inverse pairs', () => {
    expect(areInverseRelationsCompatible('spouse', 'mother')).toBe(false);
    expect(areInverseRelationsCompatible('father', 'father')).toBe(false);
    expect(areInverseRelationsCompatible('child', 'Hijo')).toBe(false);
    expect(areInverseRelationsCompatible('brother', 'father')).toBe(false);
    expect(areInverseRelationsCompatible('friend', 'father')).toBe(false);
    expect(areInverseRelationsCompatible('manager', 'manager')).toBe(false);
    expect(areInverseRelationsCompatible('spouse', 'friend')).toBe(false);
  });
});

describe('homonym disambiguation on relation inference', () => {
  it('auto-links only when exactly one homonym candidate has a compatible inverse relation', () => {
    const ana = makeContact({
      id: 'ana',
      givenName: 'Ana',
      familyName: 'Gómez',
      relations: [{ label: 'spouse', value: 'Miguel Giménez' }],
    });
    const miguelPadre = makeContact({
      id: 'miguel-sr',
      givenName: 'Miguel',
      familyName: 'Giménez',
      nickname: 'Migue padre',
      relations: [{ label: 'spouse', value: 'Ana Gómez' }],
    });
    const miguelHijo = makeContact({
      id: 'miguel-jr',
      givenName: 'Miguel',
      familyName: 'Giménez',
      nickname: 'Migue hijo',
      relations: [{ label: 'mother', value: 'Ana Gómez' }],
    });

    // Test both contact array orders to guarantee deterministic disambiguation
    for (const order of [
      [ana, miguelPadre, miguelHijo],
      [miguelHijo, miguelPadre, ana],
    ]) {
      const result = inferEdgesFromRelationsWithAmbiguities(order);
      expect(result.ambiguousRelations).toEqual([]);
      expect(result.edges).toHaveLength(2);

      const spouseEdge = result.edges.find(
        (edge) =>
          (edge.fromId === 'ana' && edge.toId === 'miguel-sr') ||
          (edge.fromId === 'miguel-sr' && edge.toId === 'ana'),
      );
      expect(spouseEdge).toBeDefined();
      expect(spouseEdge?.fromLabel).toBe('spouse');
      expect(spouseEdge?.toLabel).toBe('spouse');

      const motherEdge = result.edges.find(
        (edge) =>
          (edge.fromId === 'miguel-jr' && edge.toId === 'ana') ||
          (edge.fromId === 'ana' && edge.toId === 'miguel-jr'),
      );
      expect(motherEdge).toBeDefined();
      // Must never fuse Ana's spouse label onto the son's mother edge
      expect([motherEdge?.fromLabel, motherEdge?.toLabel]).not.toContain('spouse');
    }
  });

  it('creates zero guessed edges and emits an ambiguous item when no candidate has a compatible inverse', () => {
    const ana = makeContact({
      id: 'ana',
      givenName: 'Ana',
      familyName: 'Gómez',
      relations: [{ label: 'spouse', value: 'Miguel Giménez' }],
    });
    const miguelPadre = makeContact({
      id: 'miguel-sr',
      givenName: 'Miguel',
      familyName: 'Giménez',
      organizationName: 'Estudio Sur',
    });
    const miguelHijo = makeContact({
      id: 'miguel-jr',
      givenName: 'Miguel',
      familyName: 'Giménez',
      phones: [{ label: 'Móvil', value: '+54 11 5555-2222' }],
    });

    const result = inferEdgesFromRelationsWithAmbiguities([ana, miguelPadre, miguelHijo]);

    expect(result.edges).toEqual([]);
    expect(result.ambiguousRelations).toEqual([
      {
        id: 'ana::spouse::miguel giménez',
        sourceContactId: 'ana',
        relationLabel: 'spouse',
        targetName: 'Miguel Giménez',
        candidateContactIds: ['miguel-sr', 'miguel-jr'],
      },
    ]);

    // Backward-compatible wrapper also returns zero guessed edges
    expect(inferEdgesFromRelations([ana, miguelPadre, miguelHijo])).toEqual([]);
  });

  it('emits an ambiguous item when two candidates both point back with a compatible inverse', () => {
    const ana = makeContact({
      id: 'ana',
      givenName: 'Ana',
      familyName: 'Gómez',
      relations: [{ label: 'spouse', value: 'Miguel Giménez' }],
    });
    const miguelA = makeContact({
      id: 'miguel-a',
      givenName: 'Miguel',
      familyName: 'Giménez',
      relations: [{ label: 'spouse', value: 'Ana Gómez' }],
    });
    const miguelB = makeContact({
      id: 'miguel-b',
      givenName: 'Miguel',
      familyName: 'Giménez',
      relations: [{ label: 'partner', value: 'Ana Gómez' }],
    });

    const result = inferEdgesFromRelationsWithAmbiguities([ana, miguelA, miguelB]);
    expect(result.ambiguousRelations).toHaveLength(1);
    expect(result.ambiguousRelations[0]).toMatchObject({
      sourceContactId: 'ana',
      relationLabel: 'spouse',
      targetName: 'Miguel Giménez',
      candidateContactIds: ['miguel-a', 'miguel-b'],
    });
  });
});

describe('homonym label helpers', () => {
  it('builds differentiating labels only for contacts sharing a normalized full name', () => {
    const uniqueContact = makeContact({
      id: 'ana',
      givenName: 'Ana',
      familyName: 'Gómez',
      nickname: 'Ani',
    });
    const miguelPadre = makeContact({
      id: 'miguel-sr',
      givenName: 'Miguel',
      familyName: 'Giménez',
      nickname: 'Migue padre',
      organizationName: 'Giménez SRL',
      phones: [{ label: 'Móvil', value: '+54 11 1111-1111' }],
    });
    const miguelHijo = makeContact({
      id: 'miguel-jr',
      givenName: 'Miguel',
      familyName: 'Giménez',
      organizationName: 'Giménez SRL',
      phones: [{ label: 'Móvil', value: '+54 11 2222-2222' }],
    });

    expect(hasHomonymContacts([uniqueContact])).toBe(false);
    expect(hasHomonymContacts([uniqueContact, miguelPadre, miguelHijo])).toBe(true);

    const labelsById = buildHomonymLabelsById([uniqueContact, miguelPadre, miguelHijo]);
    expect(labelsById.has('ana')).toBe(false);
    expect(labelsById.get('miguel-sr')).toBe('Migue padre');
    // Prefers unique phone over shared company name "Giménez SRL"
    expect(labelsById.get('miguel-jr')).toBe('+54 11 2222-2222');

    expect(formatContactDisplayName(uniqueContact, labelsById)).toBe('Ana Gómez');
    expect(formatContactDisplayName(miguelPadre, labelsById)).toBe('Miguel Giménez (Migue padre)');
    expect(getAmbiguousCandidateDetails(miguelPadre)).toEqual([
      'Apodo: Migue padre',
      'Giménez SRL',
      '+54 11 1111-1111',
    ]);
  });
});
