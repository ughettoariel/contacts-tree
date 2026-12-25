import { describe, expect, it } from 'vitest';
import { findContactsNeedingGenderPrompt, reconcileInferredFamilyEdges } from './familyInference';
import { removeBidirectionalEdge, upsertBidirectionalEdge } from './graph';
import type { Contact, RelationshipEdge } from './types';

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

describe('family relationship inference (siblings and in-laws)', () => {
  it('infers gendered sibling edges when two or more contacts share at least one parent', () => {
    const contacts: Contact[] = [
      makeContact({ id: 'parent-1', givenName: 'Carlos', familyName: 'Ríos', gender: 'male' }),
      makeContact({ id: 'child-1', givenName: 'Martín', familyName: 'Ríos', gender: 'male' }),
      makeContact({ id: 'child-2', givenName: 'Clara', familyName: 'Ríos', gender: 'female' }),
      makeContact({ id: 'child-3', givenName: 'Alex', familyName: 'Ríos', gender: 'neutral' }),
    ];

    const manualEdges: RelationshipEdge[] = [
      { id: 'e1', fromId: 'parent-1', toId: 'child-1', fromLabel: 'Hijo', toLabel: 'father' },
      { id: 'e2', fromId: 'child-2', toId: 'parent-1', fromLabel: 'padre', toLabel: 'Hija' },
      { id: 'e3', fromId: 'child-3', toId: 'parent-1', fromLabel: 'progenitor', toLabel: 'child' },
    ];

    const reconciled = reconcileInferredFamilyEdges(contacts, manualEdges);
    const inferred = reconciled.filter((edge) => edge.origin === 'inferred');
    expect(inferred).toHaveLength(3);

    const martinClara = inferred.find(
      (edge) =>
        (edge.fromId === 'child-1' && edge.toId === 'child-2') ||
        (edge.fromId === 'child-2' && edge.toId === 'child-1'),
    );
    expect(martinClara).toMatchObject({
      fromId: 'child-1',
      toId: 'child-2',
      fromLabel: 'sister',
      toLabel: 'brother',
      origin: 'inferred',
    });

    const martinAlex = inferred.find(
      (edge) => edge.fromId === 'child-1' && edge.toId === 'child-3',
    );
    expect(martinAlex).toMatchObject({
      fromLabel: 'sibling',
      toLabel: 'brother',
      origin: 'inferred',
    });

    const claraAlex = inferred.find(
      (edge) => edge.fromId === 'child-2' && edge.toId === 'child-3',
    );
    expect(claraAlex).toMatchObject({
      fromLabel: 'sibling',
      toLabel: 'sister',
      origin: 'inferred',
    });
  });

  it('infers gendered in-law edges between siblings and their siblings partners/spouses without inferring spouses-of-spouses', () => {
    const contacts: Contact[] = [
      makeContact({ id: 'parent', givenName: 'Carlos', familyName: 'Ríos', gender: 'male' }),
      makeContact({ id: 'martin', givenName: 'Martín', familyName: 'Ríos', gender: 'male' }),
      makeContact({ id: 'clara', givenName: 'Clara', familyName: 'Ríos', gender: 'female' }),
      makeContact({ id: 'sofia', givenName: 'Sofía', familyName: 'Méndez', gender: 'female' }),
      makeContact({ id: 'lucas', givenName: 'Lucas', familyName: 'Paz', gender: 'male' }),
    ];

    const manualEdges: RelationshipEdge[] = [
      { id: 'e-p1', fromId: 'parent', toId: 'martin', fromLabel: 'Hijo', toLabel: 'father' },
      { id: 'e-p2', fromId: 'parent', toId: 'clara', fromLabel: 'Hija', toLabel: 'father' },
      { id: 'e-sp1', fromId: 'martin', toId: 'sofia', fromLabel: 'spouse', toLabel: 'spouse' },
      { id: 'e-sp2', fromId: 'clara', toId: 'lucas', fromLabel: 'pareja', toLabel: 'pareja' },
    ];

    const reconciled = reconcileInferredFamilyEdges(contacts, manualEdges);
    const inferred = reconciled.filter((edge) => edge.origin === 'inferred');

    // Sibling (clara <-> martin) + in-laws (clara <-> sofia, lucas <-> martin). Not sofia <-> lucas!
    expect(inferred).toHaveLength(3);

    const claraSofia = inferred.find(
      (edge) => edge.fromId === 'clara' && edge.toId === 'sofia',
    );
    expect(claraSofia).toMatchObject({
      fromLabel: 'sisterInLaw',
      toLabel: 'sisterInLaw',
      origin: 'inferred',
    });

    const lucasMartin = inferred.find(
      (edge) => edge.fromId === 'lucas' && edge.toId === 'martin',
    );
    expect(lucasMartin).toMatchObject({
      fromLabel: 'brotherInLaw',
      toLabel: 'brotherInLaw',
      origin: 'inferred',
    });

    const sofiaLucas = inferred.find(
      (edge) =>
        (edge.fromId === 'sofia' && edge.toId === 'lucas') ||
        (edge.fromId === 'lucas' && edge.toId === 'sofia'),
    );
    expect(sofiaLucas).toBeUndefined();
  });

  it('infers in-laws from manual sibling edges even when no parent is present, and falls back to neutral labels when gender is unset', () => {
    const contacts: Contact[] = [
      makeContact({ id: 'a', givenName: 'Ana', familyName: 'Pérez', gender: 'female' }),
      makeContact({ id: 'b', givenName: 'Bruno', familyName: 'Pérez' }),
      makeContact({ id: 'c', givenName: 'Camila', familyName: 'Gómez' }),
    ];

    const manualEdges: RelationshipEdge[] = [
      { id: 'e-sib', fromId: 'a', toId: 'b', fromLabel: 'brother', toLabel: 'sister' },
      { id: 'e-partner', fromId: 'b', toId: 'c', fromLabel: 'partner', toLabel: 'partner' },
    ];

    const reconciled = reconcileInferredFamilyEdges(contacts, manualEdges);
    const inLawEdge = reconciled.find((edge) => edge.origin === 'inferred');
    expect(inLawEdge).toMatchObject({
      fromId: 'a',
      toId: 'c',
      fromLabel: 'inLaw',
      toLabel: 'sisterInLaw',
      origin: 'inferred',
    });
  });

  it('never overwrites or duplicates manual edges and preserves inferred edges promoted to manual when parent edge is deleted', () => {
    const contacts: Contact[] = [
      makeContact({ id: 'parent', givenName: 'Elena', familyName: 'Vega', gender: 'female' }),
      makeContact({ id: 'c1', givenName: 'Martín', familyName: 'Ríos', gender: 'male' }),
      makeContact({ id: 'c2', givenName: 'Clara', familyName: 'Ríos', gender: 'female' }),
      makeContact({ id: 'c3', givenName: 'Sofía', familyName: 'Méndez', gender: 'female' }),
    ];

    const step1 = upsertBidirectionalEdge(contacts, [], {
      fromId: 'parent',
      toId: 'c1',
      fromLabel: 'child',
      toLabel: 'parent',
    });
    expect(step1.edge).toMatchObject({ fromLabel: 'Hijo', toLabel: 'mother' });

    const step2 = upsertBidirectionalEdge(step1.contacts, step1.edges, {
      fromId: 'parent',
      toId: 'c2',
      fromLabel: 'child',
      toLabel: 'parent',
    });
    const inferredSibling = step2.edges.find((edge) => edge.origin === 'inferred');
    expect(inferredSibling).toMatchObject({
      fromId: 'c1',
      toId: 'c2',
      fromLabel: 'sister',
      toLabel: 'brother',
      origin: 'inferred',
    });

    // Add partner for c1 -> infers in-law edge c2 <-> c3
    const step3 = upsertBidirectionalEdge(step2.contacts, step2.edges, {
      fromId: 'c1',
      toId: 'c3',
      fromLabel: 'spouse',
      toLabel: 'spouse',
    });
    expect(step3.edges.filter((edge) => edge.origin === 'inferred')).toHaveLength(2);

    // Promote the inferred sibling edge to manual by editing its labels
    const promoted = upsertBidirectionalEdge(step3.contacts, step3.edges, {
      edgeId: inferredSibling!.id,
      fromId: 'c1',
      toId: 'c2',
      fromLabel: 'Hermana melliza',
      toLabel: 'Hermano mellizo',
    });
    const promotedEdge = promoted.edges.find((edge) => edge.id === inferredSibling!.id);
    expect(promotedEdge).toMatchObject({
      fromLabel: 'Hermana melliza',
      toLabel: 'Hermano mellizo',
      origin: 'manual',
    });

    // Deleting the parent-child edge keeps the promoted manual edge while pruning the in-law edge only if no sibling label remains
    const parentToC2 = promoted.edges.find((edge) => edge.fromId === 'parent' && edge.toId === 'c2')!;
    const afterDelete = removeBidirectionalEdge(promoted.contacts, promoted.edges, parentToC2.id);
    expect(afterDelete.edges.find((edge) => edge.id === inferredSibling!.id)).toMatchObject({
      fromLabel: 'Hermana melliza',
      toLabel: 'Hermano mellizo',
      origin: 'manual',
    });
    expect(
      afterDelete.edges.find(
        (edge) =>
          (edge.fromId === 'c2' && edge.toId === 'c3') ||
          (edge.fromId === 'c3' && edge.toId === 'c2'),
      ),
    ).toBeUndefined();
  });

  it('prunes inferred sibling and in-law edges only when structural support disappears completely', () => {
    const contacts: Contact[] = [
      makeContact({ id: 'p1', givenName: 'Carlos', familyName: 'Ríos', gender: 'male' }),
      makeContact({ id: 'p2', givenName: 'Elena', familyName: 'Vega', gender: 'female' }),
      makeContact({ id: 'c1', givenName: 'Mateo', familyName: 'Ríos', gender: 'male' }),
      makeContact({ id: 'c2', givenName: 'Camila', familyName: 'Ríos', gender: 'female' }),
      makeContact({ id: 's1', givenName: 'Lucía', familyName: 'Paz', gender: 'female' }),
    ];

    const baseEdges: RelationshipEdge[] = [
      { id: 'e-p1-c1', fromId: 'p1', toId: 'c1', fromLabel: 'Hijo', toLabel: 'father' },
      { id: 'e-p1-c2', fromId: 'p1', toId: 'c2', fromLabel: 'Hija', toLabel: 'father' },
      { id: 'e-p2-c1', fromId: 'p2', toId: 'c1', fromLabel: 'Hijo', toLabel: 'mother' },
      { id: 'e-p2-c2', fromId: 'p2', toId: 'c2', fromLabel: 'Hija', toLabel: 'mother' },
      { id: 'e-sp', fromId: 'c1', toId: 's1', fromLabel: 'spouse', toLabel: 'spouse' },
    ];

    const initialEdges = reconcileInferredFamilyEdges(contacts, baseEdges);
    expect(initialEdges.filter((edge) => edge.origin === 'inferred')).toHaveLength(2);

    // Delete only one shared parent link -> c1 and c2 still share p2, so inferred sibling + in-law remain.
    const afterFirstDelete = removeBidirectionalEdge(contacts, initialEdges, 'e-p1-c2');
    expect(afterFirstDelete.edges.filter((edge) => edge.origin === 'inferred')).toHaveLength(2);

    // Delete second shared parent link -> no shared parents left, both sibling and in-law are pruned.
    const afterSecondDelete = removeBidirectionalEdge(
      afterFirstDelete.contacts,
      afterFirstDelete.edges,
      'e-p2-c2',
    );
    expect(afterSecondDelete.edges.filter((edge) => edge.origin === 'inferred')).toHaveLength(0);

    // Deleting partner edge from initial state prunes only the in-law edge, keeping the sibling edge.
    const afterPartnerDelete = removeBidirectionalEdge(contacts, initialEdges, 'e-sp');
    const remainingInferred = afterPartnerDelete.edges.filter((edge) => edge.origin === 'inferred');
    expect(remainingInferred).toHaveLength(1);
    expect(remainingInferred[0]).toMatchObject({ fromId: 'c1', toId: 'c2', origin: 'inferred' });
  });

  it('finds unset-gender contacts needing the one-time prompt for family edges and newly inferred relatives only', () => {
    const contacts: Contact[] = [
      makeContact({ id: 'p', givenName: 'Carlos', familyName: 'Ríos', gender: 'male' }),
      makeContact({ id: 'c1', givenName: 'Martín', familyName: 'Ríos' }),
      makeContact({ id: 'c2', givenName: 'Clara', familyName: 'Ríos', gender: 'neutral' }),
      makeContact({ id: 's1', givenName: 'Sofía', familyName: 'Méndez' }),
    ];

    const nonFamilyEdge: RelationshipEdge = {
      id: 'e-friend',
      fromId: 'c1',
      toId: 's1',
      fromLabel: 'friend',
      toLabel: 'friend',
    };
    expect(findContactsNeedingGenderPrompt(contacts, [], [nonFamilyEdge], nonFamilyEdge)).toEqual([]);

    // Adding partner edge when c1 has sibling c2 infers in-law edge c2 <-> s1, prompting only s1 (c2 is already neutral).
    const beforeEdges: RelationshipEdge[] = [
      { id: 'e-p1', fromId: 'p', toId: 'c1', fromLabel: 'child', toLabel: 'father' },
      { id: 'e-p2', fromId: 'p', toId: 'c2', fromLabel: 'child', toLabel: 'father' },
      { id: 'inf-sib', fromId: 'c1', toId: 'c2', fromLabel: 'sibling', toLabel: 'sibling', origin: 'inferred' },
    ];
    const partnerEdge: RelationshipEdge = {
      id: 'e-sp',
      fromId: 'c1',
      toId: 's1',
      fromLabel: 'spouse',
      toLabel: 'spouse',
    };
    const nextEdges = reconcileInferredFamilyEdges(contacts, [...beforeEdges, partnerEdge]);
    const promptList = findContactsNeedingGenderPrompt(contacts, beforeEdges, nextEdges, partnerEdge);
    expect(promptList.map((contact) => contact.id)).toEqual(['s1']);
  });

  it('excludes contradictory family edges from sibling and in-law inference without mutating them', () => {
    const contacts: Contact[] = [
      makeContact({ id: 'p', givenName: 'Elena', familyName: 'Ríos', gender: 'female' }),
      makeContact({ id: 'c1', givenName: 'Martín', familyName: 'Ríos', gender: 'male' }),
      makeContact({ id: 'c2', givenName: 'Clara', familyName: 'Ríos', gender: 'female' }),
      makeContact({ id: 'x', givenName: 'Sofía', familyName: 'Méndez', gender: 'female' }),
    ];

    const edges: RelationshipEdge[] = [
      // Valid parent -> c1
      { id: 'e-valid', fromId: 'p', toId: 'c1', fromLabel: 'Hijo', toLabel: 'mother' },
      // Contradictory child + partner between p and c2 (must NOT derive sibling c1 <-> c2)
      { id: 'e-conflict-parent', fromId: 'p', toId: 'c2', fromLabel: 'Hijo', toLabel: 'Cónyuge' },
      // Contradictory partner + sibling between c1 and x (must NOT derive in-law)
      { id: 'e-conflict-partner', fromId: 'c1', toId: 'x', fromLabel: 'spouse', toLabel: 'sister' },
    ];

    const nextEdges = reconcileInferredFamilyEdges(contacts, edges);
    expect(nextEdges.filter((edge) => edge.origin === 'inferred')).toHaveLength(0);
    // Contradictory manual edges remain untouched (no automatic mutation or deletion).
    expect(nextEdges.find((edge) => edge.id === 'e-conflict-parent')).toEqual(edges[1]);
    expect(nextEdges.find((edge) => edge.id === 'e-conflict-partner')).toEqual(edges[2]);
  });
});
