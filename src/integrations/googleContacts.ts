import { getContactFullName } from '../core/graph';
import type { Contact, PendingContactDiff } from '../core/types';

export const GOOGLE_PEOPLE_SCOPE = 'https://www.googleapis.com/auth/contacts';
const PERSON_FIELDS =
  'names,nicknames,organizations,birthdays,phoneNumbers,emailAddresses,relations,biographies,photos,metadata';
const UPDATE_FIELDS =
  'names,nicknames,organizations,birthdays,phoneNumbers,emailAddresses,relations,biographies';

interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number | string;
  error?: string;
}

interface GoogleTokenError {
  type?: string;
}

interface GoogleTokenClient {
  requestAccessToken: (options?: { prompt?: string }) => void;
}

interface GoogleAccountsOAuth2 {
  initTokenClient: (config: {
    client_id: string;
    scope: string;
    callback: (response: GoogleTokenResponse) => void;
    error_callback?: (error: GoogleTokenError) => void;
  }) => GoogleTokenClient;
  revoke?: (token: string, done: () => void) => void;
}

interface GoogleGlobal {
  accounts?: {
    oauth2?: GoogleAccountsOAuth2;
  };
}

declare global {
  interface Window {
    google?: GoogleGlobal;
  }
}

export interface GooglePersonPayload {
  resourceName?: string;
  etag?: string;
  names?: Array<{ givenName?: string; familyName?: string }>;
  nicknames?: Array<{ value?: string }>;
  organizations?: Array<{ name?: string; title?: string }>;
  birthdays?: Array<{ date?: { year?: number; month?: number; day?: number } }>;
  phoneNumbers?: Array<{ formattedType?: string; type?: string; value?: string }>;
  emailAddresses?: Array<{ formattedType?: string; type?: string; value?: string }>;
  relations?: Array<{ type?: string; formattedType?: string; person?: string }>;
  photos?: Array<{ url?: string; default?: boolean }>;
  biographies?: Array<{ value?: string; contentType?: string }>;
}

interface ConnectionsResponsePayload {
  connections?: GooglePersonPayload[];
  nextPageToken?: string;
  error?: { message?: string };
}

export interface ApplyGoogleDiffsResult {
  applied: number;
  failures: Array<{ id: string; name: string; error: string }>;
  createdIdMap: Map<string, string>;
}

// Keep the OAuth access token strictly in memory (never written to localStorage).
let accessToken: string | null = null;
let tokenExpiresAt = 0;
let activeClientId = '';
let tokenClient: GoogleTokenClient | null = null;
let pendingTokenResolve: ((token: string) => void) | null = null;
let pendingTokenReject: ((error: Error) => void) | null = null;

export function hasActiveGoogleToken(): boolean {
  return Boolean(accessToken && Date.now() < tokenExpiresAt - 30_000);
}

export function resetGoogleSessionForTests(): void {
  accessToken = null;
  tokenExpiresAt = 0;
  activeClientId = '';
  tokenClient = null;
  pendingTokenResolve = null;
  pendingTokenReject = null;
}

export function signOutGoogle(): void {
  if (accessToken && window.google?.accounts?.oauth2?.revoke) {
    try {
      window.google.accounts.oauth2.revoke(accessToken, () => {});
    } catch {
      // Ignore revoke errors during sign-out cleanup.
    }
  }
  accessToken = null;
  tokenExpiresAt = 0;
}

function ensureGisLoaded(): GoogleAccountsOAuth2 {
  const oauth2 = window.google?.accounts?.oauth2;
  if (!oauth2?.initTokenClient) {
    throw new Error(
      'Todavía no cargó Google Identity Services. Esperá un segundo y volvé a intentar.',
    );
  }
  return oauth2;
}

export function requestGoogleAccessToken(
  clientId: string,
  options: { prompt?: string } = {},
): Promise<string> {
  const oauth2 = ensureGisLoaded();
  const cleanClientId = clientId.trim();
  if (!cleanClientId) {
    throw new Error('Ingresá tu Google OAuth Client ID antes de conectar.');
  }

  if (!tokenClient || activeClientId !== cleanClientId) {
    activeClientId = cleanClientId;
    tokenClient = oauth2.initTokenClient({
      client_id: cleanClientId,
      scope: GOOGLE_PEOPLE_SCOPE,
      callback: (response) => {
        if (response.error) {
          const message =
            response.error === 'access_denied'
              ? 'Cancelaste el permiso de Google Contacts.'
              : `Error de autorización de Google: ${response.error}`;
          pendingTokenReject?.(new Error(message));
        } else if (response.access_token) {
          accessToken = response.access_token;
          tokenExpiresAt = Date.now() + Number(response.expires_in ?? 3500) * 1000;
          pendingTokenResolve?.(accessToken);
        } else {
          pendingTokenReject?.(new Error('Google no devolvió un token de acceso.'));
        }
        pendingTokenResolve = null;
        pendingTokenReject = null;
      },
      error_callback: (error) => {
        const message =
          error?.type === 'popup_closed'
            ? 'Se cerró la ventana de inicio de sesión antes de terminar.'
            : 'No se pudo abrir la ventana de inicio de sesión de Google.';
        pendingTokenReject?.(new Error(message));
        pendingTokenResolve = null;
        pendingTokenReject = null;
      },
    });
  }

  const prompt = options.prompt ?? 'consent';
  return new Promise<string>((resolve, reject) => {
    pendingTokenResolve = resolve;
    pendingTokenReject = reject;
    tokenClient?.requestAccessToken({ prompt });
  });
}

