import { fullName } from './data-model.js';

const PEOPLE_SCOPE = 'https://www.googleapis.com/auth/contacts';
const PERSON_FIELDS = 'names,nicknames,organizations,birthdays,phoneNumbers,emailAddresses,relations,biographies,photos,metadata';
const UPDATE_FIELDS = 'names,nicknames,organizations,birthdays,phoneNumbers,emailAddresses,relations,biographies';

// Keep OAuth access token strictly in memory (never written to localStorage)
let accessToken = null;
let tokenExpiresAt = 0;
let activeClientId = '';
let tokenClient = null;
let pendingTokenResolve = null;
let pendingTokenReject = null;

export function hasActiveGoogleToken() {
  return Boolean(accessToken && Date.now() < tokenExpiresAt - 30_000);
}

export function signOutGoogle() {
  if (accessToken && window.google?.accounts?.oauth2?.revoke) {
    try {
      window.google.accounts.oauth2.revoke(accessToken, () => {});
    } catch {
      // Ignore revoke error
    }
  }
  accessToken = null;
  tokenExpiresAt = 0;
}

function ensureGisLoaded() {
  if (!window.google?.accounts?.oauth2?.initTokenClient) {
    throw new Error('Todavía no cargó Google Identity Services. Esperá un segundo y volvé a intentar.');
  }
}

export function requestGoogleAccessToken(clientId, { prompt = 'consent' } = {}) {
  ensureGisLoaded();
  const cleanId = String(clientId || '').trim();
  if (!cleanId) {
    throw new Error('Ingresá tu Google Client ID antes de iniciar sesión.');
  }

  if (!tokenClient || activeClientId !== cleanId) {
    activeClientId = cleanId;
    tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: cleanId,
      scope: PEOPLE_SCOPE,
      callback: (response) => {
        if (response.error) {
          const msg = response.error === 'access_denied'
            ? 'Cancelaste el permiso de Google Contacts.'
            : `Error de autorización de Google: ${response.error}`;
          pendingTokenReject?.(new Error(msg));
        } else if (response.access_token) {
          accessToken = response.access_token;
          tokenExpiresAt = Date.now() + Number(response.expires_in || 3500) * 1000;
          pendingTokenResolve?.(accessToken);
        } else {
          pendingTokenReject?.(new Error('Google no devolvió un token de acceso.'));
        }
        pendingTokenResolve = null;
        pendingTokenReject = null;
      },
      error_callback: (err) => {
        const msg = err?.type === 'popup_closed'
          ? 'Se cerró la ventana de inicio de sesión antes de terminar.'
          : 'No se pudo abrir la ventana de inicio de sesión de Google.';
        pendingTokenReject?.(new Error(msg));
        pendingTokenResolve = null;
        pendingTokenReject = null;
      }
    });
  }

  return new Promise((resolve, reject) => {
    pendingTokenResolve = resolve;
    pendingTokenReject = reject;
    tokenClient.requestAccessToken({ prompt });
  });
}

async function googleFetch(url, options = {}, clientId = activeClientId) {
  if (!hasActiveGoogleToken()) {
    await requestGoogleAccessToken(clientId, { prompt: '' });
  }
  const doFetch = () => fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(options.headers || {})
    }
  });

  let response = await doFetch();
  if (response.status === 401 && clientId) {
    await requestGoogleAccessToken(clientId, { prompt: '' });
    response = await doFetch();
  }
  return response;
}

function googleBirthdayToIso(birthdays) {
  const date = birthdays?.[0]?.date;
  if (!date || !date.month || !date.day) return '';
  const year = date.year ? String(date.year).padStart(4, '0') : '0000';
  return `${year}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`;
}

function isoToGoogleBirthdays(iso) {
  const trimmed = String(iso || '').trim();
  if (!trimmed) return [];
  const parts = trimmed.split('-').map((n) => Number(n));
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return [];
  const date = { month: parts[1], day: parts[2] };
  if (parts[0] > 0) date.year = parts[0];
  return [{ date }];
}

function mapPersonToContact(person) {
  const primaryName = person.names?.[0] || {};
  const primaryOrg = person.organizations?.[0] || {};
  const primaryPhoto = (person.photos || []).find((p) => !p.default) || null;

  return {
    id: person.resourceName,
    etag: person.etag || '',
    containerName: 'Google Contacts',
    givenName: primaryName.givenName || '',
    familyName: primaryName.familyName || '',
    nickname: person.nicknames?.[0]?.value || '',
    organizationName: primaryOrg.name || '',
    jobTitle: primaryOrg.title || '',
    birthday: googleBirthdayToIso(person.birthdays),
    phones: (person.phoneNumbers || []).map((p) => ({
      label: p.formattedType || p.type || 'mobile',
      value: p.value || ''
    })),
    emails: (person.emailAddresses || []).map((e) => ({
      label: e.formattedType || e.type || 'home',
      value: e.value || ''
    })),
    relations: (person.relations || []).map((r) => ({
      label: r.type || r.formattedType || 'Relación',
      value: r.person || ''
    })),
    photoUrl: primaryPhoto?.url || null,
    photoBase64: null,
    photoRemoved: false,
    notes: person.biographies?.[0]?.value || ''
  };
}

