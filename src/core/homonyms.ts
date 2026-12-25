import { getContactFullName } from './graph';
import type { Contact } from './types';

type ContactNameSource = Pick<
  Contact,
  'givenName' | 'familyName' | 'organizationName' | 'nickname'
>;

export function normalizeContactNameKey(contact: ContactNameSource | null | undefined): string {
  const fullName = getContactFullName(contact).trim().toLowerCase();
  if (!fullName || fullName === 'sin nombre') {
    return '';
  }
  return fullName;
}

export function getHomonymNameGroups(contacts: readonly Contact[]): Map<string, Contact[]> {
  const grouped = new Map<string, Contact[]>();
  for (const contact of contacts) {
    const key = normalizeContactNameKey(contact);
    if (!key) {
      continue;
    }
    const existing = grouped.get(key);
    if (existing) {
      existing.push(contact);
    } else {
      grouped.set(key, [contact]);
    }
  }

  const homonyms = new Map<string, Contact[]>();
  for (const [key, group] of grouped.entries()) {
    if (group.length >= 2) {
      homonyms.set(key, group);
    }
  }
  return homonyms;
}

export function hasHomonymContacts(contacts: readonly Contact[]): boolean {
  const seen = new Set<string>();
  for (const contact of contacts) {
    const key = normalizeContactNameKey(contact);
    if (!key) {
      continue;
    }
    if (seen.has(key)) {
      return true;
    }
    seen.add(key);
  }
  return false;
}

function getContactCandidateFields(contact: Contact): string[] {
  const fields: string[] = [];
  const nickname = contact.nickname.trim();
  const organization = contact.organizationName.trim();
  const primaryPhone = contact.phones[0]?.value?.trim() ?? '';
  const primaryEmail = contact.emails[0]?.value?.trim() ?? '';

  if (nickname) {
    fields.push(nickname);
  }
  if (organization) {
    fields.push(organization);
  }
  if (primaryPhone) {
    fields.push(primaryPhone);
  }
  if (primaryEmail) {
    fields.push(primaryEmail);
  }
  return fields;
}

export function getContactDisambiguationDetail(
  contact: Contact,
  peerContacts?: readonly Contact[],
): string | null {
  const fields = getContactCandidateFields(contact);
  if (fields.length === 0) {
    return null;
  }

  if (peerContacts && peerContacts.length > 1) {
    const peers = peerContacts.filter((peer) => peer.id !== contact.id);
    const peerFieldSets = peers.map(
      (peer) => new Set(getContactCandidateFields(peer).map((value) => value.toLowerCase())),
    );
    const uniqueField = fields.find((field) => {
      const lowered = field.toLowerCase();
      return peerFieldSets.every((peerSet) => !peerSet.has(lowered));
    });
    if (uniqueField) {
      return uniqueField;
    }
  }

  return fields[0];
}

export function buildHomonymLabelsById(contacts: readonly Contact[]): Map<string, string> {
  const labelsById = new Map<string, string>();
  const homonymGroups = getHomonymNameGroups(contacts);

  for (const group of homonymGroups.values()) {
    for (const contact of group) {
      const detail = getContactDisambiguationDetail(contact, group);
      if (detail) {
        labelsById.set(contact.id, detail);
      }
    }
  }

  return labelsById;
}

export function formatContactDisplayName(
  contact: Contact,
  homonymLabelsById?: ReadonlyMap<string, string>,
): string {
  const fullName = getContactFullName(contact);
  const label = homonymLabelsById?.get(contact.id);
  return label ? `${fullName} (${label})` : fullName;
}

export function getAmbiguousCandidateDetails(contact: Contact): string[] {
  const details: string[] = [];
  const nickname = contact.nickname.trim();
  const organization = contact.organizationName.trim();
  const primaryPhone = contact.phones[0]?.value?.trim() ?? '';

  if (nickname) {
    details.push(`Apodo: ${nickname}`);
  }
  if (organization) {
    details.push(organization);
  }
  if (primaryPhone) {
    details.push(primaryPhone);
  }
  if (details.length === 0) {
    const primaryEmail = contact.emails[0]?.value?.trim() ?? '';
    if (primaryEmail) {
      details.push(primaryEmail);
    }
  }
  return details;
}
