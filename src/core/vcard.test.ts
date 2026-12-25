import { describe, expect, it, vi } from 'vitest';
import { createSampleGraphFixture } from '../test/fixtures';
import { getContactFullName, inferEdgesFromRelations } from './graph';
import type { Contact } from './types';
import {
  APPLE_RELATION_LABELS,
  exportContactsToVCard,
  exportContactsToVCardWithPhotos,
  MAX_VCARD_PHOTO_BASE64_CHARS,
  parseVCardText,
} from './vcard';

describe('Apple vCard (.vcf) import and export round-trip', () => {
  it('round-trips contacts with X-ABRELATEDNAMES, X-ABLabel, and inferred bidirectional edges', () => {
    const dataset = createSampleGraphFixture();
    const vcfText = exportContactsToVCard(dataset.contacts);

    expect(vcfText).toContain('BEGIN:VCARD');
    expect(vcfText).toContain(`item1.X-ABLabel:${APPLE_RELATION_LABELS.spouse}`);
    expect(vcfText).toContain('item1.X-ABRELATEDNAMES:Sofía Méndez');
    expect(vcfText).toContain('X-ABLabel:Hijo');
    expect(vcfText).toContain('X-ABLabel:Colega');
    expect(vcfText).toContain('X-ABLabel:Presentó a');

    const parsedContacts = parseVCardText(vcfText);
    expect(parsedContacts).toHaveLength(dataset.contacts.length);

    const parsedMartin = parsedContacts.find(
      (contact) => getContactFullName(contact) === 'Martín Ríos',
    );
    expect(parsedMartin).toBeDefined();
    expect(parsedMartin?.nickname).toBe('Tincho');
    expect(parsedMartin?.organizationName).toBe('Estudio Sur');
    expect(parsedMartin?.jobTitle).toBe('Director creativo');
    expect(parsedMartin?.birthday).toBe('1988-05-14');
    expect(parsedMartin?.phones[0]?.value).toBe('+54 9 11 4820-3109');
    expect(parsedMartin?.emails[0]?.value).toBe('martin@estudiosur.ar');
    expect(parsedMartin?.relations).toContainEqual({ label: 'spouse', value: 'Sofía Méndez' });
    expect(parsedMartin?.relations).toContainEqual({ label: 'Hijo', value: 'Mateo Ríos' });
    expect(parsedMartin?.relations).toContainEqual({ label: 'Colega', value: 'Julián Paz' });

    const inferredEdges = inferEdgesFromRelations(parsedContacts);
    expect(inferredEdges).toHaveLength(dataset.edges.length);

    const byId = new Map(parsedContacts.map((contact) => [contact.id, contact]));
    const coupleEdge = inferredEdges.find((edge) => {
      const names = [
        getContactFullName(byId.get(edge.fromId)),
        getContactFullName(byId.get(edge.toId)),
      ].sort();
      return names[0] === 'Martín Ríos' && names[1] === 'Sofía Méndez';
    });
    expect(coupleEdge).toMatchObject({ fromLabel: 'spouse', toLabel: 'spouse' });
  });

  it('escapes and unescapes special vCard characters, folded lines, and embedded base64 photos', () => {
    const fakeJpegBase64 = 'A'.repeat(64);
    const contact: Contact = {
      id: 'special-1',
      containerName: 'Apple vCard',
      givenName: 'Ana; María',
      familyName: 'De la Cruz, Jr.',
      nickname: 'Ani',
      organizationName: 'Estudio A;B',
      jobTitle: 'Socia, Diseño',
      birthday: '1991-04-05',
      phones: [{ label: 'mobile', value: '+54 9 11 1234-5678' }],
      emails: [{ label: 'home', value: 'ana@example.com' }],
      relations: [{ label: 'friend', value: 'Sofía, Méndez' }],
      photoUrl: null,
      photoBase64: `data:image/jpeg;base64,${fakeJpegBase64}`,
      photoRemoved: false,
      notes: 'Primera línea\nSegunda línea; con coma, y barra \\n literal',
    };

    const exported = exportContactsToVCard([contact]);
    const [parsed] = parseVCardText(exported);

    expect(parsed.givenName).toBe('Ana; María');
    expect(parsed.familyName).toBe('De la Cruz, Jr.');
    expect(parsed.organizationName).toBe('Estudio A;B');
    expect(parsed.jobTitle).toBe('Socia, Diseño');
    expect(parsed.notes).toBe('Primera línea\nSegunda línea; con coma, y barra \\n literal');
    expect(parsed.relations).toEqual([{ label: 'friend', value: 'Sofía, Méndez' }]);
    expect(parsed.photoBase64).toBe(`data:image/jpeg;base64,${fakeJpegBase64}`);
  });

  it('unfolds RFC folded lines and falls back to FN when N is absent', () => {
    const foldedVCard = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'FN:Lucía Fer',
      ' reira',
      'item1.TEL:+54 9 11 6291-4408',
      'item2.EMAIL:lucia@editorialnorte.ar',
      'item3.X-ABRELATEDNAMES:Sofía ',
      '\tMéndez',
      'item3.X-ABLabel:_$!<Friend>!$_',
      'END:VCARD',
    ].join('\r\n');

    const [parsed] = parseVCardText(foldedVCard);
    expect(parsed.givenName).toBe('Lucía');
    expect(parsed.familyName).toBe('Ferreira');
    expect(parsed.phones[0]?.value).toBe('+54 9 11 6291-4408');
    expect(parsed.emails[0]?.value).toBe('lucia@editorialnorte.ar');
    expect(parsed.relations).toEqual([{ label: 'friend', value: 'Sofía Méndez' }]);
  });

  it('omits yearless 0000 birthdays on export and ignores empty vCard blocks', () => {
    const contact: Contact = {
      id: 'bday-1',
      containerName: 'Apple vCard',
      givenName: 'Juan',
      familyName: 'Pérez',
      nickname: '',
      organizationName: '',
      jobTitle: '',
      birthday: '0000-05-14',
      phones: [],
      emails: [],
      relations: [],
      photoUrl: null,
      photoBase64: null,
      photoRemoved: false,
      notes: '',
    };

    const exported = exportContactsToVCard([contact]);
    expect(exported).not.toContain('BDAY:');
    expect(parseVCardText('BEGIN:VCARD\r\nVERSION:3.0\r\nEND:VCARD\r\n')).toEqual([]);
  });

  it('handles empty export, compact BDAY, PNG photos, custom Apple labels, and org-only cards', () => {
    expect(exportContactsToVCard([])).toBe('');

    const pngBase64 = `iVBOR${'B'.repeat(50)}`;
    const rawVCard = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'ORG:Estudio A\\;B;Diseño',
      'BDAY:19880514',
      `PHOTO;ENCODING=b;TYPE=PNG:${pngBase64}`,
      'item1.X-ABRELATEDNAMES:Martín Ríos',
      'item1.X-ABLabel:_$!<Padrino>!$_',
      'item2.X-ABRELATEDNAMES:Sofía Méndez',
      'END:VCARD',
      'BEGIN:VCARD',
      'VERSION:3.0',
      'N:Short;Photo;;;',
      'PHOTO;ENCODING=b;TYPE=JPEG:tooShort',
      'END:VCARD',
    ].join('\r\n');

    const parsed = parseVCardText(rawVCard);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].organizationName).toBe('Estudio A;B');
    expect(parsed[0].birthday).toBe('1988-05-14');
    expect(parsed[0].photoBase64).toBe(`data:image/png;base64,${pngBase64}`);
    expect(parsed[0].relations).toEqual([
      { label: 'Padrino', value: 'Martín Ríos' },
      { label: 'Relación', value: 'Sofía Méndez' },
    ]);
    expect(parsed[1].photoBase64).toBeNull();
  });

  it('rejects oversized vCard payloads and strips oversized embedded base64 photos', () => {
    const oversizedText = 'A'.repeat(25 * 1024 * 1024 + 1);
    expect(() => parseVCardText(oversizedText)).toThrow(/25 MB/);

    const hugePhotoBase64 = `/9j/${'A'.repeat(700_005)}`;
    const cardWithHugePhoto = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'N:Pérez;Ana;;;',
      `PHOTO;ENCODING=b;TYPE=JPEG:${hugePhotoBase64}`,
      'END:VCARD',
    ].join('\r\n');
    const [parsed] = parseVCardText(cardWithHugePhoto);
    expect(parsed.givenName).toBe('Ana');
    expect(parsed.photoBase64).toBeNull();
  });

  it('round-trips sibling and in-law relation labels through Apple vCard X-ABLabel', () => {
    const contact: Contact = {
      id: 'inlaw-1',
      containerName: 'Apple vCard',
      givenName: 'Clara',
      familyName: 'Ríos',
      nickname: '',
      organizationName: '',
      jobTitle: '',
      birthday: '',
      phones: [],
      emails: [],
      relations: [
        { label: 'sibling', value: 'Alex Ríos' },
        { label: 'brotherInLaw', value: 'Lucas Paz' },
        { label: 'sisterInLaw', value: 'Sofía Méndez' },
        { label: 'inLaw', value: 'Sam Cruz' },
      ],
      photoUrl: null,
      photoBase64: null,
      photoRemoved: false,
      notes: '',
    };

    const exported = exportContactsToVCard([contact]);
    expect(exported).toContain(`X-ABLabel:${APPLE_RELATION_LABELS.sibling}`);
    expect(exported).toContain(`X-ABLabel:${APPLE_RELATION_LABELS.brotherInLaw}`);
    expect(exported).toContain(`X-ABLabel:${APPLE_RELATION_LABELS.sisterInLaw}`);
    expect(exported).toContain(`X-ABLabel:${APPLE_RELATION_LABELS.inLaw}`);

    const [parsed] = parseVCardText(exported);
    expect(parsed.relations).toEqual([
      { label: 'sibling', value: 'Alex Ríos' },
      { label: 'brotherInLaw', value: 'Lucas Paz' },
      { label: 'sisterInLaw', value: 'Sofía Méndez' },
      { label: 'inLaw', value: 'Sam Cruz' },
    ]);

    const spanishVCard = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      'N:Ríos;Clara;;;',
      'item1.X-ABRELATEDNAMES:Sofía Méndez',
      'item1.X-ABLabel:Cuñada',
      'item2.X-ABRELATEDNAMES:Alex Ríos',
      'item2.X-ABLabel:Hermano/a',
      'END:VCARD',
    ].join('\r\n');
    const [parsedSpanish] = parseVCardText(spanishVCard);
    expect(parsedSpanish.relations).toEqual([
      { label: 'sisterInLaw', value: 'Sofía Méndez' },
      { label: 'sibling', value: 'Alex Ríos' },
    ]);
  });

  it('omits removed or oversized photos during synchronous vCard export', () => {
    const oversizedBase64 = `/9j/${'A'.repeat(MAX_VCARD_PHOTO_BASE64_CHARS + 10)}`;
    const removedContact: Contact = {
      id: 'removed-photo',
      containerName: 'Apple vCard',
      givenName: 'Ana',
      familyName: 'Pérez',
      nickname: '',
      organizationName: '',
      jobTitle: '',
      birthday: '',
      phones: [],
      emails: [],
      relations: [],
      photoUrl: null,
      photoBase64: `data:image/jpeg;base64,${'B'.repeat(64)}`,
      photoRemoved: true,
      notes: '',
    };
    const oversizedContact: Contact = {
      ...removedContact,
      id: 'oversized-photo',
      givenName: 'Bruno',
      photoRemoved: false,
      photoBase64: `data:image/jpeg;base64,${oversizedBase64}`,
    };

    const exported = exportContactsToVCard([removedContact, oversizedContact]);
    expect(exported).not.toContain('PHOTO;ENCODING=b;TYPE=JPEG:');
  });

  it('embeds remote photoUrl contacts as JPEG base64 in .vcf export with deterministic order and graceful fallback', async () => {
    const remotePhotoBase64 = `/9j/${'C'.repeat(60)}`;
    const localPhotoBase64 = `/9j/${'D'.repeat(60)}`;
    const oversizedRemoteBase64 = `/9j/${'E'.repeat(MAX_VCARD_PHOTO_BASE64_CHARS + 5)}`;

    const contacts: Contact[] = [
      {
        id: 'c-remote-ok',
        containerName: 'Google Contacts',
        givenName: 'Sofía',
        familyName: 'Méndez',
        nickname: '',
        organizationName: '',
        jobTitle: '',
        birthday: '',
        phones: [],
        emails: [],
        relations: [],
        photoUrl: 'https://lh3.googleusercontent.com/sofia.jpg',
        photoBase64: null,
        photoRemoved: false,
        notes: '',
      },
      {
        id: 'c-remote-fail',
        containerName: 'Google Contacts',
        givenName: 'Martín',
        familyName: 'Ríos',
        nickname: '',
        organizationName: '',
        jobTitle: '',
        birthday: '',
        phones: [],
        emails: [],
        relations: [],
        photoUrl: 'https://lh3.googleusercontent.com/martin-broken.jpg',
        photoBase64: null,
        photoRemoved: false,
        notes: '',
      },
      {
        id: 'c-local',
        containerName: 'Google Contacts',
        givenName: 'Clara',
        familyName: 'Ríos',
        nickname: '',
        organizationName: '',
        jobTitle: '',
        birthday: '',
        phones: [],
        emails: [],
        relations: [],
        photoUrl: 'https://lh3.googleusercontent.com/clara-should-not-fetch.jpg',
        photoBase64: `data:image/jpeg;base64,${localPhotoBase64}`,
        photoRemoved: false,
        notes: '',
      },
      {
        id: 'c-remote-oversized',
        containerName: 'Google Contacts',
        givenName: 'Mateo',
        familyName: 'Ríos',
        nickname: '',
        organizationName: '',
        jobTitle: '',
        birthday: '',
        phones: [],
        emails: [],
        relations: [],
        photoUrl: 'https://lh3.googleusercontent.com/mateo-huge.jpg',
        photoBase64: null,
        photoRemoved: false,
        notes: '',
      },
    ];

    const resolvePhotoUrlToBase64 = vi.fn(async (photoUrl: string) => {
      if (photoUrl.includes('sofia')) {
        return `data:image/jpeg;base64,${remotePhotoBase64}`;
      }
      if (photoUrl.includes('martin-broken')) {
        throw new Error('CORS blocked');
      }
      if (photoUrl.includes('mateo-huge')) {
        return `data:image/jpeg;base64,${oversizedRemoteBase64}`;
      }
      return null;
    });

    const result = await exportContactsToVCardWithPhotos(contacts, {
      resolvePhotoUrlToBase64,
      concurrency: 2,
    });

    expect(resolvePhotoUrlToBase64).toHaveBeenCalledTimes(3);
    expect(result.embeddedRemotePhotos).toBe(1);
    expect(result.failedRemotePhotos).toBe(2);

    const parsed = parseVCardText(result.vcardText);
    expect(parsed.map((contact) => getContactFullName(contact))).toEqual([
      'Sofía Méndez',
      'Martín Ríos',
      'Clara Ríos',
      'Mateo Ríos',
    ]);
    expect(parsed[0]?.photoBase64).toBe(`data:image/jpeg;base64,${remotePhotoBase64}`);
    expect(parsed[1]?.photoBase64).toBeNull();
    expect(parsed[2]?.photoBase64).toBe(`data:image/jpeg;base64,${localPhotoBase64}`);
    expect(parsed[3]?.photoBase64).toBeNull();
  });

  it('skips contacts with photoRemoved=true in exportContactsToVCardWithPhotos even when photoUrl is set', async () => {
    const resolvePhotoUrlToBase64 = vi.fn(
      async () => `data:image/jpeg;base64,/9j/${'F'.repeat(60)}`,
    );
    const contactWithRemovedPhoto: Contact = {
      id: 'c-removed-remote',
      containerName: 'Google Contacts',
      givenName: 'Lucía',
      familyName: 'Castro',
      nickname: '',
      organizationName: '',
      jobTitle: '',
      birthday: '',
      phones: [],
      emails: [],
      relations: [],
      photoUrl: 'https://lh3.googleusercontent.com/should-not-fetch.jpg',
      photoBase64: null,
      photoRemoved: true,
      notes: '',
    };

    const result = await exportContactsToVCardWithPhotos([contactWithRemovedPhoto], {
      resolvePhotoUrlToBase64,
    });

    expect(resolvePhotoUrlToBase64).not.toHaveBeenCalled();
    expect(result.embeddedRemotePhotos).toBe(0);
    expect(result.failedRemotePhotos).toBe(0);
    expect(result.vcardText).toContain('FN:Lucía Castro');
    expect(result.vcardText).not.toContain('PHOTO;ENCODING=b;TYPE=JPEG:');
  });
});
