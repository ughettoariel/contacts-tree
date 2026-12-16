import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GOOGLE_PEOPLE_SCOPE,
  hasActiveGoogleToken,
  mapGooglePersonToContact,
  pullGoogleContacts,
  requestGoogleAccessToken,
  resetGoogleSessionForTests,
  signOutGoogle,
} from './googleContacts';

describe('Google Contacts People API integration', () => {
  beforeEach(() => {
    resetGoogleSessionForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete window.google;
  });

  it('maps Google People API payloads into Contact records with relations and non-default photos', () => {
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
  });

  it('requests an in-memory OAuth token, pulls paginated contacts, and revokes on sign-out', async () => {
    const revokeSpy = vi.fn((_token: string, done: () => void) => done());
    window.google = {
      accounts: {
        oauth2: {
          initTokenClient: vi.fn((config) => {
            expect(config.scope).toBe(GOOGLE_PEOPLE_SCOPE);
            return {
              requestAccessToken: () => {
                config.callback({ access_token: 'mem-token-123', expires_in: 3600 });
              },
            };
          }),
          revoke: revokeSpy,
        },
      },
    };

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            connections: [
              {
                resourceName: 'people/c1',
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

    const contacts = await pullGoogleContacts('test-client-id.apps.googleusercontent.com');
    expect(contacts).toHaveLength(2);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(fetchSpy.mock.calls[1]?.[0]).toContain('pageToken=page-2');

    signOutGoogle();
    expect(hasActiveGoogleToken()).toBe(false);
    expect(revokeSpy).toHaveBeenCalledWith('mem-token-123', expect.any(Function));
  });

  it('rejects cleanly when Google Identity Services is missing or Client ID is blank', () => {
    expect(() => requestGoogleAccessToken('client-id')).toThrow(/Google Identity Services/);

    window.google = {
      accounts: {
        oauth2: {
          initTokenClient: vi.fn(),
        },
      },
    };
    expect(() => requestGoogleAccessToken('   ')).toThrow(/Client ID/);
  });
});
