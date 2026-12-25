import type { ContactGender } from '../core/types';

export const CONTACT_GENDERS_STORAGE_KEY = 'contacts-tree:contact-genders';
const MAX_STORED_CONTACT_GENDERS = 5_000;
const VALID_GENDERS = new Set<ContactGender>(['male', 'female', 'neutral']);
const FORBIDDEN_STORAGE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function isValidContactGender(value: unknown): value is ContactGender {
  return typeof value === 'string' && VALID_GENDERS.has(value as ContactGender);
}

function isSafeStorageKey(contactId: string): boolean {
  return Boolean(contactId) && !FORBIDDEN_STORAGE_KEYS.has(contactId);
}

export function loadLocalContactGenders(): Record<string, ContactGender> {
  if (typeof window === 'undefined' || !window.localStorage) {
    return Object.create(null) as Record<string, ContactGender>;
  }
  try {
    const raw = window.localStorage.getItem(CONTACT_GENDERS_STORAGE_KEY);
    if (!raw) {
      return Object.create(null) as Record<string, ContactGender>;
    }
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return Object.create(null) as Record<string, ContactGender>;
    }
    const result = Object.create(null) as Record<string, ContactGender>;
    let count = 0;
    for (const [contactId, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!isSafeStorageKey(contactId) || !isValidContactGender(value)) {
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
    return Object.create(null) as Record<string, ContactGender>;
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
      if (!isSafeStorageKey(contactId)) {
        continue;
      }
      const hasExisting = Object.prototype.hasOwnProperty.call(current, contactId);
      if (isValidContactGender(gender)) {
        if (!hasExisting || current[contactId] !== gender) {
          current[contactId] = gender;
          changed = true;
        }
      } else if (hasExisting) {
        delete current[contactId];
        changed = true;
      }
    }

    if (!changed) {
      return;
    }

    const keys = Object.keys(current);
    const trimmed = Object.create(null) as Record<string, ContactGender>;
    const keptKeys =
      keys.length > MAX_STORED_CONTACT_GENDERS
        ? keys.slice(-MAX_STORED_CONTACT_GENDERS)
        : keys;
    for (const key of keptKeys) {
      trimmed[key] = current[key];
    }

    if (keptKeys.length === 0) {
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
  if (!isSafeStorageKey(contactId)) {
    return;
  }
  saveLocalContactGenders({ [contactId]: gender });
}
