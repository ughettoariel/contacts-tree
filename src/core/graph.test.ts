import { describe, expect, it } from 'vitest';
import { createInitialDemoData } from './demoData';
import {
  computePendingDiffs,
  getContactFullName,
  getContactInitials,
  inferEdgesFromRelations,
  syncRelationsFromEdges,
} from './graph';
import type { Contact, RelationshipEdge } from './types';

function makeContact(overrides: Partial<Contact> & { id: string }): Contact {
  return {
    containerName: 'Demo',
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
    const dataset = createInitialDemoData();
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
      id: 'demo-1',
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

  it('builds the initial demo dataset with symmetric relations on every edge', () => {
    const dataset = createInitialDemoData();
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
});
