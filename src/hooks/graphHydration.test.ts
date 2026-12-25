import { describe, expect, it } from 'vitest';
import { createSampleGraphFixture } from '../test/fixtures';
import { hydrateGraphDataset } from './graphHydration';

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
