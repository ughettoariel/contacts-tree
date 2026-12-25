import { describe, expect, it } from 'vitest';
import {
  createBidirectionalEdge,
  fromGoogleRelationType,
  getContradictoryEdgeConflict,
  getInverseRelationKey,
  getRelationInfo,
  isChildFromParentLabel,
  isContradictoryFamilyEdge,
  isInLawLabel,
  isParentFromChildLabel,
  isPartnerLabel,
  isSiblingLabel,
  RELATION_CATALOG,
  resolveGenderedEdgeLabels,
  resolveGenderedFamilyLabel,
  toGoogleRelationType,
} from './relations';

describe('relations catalog and symmetry', () => {
  it('resolves catalog entries case-insensitively and falls back for custom labels', () => {
    expect(getRelationInfo('SPOUSE')).toMatchObject({
      key: 'spouse',
      label: 'Cónyuge',
      defaultInverse: 'spouse',
      category: 'partner',
    });
    expect(getRelationInfo('referredby')).toMatchObject({
      key: 'referredBy',
      label: 'Referido por',
      defaultInverse: 'Presentó a',
      category: 'social',
    });
    expect(getRelationInfo('Padrino')).toEqual({
      key: 'Padrino',
      label: 'Padrino',
      defaultInverse: 'Padrino',
      category: 'custom',
    });
    expect(getRelationInfo('')).toEqual({
      key: 'Relación',
      label: 'Relación',
      defaultInverse: 'Relación',
      category: 'custom',
    });
  });

  it('maintains valid inverse targets across the entire relation catalog', () => {
    for (const entry of RELATION_CATALOG) {
      const inverseInfo = getRelationInfo(entry.defaultInverse);
      expect(inverseInfo.key.toLowerCase()).toBe(entry.defaultInverse.toLowerCase());
      expect(inverseInfo.category).toBe(entry.category);
    }

    expect(getInverseRelationKey('manager')).toBe('assistant');
    expect(getInverseRelationKey('assistant')).toBe('manager');
    expect(getInverseRelationKey('Presentó a')).toBe('referredBy');
    expect(getInverseRelationKey('referredBy')).toBe('Presentó a');
    expect(getInverseRelationKey('Hijo')).toBe('father');
    expect(getInverseRelationKey('Hija')).toBe('mother');
  });

  it('classifies partner, parent, and child labels in English and Spanish', () => {
    expect(isPartnerLabel('spouse')).toBe(true);
    expect(isPartnerLabel('Cónyuge')).toBe(true);
    expect(isPartnerLabel('pareja')).toBe(true);
    expect(isPartnerLabel('friend')).toBe(false);

    expect(isChildFromParentLabel('child')).toBe(true);
    expect(isChildFromParentLabel('Hijo')).toBe(true);
    expect(isChildFromParentLabel('Hija')).toBe(true);
    expect(isChildFromParentLabel('daughter')).toBe(true);
    expect(isChildFromParentLabel('father')).toBe(false);

    expect(isParentFromChildLabel('father')).toBe(true);
    expect(isParentFromChildLabel('Madre')).toBe(true);
    expect(isParentFromChildLabel('progenitor')).toBe(true);
    expect(isParentFromChildLabel('child')).toBe(false);
  });

  it('creates bidirectional edges with automatic reciprocal inverse labels', () => {
    const autoInverse = createBidirectionalEdge('a', 'b', 'manager', undefined, 'edge-mgr');
    expect(autoInverse).toEqual({
      id: 'edge-mgr',
      fromId: 'a',
      toId: 'b',
      fromLabel: 'manager',
      toLabel: 'assistant',
    });

    const explicitInverse = createBidirectionalEdge('a', 'b', 'Hijo', 'mother', 'edge-son');
    expect(explicitInverse).toEqual({
      id: 'edge-son',
      fromId: 'a',
      toId: 'b',
      fromLabel: 'Hijo',
      toLabel: 'mother',
    });

    const blankLabel = createBidirectionalEdge('a', 'b', '   ', '   ', 'edge-blank');
    expect(blankLabel).toEqual({
      id: 'edge-blank',
      fromId: 'a',
      toId: 'b',
      fromLabel: 'Relación',
      toLabel: 'Relación',
    });
  });

  it('includes sibling and in-law entries, resolves gendered family labels, and maps Google relation types', () => {
    expect(getRelationInfo('sibling')).toMatchObject({
      key: 'sibling',
      label: 'Hermano/a',
      defaultInverse: 'sibling',
      category: 'family',
    });
    expect(getRelationInfo('brotherInLaw')).toMatchObject({
      key: 'brotherInLaw',
      label: 'Cuñado',
      defaultInverse: 'inLaw',
      category: 'family',
    });
    expect(getRelationInfo('sisterInLaw')).toMatchObject({
      key: 'sisterInLaw',
      label: 'Cuñada',
      defaultInverse: 'inLaw',
      category: 'family',
    });
    expect(getRelationInfo('inLaw')).toMatchObject({
      key: 'inLaw',
      label: 'Cuñado/a',
      defaultInverse: 'inLaw',
      category: 'family',
    });

    expect(isSiblingLabel('sibling')).toBe(true);
    expect(isSiblingLabel('Hermana')).toBe(true);
    expect(isInLawLabel('brotherInLaw')).toBe(true);
    expect(isInLawLabel('Cuñada')).toBe(true);

    expect(resolveGenderedFamilyLabel('parent', 'male')).toBe('father');
    expect(resolveGenderedFamilyLabel('parent', 'female')).toBe('mother');
    expect(resolveGenderedFamilyLabel('parent', 'neutral')).toBe('parent');
    expect(resolveGenderedFamilyLabel('child', 'male')).toBe('Hijo');
    expect(resolveGenderedFamilyLabel('child', 'female')).toBe('Hija');
    expect(resolveGenderedFamilyLabel('child', undefined)).toBe('child');
    expect(resolveGenderedFamilyLabel('sibling', 'male')).toBe('brother');
    expect(resolveGenderedFamilyLabel('sibling', 'female')).toBe('sister');
    expect(resolveGenderedFamilyLabel('sibling', 'neutral')).toBe('sibling');
    expect(resolveGenderedFamilyLabel('inLaw', 'male')).toBe('brotherInLaw');
    expect(resolveGenderedFamilyLabel('inLaw', 'female')).toBe('sisterInLaw');
    expect(resolveGenderedFamilyLabel('inLaw', 'neutral')).toBe('inLaw');

    expect(resolveGenderedEdgeLabels('child', 'parent', 'female', 'male')).toEqual({
      fromLabel: 'Hijo',
      toLabel: 'mother',
    });
    expect(resolveGenderedEdgeLabels('mother', 'child', undefined, undefined)).toEqual({
      fromLabel: 'mother',
      toLabel: 'child',
    });

    expect(toGoogleRelationType('sibling')).toBe('Hermano/a');
    expect(toGoogleRelationType('brotherInLaw')).toBe('Cuñado');
    expect(toGoogleRelationType('sisterInLaw')).toBe('Cuñada');
    expect(toGoogleRelationType('inLaw')).toBe('Cuñado/a');
    expect(toGoogleRelationType('spouse')).toBe('spouse');

    expect(fromGoogleRelationType('Hermano/a')).toBe('sibling');
    expect(fromGoogleRelationType('Cuñado')).toBe('brotherInLaw');
    expect(fromGoogleRelationType('Cuñada')).toBe('sisterInLaw');
    expect(fromGoogleRelationType('Cuñado/a')).toBe('inLaw');
    expect(fromGoogleRelationType('spouse')).toBe('spouse');
  });

  it('localizes English Google Contacts relation labels to Spanish display labels case-insensitively', () => {
    const cases: Array<[string, string, string]> = [
      ['Son', 'Hijo', 'family'],
      ['son', 'Hijo', 'family'],
      ['Daughter', 'Hija', 'family'],
      ['DAUGHTER', 'Hija', 'family'],
      ['Father', 'Padre', 'family'],
      ['Mother', 'Madre', 'family'],
      ['Parent', 'Progenitor', 'family'],
      ['Spouse', 'Cónyuge', 'partner'],
      ['Partner', 'Pareja', 'partner'],
      ['Brother', 'Hermano', 'family'],
      ['Sister', 'Hermana', 'family'],
      ['Child', 'Hijo/a', 'family'],
      ['Friend', 'Amigo/a', 'social'],
      ['Manager', 'Jefe/a', 'work'],
      ['Assistant', 'Asistente', 'work'],
    ];

    for (const [input, expectedLabel, expectedCategory] of cases) {
      expect(getRelationInfo(input)).toMatchObject({
        label: expectedLabel,
        category: expectedCategory,
      });
    }

    expect(getInverseRelationKey('Son')).toBe('father');
    expect(getInverseRelationKey('Daughter')).toBe('mother');
  });

  it('detects all five incompatible family label combinations while allowing valid and custom pairs', () => {
    // 1. partner + parent/child
    expect(
      getContradictoryEdgeConflict({ fromLabel: 'Madre', toLabel: 'Cónyuge' }),
    ).toMatchObject({ kind: 'partner-parent-child' });
    expect(
      getContradictoryEdgeConflict({ fromLabel: 'spouse', toLabel: 'father' }),
    ).toMatchObject({ kind: 'partner-parent-child' });
    expect(
      getContradictoryEdgeConflict({ fromLabel: 'partner', toLabel: 'Hijo' }),
    ).toMatchObject({ kind: 'partner-parent-child' });
    expect(
      getContradictoryEdgeConflict({ fromLabel: 'daughter', toLabel: 'Pareja' }),
    ).toMatchObject({ kind: 'partner-parent-child' });

    // 2. partner + sibling
    expect(
      getContradictoryEdgeConflict({ fromLabel: 'spouse', toLabel: 'brother' }),
    ).toMatchObject({ kind: 'partner-sibling' });
    expect(
      getContradictoryEdgeConflict({ fromLabel: 'Hermana', toLabel: 'Pareja' }),
    ).toMatchObject({ kind: 'partner-sibling' });

    // 3. parent + parent
    expect(
      getContradictoryEdgeConflict({ fromLabel: 'mother', toLabel: 'father' }),
    ).toMatchObject({ kind: 'parent-parent' });
    expect(
      getContradictoryEdgeConflict({ fromLabel: 'Madre', toLabel: 'Progenitor' }),
    ).toMatchObject({ kind: 'parent-parent' });

    // 4. child + child
    expect(
      getContradictoryEdgeConflict({ fromLabel: 'Hijo', toLabel: 'Hija' }),
    ).toMatchObject({ kind: 'child-child' });
    expect(
      getContradictoryEdgeConflict({ fromLabel: 'child', toLabel: 'son' }),
    ).toMatchObject({ kind: 'child-child' });

    // 5. parent/child + sibling
    expect(
      getContradictoryEdgeConflict({ fromLabel: 'father', toLabel: 'brother' }),
    ).toMatchObject({ kind: 'parent-child-sibling' });
    expect(
      getContradictoryEdgeConflict({ fromLabel: 'Hermano', toLabel: 'Hija' }),
    ).toMatchObject({ kind: 'parent-child-sibling' });

    expect(isContradictoryFamilyEdge({ fromLabel: 'Madre', toLabel: 'Cónyuge' })).toBe(true);

    // Valid symmetric/inverse pairs
    const validPairs: Array<[string, string]> = [
      ['spouse', 'spouse'],
      ['partner', 'Cónyuge'],
      ['mother', 'Hijo'],
      ['Hija', 'father'],
      ['parent', 'child'],
      ['brother', 'sister'],
      ['sibling', 'Hermana'],
      ['brotherInLaw', 'sisterInLaw'],
      ['friend', 'friend'],
      ['manager', 'assistant'],
      ['Padrino', 'Ahijado'],
      ['spouse', 'Padrino'],
      ['mother', 'Colega'],
    ];

    for (const [fromLabel, toLabel] of validPairs) {
      expect(getContradictoryEdgeConflict({ fromLabel, toLabel })).toBeNull();
      expect(isContradictoryFamilyEdge({ fromLabel, toLabel })).toBe(false);
    }
  });
});
