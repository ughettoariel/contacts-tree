import { describe, expect, it, vi } from 'vitest';
import { createSampleGraphFixture } from '../test/fixtures';
import {
  buildUserGraphPath,
  createEmptyStoredGraph,
  FirestoreGraphRepository,
  GRAPH_SCHEMA_VERSION,
  InMemoryGraphRepository,
  type FirestoreDocumentDriver,
  type StoredContactGraph,
} from './graphRepository';

function createFakeFirestoreDriver() {
  const storage = new Map<string, Record<string, unknown>>();
  const listeners = new Map<string, Set<(data: Record<string, unknown> | null) => void>>();

  const driver: FirestoreDocumentDriver = {
    async read(pathSegments) {
      const key = pathSegments.join('/');
      const value = storage.get(key);
      return value ? structuredClone(value) : null;
    },
    async write(pathSegments, data) {
      const key = pathSegments.join('/');
      storage.set(key, structuredClone(data));
      for (const listener of listeners.get(key) ?? []) {
        listener(structuredClone(data));
      }
    },
    async remove(pathSegments) {
      const key = pathSegments.join('/');
      storage.delete(key);
      for (const listener of listeners.get(key) ?? []) {
        listener(null);
      }
    },
    listen(pathSegments, onData) {
      const key = pathSegments.join('/');
      let bucket = listeners.get(key);
      if (!bucket) {
        bucket = new Set();
        listeners.set(key, bucket);
      }
      bucket.add(onData);
      return () => {
        bucket?.delete(onData);
      };
    },
  };

  return { driver, storage };
}

describe('InMemoryGraphRepository', () => {
  it('starts completely empty with zero demo seed contacts and initializes an empty graph on demand', async () => {
    const repository = new InMemoryGraphRepository();

    expect(repository.kind).toBe('memory');
    expect(await repository.load('user-alice')).toBeNull();

    const first = await repository.loadOrInitialize('user-alice');
    expect(first.initialized).toBe(true);
    expect(first.graph.schemaVersion).toBe(GRAPH_SCHEMA_VERSION);
    expect(first.graph.contacts).toEqual([]);
    expect(first.graph.edges).toEqual([]);
    expect(first.graph.positions).toEqual({});
    expect(first.graph.socialLinks).toEqual({});

    const second = await repository.loadOrInitialize('user-alice');
    expect(second.initialized).toBe(false);
    expect(second.graph.contacts).toEqual([]);
  });

  it('isolates data per user, notifies subscribers, and strips blocked social CDN photo URLs', async () => {
    const repository = new InMemoryGraphRepository();
    const fixture = createSampleGraphFixture();
    const firstContact = {
      ...fixture.contacts[0],
      photoUrl: 'https://media.licdn.com/dms/image/v2/photo.jpg',
    };
    const secondContact = {
      ...fixture.contacts[1],
      photoUrl: 'https://scontent.cdninstagram.com/v/t51/avatar.jpg',
    };
    const thirdContact = {
      ...fixture.contacts[2],
      photoUrl: 'https://pbs.twimg.com/profile_images/123/pic.jpg',
    };

    const observed: StoredContactGraph[] = [];
    const unsubscribe = repository.subscribe('user-alice', (graph) => {
      observed.push(graph);
    });

    await repository.save('user-alice', {
      ...createEmptyStoredGraph('2026-12-16T12:00:00.000Z'),
      contacts: [firstContact, secondContact, thirdContact],
      edges: fixture.edges.slice(0, 1),
      positions: { [firstContact.id]: { x: 100, y: 200 } },
      socialLinks: {
        [firstContact.id]: [
          {
            platform: 'github',
            handle: 'mrios',
            url: 'https://github.com/mrios',
            verifiedAt: '2026-12-16T12:00:00.000Z',
          },
        ],
      },
    });

    const aliceLoaded = await repository.load('user-alice');
    const bobLoaded = await repository.load('user-bob');

    expect(bobLoaded).toBeNull();
    expect(aliceLoaded?.contacts).toHaveLength(3);
    expect(aliceLoaded?.contacts.every((contact) => contact.photoUrl === null)).toBe(true);
    expect(aliceLoaded?.socialLinks[firstContact.id]?.[0]?.handle).toBe('mrios');
    expect(observed).toHaveLength(1);

    unsubscribe();
    await repository.clear('user-alice');
    expect(await repository.load('user-alice')).toBeNull();
  });

  it('rejects empty or path-traversal user identifiers', async () => {
    const repository = new InMemoryGraphRepository();

    await expect(repository.load('')).rejects.toThrow(/Invalid userId/);
    await expect(repository.load('../other-user')).rejects.toThrow(/Invalid userId/);
    await expect(repository.load('users/alice')).rejects.toThrow(/Invalid userId/);
  });
});

