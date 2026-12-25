import { describe, expect, it } from 'vitest';
import type { Contact, RelationshipEdge } from '../core';
import { createSampleGraphFixture } from '../test/fixtures';
import {
  formatGoogleResyncSummary,
  hydrateGraphDataset,
  mergePulledGoogleContacts,
} from './graphHydration';

function buildContact(overrides: Partial<Contact> & { id: string }): Contact {
  return {
    containerName: 'Google Contacts',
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
    resourceName: overrides.id,
    ...overrides,
  };
}

describe('hydrateGraphDataset', () => {
  it('sanitizes unsafe contact photo URLs and base64 strings while inferring edges and positions', () => {
    const fixture = createSampleGraphFixture();
    const rawContacts = fixture.contacts.map((contact, index) =>
      index === 0
        ? {
            ...contact,
            photoUrl: 'https://media.licdn.com/dms/image/hotlink-forbidden.jpg',
            photoBase64: 'javascript:alert(1)',
          }
        : contact,
    );

    const hydrated = hydrateGraphDataset(rawContacts);

    expect(hydrated.sanitizedRawContacts[0]?.photoUrl).toBeNull();
    expect(hydrated.sanitizedRawContacts[0]?.photoBase64).toBeNull();
    expect(hydrated.contacts[0]?.photoUrl).toBeNull();
    expect(hydrated.contacts[0]?.photoBase64).toBeNull();
    expect(hydrated.edges.length).toBeGreaterThan(0);
    expect(hydrated.initialSelectedContactId).toBe(fixture.contacts[0]?.id);
    expect(hydrated.positions[fixture.contacts[0].id]).toBeDefined();
  });

  it('preserves stored edges and stored positions when hydrating from cloud storage while inferring missing siblings and in-laws', () => {
    const fixture = createSampleGraphFixture();
    const customPositions = {
      ...fixture.positions,
      'contact-1': { x: 910, y: 420 },
    };

    const hydrated = hydrateGraphDataset(fixture.contacts, fixture.edges, customPositions, {
      'contact-2': 'female',
      'contact-3': 'male',
      'contact-4': 'female',
      'contact-11': 'female',
    });

    expect(hydrated.edges.slice(0, fixture.edges.length)).toEqual(fixture.edges);
    const inferredEdges = hydrated.edges.filter((edge) => edge.origin === 'inferred');
    expect(inferredEdges).toHaveLength(2);
    expect(inferredEdges).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          fromId: 'contact-11',
          toId: 'contact-3',
          fromLabel: 'brother',
          toLabel: 'sister',
          origin: 'inferred',
        }),
        expect.objectContaining({
          fromId: 'contact-2',
          toId: 'contact-4',
          fromLabel: 'sisterInLaw',
          toLabel: 'sisterInLaw',
          origin: 'inferred',
        }),
      ]),
    );
    expect(hydrated.contacts.find((contact) => contact.id === 'contact-4')?.gender).toBe('female');
    expect(hydrated.positions['contact-1']).toEqual({ x: 910, y: 420 });
  });
});

