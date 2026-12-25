import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { InMemoryPhotoStore } from '../adapters/photoStore';
import {
  computePendingDiffs,
  removeBidirectionalEdge,
  upsertBidirectionalEdge,
} from '../core/graph';
import type { Contact, RelationshipEdge } from '../core/types';
import {
  applyGoogleDiffs,
  archiveAndUploadContactPhoto,
  buildGooglePatchBody,
  createGoogleDrivePhotoStore,
  getGoogleSessionStatus,
  GOOGLE_DRIVE_FILE_SCOPE,
  GOOGLE_OAUTH_SCOPES,
  GOOGLE_PEOPLE_SCOPE,
  GoogleApiError,
  hasActiveGoogleToken,
  isGoogleProfileOnlyPhoto,
  isGoogleTokenExpired,
  mapGooglePersonToContact,
  promoteGoogleProfilePhoto,
  promoteGoogleProfilePhotosBulk,
  pullGoogleContacts,
  requestGoogleAccessToken,
  resetGoogleSessionForTests,
  seedGoogleAccessToken,
  signOutGoogle,
} from './googleContacts';

const VALID_JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const VALID_JPEG_DATA_URL = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

function setupGoogleTokenMock(
  handler: (config: {
    client_id: string;
    scope: string;
    callback: (response: { access_token?: string; expires_in?: number; scope?: string; error?: string }) => void;
    error_callback?: (error: { type?: string }) => void;
  }) => (options?: { prompt?: string }) => void,
) {
  const revokeSpy = vi.fn((_token: string, done: () => void) => done());
  const initTokenClient = vi.fn((config) => ({
    requestAccessToken: handler(config),
  }));
  window.google = {
    accounts: {
      oauth2: {
        initTokenClient,
        revoke: revokeSpy,
      },
    },
  };
  return { initTokenClient, revokeSpy };
}

function makeGoogleContact(overrides: Partial<Contact> & { id: string }): Contact {
  return {
    resourceName: overrides.id,
    etag: 'etag-initial',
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
    ...overrides,
  };
}