describe('FirestoreGraphRepository', () => {
  it('scopes all reads and writes strictly under users/{uid}/graph/main', async () => {
    const { driver, storage } = createFakeFirestoreDriver();
    const repository = new FirestoreGraphRepository(driver);
    const fixture = createSampleGraphFixture();

    expect(buildUserGraphPath('uid-123')).toEqual(['users', 'uid-123', 'graph', 'main']);

    const initialized = await repository.loadOrInitialize('uid-123');
    expect(initialized.initialized).toBe(true);
    expect(initialized.graph.contacts).toEqual([]);
    expect(storage.has('users/uid-123/graph/main')).toBe(true);

    await repository.save('uid-123', {
      ...createEmptyStoredGraph('2026-12-16T15:00:00.000Z'),
      contacts: fixture.contacts.slice(0, 2),
      edges: fixture.edges.slice(0, 1),
      positions: { 'contact-1': { x: 120, y: 180 } },
      socialLinks: {},
    });

    const loaded = await repository.load('uid-123');
    expect(loaded?.contacts).toHaveLength(2);
    expect(loaded?.edges).toHaveLength(1);
    expect(loaded?.positions['contact-1']).toEqual({ x: 120, y: 180 });
    expect(await repository.load('uid-999')).toBeNull();
  });

  it('normalizes malformed remote payloads safely and strips blocked social CDN URLs', async () => {
    const { driver, storage } = createFakeFirestoreDriver();
    const repository = new FirestoreGraphRepository(driver);

    storage.set('users/uid-clean/graph/main', {
      schemaVersion: 1,
      contacts: [
        {
          id: 'c1',
          givenName: 'Ana',
          familyName: 'Pérez',
          photoUrl: 'https://cdninstagram.com./pic.jpg',
          photoBase64: 'https://media.licdn.com/hotlink-bypass.jpg',
        },
        {
          id: 'c2',
          givenName: 'Bruno',
          familyName: 'Díaz',
          photoUrl: '//pbs.twimg.com/avatar.jpg',
          photoBase64: 'data:image/svg+xml;base64,PHN2Zz4=',
        },
        { invalid: true },
      ],
      edges: [{ id: 'e1', fromId: 'c1', toId: 'c2', fromLabel: 'friend', toLabel: 'friend' }, {}],
      positions: {
        c1: { x: 40, y: 80 },
        bad: { x: Number.NaN, y: 10 },
      },
      socialLinks: {
        c1: [
          { platform: 'linkedin', handle: 'ana-perez', url: 'https://linkedin.com/in/ana-perez' },
          { platform: 'other', handle: '', url: 'javascript:alert(1)' },
        ],
      },
    });

    const loaded = await repository.load('uid-clean');
    expect(loaded?.contacts).toHaveLength(2);
    expect(loaded?.contacts[0].photoUrl).toBeNull();
    expect(loaded?.contacts[0].photoBase64).toBeNull();
    expect(loaded?.contacts[1].photoUrl).toBeNull();
    expect(loaded?.contacts[1].photoBase64).toBeNull();
    expect(loaded?.contacts[0].phones).toEqual([]);
    expect(loaded?.edges).toHaveLength(1);
    expect(loaded?.positions).toEqual({ c1: { x: 40, y: 80 } });
    expect(loaded?.socialLinks.c1).toHaveLength(1);
    expect(loaded?.socialLinks.c1?.[0]?.platform).toBe('linkedin');
  });

  it('subscribes to remote graph updates and removes the user document on clear', async () => {
    const { driver } = createFakeFirestoreDriver();
    const repository = new FirestoreGraphRepository(driver);
    const onGraph = vi.fn();

    const unsubscribe = repository.subscribe('uid-sub', onGraph);
    await repository.save('uid-sub', createEmptyStoredGraph('2026-12-16T16:00:00.000Z'));

    expect(onGraph).toHaveBeenCalledTimes(1);
    expect(onGraph.mock.calls[0][0].updatedAt).toBe('2026-12-16T16:00:00.000Z');

    unsubscribe();
    await repository.clear('uid-sub');
    expect(await repository.load('uid-sub')).toBeNull();
  });

  it('persists optional contact gender and edge origin while keeping backward compatibility and stripping invalid values', async () => {
    const { driver, storage } = createFakeFirestoreDriver();
    const repository = new FirestoreGraphRepository(driver);
    const fixture = createSampleGraphFixture();

    await repository.save('uid-gender', {
      ...createEmptyStoredGraph('2026-12-25T15:00:00.000Z'),
      contacts: [
        { ...fixture.contacts[0], gender: 'male' },
        { ...fixture.contacts[1], gender: 'female' },
        { ...fixture.contacts[2], gender: 'neutral' },
        fixture.contacts[3],
      ],
      edges: [
        { ...fixture.edges[0], origin: 'manual' },
        {
          id: 'edge-inferred-1',
          fromId: 'contact-2',
          toId: 'contact-4',
          fromLabel: 'inLaw',
          toLabel: 'sisterInLaw',
          origin: 'inferred',
        },
        {
          id: 'edge-legacy',
          fromId: 'contact-1',
          toId: 'contact-3',
          fromLabel: 'Hijo',
          toLabel: 'father',
        },
      ],
      positions: {},
      socialLinks: {},
    });

    const rawDoc = storage.get('users/uid-gender/graph/main');
    expect(Object.keys(rawDoc ?? {}).sort()).toEqual([
      'contacts',
      'edges',
      'positions',
      'schemaVersion',
      'socialLinks',
      'updatedAt',
    ]);

    const loaded = await repository.load('uid-gender');
    expect(loaded?.contacts.map((contact) => contact.gender)).toEqual([
      'male',
      'female',
      'neutral',
      undefined,
    ]);
    expect(loaded?.edges.map((edge) => edge.origin)).toEqual(['manual', 'inferred', undefined]);

    // Malformed gender/origin values from remote storage are stripped safely.
    storage.set('users/uid-bad-meta/graph/main', {
      schemaVersion: 1,
      contacts: [{ id: 'c1', givenName: 'Ana', gender: 'invalid-value' }],
      edges: [
        { id: 'e1', fromId: 'c1', toId: 'c2', fromLabel: 'friend', toLabel: 'friend', origin: 'bogus' },
      ],
      positions: {},
      socialLinks: {},
      updatedAt: '2026-12-25T15:05:00.000Z',
    });
    const cleaned = await repository.load('uid-bad-meta');
    expect('gender' in (cleaned?.contacts[0] ?? {})).toBe(false);
    expect('origin' in (cleaned?.edges[0] ?? {})).toBe(false);
  });

  it('preserves valid contact photoSource values and strips invalid ones', async () => {
    const { driver, storage } = createFakeFirestoreDriver();
    const repository = new FirestoreGraphRepository(driver);
    const fixture = createSampleGraphFixture();

    await repository.save('uid-photo-source', {
      ...createEmptyStoredGraph('2026-12-25T16:00:00.000Z'),
      contacts: [
        { ...fixture.contacts[0], photoSource: 'profile' },
        { ...fixture.contacts[1], photoSource: 'contact' },
        fixture.contacts[2],
      ],
      edges: [],
      positions: {},
      socialLinks: {},
    });

    const loaded = await repository.load('uid-photo-source');
    expect(loaded?.contacts.map((contact) => contact.photoSource)).toEqual([
      'profile',
      'contact',
      undefined,
    ]);

    storage.set('users/uid-photo-source-bad/graph/main', {
      schemaVersion: 1,
      contacts: [{ id: 'c1', givenName: 'Ana', photoSource: 'invalid-source' }],
      edges: [],
      positions: {},
      socialLinks: {},
      updatedAt: '2026-12-25T16:05:00.000Z',
    });
    const cleaned = await repository.load('uid-photo-source-bad');
    expect('photoSource' in (cleaned?.contacts[0] ?? {})).toBe(false);
  });
});
