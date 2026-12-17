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

  it('preserves stored edges and stored positions when hydrating from cloud storage', () => {
    const fixture = createSampleGraphFixture();
    const customPositions = {
      ...fixture.positions,
      'contact-1': { x: 910, y: 420 },
    };

    const hydrated = hydrateGraphDataset(fixture.contacts, fixture.edges, customPositions);

    expect(hydrated.edges).toEqual(fixture.edges);
    expect(hydrated.positions['contact-1']).toEqual({ x: 910, y: 420 });
  });
});