async function googleFetch(
  url: string,
  options: RequestInit = {},
  clientId: string = activeClientId,
): Promise<Response> {
  if (!hasActiveGoogleToken()) {
    await requestGoogleAccessToken(clientId, { prompt: '' });
  }

  const performRequest = () =>
    fetch(url, {
      ...options,
      headers: {
        Authorization: `Bearer ${accessToken ?? ''}`,
        ...(options.headers ?? {}),
      },
    });

  let response = await performRequest();
  if (response.status === 401 && clientId) {
    await requestGoogleAccessToken(clientId, { prompt: '' });
    response = await performRequest();
  }
  return response;
}

function googleBirthdayToIso(birthdays: GooglePersonPayload['birthdays']): string {
  const date = birthdays?.[0]?.date;
  if (!date?.month || !date.day) {
    return '';
  }
  const year = date.year ? String(date.year).padStart(4, '0') : '0000';
  return `${year}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`;
}

function isoToGoogleBirthdays(isoDate: string): Array<{ date: { year?: number; month: number; day: number } }> {
  const trimmed = isoDate.trim();
  if (!trimmed) {
    return [];
  }
  const parts = trimmed.split('-').map((segment) => Number(segment));
  if (parts.length !== 3 || parts.some((segment) => Number.isNaN(segment))) {
    return [];
  }
  const date: { year?: number; month: number; day: number } = {
    month: parts[1],
    day: parts[2],
  };
  if (parts[0] > 0) {
    date.year = parts[0];
  }
  return [{ date }];
}

export function mapGooglePersonToContact(person: GooglePersonPayload): Contact {
  const primaryName = person.names?.[0] ?? {};
  const primaryOrganization = person.organizations?.[0] ?? {};
  const primaryPhoto = (person.photos ?? []).find((photo) => !photo.default) ?? null;

  return {
    id: person.resourceName ?? '',
    resourceName: person.resourceName,
    etag: person.etag ?? '',
    containerName: 'Google Contacts',
    givenName: primaryName.givenName ?? '',
    familyName: primaryName.familyName ?? '',
    nickname: person.nicknames?.[0]?.value ?? '',
    organizationName: primaryOrganization.name ?? '',
    jobTitle: primaryOrganization.title ?? '',
    birthday: googleBirthdayToIso(person.birthdays),
    phones: (person.phoneNumbers ?? []).map((phone) => ({
      label: phone.formattedType ?? phone.type ?? 'mobile',
      value: phone.value ?? '',
    })),
    emails: (person.emailAddresses ?? []).map((email) => ({
      label: email.formattedType ?? email.type ?? 'home',
      value: email.value ?? '',
    })),
    relations: (person.relations ?? []).map((relation) => ({
      label: relation.type ?? relation.formattedType ?? 'Relación',
      value: relation.person ?? '',
    })),
    photoUrl: primaryPhoto?.url ?? null,
    photoBase64: null,
    photoRemoved: false,
    notes: person.biographies?.[0]?.value ?? '',
  };
}

export async function pullGoogleContacts(clientId: string): Promise<Contact[]> {
  const contacts: Contact[] = [];
  let nextPageToken = '';

  do {
    const url = new URL('https://people.googleapis.com/v1/people/me/connections');
    url.searchParams.set('personFields', PERSON_FIELDS);
    url.searchParams.set('pageSize', '500');
    url.searchParams.set('sortOrder', 'FIRST_NAME_ASCENDING');
    if (nextPageToken) {
      url.searchParams.set('pageToken', nextPageToken);
    }

    const response = await googleFetch(url.toString(), {}, clientId);
    const payload = (await response.json()) as ConnectionsResponsePayload;
    if (!response.ok) {
      throw new Error(payload?.error?.message ?? 'Error al leer contactos de Google.');
    }

    for (const person of payload.connections ?? []) {
      if (!person.resourceName) {
        continue;
      }
      contacts.push(mapGooglePersonToContact(person));
    }
    nextPageToken = payload.nextPageToken ?? '';
  } while (nextPageToken);

  return contacts;
}

