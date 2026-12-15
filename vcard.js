import { fullName, randomId } from './data-model.js';

const APPLE_LABEL_MAP = {
  spouse: '_$!<Spouse>!$_',
  partner: '_$!<Partner>!$_',
  father: '_$!<Father>!$_',
  mother: '_$!<Mother>!$_',
  parent: '_$!<Parent>!$_',
  child: '_$!<Child>!$_',
  brother: '_$!<Brother>!$_',
  sister: '_$!<Sister>!$_',
  friend: '_$!<Friend>!$_',
  manager: '_$!<Manager>!$_',
  assistant: '_$!<Assistant>!$_'
};

const REVERSE_APPLE_LABEL_MAP = Object.fromEntries(
  Object.entries(APPLE_LABEL_MAP).map(([key, val]) => [val.toLowerCase(), key])
);

function escapeVCard(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

function unescapeVCard(value) {
  return String(value || '')
    .replace(/\\n/gi, '\n')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\');
}

export function exportContactsToVCard(contacts) {
  const blocks = [];
  for (const c of contacts) {
    const lines = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      `N:${escapeVCard(c.familyName)};${escapeVCard(c.givenName)};;;`,
      `FN:${escapeVCard(fullName(c))}`
    ];

    if (c.nickname) lines.push(`NICKNAME:${escapeVCard(c.nickname)}`);
    if (c.organizationName) lines.push(`ORG:${escapeVCard(c.organizationName)}`);
    if (c.jobTitle) lines.push(`TITLE:${escapeVCard(c.jobTitle)}`);
    if (c.birthday && !c.birthday.startsWith('0000')) lines.push(`BDAY:${c.birthday}`);

    for (const phone of c.phones || []) {
      if (phone.value) lines.push(`TEL;TYPE=CELL:${phone.value}`);
    }
    for (const email of c.emails || []) {
      if (email.value) lines.push(`EMAIL;TYPE=INTERNET:${email.value}`);
    }
    if (c.notes) lines.push(`NOTE:${escapeVCard(c.notes)}`);

    let itemIndex = 1;
    for (const rel of c.relations || []) {
      if (!rel.value) continue;
      const appleLabel = APPLE_LABEL_MAP[String(rel.label || '').toLowerCase()] || rel.label || 'Relación';
      lines.push(`item${itemIndex}.X-ABRELATEDNAMES:${escapeVCard(rel.value)}`);
      lines.push(`item${itemIndex}.X-ABLabel:${appleLabel}`);
      itemIndex += 1;
    }

    if (c.photoBase64 && c.photoBase64.includes(',')) {
      const raw = c.photoBase64.split(',').pop();
      lines.push(`PHOTO;ENCODING=b;TYPE=JPEG:${raw}`);
    }

    lines.push('END:VCARD');
    blocks.push(lines.join('\r\n'));
  }
  return blocks.join('\r\n') + '\r\n';
}

export function parseVCardText(text) {
  // Unfold folded lines per RFC 2426 / 6350
  const unfolded = String(text || '').replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '');
  const rawCards = unfolded.split(/BEGIN:VCARD/i).slice(1);
  const contacts = [];

  for (const rawCard of rawCards) {
    const endIdx = rawCard.search(/END:VCARD/i);
    const body = endIdx >= 0 ? rawCard.slice(0, endIdx) : rawCard;
    const lines = body.split(/\r?\n/).filter(Boolean);

    const contact = {
      id: randomId('vcf'),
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
      notes: ''
    };

    const relatedNames = new Map();
    const relatedLabels = new Map();
    let fnFallback = '';

    for (const line of lines) {
      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) continue;
      const rawKey = line.slice(0, colonIdx);
      const rawVal = line.slice(colonIdx + 1).trim();
      const [keyPart, ...params] = rawKey.split(';');
      const upperKey = keyPart.toUpperCase();

      if (upperKey === 'N') {
        const parts = rawVal.split(';');
        contact.familyName = unescapeVCard(parts[0] || '');
        contact.givenName = unescapeVCard(parts[1] || '');
      } else if (upperKey === 'FN') {
        fnFallback = unescapeVCard(rawVal);
      } else if (upperKey === 'NICKNAME') {
        contact.nickname = unescapeVCard(rawVal);
      } else if (upperKey === 'ORG') {
        contact.organizationName = unescapeVCard(rawVal.split(';')[0] || '');
      } else if (upperKey === 'TITLE') {
        contact.jobTitle = unescapeVCard(rawVal);
      } else if (upperKey === 'BDAY') {
        const match = rawVal.match(/(\d{4})-?(\d{2})-?(\d{2})/);
        if (match) contact.birthday = `${match[1]}-${match[2]}-${match[3]}`;
      } else if (upperKey === 'TEL' || upperKey.endsWith('.TEL')) {
        if (rawVal) contact.phones.push({ label: 'mobile', value: rawVal });
      } else if (upperKey === 'EMAIL' || upperKey.endsWith('.EMAIL')) {
        if (rawVal) contact.emails.push({ label: 'home', value: rawVal });
      } else if (upperKey === 'NOTE') {
        contact.notes = unescapeVCard(rawVal);
      } else if (upperKey === 'PHOTO') {
        const isBase64 = params.some((p) => /ENCODING=(B|BASE64)/i.test(p)) || rawVal.startsWith('/9j/') || rawVal.startsWith('iVBOR');
        if (isBase64 && rawVal.length > 40) {
          const mime = params.some((p) => /PNG/i.test(p)) ? 'image/png' : 'image/jpeg';
          contact.photoBase64 = `data:${mime};base64,${rawVal.replace(/\s+/g, '')}`;
        }
      } else if (upperKey.endsWith('.X-ABRELATEDNAMES')) {
        const prefix = upperKey.split('.')[0];
        relatedNames.set(prefix, unescapeVCard(rawVal));
      } else if (upperKey.endsWith('.X-ABLABEL')) {
        const prefix = upperKey.split('.')[0];
        const mapped = REVERSE_APPLE_LABEL_MAP[rawVal.toLowerCase()] || rawVal.replace(/^_\$!<|>\!\$_$/g, '');
        relatedLabels.set(prefix, mapped);
      }
    }

    if (!contact.givenName && !contact.familyName && fnFallback) {
      const parts = fnFallback.split(/\s+/);
      contact.givenName = parts[0] || '';
      contact.familyName = parts.slice(1).join(' ');
    }

    for (const [prefix, name] of relatedNames.entries()) {
      if (!name) continue;
      contact.relations.push({
        label: relatedLabels.get(prefix) || 'Relación',
        value: name
      });
    }

    if (contact.givenName || contact.familyName || contact.organizationName) {
      contacts.push(contact);
    }
  }

  return contacts;
}
