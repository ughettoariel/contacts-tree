import { describe, expect, it } from 'vitest';
import {
  createBidirectionalEdge,
  getInverseRelationKey,
  getRelationInfo,
  isChildFromParentLabel,
  isParentFromChildLabel,
  isPartnerLabel,
  RELATION_CATALOG,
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
});
