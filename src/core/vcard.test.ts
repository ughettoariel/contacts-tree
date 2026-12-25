import { describe, expect, it } from 'vitest';
import { createSampleGraphFixture } from '../test/fixtures';
import { getContactFullName, inferEdgesFromRelations } from './graph';
import type { Contact } from './types';
import { APPLE_RELATION_LABELS, exportContactsToVCard, parseVCardText } from './vcard';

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
});
