import { getContactFullName } from './graph';
import { createRandomId, fromGoogleRelationType } from './relations';
import type { Contact } from './types';

export const MAX_VCARD_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_VCARD_CONTACTS = 5_000;
export const MAX_VCARD_PHOTO_BASE64_CHARS = 700_000;
const DEFAULT_PHOTO_RESOLVE_CONCURRENCY = 4;

export interface ExportVCardWithPhotosOptions {
  resolvePhotoUrlToBase64?: (photoUrl: string, contact: Contact) => Promise<string | null>;
  concurrency?: number;
}

export interface ExportVCardWithPhotosResult {
  vcardText: string;
  embeddedRemotePhotos: number;
  failedRemotePhotos: number;
}

export const APPLE_RELATION_LABELS: Readonly<Record<string, string>> = {
  spouse: '_$!<Spouse>!$_',
  partner: '_$!<Partner>!$_',
  father: '_$!<Father>!$_',
  mother: '_$!<Mother>!$_',
  parent: '_$!<Parent>!$_',
  child: '_$!<Child>!$_',
  brother: '_$!<Brother>!$_',
  sister: '_$!<Sister>!$_',
  sibling: '_$!<Sibling>!$_',
  brotherInLaw: '_$!<BrotherInLaw>!$_',
  sisterInLaw: '_$!<SisterInLaw>!$_',
  inLaw: '_$!<InLaw>!$_',
  friend: '_$!<Friend>!$_',
  manager: '_$!<Manager>!$_',
  assistant: '_$!<Assistant>!$_',
};

const LOWERCASE_APPLE_RELATION_LABELS = new Map<string, string>(
  Object.entries(APPLE_RELATION_LABELS).map(([key, appleLabel]) => [
    key.toLowerCase(),
    appleLabel,
  ]),
);

const REVERSE_APPLE_RELATION_LABELS = new Map<string, string>(
  Object.entries(APPLE_RELATION_LABELS).map(([key, appleLabel]) => [
    appleLabel.toLowerCase(),
    key,
  ]),
);

function escapeVCardValue(value: string | null | undefined): string {
  return String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function unescapeVCardValue(value: string | null | undefined): string {
  return String(value ?? '').replace(/\\([\\,;nN])/g, (_, escaped: string) =>
    escaped.toLowerCase() === 'n' ? '\n' : escaped,
  );
}

function splitUnescapedSemicolons(value: string): string[] {
  const parts: string[] = [];
  let current = '';
  let escaped = false;

  for (let index = 0; index < value.length; index += 1) {
    const character = value[index];
    if (escaped) {
      current += `\\${character}`;
      escaped = false;
      continue;
    }
    if (character === '\\') {
      escaped = true;
      continue;
    }
    if (character === ';') {
      parts.push(current);
      current = '';
      continue;
    }
    current += character;
  }

  if (escaped) {
    current += '\\';
  }
  parts.push(current);
  return parts;
}

export function exportContactsToVCard(contacts: readonly Contact[]): string {
  const blocks: string[] = [];

  for (const contact of contacts) {
    const lines = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      `N:${escapeVCardValue(contact.familyName)};${escapeVCardValue(contact.givenName)};;;`,
      `FN:${escapeVCardValue(getContactFullName(contact))}`,
    ];

    if (contact.nickname) {
      lines.push(`NICKNAME:${escapeVCardValue(contact.nickname)}`);
    }
    if (contact.organizationName) {
      lines.push(`ORG:${escapeVCardValue(contact.organizationName)}`);
    }
    if (contact.jobTitle) {
      lines.push(`TITLE:${escapeVCardValue(contact.jobTitle)}`);
    }
    if (contact.birthday && !contact.birthday.startsWith('0000')) {
      lines.push(`BDAY:${contact.birthday}`);
    }

    for (const phone of contact.phones ?? []) {
      if (phone.value) {
        lines.push(`TEL;TYPE=CELL:${phone.value}`);
      }
    }
    for (const email of contact.emails ?? []) {
      if (email.value) {
        lines.push(`EMAIL;TYPE=INTERNET:${email.value}`);
      }
    }
    if (contact.notes) {
      lines.push(`NOTE:${escapeVCardValue(contact.notes)}`);
    }

    let itemIndex = 1;
    for (const relation of contact.relations ?? []) {
      if (!relation.value) {
        continue;
      }
      const normalizedLabel = String(relation.label ?? '').toLowerCase();
      const appleLabel =
        LOWERCASE_APPLE_RELATION_LABELS.get(normalizedLabel) ?? (relation.label || 'Relación');
      lines.push(`item${itemIndex}.X-ABRELATEDNAMES:${escapeVCardValue(relation.value)}`);
      lines.push(`item${itemIndex}.X-ABLabel:${appleLabel}`);
      itemIndex += 1;
    }

    if (!contact.photoRemoved && contact.photoBase64 && contact.photoBase64.includes(',')) {
      const rawBase64 = (contact.photoBase64.split(',').pop() ?? '').replace(/\s+/g, '');
      if (rawBase64 && rawBase64.length <= MAX_VCARD_PHOTO_BASE64_CHARS) {
        lines.push(`PHOTO;ENCODING=b;TYPE=JPEG:${rawBase64}`);
      }
    }

    lines.push('END:VCARD');
    blocks.push(lines.join('\r\n'));
  }

  return blocks.length > 0 ? `${blocks.join('\r\n')}\r\n` : '';
}