function buildGooglePatchBody(contact: Contact): Record<string, unknown> {
  return {
    etag: contact.etag || undefined,
    names: [{ givenName: contact.givenName || '', familyName: contact.familyName || '' }],
    nicknames: contact.nickname ? [{ value: contact.nickname }] : [],
    organizations:
      contact.organizationName || contact.jobTitle
        ? [{ name: contact.organizationName || '', title: contact.jobTitle || '' }]
        : [],
    birthdays: isoToGoogleBirthdays(contact.birthday),
    phoneNumbers: contact.phones
      .filter((phone) => phone.value)
      .map((phone) => ({ value: phone.value, type: phone.label || 'mobile' })),
    emailAddresses: contact.emails
      .filter((email) => email.value)
      .map((email) => ({ value: email.value, type: email.label || 'home' })),
    relations: contact.relations
      .filter((relation) => relation.value)
      .map((relation) => ({ person: relation.value, type: relation.label || 'friend' })),
    biographies: contact.notes
      ? [{ value: contact.notes, contentType: 'TEXT_PLAIN' }]
      : [],
  };
}

async function uploadGoogleContactPhoto(
  resourceName: string,
  photoDataUrl: string,
  clientId: string,
): Promise<void> {
  const rawBase64 = photoDataUrl.includes(',')
    ? (photoDataUrl.split(',').pop() ?? '')
    : photoDataUrl;
  const response = await googleFetch(
    `https://people.googleapis.com/v1/${resourceName}:updateContactPhoto`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ photoBytes: rawBase64 }),
    },
    clientId,
  );
  if (!response.ok) {
    const errorPayload = (await response.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    throw new Error(errorPayload?.error?.message ?? 'Error al subir la foto a Google Contacts.');
  }
}

export async function applyGoogleDiffs(
  diffs: readonly PendingContactDiff[],
  contacts: readonly Contact[],
  clientId: string,
): Promise<ApplyGoogleDiffsResult> {
  const contactsById = new Map(contacts.map((contact) => [contact.id, contact]));
  const failures: Array<{ id: string; name: string; error: string }> = [];
  const createdIdMap = new Map<string, string>();
  let applied = 0;

  for (const diff of diffs) {
    const contact = contactsById.get(diff.id);
    if (!contact) {
      continue;
    }

    try {
      if (diff.action === 'create') {
        const body = buildGooglePatchBody(contact);
        delete body.etag;
        const response = await googleFetch(
          `https://people.googleapis.com/v1/people:createContact?personFields=${encodeURIComponent(PERSON_FIELDS)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          },
          clientId,
        );
        const created = (await response.json()) as {
          resourceName?: string;
          error?: { message?: string };
        };
        if (!response.ok) {
          throw new Error(
            created?.error?.message ?? `No se pudo crear ${getContactFullName(contact)}.`,
          );
        }
        if (created.resourceName) {
          createdIdMap.set(contact.id, created.resourceName);
          if (contact.photoBase64) {
            await uploadGoogleContactPhoto(created.resourceName, contact.photoBase64, clientId);
          }
        }
        applied += 1;
        continue;
      }

      const patchBody = buildGooglePatchBody(contact);
      patchBody.resourceName = contact.id;
      const patchUrl = `https://people.googleapis.com/v1/${contact.id}:updateContact?updatePersonFields=${encodeURIComponent(UPDATE_FIELDS)}`;
      const response = await googleFetch(
        patchUrl,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patchBody),
        },
        clientId,
      );
      const updated = (await response.json()) as { error?: { message?: string } };
      if (!response.ok) {
        throw new Error(
          updated?.error?.message ?? `No se pudo actualizar ${getContactFullName(contact)}.`,
        );
      }

      if (contact.photoBase64) {
        await uploadGoogleContactPhoto(contact.id, contact.photoBase64, clientId);
      } else if (contact.photoRemoved) {
        const deleteResponse = await googleFetch(
          `https://people.googleapis.com/v1/${contact.id}:deleteContactPhoto`,
          { method: 'DELETE' },
          clientId,
        );
        if (!deleteResponse.ok) {
          const errorPayload = (await deleteResponse.json().catch(() => ({}))) as {
            error?: { message?: string };
          };
          throw new Error(
            errorPayload?.error?.message ?? 'No se pudo quitar la foto de Google Contacts.',
          );
        }
      }

      applied += 1;
    } catch (error) {
      failures.push({
        id: diff.id,
        name: diff.name,
        error: error instanceof Error ? error.message : 'Error desconocido al actualizar contacto.',
      });
    }
  }

  return { applied, failures, createdIdMap };
}
