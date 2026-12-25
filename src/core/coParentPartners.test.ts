import { describe, expect, it } from 'vitest';
import { findEligibleCoParentPartners, type Contact, type RelationshipEdge } from './index';

function makeContact(
  id: string,
  givenName: string,
  familyName: string,
  gender?: Contact['gender'],
): Contact {
  return {
    id,
    containerName: 'Apple vCard',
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

describe('findEligibleCoParentPartners', () => {
  const ana = makeContact('ana', 'Ana', 'García', 'female');
  const carlos = makeContact('carlos', 'Carlos', 'García', 'male');
  const lucia = makeContact('lucia', 'Lucía', 'Pérez', 'female');
  const mateo = makeContact('mateo', 'Mateo', 'García', 'male');
  const sofia = makeContact('sofia', 'Sofía', 'García', 'female');
  const alex = makeContact('alex', 'Alex', 'García', 'neutral');
  const contacts = [ana, carlos, lucia, mateo, sofia, alex];
  const contactsById = new Map(contacts.map((contact) => [contact.id, contact]));

  it('finds eligible spouse/partner co-parent when adding a child from a parent', () => {
    const edges: RelationshipEdge[] = [
      { id: 'e-partner', fromId: 'ana', toId: 'carlos', fromLabel: 'spouse', toLabel: 'spouse' },
    ];

    const candidates = findEligibleCoParentPartners('ana', 'mateo', 'child', contactsById, edges);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      partnerId: 'carlos',
      parentId: 'ana',
      childId: 'mateo',
      fromId: 'carlos',
      toId: 'mateo',
      fromLabel: 'Hijo',
      toLabel: 'father',
    });
  });

  it('finds eligible partner co-parent in reverse direction when adding a parent from a child', () => {
    const edges: RelationshipEdge[] = [
      { id: 'e-partner', fromId: 'carlos', toId: 'ana', fromLabel: 'partner', toLabel: 'partner' },
    ];

    const candidates = findEligibleCoParentPartners('sofia', 'carlos', 'father', contacts, edges);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({
      partnerId: 'ana',
      parentId: 'carlos',
      childId: 'sofia',
      fromId: 'ana',
      toId: 'sofia',
      fromLabel: 'Hija',
      toLabel: 'mother',
    });
  });

  it('uses neutral gendered labels when child or partner gender is neutral or unset', () => {
    const noGenderPartner = makeContact('pat', 'Pat', 'García');
    const localContacts = [ana, noGenderPartner, alex];
    const edges: RelationshipEdge[] = [
      { id: 'e-partner', fromId: 'ana', toId: 'pat', fromLabel: 'spouse', toLabel: 'spouse' },
    ];

    const candidates = findEligibleCoParentPartners('ana', 'alex', 'child', localContacts, edges);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]?.fromLabel).toBe('child');
    expect(candidates[0]?.toLabel).toBe('parent');
  });

  it('returns empty for non-parent-child relations and self-links', () => {
    const edges: RelationshipEdge[] = [
      { id: 'e-partner', fromId: 'ana', toId: 'carlos', fromLabel: 'spouse', toLabel: 'spouse' },
    ];

    expect(findEligibleCoParentPartners('ana', 'mateo', 'friend', contactsById, edges)).toEqual([]);
    expect(findEligibleCoParentPartners('ana', 'mateo', 'spouse', contactsById, edges)).toEqual([]);
    expect(findEligibleCoParentPartners('ana', 'ana', 'child', contactsById, edges)).toEqual([]);
    // Partner is the child target itself -> excluded
    expect(findEligibleCoParentPartners('ana', 'carlos', 'child', contactsById, edges)).toEqual([]);
  });

  it('excludes partners who already have an edge with the child in either direction', () => {
    const edges: RelationshipEdge[] = [
      { id: 'e-partner', fromId: 'ana', toId: 'carlos', fromLabel: 'spouse', toLabel: 'spouse' },
      { id: 'e-existing', fromId: 'mateo', toId: 'carlos', fromLabel: 'father', toLabel: 'Hijo' },
    ];

    expect(findEligibleCoParentPartners('ana', 'mateo', 'child', contactsById, edges)).toEqual([]);
  });

  it('excludes contradictory partner edges', () => {
    const edges: RelationshipEdge[] = [
      {
        id: 'e-contradictory-1',
        fromId: 'ana',
        toId: 'carlos',
        fromLabel: 'spouse',
        toLabel: 'child',
      },
      {
        id: 'e-contradictory-2',
        fromId: 'ana',
        toId: 'lucia',
        fromLabel: 'partner',
        toLabel: 'sister',
      },
    ];

    expect(findEligibleCoParentPartners('ana', 'mateo', 'child', contactsById, edges)).toEqual([]);
  });

  it('returns all eligible partners when a parent has multiple non-contradictory partners', () => {
    const edges: RelationshipEdge[] = [
      { id: 'e-partner-1', fromId: 'ana', toId: 'carlos', fromLabel: 'spouse', toLabel: 'spouse' },
      { id: 'e-partner-2', fromId: 'ana', toId: 'lucia', fromLabel: 'partner', toLabel: 'partner' },
    ];

    const candidates = findEligibleCoParentPartners('ana', 'mateo', 'son', contactsById, edges);
    expect(candidates.map((candidate) => candidate.partnerId)).toEqual(['carlos', 'lucia']);
  });
});
