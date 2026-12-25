import { beforeEach, describe, expect, it } from 'vitest';
import {
  CONTACT_GENDERS_STORAGE_KEY,
  loadLocalContactGenders,
  saveLocalContactGenders,
} from '../adapters/contactGenderStorage';
import { hydrateGraphDataset } from '../hooks/graphHydration';
import { buildGooglePatchBody, mapGooglePersonToContact } from '../integrations/googleContacts';
import { reconcileInferredFamilyEdges } from './familyInference';
import { computePendingDiffs } from './graph';
import { fromGoogleRelationType, toGoogleRelationType } from './relations';
import type { Contact, RelationshipEdge } from './types';
import { exportContactsToVCard, parseVCardText } from './vcard';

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

describe('issue #24 zero-context verification edge cases', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('infers half-siblings and their in-laws accurately without creating non-sibling transitive links', () => {
    const contacts: Contact[] = [
      makeContact({ id: 'p1', givenName: 'Parent', familyName: 'One', gender: 'male' }),
      makeContact({ id: 'p2', givenName: 'Parent', familyName: 'Two', gender: 'female' }),
      makeContact({ id: 'a', givenName: 'Ana', familyName: 'Uno', gender: 'female' }),
      makeContact({ id: 'b', givenName: 'Bruno', familyName: 'Uno', gender: 'male' }),
      makeContact({ id: 'c', givenName: 'Clara', familyName: 'Dos', gender: 'female' }),
      makeContact({ id: 'sp-a', givenName: 'Diego', familyName: 'Paz', gender: 'male' }),
      makeContact({ id: 'sp-b', givenName: 'Elena', familyName: 'Gil', gender: 'female' }),
    ];

    const manualEdges: RelationshipEdge[] = [
      { id: 'e1', fromId: 'p1', toId: 'a', fromLabel: 'Hija', toLabel: 'father' },
      { id: 'e2', fromId: 'p1', toId: 'b', fromLabel: 'Hijo', toLabel: 'father' },
      { id: 'e3', fromId: 'p2', toId: 'b', fromLabel: 'Hijo', toLabel: 'mother' },
      { id: 'e4', fromId: 'p2', toId: 'c', fromLabel: 'Hija', toLabel: 'mother' },
      { id: 'e5', fromId: 'a', toId: 'sp-a', fromLabel: 'spouse', toLabel: 'spouse' },
      { id: 'e6', fromId: 'b', toId: 'sp-b', fromLabel: 'spouse', toLabel: 'spouse' },
    ];

    const reconciled = reconcileInferredFamilyEdges(contacts, manualEdges);
    const inferred = reconciled.filter((edge) => edge.origin === 'inferred');

    const pairKeys = inferred.map((edge) => [edge.fromId, edge.toId].sort().join('::')).sort();
    // Siblings: a::b, b::c (NOT a::c).
    // In-laws: b::sp-a (via a::b), a::sp-b (via a::b), c::sp-b (via b::c). NOT c::sp-a!
    expect(pairKeys).toEqual(['a::b', 'a::sp-b', 'b::c', 'b::sp-a', 'c::sp-b']);
  });

  it('produces zero pending Google diffs when re-hydrating already-synced sibling and in-law relations', () => {
    const contactsFromGoogle: Contact[] = [
      mapGooglePersonToContact({
        resourceName: 'people/p1',
        etag: 'e1',
        names: [{ givenName: 'Carlos', familyName: 'Ríos' }],
        relations: [
          { type: 'Hijo', person: 'Martín Ríos' },
          { type: 'Hija', person: 'Clara Ríos' },
        ],
      }),
      mapGooglePersonToContact({
        resourceName: 'people/m1',
        etag: 'e2',
        names: [{ givenName: 'Martín', familyName: 'Ríos' }],
        relations: [
          { type: 'father', person: 'Carlos Ríos' },
          { type: 'spouse', person: 'Sofía Méndez' },
          { type: 'sister', person: 'Clara Ríos' },
        ],
      }),
      mapGooglePersonToContact({
        resourceName: 'people/c1',
        etag: 'e3',
        names: [{ givenName: 'Clara', familyName: 'Ríos' }],
        relations: [
          { type: 'father', person: 'Carlos Ríos' },
          { type: 'brother', person: 'Martín Ríos' },
          { type: 'Cuñada', person: 'Sofía Méndez' },
        ],
      }),
      mapGooglePersonToContact({
        resourceName: 'people/s1',
        etag: 'e4',
        names: [{ givenName: 'Sofía', familyName: 'Méndez' }],
        relations: [
          { type: 'spouse', person: 'Martín Ríos' },
          { type: 'Cuñada', person: 'Clara Ríos' },
        ],
      }),
    ];

    const hydrated = hydrateGraphDataset(contactsFromGoogle, undefined, undefined, {
      'people/p1': 'male',
      'people/m1': 'male',
      'people/c1': 'female',
      'people/s1': 'female',
    });

    expect(hydrated.edges).toHaveLength(5);
    expect(computePendingDiffs(hydrated.contacts, hydrated.sanitizedRawContacts)).toEqual([]);
  });

  it('does not collide with Object.prototype keys in relation mapping, vCard round-trips, or Google patch payloads', () => {
    for (const dangerousLabel of ['constructor', '__proto__', 'toString', 'valueOf']) {
      expect(toGoogleRelationType(dangerousLabel)).toBe(dangerousLabel);
      expect(fromGoogleRelationType(dangerousLabel)).toBe(dangerousLabel);
    }

    const contact = makeContact({
      id: 'people/c1',
      givenName: 'Ana',
      familyName: 'Pérez',
      relations: [
        { label: 'constructor', value: 'Bruno Díaz' },
        { label: '__proto__', value: 'Clara Gil' },
      ],
    });

    const patchBody = buildGooglePatchBody(contact);
    expect(patchBody.relations).toEqual([
      { person: 'Bruno Díaz', type: 'constructor' },
      { person: 'Clara Gil', type: '__proto__' },
    ]);

    const exportedVcf = exportContactsToVCard([contact]);
    expect(exportedVcf).toContain('X-ABLabel:constructor');
    expect(exportedVcf).toContain('X-ABLabel:__proto__');
    expect(exportedVcf).not.toContain('function Object');
    expect(exportedVcf).not.toContain('[object Object]');

    const [parsed] = parseVCardText(exportedVcf);
    expect(parsed.relations).toEqual([
      { label: 'constructor', value: 'Bruno Díaz' },
      { label: '__proto__', value: 'Clara Gil' },
    ]);
  });

  it('ignores prototype-polluting keys in contactGenderStorage localStorage reads and writes', () => {
    window.localStorage.setItem(
      CONTACT_GENDERS_STORAGE_KEY,
      '{"__proto__":"male","constructor":"female","prototype":"neutral","c1":"male"}',
    );
    const loaded = loadLocalContactGenders();
    expect(loaded).toEqual({ c1: 'male' });
    expect(Object.prototype.hasOwnProperty.call(loaded, 'constructor')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(loaded, 'prototype')).toBe(false);

    // Clearing an Object.prototype key name should not mark storage dirty or write back.
    window.localStorage.clear();
    saveLocalContactGenders({ toString: undefined, constructor: undefined });
    expect(window.localStorage.getItem(CONTACT_GENDERS_STORAGE_KEY)).toBeNull();
  });
});
