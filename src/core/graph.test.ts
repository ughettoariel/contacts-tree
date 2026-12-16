import { describe, expect, it } from 'vitest';
import { createSampleGraphFixture } from '../test/fixtures';
import {
  computePendingDiffs,
  getContactFullName,
  getContactInitials,
  inferEdgesFromRelations,
  removeBidirectionalEdge,
  syncRelationsFromEdges,
  upsertBidirectionalEdge,
} from './graph';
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

describe('graph bidirectional sync, inference, and diffing', () => {
  it('resolves display names and initials with expected fallbacks', () => {
    expect(getContactFullName(makeContact({ id: '1', givenName: 'Sofía', familyName: 'Méndez' }))).toBe('Sofía Méndez');
    expect(getContactFullName(makeContact({ id: '2', organizationName: 'Estudio Sur' }))).toBe('Estudio Sur');
    expect(getContactFullName(makeContact({ id: '3', nickname: 'Tincho' }))).toBe('Tincho');
    expect(getContactFullName(makeContact({ id: '4' }))).toBe('Sin nombre');
    expect(getContactFullName(null)).toBe('Sin nombre');

    expect(getContactInitials(makeContact({ id: '1', givenName: 'Sofía', familyName: 'Méndez' }))).toBe('SM');
    expect(getContactInitials(makeContact({ id: '2', givenName: 'Clara' }))).toBe('CL');
  });

  it('syncs symmetric bidirectional relations from edges without mutating input contacts', () => {
    const alice = makeContact({
      id: 'a',
      givenName: 'Ana',
      familyName: 'Pérez',
      relations: [
        { label: 'friend', value: 'Persona Externa' },
        { label: 'spouse', value: 'Bruno Díaz' },
      ],
    });
    const bruno = makeContact({ id: 'b', givenName: 'Bruno', familyName: 'Díaz' });
    const edges: RelationshipEdge[] = [
      { id: 'edge-1', fromId: 'a', toId: 'b', fromLabel: 'spouse', toLabel: 'spouse' },
    ];

    const synced = syncRelationsFromEdges([alice, bruno], edges);

    expect(alice.relations).toHaveLength(2);
    expect(synced[0].relations).toEqual([
      { label: 'spouse', value: 'Bruno Díaz', linkedId: 'b', edgeId: 'edge-1' },
      { label: 'friend', value: 'Persona Externa' },
    ]);
    expect(synced[1].relations).toEqual([
      { label: 'spouse', value: 'Ana Pérez', linkedId: 'a', edgeId: 'edge-1' },
    ]);
  });

  it('infers bidirectional edges from relations, preserving explicit reverse labels and deduplicating pairs', () => {
    const contacts: Contact[] = [
      makeContact({
        id: 'c1',
        givenName: 'Martín',
        familyName: 'Ríos',
        relations: [
          { label: 'Hijo', value: 'Mateo Ríos' },
          { label: 'manager', value: 'Julián Paz' },
          { label: 'friend', value: 'Martín Ríos' },
        ],
      }),
      makeContact({
        id: 'c2',
        givenName: 'Mateo',
        familyName: 'Ríos',
        relations: [{ label: 'father', value: 'Martín Ríos' }],
      }),
      makeContact({
        id: 'c3',
        givenName: 'Julián',
        familyName: 'Paz',
      }),
    ];

    const edges = inferEdgesFromRelations(contacts, [
      { id: 'stale-edge', fromId: 'c1', toId: 'missing', fromLabel: 'friend', toLabel: 'friend' },
    ]);

    expect(edges).toHaveLength(2);
    expect(edges.find((edge) => edge.toId === 'c2')).toMatchObject({
      fromId: 'c1',
      toId: 'c2',
      fromLabel: 'Hijo',
      toLabel: 'father',
    });
    expect(edges.find((edge) => edge.toId === 'c3')).toMatchObject({
      fromId: 'c1',
      toId: 'c3',
      fromLabel: 'manager',
      toLabel: 'assistant',
    });
  });

  it('computes Spanish pending diffs for created and updated contacts', () => {
    const dataset = createSampleGraphFixture();
    expect(computePendingDiffs(dataset.contacts, dataset.baselineContacts)).toEqual([]);

    const edited = structuredClone(dataset.contacts);
    edited[0].jobTitle = 'Socio director';
    edited[0].phones = [{ label: 'mobile', value: '+54 9 11 0000-0000' }];
    edited.push(
      makeContact({
        id: 'new-1',
        givenName: 'Laura',
        familyName: 'Sosa',
      }),
    );

    const diffs = computePendingDiffs(edited, dataset.baselineContacts);
    expect(diffs).toHaveLength(2);
    expect(diffs[0]).toMatchObject({
      id: 'contact-1',
      action: 'update',
    });
    expect(diffs[0].changes).toContain('Cargo: "Socio director"');
    expect(diffs[0].changes).toContain('Teléfono: "+54 9 11 0000-0000"');
    expect(diffs[1]).toMatchObject({
      id: 'new-1',
      name: 'Laura Sosa',
      action: 'create',
    });
  });

  it('builds a sample graph with symmetric relations on every edge', () => {
    const dataset = createSampleGraphFixture();
    expect(dataset.contacts).toHaveLength(13);
    expect(dataset.edges).toHaveLength(14);
    expect(Object.keys(dataset.positions)).toHaveLength(11);

    const contactsById = new Map(dataset.contacts.map((contact) => [contact.id, contact]));
    for (const edge of dataset.edges) {
      const fromContact = contactsById.get(edge.fromId);
      const toContact = contactsById.get(edge.toId);
      expect(fromContact).toBeDefined();
      expect(toContact).toBeDefined();

      expect(fromContact?.relations).toContainEqual({
        label: edge.fromLabel,
        value: getContactFullName(toContact),
        linkedId: edge.toId,
        edgeId: edge.id,
      });
      expect(toContact?.relations).toContainEqual({
        label: edge.toLabel,
        value: getContactFullName(fromContact),
        linkedId: edge.fromId,
        edgeId: edge.id,
      });
    }
  });

  it('ignores dangling edges on sync, keeps existing edges without duplicating, and detects photo/relation diffs', () => {
    const ana = makeContact({ id: 'a', givenName: 'Ana', familyName: 'López' });
    const luis = makeContact({ id: 'b', givenName: 'Luis', familyName: 'Gómez' });
    const existingEdge: RelationshipEdge = {
      id: 'edge-keep',
      fromId: 'a',
      toId: 'b',
      fromLabel: 'friend',
      toLabel: 'friend',
    };

    const synced = syncRelationsFromEdges(
      [ana, luis],
      [
        existingEdge,
        { id: 'edge-dangling', fromId: 'a', toId: 'missing', fromLabel: 'friend', toLabel: 'friend' },
      ],
    );
    expect(synced[0].relations).toHaveLength(1);
    expect(synced[0].relations[0].edgeId).toBe('edge-keep');

    const inferred = inferEdgesFromRelations(synced, [existingEdge]);
    expect(inferred).toHaveLength(1);
    expect(inferred[0].id).toBe('edge-keep');

    const baseline = [
      makeContact({
        id: 'p1',
        givenName: 'Ana',
        familyName: 'López',
        relations: [
          { label: 'friend', value: 'Luis Gómez' },
          { label: 'Colega', value: 'Julián Paz' },
        ],
      }),
    ];
    const reorderedOnly = [
      makeContact({
        id: 'p1',
        givenName: 'Ana',
        familyName: 'López',
        relations: [
          { label: 'Colega', value: 'Julián Paz' },
          { label: 'friend', value: 'Luis Gómez' },
        ],
      }),
    ];
    expect(computePendingDiffs(reorderedOnly, baseline)).toEqual([]);

    const photoAndNoteEdit = [
      makeContact({
        id: 'p1',
        givenName: 'Ana',
        familyName: 'López',
        notes: 'Nueva nota',
        photoRemoved: true,
        relations: [{ label: 'friend', value: 'Luis Gómez' }],
      }),
    ];
    const diffs = computePendingDiffs(photoAndNoteEdit, baseline);
    expect(diffs).toHaveLength(1);
    expect(diffs[0].changes).toEqual(
      expect.arrayContaining([
        'Notas actualizadas',
        'Foto eliminada',
        'Relaciones: Amigo/a: Luis Gómez',
      ]),
    );
  });

  it('creates, updates, and deletes bidirectional edges symmetrically across both contacts', () => {
    const baseline = [
      makeContact({ id: 'c1', givenName: 'Ana', familyName: 'Pérez' }),
      makeContact({ id: 'c2', givenName: 'Bruno', familyName: 'Díaz' }),
    ];

    const created = upsertBidirectionalEdge(baseline, [], {
      fromId: 'c1',
      toId: 'c2',
      fromLabel: 'father',
    });
    expect(created.edge).toMatchObject({
      fromId: 'c1',
      toId: 'c2',
      fromLabel: 'father',
      toLabel: 'child',
    });
    expect(computePendingDiffs(created.contacts, baseline).map((diff) => diff.id)).toEqual([
      'c1',
      'c2',
    ]);

    const updated = upsertBidirectionalEdge(created.contacts, created.edges, {
      edgeId: created.edge!.id,
      fromId: 'c1',
      toId: 'c2',
      fromLabel: 'spouse',
      toLabel: 'spouse',
    });
    expect(updated.edges).toHaveLength(1);
    expect(updated.edges[0].id).toBe(created.edge!.id);
    expect(updated.contacts[1].relations[0]).toMatchObject({
      label: 'spouse',
      value: 'Ana Pérez',
    });

    const removed = removeBidirectionalEdge(updated.contacts, updated.edges, created.edge!.id);
    expect(removed.edges).toEqual([]);
    expect(removed.contacts[0].relations).toEqual([]);
    expect(removed.contacts[1].relations).toEqual([]);
    expect(computePendingDiffs(removed.contacts, updated.contacts).map((diff) => diff.id)).toEqual([
      'c1',
      'c2',
    ]);
  });
});
