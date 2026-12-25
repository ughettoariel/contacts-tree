import type { ContactGender } from '../core/types';

export const CONTACT_GENDERS_STORAGE_KEY = 'contacts-tree:contact-genders';
const MAX_STORED_CONTACT_GENDERS = 5_000;
const VALID_GENDERS = new Set<ContactGender>(['male', 'female', 'neutral']);

export function isValidContactGender(value: unknown): value is ContactGender {
  return typeof value === 'string' && VALID_GENDERS.has(value as ContactGender);
}

export function loadLocalContactGenders(): Record<string, ContactGender> {
  if (typeof window === 'undefined' || !window.localStorage) {
    return {};
  }
  try {
    const raw = window.localStorage.getItem(CONTACT_GENDERS_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const result: Record<string, ContactGender> = {};
    let count = 0;
    for (const [contactId, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!contactId || !isValidContactGender(value)) {
        continue;
      }
      result[contactId] = value;
      count += 1;
      if (count >= MAX_STORED_CONTACT_GENDERS) {
        break;
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function saveLocalContactGenders(
  updates: Readonly<Record<string, ContactGender | undefined>>,
): void {
  const entries = Object.entries(updates);
  if (entries.length === 0 || typeof window === 'undefined' || !window.localStorage) {
    return;
  }
  try {
    const current = loadLocalContactGenders();
    let changed = false;

    for (const [contactId, gender] of entries) {
      if (!contactId) {
        continue;
      }
      if (isValidContactGender(gender)) {
        if (current[contactId] !== gender) {
          current[contactId] = gender;
          changed = true;
        }
      } else if (contactId in current) {
        delete current[contactId];
        changed = true;
      }
    }

    if (!changed) {
      return;
    }

    const keys = Object.keys(current);
    const trimmed =
      keys.length > MAX_STORED_CONTACT_GENDERS
        ? Object.fromEntries(keys.slice(-MAX_STORED_CONTACT_GENDERS).map((key) => [key, current[key]]))
        : current;

    if (Object.keys(trimmed).length === 0) {
      window.localStorage.removeItem(CONTACT_GENDERS_STORAGE_KEY);
    } else {
      window.localStorage.setItem(CONTACT_GENDERS_STORAGE_KEY, JSON.stringify(trimmed));
    }
  } catch {
    // Ignore storage write errors in restricted browsing modes.
  }
}

export function saveLocalContactGender(
  contactId: string,
  gender: ContactGender | undefined,
): void {
  if (!contactId) {
    return;
  }
  saveLocalContactGenders({ [contactId]: gender });
}
