import type { VerifiedSocialLinksMap } from '../adapters';
import { getContactFullName, type Contact } from '../core';
import type { ParsedSocialProfile, SocialMatchReason, SocialMatchSuggestion } from './types';
import { sanitizeHttpsProfileUrl } from './urlSafety';

const MINIMUM_MATCH_SCORE = 0.68;

const REASON_LABELS: Record<SocialMatchReason, string> = {
  'exact-url': 'URL exacta en ficha',
  'exact-handle': 'Handle exacto',
  'exact-email': 'Correo exacto',
  'exact-name': 'Nombre exacto',
  'handle-name': 'Handle coincide con el nombre',
  'fuzzy-name': 'Nombre similar',
};

export function normalizeMatchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function normalizeHandleToken(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9]/g, '');
}

function normalizeComparableUrl(rawUrl: string): string {
  const safeUrl = sanitizeHttpsProfileUrl(rawUrl);
  if (!safeUrl) {
    return '';
  }
  try {
    const parsed = new URL(safeUrl);
    const hostname = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const pathname = parsed.pathname
      .toLowerCase()
      .replace(/^\/_u\//, '/')
      .replace(/\/+$/, '');
    const search = parsed.search.toLowerCase();
    return `${hostname}${pathname}${search}`;
  } catch {
    return '';
  }
}

function extractComparableUrlsFromNotes(notes: string): Set<string> {
  const urls = new Set<string>();
  const matches = notes.match(/https:\/\/[^\s<>()[\]"']+/gi) ?? [];
  for (const rawMatch of matches) {
    const cleaned = rawMatch.replace(/[.,;:!?]+$/, '');
    const comparable = normalizeComparableUrl(cleaned);
    if (comparable) {
      urls.add(comparable);
    }
  }
  return urls;
}

function extractMentionHandles(notes: string): Set<string> {
  const handles = new Set<string>();
  const matches = notes.match(/(?:^|[\s(])@([A-Za-z0-9._-]{2,64})/g) ?? [];
  for (const rawMatch of matches) {
    const token = normalizeHandleToken(rawMatch.replace(/^[\s(]*@/, ''));
    if (token.length >= 2) {
      handles.add(token);
    }
  }
  return handles;
}

function computeLevenshteinDistance(first: string, second: string): number {
  if (first === second) {
    return 0;
  }
  const firstLength = first.length;
  const secondLength = second.length;
  if (firstLength === 0) {
    return secondLength;
  }
  if (secondLength === 0) {
    return firstLength;
  }

  let previousRow = new Uint16Array(secondLength + 1);
  let currentRow = new Uint16Array(secondLength + 1);
  for (let col = 0; col <= secondLength; col += 1) {
    previousRow[col] = col;
  }

  for (let row = 1; row <= firstLength; row += 1) {
    currentRow[0] = row;
    const firstCode = first.charCodeAt(row - 1);
    for (let col = 1; col <= secondLength; col += 1) {
      const substitutionCost = firstCode === second.charCodeAt(col - 1) ? 0 : 1;
      const deletion = previousRow[col] + 1;
      const insertion = currentRow[col - 1] + 1;
      const substitution = previousRow[col - 1] + substitutionCost;
      currentRow[col] = Math.min(deletion, insertion, substitution);
    }
    const swapped = previousRow;
    previousRow = currentRow;
    currentRow = swapped;
  }

  return previousRow[secondLength];
}

function computeStringSimilarity(first: string, second: string): number {
  const maxLength = Math.max(first.length, second.length);
  if (maxLength === 0) {
    return 0;
  }
  const distance = computeLevenshteinDistance(first, second);
  return Math.max(0, 1 - distance / maxLength);
}

interface IndexedContact {
  contact: Contact;
  normalizedFullName: string;
  reversedFullName: string;
  nameTokens: string[];
  compactFullName: string;
  initialPlusFamily: string;
  normalizedNickname: string;
  normalizedOrg: string;
  emails: Set<string>;
  emailLocalTokens: Set<string>;
  noteUrls: Set<string>;
  noteHandles: Set<string>;
  existingHandles: Set<string>;
}

function buildContactIndex(
  contacts: readonly Contact[],
  existingSocialLinks: VerifiedSocialLinksMap,
): IndexedContact[] {
  return contacts.map((contact) => {
    const fullName = getContactFullName(contact);
    const normalizedFullName = normalizeMatchText(fullName);
    const givenNormalized = normalizeMatchText(contact.givenName);
    const familyNormalized = normalizeMatchText(contact.familyName);
    const reversedFullName = [familyNormalized, givenNormalized].filter(Boolean).join(' ').trim();
    const nameTokens = normalizedFullName ? normalizedFullName.split(' ').filter(Boolean) : [];
    const compactFullName = nameTokens.join('');
    const initialPlusFamily =
      givenNormalized && familyNormalized && familyNormalized.length >= 4
        ? `${givenNormalized[0]}${familyNormalized.replace(/\s+/g, '')}`
        : '';

    const emails = new Set<string>();
    const emailLocalTokens = new Set<string>();
    for (const emailField of contact.emails) {
      const cleaned = emailField.value.trim().toLowerCase();
      if (!cleaned) {
        continue;
      }
      emails.add(cleaned);
      const localPart = cleaned.split('@')[0] ?? '';
      const token = normalizeHandleToken(localPart);
      if (token.length >= 5) {
        emailLocalTokens.add(token);
      }
    }

    const existingHandles = new Set<string>();
    for (const link of existingSocialLinks[contact.id] ?? []) {
      const token = normalizeHandleToken(link.handle);
      if (token.length >= 3 && !link.handle.startsWith('id:')) {
        existingHandles.add(token);
      }
    }

    return {
      contact,
      normalizedFullName,
      reversedFullName,
      nameTokens,
      compactFullName,
      initialPlusFamily,
      normalizedNickname: normalizeHandleToken(contact.nickname),
      normalizedOrg: normalizeMatchText(contact.organizationName),
      emails,
      emailLocalTokens,
      noteUrls: extractComparableUrlsFromNotes(contact.notes),
      noteHandles: extractMentionHandles(contact.notes),
      existingHandles,
    };
  });
}

function isAlreadyLinked(
  contactId: string,
  profile: ParsedSocialProfile,
  existingSocialLinks: VerifiedSocialLinksMap,
): boolean {
  const existing = existingSocialLinks[contactId] ?? [];
  const profileHandleToken = normalizeHandleToken(profile.handle);
  const profileUrlComparable = normalizeComparableUrl(profile.url);

  return existing.some((link) => {
    if (link.platform !== profile.platform) {
      return false;
    }
    const existingHandleToken = normalizeHandleToken(link.handle);
    const existingUrlComparable = normalizeComparableUrl(link.url);
    if (profileUrlComparable && existingUrlComparable && profileUrlComparable === existingUrlComparable) {
      return true;
    }
    if (profileHandleToken && existingHandleToken && profileHandleToken === existingHandleToken) {
      return true;
    }
    return false;
  });
}

function scoreProfileAgainstContact(
  profile: ParsedSocialProfile,
  indexed: IndexedContact,
): { score: number; reason: SocialMatchReason } | null {
  const comparableUrl = normalizeComparableUrl(profile.url);
  const isSyntheticIdHandle = profile.handle.startsWith('id:');
  const handleToken = isSyntheticIdHandle ? '' : normalizeHandleToken(profile.handle);
  const normalizedDisplayName = normalizeMatchText(profile.displayName);
  const profileNameTokens = normalizedDisplayName
    ? normalizedDisplayName.split(' ').filter(Boolean)
    : [];
  const normalizedProfileEmail = (profile.email ?? '').trim().toLowerCase();
  const normalizedProfileCompany = normalizeMatchText(profile.company ?? '');

  let bestScore = 0;
  let bestReason: SocialMatchReason | null = null;

  const consider = (score: number, reason: SocialMatchReason) => {
    if (score > bestScore) {
      bestScore = score;
      bestReason = reason;
    }
  };

  // 1. Deterministic URL match
  if (comparableUrl && indexed.noteUrls.has(comparableUrl)) {
    consider(1.0, 'exact-url');
  }

  // 2. Deterministic email match (LinkedIn exports with email column)
  if (normalizedProfileEmail && indexed.emails.has(normalizedProfileEmail)) {
    consider(0.98, 'exact-email');
  }

  // 3. Deterministic handle match (existing link on another network, @mention in notes, or nickname)
  if (handleToken.length >= 3) {
    if (indexed.existingHandles.has(handleToken) || indexed.noteHandles.has(handleToken)) {
      consider(0.96, 'exact-handle');
    }
    if (indexed.normalizedNickname && indexed.normalizedNickname === handleToken) {
      consider(0.93, 'exact-handle');
    }
    if (handleToken.length >= 5 && indexed.emailLocalTokens.has(handleToken)) {
      consider(0.92, 'exact-handle');
    }
  }

  // 4. Accent-normalized exact name match
  if (normalizedDisplayName && indexed.normalizedFullName) {
    if (normalizedDisplayName === indexed.normalizedFullName) {
      consider(0.95, 'exact-name');
    } else if (indexed.reversedFullName && normalizedDisplayName === indexed.reversedFullName) {
      consider(0.93, 'exact-name');
    }
  }

  // 5. Handle-to-name matching (e.g. "sofia_mendez" or "sofiamendez" -> "Sofía Méndez")
  if (handleToken.length >= 5 && indexed.compactFullName.length >= 5) {
    if (handleToken === indexed.compactFullName) {
      consider(0.9, 'handle-name');
    } else if (indexed.initialPlusFamily && handleToken === indexed.initialPlusFamily) {
      consider(0.78, 'handle-name');
    } else {
      const handleAsWords = normalizeMatchText(profile.handle.replace(/[._-]+/g, ' '));
      if (handleAsWords && handleAsWords === indexed.normalizedFullName) {
        consider(0.91, 'handle-name');
      } else if (handleToken.length >= 6 && indexed.compactFullName.length >= 6) {
        const compactSimilarity = computeStringSimilarity(handleToken, indexed.compactFullName);
        if (compactSimilarity >= 0.84) {
          consider(Number((0.72 + (compactSimilarity - 0.84) * 1.1).toFixed(2)), 'handle-name');
        }
      }
    }
  }

  // 6. Accent-normalized fuzzy name matching (token overlap & Levenshtein distance)
  if (normalizedDisplayName && indexed.normalizedFullName) {
    if (profileNameTokens.length >= 2 && indexed.nameTokens.length >= 2) {
      const shorter =
        profileNameTokens.length <= indexed.nameTokens.length
          ? profileNameTokens
          : indexed.nameTokens;
      const longerSet = new Set(
        profileNameTokens.length <= indexed.nameTokens.length
          ? indexed.nameTokens
          : profileNameTokens,
      );
      const exactTokenHits = shorter.filter((token) => longerSet.has(token)).length;
      if (exactTokenHits >= 2 && exactTokenHits === shorter.length) {
        consider(0.87, 'fuzzy-name');
      }
    }

    const minTokens = Math.min(profileNameTokens.length, indexed.nameTokens.length);
    const hasSufficientLength =
      minTokens >= 2 ||
      (normalizedDisplayName.length >= 6 && indexed.normalizedFullName.length >= 6);

    if (hasSufficientLength) {
      const similarity = computeStringSimilarity(
        normalizedDisplayName,
        indexed.normalizedFullName,
      );
      if (similarity >= 0.78) {
        const fuzzyScore = Number((0.68 + (similarity - 0.78) * 1.0).toFixed(2));
        consider(Math.min(0.89, fuzzyScore), 'fuzzy-name');
      }
    }
  }

  if (!bestReason || bestScore < MINIMUM_MATCH_SCORE) {
    return null;
  }

  // Small confidence boost when organization/company matches
  if (
    normalizedProfileCompany.length >= 4 &&
    indexed.normalizedOrg.length >= 4 &&
    (normalizedProfileCompany.includes(indexed.normalizedOrg) ||
      indexed.normalizedOrg.includes(normalizedProfileCompany))
  ) {
    bestScore = Math.min(0.99, Number((bestScore + 0.05).toFixed(2)));
  }

  return { score: bestScore, reason: bestReason };
}

export function createSocialSuggestionId(
  contactId: string,
  profile: Pick<ParsedSocialProfile, 'platform' | 'handle' | 'url'>,
): string {
  return [
    contactId,
    profile.platform,
    profile.handle.toLowerCase(),
    normalizeComparableUrl(profile.url),
  ].join('|');
}

export function buildSocialMatchSuggestions(
  contacts: readonly Contact[],
  profiles: readonly ParsedSocialProfile[],
  existingSocialLinks: VerifiedSocialLinksMap,
  dismissedIds: ReadonlySet<string> = new Set(),
): SocialMatchSuggestion[] {
  if (contacts.length === 0 || profiles.length === 0) {
    return [];
  }

  const indexedContacts = buildContactIndex(contacts, existingSocialLinks);
  const suggestionsById = new Map<string, SocialMatchSuggestion>();

  for (const profile of profiles) {
    let bestForProfile: SocialMatchSuggestion | null = null;

    for (const indexed of indexedContacts) {
      if (isAlreadyLinked(indexed.contact.id, profile, existingSocialLinks)) {
        continue;
      }

      const suggestionId = createSocialSuggestionId(indexed.contact.id, profile);
      if (dismissedIds.has(suggestionId)) {
        continue;
      }

      const scored = scoreProfileAgainstContact(profile, indexed);
      if (!scored) {
        continue;
      }

      if (!bestForProfile || scored.score > bestForProfile.score) {
        bestForProfile = {
          id: suggestionId,
          contactId: indexed.contact.id,
          profile,
          score: scored.score,
          reason: scored.reason,
          reasonLabel: REASON_LABELS[scored.reason],
        };
      }
    }

    if (bestForProfile) {
      const existing = suggestionsById.get(bestForProfile.id);
      if (!existing || bestForProfile.score > existing.score) {
        suggestionsById.set(bestForProfile.id, bestForProfile);
      }
    }
  }

  return Array.from(suggestionsById.values()).sort((left, right) => {
    if (right.score !== left.score) {
      return right.score - left.score;
    }
    return left.profile.displayName.localeCompare(right.profile.displayName, 'es');
  });
}