function extractBoundedBase64Payload(dataUrl: string | null | undefined): string | null {
  if (typeof dataUrl !== 'string' || !dataUrl.includes(',')) {
    return null;
  }
  const rawBase64 = (dataUrl.split(',').pop() ?? '').replace(/\s+/g, '');
  if (!rawBase64 || rawBase64.length > MAX_VCARD_PHOTO_BASE64_CHARS) {
    return null;
  }
  return rawBase64;
}

export async function exportContactsToVCardWithPhotos(
  contacts: readonly Contact[],
  options: ExportVCardWithPhotosOptions = {},
): Promise<ExportVCardWithPhotosResult> {
  const resolvePhotoUrlToBase64 = options.resolvePhotoUrlToBase64;
  if (!resolvePhotoUrlToBase64 || contacts.length === 0) {
    return {
      vcardText: exportContactsToVCard(contacts),
      embeddedRemotePhotos: 0,
      failedRemotePhotos: 0,
    };
  }

  const resolvedContacts: Contact[] = [...contacts];
  const pendingIndices: number[] = [];
  for (let index = 0; index < contacts.length; index += 1) {
    const contact = contacts[index];
    if (!contact.photoRemoved && !contact.photoBase64 && contact.photoUrl) {
      pendingIndices.push(index);
    }
  }

  if (pendingIndices.length === 0) {
    return {
      vcardText: exportContactsToVCard(contacts),
      embeddedRemotePhotos: 0,
      failedRemotePhotos: 0,
    };
  }

  let embeddedRemotePhotos = 0;
  let failedRemotePhotos = 0;
  let cursor = 0;
  const concurrency = Math.max(
    1,
    Math.min(options.concurrency ?? DEFAULT_PHOTO_RESOLVE_CONCURRENCY, pendingIndices.length),
  );

  const photoResolver = resolvePhotoUrlToBase64;

  async function worker() {
    while (cursor < pendingIndices.length) {
      const targetIndex = pendingIndices[cursor];
      cursor += 1;
      const contact = contacts[targetIndex];
      const photoUrl = contact.photoUrl;
      if (!photoUrl) {
        continue;
      }
      try {
        const resolvedDataUrl = await photoResolver(photoUrl, contact);
        const boundedBase64 = extractBoundedBase64Payload(resolvedDataUrl);
        if (boundedBase64 && resolvedDataUrl) {
          resolvedContacts[targetIndex] = {
            ...contact,
            photoBase64: resolvedDataUrl,
          };
          embeddedRemotePhotos += 1;
        } else {
          failedRemotePhotos += 1;
        }
      } catch {
        failedRemotePhotos += 1;
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  return {
    vcardText: exportContactsToVCard(resolvedContacts),
    embeddedRemotePhotos,
    failedRemotePhotos,
  };
}

export function parseVCardText(text: string): Contact[] {
  const safeText = String(text ?? '');
  if (safeText.length > MAX_VCARD_FILE_BYTES) {
    throw new Error('El archivo .vcf supera el límite máximo permitido de 25 MB.');
  }
  // Unfold folded lines per RFC 2426 / 6350
  const unfolded = safeText
    .replace(/\r\n[ \t]/g, '')
    .replace(/\n[ \t]/g, '');
  const rawCards = unfolded.split(/BEGIN:VCARD/i).slice(1);
  const contacts: Contact[] = [];

  for (const rawCard of rawCards) {
    if (contacts.length >= MAX_VCARD_CONTACTS) {
      break;
    }
    const endIndex = rawCard.search(/END:VCARD/i);
    const body = endIndex >= 0 ? rawCard.slice(0, endIndex) : rawCard;
    const lines = body.split(/\r?\n/).filter(Boolean);

    const contact: Contact = {
      id: createRandomId('vcf'),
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
    };

    const relatedNames = new Map<string, string>();
    const relatedLabels = new Map<string, string>();
    let formattedNameFallback = '';

    for (const line of lines) {
      const colonIndex = line.indexOf(':');
      if (colonIndex === -1) {
        continue;
      }
      const rawKey = line.slice(0, colonIndex);
      const rawValue = line.slice(colonIndex + 1).trim();
      const [keyPart, ...parameters] = rawKey.split(';');
      const upperKey = keyPart.toUpperCase();

      if (upperKey === 'N') {
        const nameParts = splitUnescapedSemicolons(rawValue);
        contact.familyName = unescapeVCardValue(nameParts[0] ?? '');
        contact.givenName = unescapeVCardValue(nameParts[1] ?? '');
      } else if (upperKey === 'FN') {
        formattedNameFallback = unescapeVCardValue(rawValue);
      } else if (upperKey === 'NICKNAME') {
        contact.nickname = unescapeVCardValue(rawValue);
      } else if (upperKey === 'ORG') {
        const orgParts = splitUnescapedSemicolons(rawValue);
        contact.organizationName = unescapeVCardValue(orgParts[0] ?? '');
      } else if (upperKey === 'TITLE') {
        contact.jobTitle = unescapeVCardValue(rawValue);
      } else if (upperKey === 'BDAY') {
        const dateMatch = rawValue.match(/(\d{4})-?(\d{2})-?(\d{2})/);
        if (dateMatch) {
          contact.birthday = `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`;
        }
      } else if (upperKey === 'TEL' || upperKey.endsWith('.TEL')) {
        if (rawValue) {
          contact.phones.push({ label: 'mobile', value: rawValue });
        }
      } else if (upperKey === 'EMAIL' || upperKey.endsWith('.EMAIL')) {
        if (rawValue) {
          contact.emails.push({ label: 'home', value: rawValue });
        }
      } else if (upperKey === 'NOTE') {
        contact.notes = unescapeVCardValue(rawValue);
      } else if (upperKey === 'PHOTO') {
        const isBase64 =
          parameters.some((parameter) => /ENCODING=(B|BASE64)/i.test(parameter)) ||
          rawValue.startsWith('/9j/') ||
          rawValue.startsWith('iVBOR');
        if (isBase64 && rawValue.length > 40) {
          const compactBase64 = rawValue.replace(/\s+/g, '');
          if (compactBase64.length <= MAX_VCARD_PHOTO_BASE64_CHARS) {
            const mimeType = parameters.some((parameter) => /PNG/i.test(parameter))
              ? 'image/png'
              : 'image/jpeg';
            contact.photoBase64 = `data:${mimeType};base64,${compactBase64}`;
          }
        }
      } else if (upperKey.endsWith('.X-ABRELATEDNAMES')) {
        const itemPrefix = upperKey.split('.')[0];
        relatedNames.set(itemPrefix, unescapeVCardValue(rawValue));
      } else if (upperKey.endsWith('.X-ABLABEL')) {
        const itemPrefix = upperKey.split('.')[0];
        const strippedLabel = rawValue.replace(/^_\$!<|>!\$_$/g, '');
        const mappedLabel =
          REVERSE_APPLE_RELATION_LABELS.get(rawValue.toLowerCase()) ??
          fromGoogleRelationType(strippedLabel);
        relatedLabels.set(itemPrefix, mappedLabel);
      }
    }

    if (!contact.givenName && !contact.familyName && formattedNameFallback) {
      const nameTokens = formattedNameFallback.split(/\s+/);
      contact.givenName = nameTokens[0] ?? '';
      contact.familyName = nameTokens.slice(1).join(' ');
    }

    for (const [itemPrefix, relatedName] of relatedNames.entries()) {
      if (!relatedName) {
        continue;
      }
      contact.relations.push({
        label: relatedLabels.get(itemPrefix) ?? 'Relación',
        value: relatedName,
      });
    }

    if (contact.givenName || contact.familyName || contact.organizationName) {
      contacts.push(contact);
    }
  }

  return contacts;
}