describe('Google Contacts People API integration', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    resetGoogleSessionForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete window.google;
  });

  it('maps Google People API payloads into Contact records, sanitizes social CDN URLs, and builds patch bodies', () => {
    const contact = mapGooglePersonToContact({
      resourceName: 'people/c100',
      etag: 'etag-1',
      names: [{ givenName: 'Sofía', familyName: 'Méndez' }],
      nicknames: [{ value: 'Sofi' }],
      organizations: [{ name: 'Editorial Norte', title: 'Editora' }],
      birthdays: [{ date: { year: 1990, month: 9, day: 22 } }],
      phoneNumbers: [{ formattedType: 'Móvil', value: '+54 9 11 5311-9420' }],
      emailAddresses: [{ type: 'work', value: 'sofia@editorialnorte.ar' }],
      relations: [{ type: 'spouse', person: 'Martín Ríos' }],
      photos: [
        { url: 'https://lh3.googleusercontent.com/default.jpg', default: true },
        { url: 'https://lh3.googleusercontent.com/real-photo.jpg', default: false },
      ],
      biographies: [{ value: 'Le gusta el café.' }],
    });

    expect(contact).toMatchObject({
      id: 'people/c100',
      resourceName: 'people/c100',
      etag: 'etag-1',
      containerName: 'Google Contacts',
      givenName: 'Sofía',
      familyName: 'Méndez',
      nickname: 'Sofi',
      organizationName: 'Editorial Norte',
      jobTitle: 'Editora',
      birthday: '1990-09-22',
      phones: [{ label: 'Móvil', value: '+54 9 11 5311-9420' }],
      emails: [{ label: 'work', value: 'sofia@editorialnorte.ar' }],
      relations: [{ label: 'spouse', value: 'Martín Ríos' }],
      photoUrl: 'https://lh3.googleusercontent.com/real-photo.jpg',
      notes: 'Le gusta el café.',
    });

    const hotlinkedContact = mapGooglePersonToContact({
      resourceName: 'people/c101',
      photos: [{ url: 'https://media.licdn.com/dms/image/avatar.jpg', default: false }],
    });
    expect(hotlinkedContact.photoUrl).toBeNull();

    const patchBody = buildGooglePatchBody(contact);
    expect(patchBody).toEqual({
      etag: 'etag-1',
      names: [{ givenName: 'Sofía', familyName: 'Méndez' }],
      nicknames: [{ value: 'Sofi' }],
      organizations: [{ name: 'Editorial Norte', title: 'Editora' }],
      birthdays: [{ date: { year: 1990, month: 9, day: 22 } }],
      phoneNumbers: [{ value: '+54 9 11 5311-9420', type: 'Móvil' }],
      emailAddresses: [{ value: 'sofia@editorialnorte.ar', type: 'work' }],
      relations: [{ person: 'Martín Ríos', type: 'spouse' }],
      biographies: [{ value: 'Le gusta el café.', contentType: 'TEXT_PLAIN' }],
    });
  });

  it('requests contacts + drive.file scopes strictly in memory, pulls paginated contacts, and revokes on sign-out', async () => {
    const { revokeSpy } = setupGoogleTokenMock((config) => {
      expect(config.scope).toBe(GOOGLE_OAUTH_SCOPES);
      expect(config.scope).toContain(GOOGLE_PEOPLE_SCOPE);
      expect(config.scope).toContain(GOOGLE_DRIVE_FILE_SCOPE);
      return () => {
        config.callback({ access_token: 'mem-token-123', expires_in: 3600 });
      };
    });

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            connections: [
              {
                resourceName: 'people/c1',
                etag: 'etag-c1',
                names: [{ givenName: 'Martín', familyName: 'Ríos' }],
                relations: [{ type: 'spouse', person: 'Sofía Méndez' }],
              },
            ],
            nextPageToken: 'page-2',
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            connections: [
              {
                resourceName: 'people/c2',
                etag: 'etag-c2',
                names: [{ givenName: 'Sofía', familyName: 'Méndez' }],
                relations: [{ type: 'spouse', person: 'Martín Ríos' }],
              },
            ],
          }),
          { status: 200 },
        ),
      );

    await requestGoogleAccessToken('test-client-id.apps.googleusercontent.com');
    expect(hasActiveGoogleToken()).toBe(true);
    expect(isGoogleTokenExpired()).toBe(false);
    expect(getGoogleSessionStatus().grantedScopes).toEqual([
      GOOGLE_PEOPLE_SCOPE,
      GOOGLE_DRIVE_FILE_SCOPE,
    ]);
    // Verify OAuth token is never persisted in browser storage.
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);

    const contacts = await pullGoogleContacts('test-client-id.apps.googleusercontent.com');
    expect(contacts).toHaveLength(2);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[1]?.[0]).toContain('pageToken=page-2');

    signOutGoogle();
    expect(hasActiveGoogleToken()).toBe(false);
    expect(isGoogleTokenExpired()).toBe(false);
    expect(revokeSpy).toHaveBeenCalledWith('mem-token-123', expect.any(Function));
  });

  it('queues symmetric bidirectional edits on both contacts and pushes both with current etag values', async () => {
    setupGoogleTokenMock((config) => () => {
      config.callback({ access_token: 'sync-token-456', expires_in: 3600 });
    });
    await requestGoogleAccessToken('client.apps.googleusercontent.com');

    const baselineContacts: Contact[] = [
      makeGoogleContact({
        id: 'people/c1',
        etag: 'etag-ana-1',
        givenName: 'Ana',
        familyName: 'Pérez',
      }),
      makeGoogleContact({
        id: 'people/c2',
        etag: 'etag-bruno-1',
        givenName: 'Bruno',
        familyName: 'Díaz',
      }),
    ];

    const created = upsertBidirectionalEdge(baselineContacts, [], {
      fromId: 'people/c1',
      toId: 'people/c2',
      fromLabel: 'manager',
    });

    const createDiffs = computePendingDiffs(created.contacts, baselineContacts);
    expect(createDiffs.map((diff) => diff.id)).toEqual(['people/c1', 'people/c2']);

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ resourceName: 'people/c1', etag: 'etag-ana-2' }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ resourceName: 'people/c2', etag: 'etag-bruno-2' }), {
          status: 200,
        }),
      );

    const pushResult = await applyGoogleDiffs(
      createDiffs,
      created.contacts,
      'client.apps.googleusercontent.com',
    );

    expect(pushResult.applied).toBe(2);
    expect(pushResult.failures).toEqual([]);
    expect(pushResult.tokenExpired).toBe(false);
    expect(pushResult.hasConflicts).toBe(false);
    expect(pushResult.updatedContactsById.get('people/c1')?.etag).toBe('etag-ana-2');
    expect(pushResult.updatedContactsById.get('people/c2')?.etag).toBe('etag-bruno-2');

    const firstPatchBody = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body)) as {
      etag: string;
      relations: Array<{ type: string; person: string }>;
    };
    const secondPatchBody = JSON.parse(String(fetchSpy.mock.calls[1]?.[1]?.body)) as {
      etag: string;
      relations: Array<{ type: string; person: string }>;
    };
    expect(firstPatchBody.etag).toBe('etag-ana-1');
    expect(firstPatchBody.relations).toEqual([{ type: 'manager', person: 'Bruno Díaz' }]);
    expect(secondPatchBody.etag).toBe('etag-bruno-1');
    expect(secondPatchBody.relations).toEqual([{ type: 'assistant', person: 'Ana Pérez' }]);

    // Now delete the relationship and verify both contacts queue relation removal.
    const syncedContacts = [
      pushResult.updatedContactsById.get('people/c1')!,
      pushResult.updatedContactsById.get('people/c2')!,
    ];
    const removed = removeBidirectionalEdge(
      syncedContacts,
      created.edges as RelationshipEdge[],
      created.edge!.id,
    );
    const deleteDiffs = computePendingDiffs(removed.contacts, syncedContacts);
    expect(deleteDiffs.map((diff) => diff.id)).toEqual(['people/c1', 'people/c2']);
  });

  it('surfaces clear Spanish ETAG_CONFLICT errors on 409, 412, and 400 FAILED_PRECONDITION responses', async () => {
    setupGoogleTokenMock((config) => () => {
      config.callback({ access_token: 'sync-token-conflict', expires_in: 3600 });
    });
    await requestGoogleAccessToken('client.apps.googleusercontent.com');

    const baseline = [
      makeGoogleContact({ id: 'people/c1', etag: 'stale-etag-1', givenName: 'Ana', familyName: 'Pérez' }),
      makeGoogleContact({ id: 'people/c2', etag: 'stale-etag-2', givenName: 'Bruno', familyName: 'Díaz' }),
      makeGoogleContact({ id: 'people/c3', etag: 'stale-etag-3', givenName: 'Clara', familyName: 'Gil' }),
    ];
    const edited = baseline.map((contact) => ({ ...contact, notes: 'Editado localmente' }));
    const diffs = computePendingDiffs(edited, baseline);

    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 412, message: 'Precondition failed' } }), {
          status: 412,
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 409, message: 'Conflict' } }), {
          status: 409,
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              code: 400,
              status: 'FAILED_PRECONDITION',
              message: 'person.etag is different than the current etag',
            },
          }),
          { status: 400 },
        ),
      );

    const result = await applyGoogleDiffs(diffs, edited, 'client.apps.googleusercontent.com');
    expect(result.applied).toBe(0);
    expect(result.hasConflicts).toBe(true);
    expect(result.tokenExpired).toBe(false);
    expect(result.failures).toHaveLength(3);
    for (const failure of result.failures) {
      expect(failure.code).toBe('ETAG_CONFLICT');
      expect(failure.error).toMatch(/conflicto de etag/i);
    }
  });

  it('detects expired tokens on 401, stops remaining batch writes, and clears in-memory session', async () => {
    let tokenRequestCount = 0;
    setupGoogleTokenMock((config) => () => {
      tokenRequestCount += 1;
      if (tokenRequestCount === 1) {
        config.callback({ access_token: 'initial-token', expires_in: 3600 });
      } else {
        // Silent refresh fails when user consent/session expired.
        config.callback({ error: 'interaction_required' });
      }
    });
    await requestGoogleAccessToken('client.apps.googleusercontent.com');

    const baseline = [
      makeGoogleContact({ id: 'people/c1', etag: 'etag-1', givenName: 'Ana' }),
      makeGoogleContact({ id: 'people/c2', etag: 'etag-2', givenName: 'Bruno' }),
    ];
    const edited = baseline.map((contact) => ({ ...contact, notes: 'Cambio' }));
    const diffs = computePendingDiffs(edited, baseline);

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 401, message: 'Invalid Credentials' } }), {
          status: 401,
        }),
      );

    const result = await applyGoogleDiffs(diffs, edited, 'client.apps.googleusercontent.com');
    expect(result.applied).toBe(0);
    expect(result.tokenExpired).toBe(true);
    expect(result.failures).toHaveLength(1);
    expect(result.failures[0].code).toBe('TOKEN_EXPIRED');
    expect(result.failures[0].error).toMatch(/sesión de Google venció/i);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(hasActiveGoogleToken()).toBe(false);
    expect(isGoogleTokenExpired()).toBe(true);
  });

  it('archives 512x512 JPEG photos via PhotoStore and pushes them with people.updateContactPhoto', async () => {
    setupGoogleTokenMock((config) => () => {
      config.callback({ access_token: 'photo-token', expires_in: 3600 });
    });
    await requestGoogleAccessToken('client.apps.googleusercontent.com');

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          person: {
            resourceName: 'people/c100',
            etag: 'etag-after-photo',
            photos: [{ url: 'https://lh3.googleusercontent.com/new-avatar.jpg', default: false }],
          },
        }),
        { status: 200 },
      ),
    );

    const photoStore = new InMemoryPhotoStore();
    const contact = makeGoogleContact({
      id: 'people/c100',
      etag: 'etag-before-photo',
      givenName: 'Sofía',
      familyName: 'Méndez',
    });

    const result = await archiveAndUploadContactPhoto({
      contact,
      photoBytes: VALID_JPEG_BYTES,
      photoDataUrl: VALID_JPEG_DATA_URL,
      width: 512,
      height: 512,
      userId: 'uid-sofia',
      photoStore,
      clientId: 'client.apps.googleusercontent.com',
      uploadToGoogle: true,
    });

    expect(result.uploadedToGoogle).toBe(true);
    expect(result.archivedPhoto.contactId).toBe('people_c100');
    expect(result.updatedContact.etag).toBe('etag-after-photo');
    expect(result.updatedContact.photoUrl).toBe('https://lh3.googleusercontent.com/new-avatar.jpg');
    expect(await photoStore.get('uid-sofia', 'photo-people_c100')).not.toBeNull();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0]?.[0])).toBe(
      'https://people.googleapis.com/v1/people/c100:updateContactPhoto',
    );
    expect(fetchSpy.mock.calls[0]?.[1]?.method).toBe('PATCH');
  });

  it('rejects malformed Google resource names and missing GIS / blank Client ID', async () => {
    expect(() => requestGoogleAccessToken('client-id')).toThrow(/Google Identity Services/);

    setupGoogleTokenMock((config) => () => {
      config.callback({ access_token: 'safe-token', expires_in: 3600 });
    });
    expect(() => requestGoogleAccessToken('   ')).toThrow(/Client ID/);

    await requestGoogleAccessToken('client.apps.googleusercontent.com');
    const badContact = makeGoogleContact({
      id: 'people/../../evil',
      resourceName: 'people/../../evil',
      givenName: 'Bad',
    });
    const result = await applyGoogleDiffs(
      [{ id: badContact.id, name: 'Bad', containerName: 'Google Contacts', action: 'update', changes: ['Notas'] }],
      [badContact],
      'client.apps.googleusercontent.com',
    );
    expect(result.failures[0]?.code).toBe('INVALID_RESOURCE');
  });

  it('silently refreshes on 401 without leaking tokens, filters invalid resources/social CDNs, and handles partial batch conflicts', async () => {
    let tokenCalls = 0;
    setupGoogleTokenMock((config) => () => {
      tokenCalls += 1;
      config.callback({ access_token: `secret-token-${tokenCalls}`, expires_in: 3600 });
    });
    await requestGoogleAccessToken('client.apps.googleusercontent.com');

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: 401 } }), { status: 401 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            connections: [
              { resourceName: 'people/../../traversal', names: [{ givenName: 'Evil' }] },
              {
                resourceName: 'people/c1',
                etag: 'etag-1',
                names: [{ givenName: 'Ana', familyName: 'Pérez' }],
                photos: [
                  { url: 'https://scontent.cdninstagram.com/v/t51/avatar.jpg', default: false },
                ],
              },
              {
                resourceName: 'people/c2',
                etag: 'etag-2',
                names: [{ givenName: 'Bruno', familyName: 'Díaz' }],
                photos: [{ url: 'https://pbs.twimg.com/profile_images/1/pic.jpg', default: false }],
              },
            ],
          }),
          { status: 200 },
        ),
      );

    const pulled = await pullGoogleContacts('client.apps.googleusercontent.com');
    expect(pulled).toHaveLength(2);
    expect(pulled[0]?.photoUrl).toBeNull();
    expect(pulled[1]?.photoUrl).toBeNull();
    expect(tokenCalls).toBe(2);
    for (const [url] of fetchSpy.mock.calls) {
      expect(String(url)).not.toContain('secret-token-');
    }

    // Partial batch push: first contact updates and deletes photo, second hits 412 conflict.
    const edited: Contact[] = [
      { ...pulled[0]!, photoRemoved: true },
      { ...pulled[1]!, notes: 'Cambio local' },
    ];
    const diffs = computePendingDiffs(edited, pulled);

    fetchSpy
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ resourceName: 'people/c1', etag: 'etag-1-updated' }), {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ person: { resourceName: 'people/c1', etag: 'etag-1-no-photo' } }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 412, message: 'Precondition Failed' } }), {
          status: 412,
        }),
      );

    const pushResult = await applyGoogleDiffs(diffs, edited, 'client.apps.googleusercontent.com');
    expect(pushResult.applied).toBe(1);
    expect(pushResult.appliedIds).toEqual(['people/c1']);
    expect(pushResult.updatedContactsById.get('people/c1')).toMatchObject({
      etag: 'etag-1-no-photo',
      photoUrl: null,
      photoRemoved: false,
    });
    expect(pushResult.hasConflicts).toBe(true);
    expect(pushResult.failures).toHaveLength(1);
    expect(pushResult.failures[0]).toMatchObject({
      id: 'people/c2',
      code: 'ETAG_CONFLICT',
    });
    expect(pushResult.failures[0]?.error).not.toContain('secret-token-');
  });

  it('invalidates the in-memory OAuth token when Drive returns 401 or silent refresh requires interaction', async () => {
    let callCount = 0;
    setupGoogleTokenMock((config) => () => {
      callCount += 1;
      if (callCount === 1) {
        config.callback({ access_token: 'drive-revoked-token', expires_in: 3600 });
      } else {
        config.callback({ error: 'interaction_required' });
      }
    });

    await requestGoogleAccessToken('client.apps.googleusercontent.com');
    expect(hasActiveGoogleToken()).toBe(true);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 401, message: 'Invalid Credentials' } }), {
        status: 401,
      }),
    );

    const driveStore = createGoogleDrivePhotoStore('client.apps.googleusercontent.com');
    const contact = makeGoogleContact({ id: 'people/c1', givenName: 'Ana', familyName: 'Pérez' });

    await expect(
      archiveAndUploadContactPhoto({
        contact,
        photoBytes: VALID_JPEG_BYTES,
        photoDataUrl: VALID_JPEG_DATA_URL,
        width: 512,
        height: 512,
        userId: 'uid-ana',
        photoStore: driveStore,
        clientId: 'client.apps.googleusercontent.com',
        uploadToGoogle: true,
      }),
    ).rejects.toMatchObject({ code: 'TOKEN_EXPIRED', status: 401 });

    expect(hasActiveGoogleToken()).toBe(false);
    expect(isGoogleTokenExpired()).toBe(true);

    await expect(
      requestGoogleAccessToken('client.apps.googleusercontent.com', { prompt: '' }),
    ).rejects.toBeInstanceOf(GoogleApiError);
    expect(isGoogleTokenExpired()).toBe(true);
  });

  it('deduplicates concurrent OAuth token requests and settles pending requests cleanly on sign-out', async () => {
    const callbacks: Array<(response: { access_token?: string; expires_in?: number }) => void> = [];
    const requestSpy = vi.fn();
    window.google = {
      accounts: {
        oauth2: {
          initTokenClient: vi.fn((config) => {
            callbacks.push(config.callback);
            return { requestAccessToken: requestSpy };
          }),
          revoke: vi.fn((_token, done) => done()),
        },
      },
    };

    const firstPromise = requestGoogleAccessToken('client.apps.googleusercontent.com');
    const secondPromise = requestGoogleAccessToken('client.apps.googleusercontent.com');
    expect(firstPromise).toBe(secondPromise);
    expect(requestSpy).toHaveBeenCalledTimes(1);

    callbacks[0]?.({ access_token: 'deduped-token', expires_in: Number.NaN });
    await expect(firstPromise).resolves.toBe('deduped-token');
    expect(hasActiveGoogleToken()).toBe(true);

    // Pending token request rejects cleanly if user signs out mid-flow.
    const pendingBeforeSignOut = requestGoogleAccessToken('client.apps.googleusercontent.com');
    signOutGoogle();
    await expect(pendingBeforeSignOut).rejects.toThrow(/cerró la sesión/i);
    expect(hasActiveGoogleToken()).toBe(false);
  });

  it('maps inferred sibling and in-law relations into Google pending diffs and People API payloads', async () => {
    setupGoogleTokenMock((config) => () => {
      config.callback({ access_token: 'inlaw-sync-token', expires_in: 3600 });
    });
    await requestGoogleAccessToken('client.apps.googleusercontent.com');

    const baseline: Contact[] = [
      makeGoogleContact({
        id: 'people/parent',
        etag: 'etag-p1',
        givenName: 'Carlos',
        familyName: 'Ríos',
        gender: 'male',
      }),
      makeGoogleContact({
        id: 'people/martin',
        etag: 'etag-m1',
        givenName: 'Martín',
        familyName: 'Ríos',
        gender: 'male',
      }),
      makeGoogleContact({
        id: 'people/clara',
        etag: 'etag-c1',
        givenName: 'Clara',
        familyName: 'Ríos',
        gender: 'female',
      }),
      makeGoogleContact({
        id: 'people/sofia',
        etag: 'etag-s1',
        givenName: 'Sofía',
        familyName: 'Méndez',
        gender: 'female',
      }),
    ];

    const step1 = upsertBidirectionalEdge(baseline, [], {
      fromId: 'people/parent',
      toId: 'people/martin',
      fromLabel: 'child',
      toLabel: 'parent',
    });
    const step2 = upsertBidirectionalEdge(step1.contacts, step1.edges, {
      fromId: 'people/martin',
      toId: 'people/sofia',
      fromLabel: 'spouse',
      toLabel: 'spouse',
    });
    const step3 = upsertBidirectionalEdge(step2.contacts, step2.edges, {
      fromId: 'people/parent',
      toId: 'people/clara',
      fromLabel: 'child',
      toLabel: 'parent',
    });

    const diffs = computePendingDiffs(step3.contacts, baseline);
    expect(diffs.map((diff) => diff.id).sort()).toEqual([
      'people/clara',
      'people/martin',
      'people/parent',
      'people/sofia',
    ]);

    const sofiaPatch = buildGooglePatchBody(
      step3.contacts.find((contact) => contact.id === 'people/sofia')!,
    );
    expect(sofiaPatch.relations).toEqual(
      expect.arrayContaining([
        { person: 'Martín Ríos', type: 'spouse' },
        { person: 'Clara Ríos', type: 'Cuñada' },
      ]),
    );

    const parsedBack = mapGooglePersonToContact({
      resourceName: 'people/sofia',
      etag: 'etag-s2',
      names: [{ givenName: 'Sofía', familyName: 'Méndez' }],
      relations: [
        { type: 'Cuñada', person: 'Clara Ríos' },
        { type: 'Hermano/a', person: 'Alex Méndez' },
      ],
    });
    expect(parsedBack.relations).toEqual([
      { label: 'sisterInLaw', value: 'Clara Ríos' },
      { label: 'sibling', value: 'Alex Méndez' },
    ]);
  });

  it('seeds an in-memory Google access token from Firebase Auth without web storage, supports pull/Drive without a GIS clientId, and rejects malformed tokens', async () => {
    expect(seedGoogleAccessToken('')).toBe(false);
    expect(seedGoogleAccessToken('   ')).toBe(false);
    expect(seedGoogleAccessToken('bad\r\nX-Injected: 1')).toBe(false);
    expect(seedGoogleAccessToken('token with space')).toBe(false);
    expect(hasActiveGoogleToken()).toBe(false);

    expect(seedGoogleAccessToken('firebase-unified-token')).toBe(true);
    expect(hasActiveGoogleToken()).toBe(true);
    expect(getGoogleSessionStatus().grantedScopes).toEqual([
      GOOGLE_PEOPLE_SCOPE,
      GOOGLE_DRIVE_FILE_SCOPE,
    ]);
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            connections: [
              {
                resourceName: 'people/u1',
                etag: 'etag-u1',
                names: [{ givenName: 'Lucía', familyName: 'Castro' }],
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 401, message: 'Invalid Credentials' } }), {
          status: 401,
        }),
      );

    const pulled = await pullGoogleContacts();
    expect(pulled).toHaveLength(1);
    expect(pulled[0]?.givenName).toBe('Lucía');
    const requestHeaders = fetchSpy.mock.calls[0]?.[1]?.headers;
    expect(requestHeaders).toBeInstanceOf(Headers);
    expect((requestHeaders as Headers).get('Authorization')).toBe(
      'Bearer firebase-unified-token',
    );

    // Without a GIS clientId, a 401 cleanly marks the session expired and throws TOKEN_EXPIRED.
    await expect(pullGoogleContacts()).rejects.toMatchObject({
      code: 'TOKEN_EXPIRED',
    });
    expect(hasActiveGoogleToken()).toBe(false);
    expect(isGoogleTokenExpired()).toBe(true);

    // Re-seeding restores the in-memory session and signOutGoogle clears it completely.
    expect(seedGoogleAccessToken('firebase-unified-token-2')).toBe(true);
    expect(hasActiveGoogleToken()).toBe(true);
    signOutGoogle();
    expect(hasActiveGoogleToken()).toBe(false);
    expect(isGoogleTokenExpired()).toBe(false);
  });

  it('distinguishes Google PROFILE-only photos from CONTACT photos for Apple CardDAV sync', () => {
    const profileOnly = mapGooglePersonToContact({
      resourceName: 'people/c-profile',
      names: [{ givenName: 'Sofía', familyName: 'Méndez' }],
      photos: [
        {
          url: 'https://lh3.googleusercontent.com/profile-avatar.jpg',
          default: false,
          metadata: { primary: true, source: { type: 'PROFILE', id: '123' } },
        },
      ],
    });
    expect(profileOnly.photoUrl).toBe('https://lh3.googleusercontent.com/profile-avatar.jpg');
    expect(profileOnly.photoSource).toBe('profile');
    expect(isGoogleProfileOnlyPhoto(profileOnly)).toBe(true);

    const domainProfileOnly = mapGooglePersonToContact({
      resourceName: 'people/c-domain',
      names: [{ givenName: 'Mateo', familyName: 'Ríos' }],
      photos: [
        {
          url: 'https://lh3.googleusercontent.com/domain-avatar.jpg',
          default: false,
          metadata: { source: { type: 'DOMAIN_PROFILE' } },
        },
      ],
    });
    expect(domainProfileOnly.photoSource).toBe('profile');
    expect(isGoogleProfileOnlyPhoto(domainProfileOnly)).toBe(true);

    const contactPhoto = mapGooglePersonToContact({
      resourceName: 'people/c-contact',
      names: [{ givenName: 'Martín', familyName: 'Ríos' }],
      photos: [
        {
          url: 'https://lh3.googleusercontent.com/profile-secondary.jpg',
          default: false,
          metadata: { source: { type: 'PROFILE' } },
        },
        {
          url: 'https://lh3.googleusercontent.com/contact-saved.jpg',
          default: false,
          metadata: { source: { type: 'CONTACT' } },
        },
      ],
    });
    expect(contactPhoto.photoUrl).toBe('https://lh3.googleusercontent.com/contact-saved.jpg');
    expect(contactPhoto.photoSource).toBe('contact');
    expect(isGoogleProfileOnlyPhoto(contactPhoto)).toBe(false);

    const defaultContactWithRealProfile = mapGooglePersonToContact({
      resourceName: 'people/c-mixed',
      names: [{ givenName: 'Ana', familyName: 'Pérez' }],
      photos: [
        {
          url: 'https://lh3.googleusercontent.com/default-contact.jpg',
          default: true,
          metadata: { source: { type: 'CONTACT' } },
        },
        {
          url: 'https://lh3.googleusercontent.com/real-profile.jpg',
          default: false,
          metadata: { source: { type: 'PROFILE' } },
        },
      ],
    });
    expect(defaultContactWithRealProfile.photoUrl).toBe(
      'https://lh3.googleusercontent.com/real-profile.jpg',
    );
    expect(defaultContactWithRealProfile.photoSource).toBe('profile');
    expect(isGoogleProfileOnlyPhoto(defaultContactWithRealProfile)).toBe(true);
  });

  it('promotes a single Google PROFILE photo by fetching, cropping, archiving in PhotoStore, and uploading to Google Contacts', async () => {
    expect(seedGoogleAccessToken('promote-token-1')).toBe(true);
    const photoStore = new InMemoryPhotoStore();
    const contact = makeGoogleContact({
      id: 'people/c-promote-1',
      givenName: 'Sofía',
      familyName: 'Méndez',
      photoUrl: 'https://lh3.googleusercontent.com/profile-1.jpg',
      photoSource: 'profile',
    });

    const fetchImage = vi.fn(async () => new Blob([VALID_JPEG_BYTES], { type: 'image/jpeg' }));
    const cropPhoto = vi.fn(async () => ({
      bytes: VALID_JPEG_BYTES,
      dataUrl: VALID_JPEG_DATA_URL,
      mimeType: 'image/jpeg' as const,
      width: 512,
      height: 512,
      byteLength: VALID_JPEG_BYTES.byteLength,
    }));

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          person: {
            etag: 'etag-promoted-1',
            photos: [
              {
                url: 'https://lh3.googleusercontent.com/contact-card-1.jpg',
                default: false,
                metadata: { source: { type: 'CONTACT' } },
              },
            ],
          },
        }),
        { status: 200 },
      ),
    );

    const result = await promoteGoogleProfilePhoto({
      contact,
      userId: 'uid-promote',
      photoStore,
      fetchImage,
      cropPhoto,
    });

    expect(fetchImage).toHaveBeenCalledWith('https://lh3.googleusercontent.com/profile-1.jpg');
    expect(cropPhoto).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://people.googleapis.com/v1/people/c-promote-1:updateContactPhoto',
      expect.objectContaining({ method: 'PATCH' }),
    );
    expect(result.updatedContact.photoSource).toBe('contact');
    expect(result.updatedContact.etag).toBe('etag-promoted-1');
    expect(result.updatedContact.photoUrl).toBe(
      'https://lh3.googleusercontent.com/contact-card-1.jpg',
    );
    expect(await photoStore.listByUser('uid-promote')).toHaveLength(1);
  });

  it('handles partial failures and token expiration cleanly during bulk PROFILE photo promotion', async () => {
    expect(seedGoogleAccessToken('bulk-promote-token')).toBe(true);
    const photoStore = new InMemoryPhotoStore();
    const contacts: Contact[] = [
      makeGoogleContact({
        id: 'people/c1',
        givenName: 'Ana',
        familyName: 'Pérez',
        photoUrl: 'https://lh3.googleusercontent.com/p1.jpg',
        photoSource: 'profile',
      }),
      makeGoogleContact({
        id: 'people/c2',
        givenName: 'Bruno',
        familyName: 'Díaz',
        photoUrl: 'https://lh3.googleusercontent.com/p2.jpg',
        photoSource: 'profile',
      }),
      makeGoogleContact({
        id: 'people/c3',
        givenName: 'Clara',
        familyName: 'Ríos',
        photoUrl: 'https://lh3.googleusercontent.com/already-contact.jpg',
        photoSource: 'contact',
      }),
    ];

    const fetchImage = vi
      .fn<(url: string) => Promise<Blob>>()
      .mockResolvedValueOnce(new Blob([VALID_JPEG_BYTES], { type: 'image/jpeg' }))
      .mockRejectedValueOnce(new Error('No se pudo descargar la foto desde el servidor remoto (bloqueo CORS o error de red).'));
    const cropPhoto = vi.fn(async () => ({
      bytes: VALID_JPEG_BYTES,
      dataUrl: VALID_JPEG_DATA_URL,
      mimeType: 'image/jpeg' as const,
      width: 512,
      height: 512,
      byteLength: VALID_JPEG_BYTES.byteLength,
    }));

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          person: {
            etag: 'etag-c1-new',
            photos: [{ url: 'https://lh3.googleusercontent.com/c1-contact.jpg', default: false }],
          },
        }),
        { status: 200 },
      ),
    );

    const progressEvents: Array<{ completed: number; total: number; currentContactName: string }> = [];
    const partialResult = await promoteGoogleProfilePhotosBulk({
      contacts,
      userId: 'uid-bulk',
      photoStore,
      fetchImage,
      cropPhoto,
      onProgress: (progress) => progressEvents.push(progress),
    });

    expect(partialResult.promotedCount).toBe(1);
    expect(partialResult.updatedContactsById.get('people/c1')?.photoSource).toBe('contact');
    expect(partialResult.failures).toHaveLength(1);
    expect(partialResult.failures[0]).toMatchObject({
      id: 'people/c2',
      name: 'Bruno Díaz',
    });
    expect(partialResult.tokenExpired).toBe(false);
    expect(progressEvents).toEqual([
      { completed: 0, total: 2, currentContactName: 'Ana Pérez' },
      { completed: 1, total: 2, currentContactName: 'Bruno Díaz' },
    ]);

    // Token expiration mid-bulk stops immediately and flags tokenExpired.
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 401, message: 'Invalid Credentials' } }), {
        status: 401,
      }),
    );
    const expiredFetchImage = vi.fn(async () => new Blob([VALID_JPEG_BYTES], { type: 'image/jpeg' }));
    const expiredResult = await promoteGoogleProfilePhotosBulk({
      contacts: [contacts[0], contacts[1]],
      userId: 'uid-bulk',
      photoStore,
      fetchImage: expiredFetchImage,
      cropPhoto,
    });
    expect(expiredResult.tokenExpired).toBe(true);
    expect(expiredResult.promotedCount).toBe(0);
    expect(expiredResult.failures).toHaveLength(1);
    expect(expiredResult.failures[0]?.code).toBe('TOKEN_EXPIRED');
    expect(expiredFetchImage).toHaveBeenCalledTimes(1);
  });
});