export async function pullGoogleContacts(clientId) {
  const contacts = [];
  let nextPageToken = '';

  do {
    const url = new URL('https://people.googleapis.com/v1/people/me/connections');
    url.searchParams.set('personFields', PERSON_FIELDS);
    url.searchParams.set('pageSize', '500');
    url.searchParams.set('sortOrder', 'FIRST_NAME_ASCENDING');
    if (nextPageToken) url.searchParams.set('pageToken', nextPageToken);

    const response = await googleFetch(url.toString(), {}, clientId);
    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload?.error?.message || 'Error al leer contactos de Google.');
    }

    for (const person of payload.connections || []) {
      if (!person.resourceName) continue;
      contacts.push(mapPersonToContact(person));
    }
    nextPageToken = payload.nextPageToken || '';
  } while (nextPageToken);

  return contacts;
}

function buildPatchBody(contact) {
  return {
    etag: contact.etag || undefined,
    names: [{ givenName: contact.givenName || '', familyName: contact.familyName || '' }],
    nicknames: contact.nickname ? [{ value: contact.nickname }] : [],
    organizations: contact.organizationName || contact.jobTitle
      ? [{ name: contact.organizationName || '', title: contact.jobTitle || '' }]
      : [],
    birthdays: isoToGoogleBirthdays(contact.birthday),
    phoneNumbers: (contact.phones || []).filter((p) => p.value).map((p) => ({ value: p.value, type: p.label || 'mobile' })),
    emailAddresses: (contact.emails || []).filter((e) => e.value).map((e) => ({ value: e.value, type: e.label || 'home' })),
    relations: (contact.relations || []).filter((r) => r.value).map((r) => ({ person: r.value, type: r.label || 'friend' })),
    biographies: contact.notes ? [{ value: contact.notes, contentType: 'TEXT_PLAIN' }] : []
  };
}

async function uploadPhoto(resourceName, dataUrl, clientId) {
  const rawBase64 = String(dataUrl).includes(',') ? String(dataUrl).split(',').pop() : String(dataUrl);
  const res = await googleFetch(
    `https://people.googleapis.com/v1/${resourceName}:updateContactPhoto`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ photoBytes: rawBase64 })
    },
    clientId
  );
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err?.error?.message || 'Error al subir la foto a Google Contacts.');
  }
}

export async function applyGoogleDiffs(diffs, contacts, clientId) {
  const byId = new Map(contacts.map((c) => [c.id, c]));
  const failures = [];
  const createdIdMap = new Map();
  let applied = 0;

  for (const diff of diffs) {
    const contact = byId.get(diff.id);
    if (!contact) continue;

    try {
      if (diff.action === 'create') {
        const body = buildPatchBody(contact);
        delete body.etag;
        const res = await googleFetch(
          `https://people.googleapis.com/v1/people:createContact?personFields=${encodeURIComponent(PERSON_FIELDS)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
          },
          clientId
        );
        const created = await res.json();
        if (!res.ok) {
          throw new Error(created?.error?.message || `No se pudo crear ${fullName(contact)}.`);
        }
        if (created.resourceName) {
          createdIdMap.set(contact.id, created.resourceName);
          if (contact.photoBase64) {
            await uploadPhoto(created.resourceName, contact.photoBase64, clientId);
          }
        }
        applied += 1;
        continue;
      }

      const patchBody = buildPatchBody(contact);
      patchBody.resourceName = contact.id;
      const patchUrl = `https://people.googleapis.com/v1/${contact.id}:updateContact?updatePersonFields=${encodeURIComponent(UPDATE_FIELDS)}`;
      const res = await googleFetch(
        patchUrl,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patchBody)
        },
        clientId
      );
      const updated = await res.json();
      if (!res.ok) {
        throw new Error(updated?.error?.message || `No se pudo actualizar ${fullName(contact)}.`);
      }

      if (contact.photoBase64) {
        await uploadPhoto(contact.id, contact.photoBase64, clientId);
      } else if (contact.photoRemoved) {
        const delRes = await googleFetch(
          `https://people.googleapis.com/v1/${contact.id}:deleteContactPhoto`,
          { method: 'DELETE' },
          clientId
        );
        if (!delRes.ok) {
          const err = await delRes.json().catch(() => ({}));
          throw new Error(err?.error?.message || `No se pudo quitar la foto de ${fullName(contact)}.`);
        }
      }

      applied += 1;
    } catch (err) {
      failures.push({ id: diff.id, name: diff.name, error: err.message });
    }
  }

  return { applied, failures, createdIdMap };
}
