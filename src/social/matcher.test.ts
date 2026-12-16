import { describe, expect, it } from 'vitest';
import type { VerifiedSocialLinksMap } from '../adapters';
import type { Contact } from '../core';
import { buildSocialMatchSuggestions, createSocialSuggestionId } from './matcher';
import type { ParsedSocialProfile } from './types';

function makeContact(overrides: Partial<Contact>): Contact {
  return {
    id: 'c-default',
    containerName: 'Google',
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

describe('social matching engine', () => {
  it('scores deterministic URL, email, and handle matches ahead of accent-normalized fuzzy name matches', () => {
    const contacts: Contact[] = [
      makeContact({
        id: 'c-martin',
        givenName: 'Martín',
        familyName: 'Ríos',
        organizationName: 'Estudio Sur',
        emails: [{ label: 'work', value: 'martin.rios@estudiosur.ar' }],
        notes: 'Perfil público: https://www.instagram.com/martin_rios_ok',
      }),
      makeContact({
        id: 'c-sofia',
        givenName: 'Sofía',
        familyName: 'Méndez',
        organizationName: 'Clínica Norte',
      }),
      makeContact({
        id: 'c-lucia',
        givenName: 'Lucía',
        familyName: 'Fernández',
      }),
    ];

    const existingLinks: VerifiedSocialLinksMap = {
      'c-sofia': [
        {
          platform: 'github',
          handle: 'sofimendez',
          url: 'https://github.com/sofimendez',
          verifiedAt: '2026-12-16T00:00:00.000Z',
        },
      ],
    };

    const profiles: ParsedSocialProfile[] = [
      {
        platform: 'instagram',
        handle: 'martin_rios_ok',
        displayName: 'Martin',
        url: 'https://www.instagram.com/martin_rios_ok',
      },
      {
        platform: 'linkedin',
        handle: 'martin-rios-ar',
        displayName: 'Martin Rios',
        url: 'https://www.linkedin.com/in/martin-rios-ar',
        email: 'martin.rios@estudiosur.ar',
        company: 'Estudio Sur',
      },
      {
        platform: 'x',
        handle: 'sofimendez',
        displayName: 'Sofi',
        url: 'https://x.com/sofimendez',
      },
      {
        platform: 'facebook',
        handle: 'Lucia Fernandez Lopez',
        displayName: 'Lucia Fernandez Lopez',
        url: 'https://www.facebook.com/search/people/?q=Lucia%20Fernandez%20Lopez',
      },
      {
        platform: 'instagram',
        handle: 'completely_unrelated_account_999',
        displayName: 'Cuenta Ajena',
        url: 'https://www.instagram.com/completely_unrelated_account_999',
      },
    ];

    const suggestions = buildSocialMatchSuggestions(contacts, profiles, existingLinks);

    expect(suggestions).toHaveLength(4);
    expect(suggestions[0]).toMatchObject({
      contactId: 'c-martin',
      reason: 'exact-url',
      score: 1,
    });
    expect(suggestions[1]).toMatchObject({
      contactId: 'c-martin',
      reason: 'exact-email',
    });
    expect(suggestions[1].score).toBeGreaterThanOrEqual(0.98);
    expect(suggestions[2]).toMatchObject({
      contactId: 'c-sofia',
      reason: 'exact-handle',
      score: 0.96,
    });
    expect(suggestions[3]).toMatchObject({
      contactId: 'c-lucia',
      reason: 'fuzzy-name',
    });
  });

  it('skips already linked profiles and dismissed suggestions without mutating contacts', () => {
    const contacts: Contact[] = [
      makeContact({
        id: 'c-paula',
        givenName: 'Paula',
        familyName: 'Gómez',
      }),
    ];

    const linkedProfile: ParsedSocialProfile = {
      platform: 'instagram',
      handle: 'paula_gomez',
      displayName: 'Paula Gomez',
      url: 'https://www.instagram.com/paula_gomez',
    };
    const dismissableProfile: ParsedSocialProfile = {
      platform: 'facebook',
      handle: 'Paula Gomez',
      displayName: 'Paula Gomez',
      url: 'https://www.facebook.com/search/people/?q=Paula%20Gomez',
    };

    const existingLinks: VerifiedSocialLinksMap = {
      'c-paula': [
        {
          platform: 'instagram',
          handle: 'paula_gomez',
          url: 'https://www.instagram.com/paula_gomez',
          verifiedAt: '2026-12-16T00:00:00.000Z',
        },
      ],
    };

    const initialSuggestions = buildSocialMatchSuggestions(
      contacts,
      [linkedProfile, dismissableProfile],
      existingLinks,
    );
    expect(initialSuggestions).toHaveLength(1);
    expect(initialSuggestions[0].profile.platform).toBe('facebook');

    const dismissed = new Set([createSocialSuggestionId('c-paula', dismissableProfile)]);
    const afterDismiss = buildSocialMatchSuggestions(
      contacts,
      [linkedProfile, dismissableProfile],
      existingLinks,
      dismissed,
    );
    expect(afterDismiss).toEqual([]);
  });

  it('matches reversed accent-normalized names and handle-to-name patterns while ignoring synthetic X IDs', () => {
    const contacts: Contact[] = [
      makeContact({
        id: 'c-sofia',
        givenName: 'Sofía',
        familyName: 'Méndez',
      }),
      makeContact({
        id: 'c-martin',
        givenName: 'Martín',
        familyName: 'Ríos',
      }),
    ];
    const snapshotBefore = structuredClone(contacts);

    const profiles: ParsedSocialProfile[] = [
      {
        platform: 'facebook',
        handle: 'Rios Martin',
        displayName: 'Rios Martin',
        url: 'https://www.facebook.com/search/people/?q=Rios%20Martin',
      },
      {
        platform: 'instagram',
        handle: 'smendez',
        displayName: 'smendez',
        url: 'https://www.instagram.com/smendez',
      },
      {
        platform: 'x',
        handle: 'id:987654321',
        displayName: 'id:987654321',
        url: 'https://twitter.com/intent/user?user_id=987654321',
      },
    ];

    const suggestions = buildSocialMatchSuggestions(contacts, profiles, {});
    expect(suggestions).toHaveLength(2);
    expect(suggestions[0]).toMatchObject({
      contactId: 'c-martin',
      reason: 'exact-name',
      score: 0.93,
    });
    expect(suggestions[1]).toMatchObject({
      contactId: 'c-sofia',
      reason: 'handle-name',
      score: 0.78,
    });
    expect(contacts).toEqual(snapshotBefore);
  });

  it('does not re-suggest a profile already confirmed on another contact with a similar name', () => {
    const contacts: Contact[] = [
      makeContact({
        id: 'c-martin-1',
        givenName: 'Martín',
        familyName: 'Ríos',
      }),
      makeContact({
        id: 'c-martin-2',
        givenName: 'Martín',
        familyName: 'Ríos López',
      }),
    ];

    const profile: ParsedSocialProfile = {
      platform: 'instagram',
      handle: 'martin_rios',
      displayName: 'Martin Rios',
      url: 'https://www.instagram.com/martin_rios',
    };

    const existingLinks: VerifiedSocialLinksMap = {
      'c-martin-1': [
        {
          platform: 'instagram',
          handle: 'martin_rios',
          url: 'https://www.instagram.com/martin_rios',
          verifiedAt: '2026-12-16T00:00:00.000Z',
        },
      ],
    };

    expect(buildSocialMatchSuggestions(contacts, [profile], existingLinks)).toEqual([]);
  });
});