describe('mergePulledGoogleContacts', () => {
  const archivedBase64 = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA==';

  it('merges added, updated, and deleted contacts while preserving Firestore edges, positions, social links, local gender, and PhotoStore metadata', () => {
    const existingContacts = [
      buildContact({
        id: 'people/1',
        givenName: 'Ana',
        familyName: 'Pérez',
        organizationName: 'Vieja SA',
        phones: [{ label: 'Móvil', value: '111' }],
        gender: 'female',
        photoUrl: 'https://lh3.googleusercontent.com/ana-v1',
        photoBase64: archivedBase64,
        photoRef: 'gdrive://files/ana-1',
        etag: 'etag-1',
      }),
      buildContact({
        id: 'people/2',
        givenName: 'Juan',
        familyName: 'Gómez',
        gender: 'male',
        photoUrl: 'https://lh3.googleusercontent.com/juan-v1',
        photoBase64: archivedBase64,
        photoRef: 'gdrive://files/juan-1',
        etag: 'etag-2',
      }),
      buildContact({
        id: 'people/3',
        givenName: 'Pedro',
        familyName: 'Eliminado',
        etag: 'etag-3',
      }),
    ];

    const existingEdges: RelationshipEdge[] = [
      {
        id: 'edge-firestore-only',
        fromId: 'people/1',
        toId: 'people/2',
        fromLabel: 'partner',
        toLabel: 'partner',
        origin: 'manual',
      },
      {
        id: 'edge-orphaned',
        fromId: 'people/2',
        toId: 'people/3',
        fromLabel: 'friend',
        toLabel: 'friend',
        origin: 'manual',
      },
    ];

    const pulledContacts = [
      buildContact({
        id: 'people/1',
        givenName: 'Ana',
        familyName: 'Pérez',
        organizationName: 'Nueva SA',
        jobTitle: 'CEO',
        phones: [{ label: 'Móvil', value: '999' }],
        photoUrl: 'https://lh3.googleusercontent.com/ana-v1',
        notes: 'Actualizada',
        etag: 'etag-1-v2',
      }),
      buildContact({
        id: 'people/2',
        givenName: 'Juan',
        familyName: 'Gómez',
        // Newer Google photo supersedes local photoBase64 while preserving photoRef.
        photoUrl: 'https://lh3.googleusercontent.com/juan-v2',
        etag: 'etag-2-v2',
      }),
      buildContact({
        id: 'people/4',
        givenName: 'Sofía',
        familyName: 'Nueva',
        relations: [{ label: 'friend', value: 'Ana Pérez' }],
        etag: 'etag-4',
      }),
    ];

    const merged = mergePulledGoogleContacts({
      pulledContacts,
      existingContacts,
      existingEdges,
      existingPositions: {
        'people/1': { x: 100, y: 200 },
        'people/2': { x: 350, y: 200 },
        'people/3': { x: 600, y: 200 },
      },
      existingSocialLinks: {
        'people/1': [
          {
            platform: 'github',
            handle: 'ana',
            url: 'https://github.com/ana',
            verifiedAt: '2026-12-20T10:00:00.000Z',
          },
        ],
        'people/3': [
          {
            platform: 'instagram',
            handle: 'pedro',
            url: 'https://instagram.com/pedro',
            verifiedAt: '2026-12-20T10:00:00.000Z',
          },
        ],
      },
      selectedContactId: 'people/2',
    });

    expect(merged.summary).toEqual({
      addedCount: 1,
      updatedCount: 2,
      removedCount: 1,
    });
    expect(merged.contacts.map((contact) => contact.id)).toEqual([
      'people/1',
      'people/2',
      'people/4',
    ]);

    const ana = merged.contacts.find((contact) => contact.id === 'people/1');
    expect(ana?.organizationName).toBe('Nueva SA');
    expect(ana?.jobTitle).toBe('CEO');
    expect(ana?.phones[0]?.value).toBe('999');
    expect(ana?.notes).toBe('Actualizada');
    expect(ana?.gender).toBe('female');
    expect(ana?.photoRef).toBe('gdrive://files/ana-1');
    expect(ana?.photoBase64).toBe(archivedBase64);

    const juan = merged.contacts.find((contact) => contact.id === 'people/2');
    expect(juan?.gender).toBe('male');
    expect(juan?.photoUrl).toBe('https://lh3.googleusercontent.com/juan-v2');
    expect(juan?.photoBase64).toBeNull();
    expect(juan?.photoRef).toBe('gdrive://files/juan-1');

    // Preserved Firestore edge + newly inferred Google edge, while orphaned edge is removed.
    expect(merged.edges.some((edge) => edge.id === 'edge-firestore-only')).toBe(true);
    expect(merged.edges.some((edge) => edge.id === 'edge-orphaned')).toBe(false);
    expect(
      merged.edges.some(
        (edge) =>
          (edge.fromId === 'people/4' && edge.toId === 'people/1') ||
          (edge.fromId === 'people/1' && edge.toId === 'people/4'),
      ),
    ).toBe(true);

    // Positions and socialLinks preserve surviving contacts and remove deleted ones.
    expect(merged.positions['people/1']).toEqual({ x: 100, y: 200 });
    expect(merged.positions['people/2']).toEqual({ x: 350, y: 200 });
    expect(merged.positions['people/3']).toBeUndefined();
    expect(merged.socialLinks['people/1']).toHaveLength(1);
    expect(merged.socialLinks['people/3']).toBeUndefined();
    expect(merged.selectedContactId).toBe('people/2');
  });

  it('preserves disambiguated homonym edges and routes new ambiguous Google relations to the ambiguous queue', () => {
    const existingContacts = [
      buildContact({ id: 'people/1', givenName: 'Ana', familyName: 'Pérez' }),
      buildContact({ id: 'people/2', givenName: 'Juan', familyName: 'Gómez' }),
      buildContact({ id: 'people/3', givenName: 'Juan', familyName: 'Gómez' }),
      buildContact({ id: 'people/4', givenName: 'Lucía', familyName: 'Díaz' }),
    ];

    const existingEdges: RelationshipEdge[] = [
      {
        id: 'edge-homonym-resolved',
        fromId: 'people/1',
        toId: 'people/3',
        fromLabel: 'partner',
        toLabel: 'partner',
        origin: 'manual',
      },
    ];

    const pulledContacts = [
      buildContact({
        id: 'people/1',
        givenName: 'Ana',
        familyName: 'Pérez',
        relations: [{ label: 'partner', value: 'Juan Gómez' }],
      }),
      buildContact({ id: 'people/2', givenName: 'Juan', familyName: 'Gómez' }),
      buildContact({ id: 'people/3', givenName: 'Juan', familyName: 'Gómez' }),
      buildContact({
        id: 'people/4',
        givenName: 'Lucía',
        familyName: 'Díaz',
        relations: [{ label: 'friend', value: 'Juan Gómez' }],
      }),
    ];

    const merged = mergePulledGoogleContacts({
      pulledContacts,
      existingContacts,
      existingEdges,
      existingPositions: {},
      existingSocialLinks: {},
    });

    // Ana -> people/3 remains resolved by real ID and is NOT re-queued.
    expect(merged.edges).toEqual([
      expect.objectContaining({
        id: 'edge-homonym-resolved',
        fromId: 'people/1',
        toId: 'people/3',
      }),
    ]);
    // Lucía -> "Juan Gómez" is ambiguous and routed to ambiguousRelations.
    expect(merged.ambiguousRelations).toHaveLength(1);
    expect(merged.ambiguousRelations[0]).toMatchObject({
      sourceContactId: 'people/4',
      relationLabel: 'friend',
      targetName: 'Juan Gómez',
      candidateContactIds: ['people/2', 'people/3'],
    });
  });

  it('reports zero changes and formats Rioplatense Spanish resync summaries accurately', () => {
    const contact = buildContact({
      id: 'people/1',
      givenName: 'Ana',
      familyName: 'Pérez',
      gender: 'female',
      photoRef: 'gdrive://files/ana-1',
      photoBase64: archivedBase64,
    });

    const merged = mergePulledGoogleContacts({
      pulledContacts: [
        buildContact({
          id: 'people/1',
          givenName: 'Ana',
          familyName: 'Pérez',
        }),
      ],
      existingContacts: [contact],
      existingEdges: [],
      existingPositions: { 'people/1': { x: 10, y: 20 } },
      existingSocialLinks: {},
    });

    expect(merged.summary).toEqual({ addedCount: 0, updatedCount: 0, removedCount: 0 });
    expect(formatGoogleResyncSummary(merged.summary)).toBe(
      'Tus contactos ya estaban al día con Google.',
    );
    expect(formatGoogleResyncSummary({ addedCount: 1, updatedCount: 0, removedCount: 0 })).toBe(
      'Se agregó 1 contacto desde Google.',
    );
    expect(formatGoogleResyncSummary({ addedCount: 0, updatedCount: 2, removedCount: 0 })).toBe(
      'Se actualizaron 2 contactos desde Google.',
    );
    expect(formatGoogleResyncSummary({ addedCount: 0, updatedCount: 0, removedCount: 1 })).toBe(
      'Se eliminó 1 contacto que ya no estaba en Google.',
    );
    expect(formatGoogleResyncSummary({ addedCount: 2, updatedCount: 1, removedCount: 3 })).toBe(
      'Actualizado desde Google: 2 agregados, 1 actualizado, 3 eliminados.',
    );
  });
});
