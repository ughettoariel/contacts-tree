import {
  GOOGLE_DRIVE_FILE_SCOPE,
  GoogleDrivePhotoStore,
  GoogleDrivePhotoStoreError,
} from '../adapters/googleDrivePhotoStore';
import {
  decodeBase64ToBytes,
  normalizePhotoContactId,
  PHOTO_MAX_DIMENSION,
  PHOTO_MIME_TYPE,
  sanitizeContactPhotoUrl,
  type ArchivedPhoto,
  type PhotoStore,
} from '../adapters/photoStore';
import { getContactFullName } from '../core/graph';
import { fromGoogleRelationType, toGoogleRelationType } from '../core/relations';
import type { Contact, ContactPhotoSource, PendingContactDiff } from '../core/types';
import { fetchAndCropRemotePhoto, type CroppedContactPhoto } from './photoCropper';

export { GOOGLE_DRIVE_FILE_SCOPE };

export const GOOGLE_PEOPLE_SCOPE = 'https://www.googleapis.com/auth/contacts';
export const GOOGLE_OAUTH_SCOPES = `${GOOGLE_PEOPLE_SCOPE} ${GOOGLE_DRIVE_FILE_SCOPE}`;

const PERSON_FIELDS =
  'names,nicknames,organizations,birthdays,phoneNumbers,emailAddresses,relations,biographies,photos,metadata';
const UPDATE_FIELDS =
  'names,nicknames,organizations,birthdays,phoneNumbers,emailAddresses,relations,biographies';
const GOOGLE_RESOURCE_NAME_PATTERN = /^people\/[A-Za-z0-9_-]{1,120}$/;

interface GoogleTokenResponse {
  access_token?: string;
  expires_in?: number | string;
  scope?: string;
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

export type GoogleApiErrorCode =
  | 'TOKEN_EXPIRED'
  | 'ETAG_CONFLICT'
  | 'FORBIDDEN'
  | 'RATE_LIMITED'
  | 'NETWORK_ERROR'
  | 'INVALID_RESOURCE'
  | 'API_ERROR';

export class GoogleApiError extends Error {
  readonly code: GoogleApiErrorCode;
  readonly status?: number;
  readonly contactId?: string;

  constructor(
    code: GoogleApiErrorCode,
    message: string,
    options: { status?: number; contactId?: string } = {},
  ) {
    super(message);
    this.name = 'GoogleApiError';
    this.code = code;
    this.status = options.status;
    this.contactId = options.contactId;
  }
}

export function isGoogleTokenExpiredError(error: unknown): boolean {
  return (
    (error instanceof GoogleApiError && error.code === 'TOKEN_EXPIRED') ||
    (error instanceof GoogleDrivePhotoStoreError && error.code === 'TOKEN_EXPIRED')
  );
}

export function isGoogleEtagConflictError(error: unknown): boolean {
  return error instanceof GoogleApiError && error.code === 'ETAG_CONFLICT';
}

export interface GooglePersonPhotoMetadata {
  primary?: boolean;
  source?: {
    type?: string;
    id?: string;
  };
}

export interface GooglePersonPhotoPayload {
  url?: string;
  default?: boolean;
  metadata?: GooglePersonPhotoMetadata;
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
  photos?: GooglePersonPhotoPayload[];
  biographies?: Array<{ value?: string; contentType?: string }>;
}

interface GoogleErrorPayload {
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

interface ConnectionsResponsePayload extends GoogleErrorPayload {
  connections?: GooglePersonPayload[];
  nextPageToken?: string;
}

interface UpdateContactPhotoResponsePayload extends GoogleErrorPayload {
  person?: GooglePersonPayload;
}

export interface GoogleSessionStatus {
  connected: boolean;
  expired: boolean;
  expiresAt: number;
  grantedScopes: string[];
}

export interface GoogleDiffFailure {
  id: string;
  name: string;
  error: string;
  code: GoogleApiErrorCode;
  status?: number;
}

export interface ApplyGoogleDiffsOptions {
  photoStore?: PhotoStore;
  userId?: string;
}

export interface ApplyGoogleDiffsResult {
  applied: number;
  appliedIds: string[];
  updatedContactsById: Map<string, Contact>;
  failures: GoogleDiffFailure[];
  createdIdMap: Map<string, string>;
  tokenExpired: boolean;
  hasConflicts: boolean;
}

export interface UploadContactPhotoResult {
  etag?: string;
  photoUrl: string | null;
}

export interface ArchiveAndUploadContactPhotoInput {
  contact: Contact;
  photoBytes: Uint8Array;
  photoDataUrl: string;
  width?: number;
  height?: number;
  userId: string;
  photoStore: PhotoStore;
  clientId?: string;
  uploadToGoogle?: boolean;
}

export interface ArchiveAndUploadContactPhotoResult {
  archivedPhoto: ArchivedPhoto;
  uploadedToGoogle: boolean;
  updatedContact: Contact;
}

export interface PromoteGoogleProfilePhotoInput {
  contact: Contact;
  userId: string;
  photoStore: PhotoStore;
  clientId?: string;
  fetchImage?: (url: string) => Promise<Blob>;
  cropPhoto?: (blob: Blob) => Promise<CroppedContactPhoto>;
}

export interface PromoteGoogleProfilePhotoResult {
  archivedPhoto: ArchivedPhoto;
  updatedContact: Contact;
}

export interface BulkPromoteGoogleProfilePhotoFailure {
  id: string;
  name: string;
  error: string;
  code?: GoogleApiErrorCode;
}

export interface BulkPromoteGoogleProfilePhotosInput {
  contacts: readonly Contact[];
  userId: string;
  photoStore: PhotoStore;
  clientId?: string;
  fetchImage?: (url: string) => Promise<Blob>;
  cropPhoto?: (blob: Blob) => Promise<CroppedContactPhoto>;
  onProgress?: (progress: { completed: number; total: number; currentContactName: string }) => void;
}

export interface BulkPromoteGoogleProfilePhotosResult {
  promotedCount: number;
  updatedContactsById: Map<string, Contact>;
  failures: BulkPromoteGoogleProfilePhotoFailure[];
  tokenExpired: boolean;
}

// Keep the OAuth access token strictly in memory (never written to localStorage or sessionStorage).
const MIN_TOKEN_LIFETIME_SECONDS = 1;
const MAX_TOKEN_LIFETIME_SECONDS = 86_400;
const DEFAULT_TOKEN_LIFETIME_SECONDS = 3500;
const MAX_ACCESS_TOKEN_LENGTH = 4096;

let accessToken: string | null = null;
let tokenExpiresAt = 0;
let sessionWasConnected = false;
let grantedScopes: string[] = [];
let activeClientId = '';
let activeScope = '';
let tokenClient: GoogleTokenClient | null = null;
let pendingTokenPromise: Promise<string> | null = null;
let pendingTokenResolve: ((token: string) => void) | null = null;
let pendingTokenReject: ((error: Error) => void) | null = null;

function isSafeBearerToken(token: string): boolean {
  if (token.length === 0 || token.length > MAX_ACCESS_TOKEN_LENGTH) {
    return false;
  }
  for (let index = 0; index < token.length; index += 1) {
    const code = token.charCodeAt(index);
    if (code <= 0x20 || code === 0x7f) {
      return false;
    }
  }
  return true;
}

function resolveTokenLifetimeMs(rawExpiresIn: number | string | undefined): number {
  const parsed = Number(rawExpiresIn);
  if (!Number.isFinite(parsed) || parsed < MIN_TOKEN_LIFETIME_SECONDS) {
    return DEFAULT_TOKEN_LIFETIME_SECONDS * 1000;
  }
  return Math.min(parsed, MAX_TOKEN_LIFETIME_SECONDS) * 1000;
}

export interface SeedGoogleAccessTokenOptions {
  expiresInSeconds?: number;
  scopes?: readonly string[];
}

export function seedGoogleAccessToken(
  token: string | null | undefined,
  options: SeedGoogleAccessTokenOptions = {},
): boolean {
  if (typeof token !== 'string') {
    return false;
  }
  const cleanToken = token.trim();
  if (!isSafeBearerToken(cleanToken)) {
    return false;
  }
  accessToken = cleanToken;
  tokenExpiresAt = Date.now() + resolveTokenLifetimeMs(options.expiresInSeconds);
  sessionWasConnected = true;
  activeClientId = '';
  activeScope = '';
  tokenClient = null;
  const resolvedScopes =
    options.scopes && options.scopes.length > 0
      ? options.scopes
      : [GOOGLE_PEOPLE_SCOPE, GOOGLE_DRIVE_FILE_SCOPE];
  grantedScopes = resolvedScopes.map((scope) => scope.trim()).filter(Boolean);
  return true;
}

export function hasActiveGoogleToken(): boolean {
  return Boolean(accessToken && Date.now() < tokenExpiresAt - 30_000);
}

export function isGoogleTokenExpired(): boolean {
  return Boolean(sessionWasConnected && !hasActiveGoogleToken());
}

export function getGoogleSessionStatus(): GoogleSessionStatus {
  return {
    connected: hasActiveGoogleToken(),
    expired: isGoogleTokenExpired(),
    expiresAt: tokenExpiresAt,
    grantedScopes: [...grantedScopes],
  };
}

export function resetGoogleSessionForTests(): void {
  accessToken = null;
  tokenExpiresAt = 0;
  sessionWasConnected = false;
  grantedScopes = [];
  activeClientId = '';
  activeScope = '';
  tokenClient = null;
  pendingTokenPromise = null;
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
  const rejectPending = pendingTokenReject;
  accessToken = null;
  tokenExpiresAt = 0;
  sessionWasConnected = false;
  grantedScopes = [];
  activeClientId = '';
  activeScope = '';
  tokenClient = null;
  pendingTokenPromise = null;
  pendingTokenResolve = null;
  pendingTokenReject = null;
  rejectPending?.(new Error('Se cerró la sesión de Google antes de completar la autorización.'));
}

function clearExpiredToken(): void {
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

export function isValidGoogleResourceName(resourceName: string | null | undefined): boolean {
  return typeof resourceName === 'string' && GOOGLE_RESOURCE_NAME_PATTERN.test(resourceName.trim());
}

export function assertValidGoogleResourceName(
  resourceName: string | null | undefined,
  contactId?: string,
): string {
  const trimmed = String(resourceName ?? '').trim();
  if (!GOOGLE_RESOURCE_NAME_PATTERN.test(trimmed)) {
    throw new GoogleApiError(
      'INVALID_RESOURCE',
      'El identificador del contacto de Google no es válido.',
      { contactId },
    );
  }
  return trimmed;
}

export function requestGoogleAccessToken(
  clientId: string,
  options: { prompt?: string; scope?: string } = {},
): Promise<string> {
  const oauth2 = ensureGisLoaded();
  const cleanClientId = clientId.trim();
  if (!cleanClientId) {
    throw new Error('Ingresá tu Google OAuth Client ID antes de conectar.');
  }

  const requestedScope = options.scope?.trim() || GOOGLE_OAUTH_SCOPES;
  if (pendingTokenPromise && activeClientId === cleanClientId && activeScope === requestedScope) {
    return pendingTokenPromise;
  }

  // If a previous authorization request was still unsettled for another client or scope, reject it cleanly before replacing callbacks.
  if (pendingTokenReject) {
    const staleReject = pendingTokenReject;
    pendingTokenPromise = null;
    pendingTokenResolve = null;
    pendingTokenReject = null;
    staleReject(new Error('Se reemplazó la solicitud de autorización de Google pendiente.'));
  }

  if (!tokenClient || activeClientId !== cleanClientId || activeScope !== requestedScope) {
    activeClientId = cleanClientId;
    activeScope = requestedScope;
    tokenClient = oauth2.initTokenClient({
      client_id: cleanClientId,
      scope: requestedScope,
      callback: (response) => {
        const resolve = pendingTokenResolve;
        const reject = pendingTokenReject;
        pendingTokenPromise = null;
        pendingTokenResolve = null;
        pendingTokenReject = null;

        if (response.error) {
          if (
            response.error === 'interaction_required' ||
            response.error === 'login_required' ||
            response.error === 'consent_required'
          ) {
            clearExpiredToken();
            reject?.(
              new GoogleApiError(
                'TOKEN_EXPIRED',
                'Tu sesión de Google venció. Volvé a conectar tu cuenta para sincronizar.',
                { status: 401 },
              ),
            );
          } else {
            const message =
              response.error === 'access_denied'
                ? 'Cancelaste el permiso de Google Contacts y Google Drive.'
                : `Error de autorización de Google: ${response.error}`;
            reject?.(new Error(message));
          }
        } else if (response.access_token) {
          accessToken = response.access_token;
          tokenExpiresAt = Date.now() + resolveTokenLifetimeMs(response.expires_in);
          sessionWasConnected = true;
          grantedScopes = (response.scope ?? requestedScope)
            .split(/\s+/)
            .map((scope) => scope.trim())
            .filter(Boolean);
          resolve?.(accessToken);
        } else {
          reject?.(new Error('Google no devolvió un token de acceso.'));
        }
      },
      error_callback: (error) => {
        const reject = pendingTokenReject;
        pendingTokenPromise = null;
        pendingTokenResolve = null;
        pendingTokenReject = null;
        const message =
          error?.type === 'popup_closed'
            ? 'Se cerró la ventana de inicio de sesión antes de terminar.'
            : 'No se pudo abrir la ventana de inicio de sesión de Google.';
        reject?.(new Error(message));
      },
    });
  }

  const prompt = options.prompt ?? 'consent';
  let requestSettled = false;
  const requestPromise = new Promise<string>((resolve, reject) => {
    pendingTokenResolve = (token) => {
      requestSettled = true;
      resolve(token);
    };
    pendingTokenReject = (error) => {
      requestSettled = true;
      reject(error);
    };
  });
  pendingTokenPromise = requestPromise;
  try {
    tokenClient?.requestAccessToken({ prompt });
  } catch (error) {
    pendingTokenPromise = null;
    pendingTokenResolve = null;
    pendingTokenReject = null;
    return Promise.reject(
      error instanceof Error ? error : new Error('No se pudo iniciar la autorización de Google.'),
    );
  }
  if (requestSettled) {
    pendingTokenPromise = null;
  }
  return requestPromise;
}

export async function ensureGoogleAccessToken(
  clientId: string = activeClientId,
): Promise<string> {
  if (hasActiveGoogleToken() && accessToken) {
    return accessToken;
  }

  const cleanClientId = clientId.trim();
  if (!cleanClientId || !window.google?.accounts?.oauth2?.initTokenClient) {
    clearExpiredToken();
    throw new GoogleApiError(
      'TOKEN_EXPIRED',
      'Tu sesión de Google venció. Volvé a conectar tu cuenta para sincronizar.',
      { status: 401 },
    );
  }

  try {
    return await requestGoogleAccessToken(cleanClientId, { prompt: '' });
  } catch {
    clearExpiredToken();
    throw new GoogleApiError(
      'TOKEN_EXPIRED',
      'Tu sesión de Google venció. Volvé a conectar tu cuenta para sincronizar.',
      { status: 401 },
    );
  }
}

export function createGoogleDrivePhotoStore(clientId: string = activeClientId): GoogleDrivePhotoStore {
  return new GoogleDrivePhotoStore({
    getAccessToken: () => ensureGoogleAccessToken(clientId),
    onUnauthorized: () => {
      clearExpiredToken();
    },
  });
}

async function googleFetch(
  url: string,
  options: RequestInit = {},
  clientId: string = activeClientId,
): Promise<Response> {
  let token = await ensureGoogleAccessToken(clientId);

  const performRequest = async (bearerToken: string): Promise<Response> => {
    const headers = new Headers(options.headers);
    headers.set('Authorization', `Bearer ${bearerToken}`);
    try {
      return await fetch(url, {
        ...options,
        headers,
      });
    } catch {
      throw new GoogleApiError(
        'NETWORK_ERROR',
        'No se pudo conectar con Google Contacts. Revisá tu conexión e intentá de nuevo.',
      );
    }
  };

  let response = await performRequest(token);
  if (response.status === 401) {
    clearExpiredToken();
    const cleanClientId = clientId.trim();
    if (cleanClientId && window.google?.accounts?.oauth2?.initTokenClient) {
      try {
        token = await requestGoogleAccessToken(cleanClientId, { prompt: '' });
      } catch {
        clearExpiredToken();
        throw new GoogleApiError(
          'TOKEN_EXPIRED',
          'Tu sesión de Google venció. Volvé a conectar tu cuenta para sincronizar.',
          { status: 401 },
        );
      }
      response = await performRequest(token);
    }
    if (response.status === 401) {
      clearExpiredToken();
      throw new GoogleApiError(
        'TOKEN_EXPIRED',
        'Tu sesión de Google venció. Volvé a conectar tu cuenta para sincronizar.',
        { status: 401 },
      );
    }
  }

  return response;
}

function classifyGoogleResponseError(
  status: number,
  payload: GoogleErrorPayload | null | undefined,
  fallbackMessage: string,
  context: { contactName?: string; contactId?: string } = {},
): GoogleApiError {
  const apiStatus = String(payload?.error?.status ?? '').toUpperCase();
  const apiMessage = String(payload?.error?.message ?? '').toLowerCase();

  if (status === 401) {
    clearExpiredToken();
    return new GoogleApiError(
      'TOKEN_EXPIRED',
      'Tu sesión de Google venció. Volvé a conectar tu cuenta para sincronizar.',
      { status, contactId: context.contactId },
    );
  }

  const isEtagConflict =
    status === 409 ||
    status === 412 ||
    apiStatus === 'FAILED_PRECONDITION' ||
    apiStatus === 'ABORTED' ||
    (status === 400 &&
      (apiMessage.includes('etag') ||
        apiMessage.includes('precondition') ||
        apiMessage.includes('conflict')));

  if (isEtagConflict) {
    const label = context.contactName ? ` "${context.contactName}"` : '';
    return new GoogleApiError(
      'ETAG_CONFLICT',
      `El contacto${label} cambió en Google Contacts desde la última sincronización (conflicto de etag). Sincronizá desde Google antes de volver a guardar.`,
      { status, contactId: context.contactId },
    );
  }

  if (status === 403) {
    return new GoogleApiError(
      'FORBIDDEN',
      'Google rechazó el permiso necesario. Reconectá tu cuenta y aceptá los permisos de Google Contacts y Google Drive.',
      { status, contactId: context.contactId },
    );
  }

  if (status === 429) {
    return new GoogleApiError(
      'RATE_LIMITED',
      'Google limitó temporalmente las solicitudes. Esperá unos segundos y volvé a intentar.',
      { status, contactId: context.contactId },
    );
  }

  return new GoogleApiError('API_ERROR', fallbackMessage, {
    status,
    contactId: context.contactId,
  });
}

function googleBirthdayToIso(birthdays: GooglePersonPayload['birthdays']): string {
  const date = birthdays?.[0]?.date;
  if (!date?.month || !date.day) {
    return '';
  }
  const year = date.year ? String(date.year).padStart(4, '0') : '0000';
  return `${year}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`;
}

function isoToGoogleBirthdays(
  isoDate: string,
): Array<{ date: { year?: number; month: number; day: number } }> {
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

function resolveGooglePersonPhoto(
  photos: GooglePersonPayload['photos'],
): { photoUrl: string | null; photoSource?: ContactPhotoSource } {
  const nonDefaultPhotos = (photos ?? [])
    .filter((photo) => !photo.default)
    .map((photo) => ({
      url: sanitizeContactPhotoUrl(photo.url),
      sourceType: String(photo.metadata?.source?.type ?? '').toUpperCase(),
    }))
    .filter((entry): entry is { url: string; sourceType: string } => Boolean(entry.url));

  if (nonDefaultPhotos.length === 0) {
    return { photoUrl: null };
  }

  const contactPhoto = nonDefaultPhotos.find((entry) => entry.sourceType === 'CONTACT');
  if (contactPhoto) {
    return { photoUrl: contactPhoto.url, photoSource: 'contact' };
  }

  const profilePhoto = nonDefaultPhotos.find(
    (entry) => entry.sourceType === 'PROFILE' || entry.sourceType === 'DOMAIN_PROFILE',
  );
  if (profilePhoto) {
    return { photoUrl: profilePhoto.url, photoSource: 'profile' };
  }

  return { photoUrl: nonDefaultPhotos[0].url };
}

export function isGoogleProfileOnlyPhoto(contact: Contact): boolean {
  return (
    !contact.photoRemoved &&
    !contact.photoBase64 &&
    contact.photoSource === 'profile' &&
    Boolean(sanitizeContactPhotoUrl(contact.photoUrl)) &&
    isValidGoogleResourceName(contact.resourceName || contact.id)
  );
}

export function mapGooglePersonToContact(person: GooglePersonPayload): Contact {
  const primaryName = person.names?.[0] ?? {};
  const primaryOrganization = person.organizations?.[0] ?? {};
  const resolvedPhoto = resolveGooglePersonPhoto(person.photos);

  const mapped: Contact = {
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
      label: fromGoogleRelationType(relation.type ?? relation.formattedType),
      value: relation.person ?? '',
    })),
    photoUrl: resolvedPhoto.photoUrl,
    photoBase64: null,
    photoRemoved: false,
    notes: person.biographies?.[0]?.value ?? '',
  };

  if (resolvedPhoto.photoSource) {
    mapped.photoSource = resolvedPhoto.photoSource;
  }

  return mapped;
}

export async function pullGoogleContacts(clientId: string = activeClientId): Promise<Contact[]> {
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
    const payload = (await response.json().catch(() => ({}))) as ConnectionsResponsePayload;
    if (!response.ok) {
      throw classifyGoogleResponseError(
        response.status,
        payload,
        'No se pudieron leer los contactos de Google.',
      );
    }

    for (const person of payload.connections ?? []) {
      if (!person.resourceName || !isValidGoogleResourceName(person.resourceName)) {
        continue;
      }
      contacts.push(mapGooglePersonToContact(person));
    }
    nextPageToken = payload.nextPageToken ?? '';
  } while (nextPageToken);

  return contacts;
}

export function buildGooglePatchBody(contact: Contact): Record<string, unknown> {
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
      .map((relation) => ({
        person: relation.value,
        type: toGoogleRelationType(relation.label),
      })),
    biographies: contact.notes
      ? [{ value: contact.notes, contentType: 'TEXT_PLAIN' }]
      : [],
  };
}

export async function uploadGoogleContactPhoto(
  resourceName: string,
  photoDataUrl: string,
  clientId: string = activeClientId,
): Promise<UploadContactPhotoResult> {
  const safeResourceName = assertValidGoogleResourceName(resourceName, resourceName);
  const rawBase64 = photoDataUrl.includes(',')
    ? (photoDataUrl.split(',').pop() ?? '')
    : photoDataUrl;
  const response = await googleFetch(
    `https://people.googleapis.com/v1/${safeResourceName}:updateContactPhoto`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        photoBytes: rawBase64,
        personFields: 'photos,metadata',
      }),
    },
    clientId,
  );
  const payload = (await response.json().catch(() => ({}))) as UpdateContactPhotoResponsePayload;
  if (!response.ok) {
    throw classifyGoogleResponseError(
      response.status,
      payload,
      'No se pudo subir la foto a Google Contacts.',
      { contactId: safeResourceName },
    );
  }

  const primaryPhoto = (payload.person?.photos ?? []).find((photo) => !photo.default) ?? null;
  return {
    etag: payload.person?.etag,
    photoUrl: sanitizeContactPhotoUrl(primaryPhoto?.url),
  };
}

export async function deleteGoogleContactPhoto(
  resourceName: string,
  clientId: string = activeClientId,
): Promise<UploadContactPhotoResult> {
  const safeResourceName = assertValidGoogleResourceName(resourceName, resourceName);
  const response = await googleFetch(
    `https://people.googleapis.com/v1/${safeResourceName}:deleteContactPhoto?personFields=${encodeURIComponent('photos,metadata')}`,
    { method: 'DELETE' },
    clientId,
  );
  const payload = (await response.json().catch(() => ({}))) as UpdateContactPhotoResponsePayload;
  if (!response.ok) {
    throw classifyGoogleResponseError(
      response.status,
      payload,
      'No se pudo quitar la foto de Google Contacts.',
      { contactId: safeResourceName },
    );
  }

  return {
    etag: payload.person?.etag,
    photoUrl: null,
  };
}

export async function archiveAndUploadContactPhoto(
  input: ArchiveAndUploadContactPhotoInput,
): Promise<ArchiveAndUploadContactPhotoResult> {
  const safeContactId = normalizePhotoContactId(input.contact.resourceName || input.contact.id);
  let archivedPhoto: ArchivedPhoto;
  try {
    archivedPhoto = await input.photoStore.archive({
      userId: input.userId,
      contactId: safeContactId,
      bytes: input.photoBytes,
      mimeType: PHOTO_MIME_TYPE,
      width: input.width ?? PHOTO_MAX_DIMENSION,
      height: input.height ?? PHOTO_MAX_DIMENSION,
    });
  } catch (error) {
    if (error instanceof GoogleDrivePhotoStoreError && error.code === 'TOKEN_EXPIRED') {
      clearExpiredToken();
    }
    throw error;
  }

  const targetResourceName = input.contact.resourceName || input.contact.id;
  if (input.uploadToGoogle && isValidGoogleResourceName(targetResourceName)) {
    const uploaded = await uploadGoogleContactPhoto(
      targetResourceName,
      input.photoDataUrl,
      input.clientId ?? activeClientId,
    );
    return {
      archivedPhoto,
      uploadedToGoogle: true,
      updatedContact: {
        ...input.contact,
        etag: uploaded.etag ?? input.contact.etag,
        photoUrl: uploaded.photoUrl ?? input.contact.photoUrl,
        photoBase64: uploaded.photoUrl ? null : (archivedPhoto.dataUrl ?? input.photoDataUrl),
        photoRef: archivedPhoto.storageRef,
        photoRemoved: false,
        photoSource: 'contact',
      },
    };
  }

  return {
    archivedPhoto,
    uploadedToGoogle: false,
    updatedContact: {
      ...input.contact,
      photoBase64: archivedPhoto.dataUrl ?? input.photoDataUrl,
      photoRef: archivedPhoto.storageRef,
      photoRemoved: false,
    },
  };
}

export async function promoteGoogleProfilePhoto(
  input: PromoteGoogleProfilePhotoInput,
): Promise<PromoteGoogleProfilePhotoResult> {
  assertValidGoogleResourceName(input.contact.resourceName || input.contact.id, input.contact.id);
  const safePhotoUrl = sanitizeContactPhotoUrl(input.contact.photoUrl);
  if (!safePhotoUrl) {
    throw new Error('El contacto no tiene una foto de perfil de Google disponible para guardar.');
  }

  const cropped = await fetchAndCropRemotePhoto(safePhotoUrl, {
    fetchImage: input.fetchImage,
    cropPhoto: input.cropPhoto,
    targetSize: PHOTO_MAX_DIMENSION,
  });

  const result = await archiveAndUploadContactPhoto({
    contact: input.contact,
    photoBytes: cropped.bytes,
    photoDataUrl: cropped.dataUrl,
    width: cropped.width,
    height: cropped.height,
    userId: input.userId,
    photoStore: input.photoStore,
    clientId: input.clientId,
    uploadToGoogle: true,
  });

  return {
    archivedPhoto: result.archivedPhoto,
    updatedContact: {
      ...result.updatedContact,
      photoSource: 'contact',
    },
  };
}

export async function promoteGoogleProfilePhotosBulk(
  input: BulkPromoteGoogleProfilePhotosInput,
): Promise<BulkPromoteGoogleProfilePhotosResult> {
  const eligibleContacts = input.contacts.filter(isGoogleProfileOnlyPhoto);
  const updatedContactsById = new Map<string, Contact>();
  const failures: BulkPromoteGoogleProfilePhotoFailure[] = [];
  let promotedCount = 0;
  let tokenExpired = false;

  for (let index = 0; index < eligibleContacts.length; index += 1) {
    const contact = eligibleContacts[index];
    const fullName = getContactFullName(contact);
    input.onProgress?.({
      completed: index,
      total: eligibleContacts.length,
      currentContactName: fullName,
    });

    try {
      const result = await promoteGoogleProfilePhoto({
        contact,
        userId: input.userId,
        photoStore: input.photoStore,
        clientId: input.clientId,
        fetchImage: input.fetchImage,
        cropPhoto: input.cropPhoto,
      });
      updatedContactsById.set(contact.id, result.updatedContact);
      promotedCount += 1;
    } catch (error) {
      const isExpired = isGoogleTokenExpiredError(error);
      if (isExpired) {
        clearExpiredToken();
        tokenExpired = true;
      }

      failures.push({
        id: contact.id,
        name: fullName,
        error:
          error instanceof Error
            ? error.message
            : 'No se pudo guardar la foto en Google Contacts.',
        code: isExpired
          ? 'TOKEN_EXPIRED'
          : error instanceof GoogleApiError
            ? error.code
            : undefined,
      });

      if (isExpired) {
        break;
      }
    }
  }

  return {
    promotedCount,
    updatedContactsById,
    failures,
    tokenExpired,
  };
}

export async function applyGoogleDiffs(
  diffs: readonly PendingContactDiff[],
  contacts: readonly Contact[],
  clientId: string = activeClientId,
  options: ApplyGoogleDiffsOptions = {},
): Promise<ApplyGoogleDiffsResult> {
  const contactsById = new Map(contacts.map((contact) => [contact.id, contact]));
  const failures: GoogleDiffFailure[] = [];
  const createdIdMap = new Map<string, string>();
  const updatedContactsById = new Map<string, Contact>();
  const appliedIds: string[] = [];
  let applied = 0;
  let tokenExpired = false;
  let hasConflicts = false;

  for (const diff of diffs) {
    const contact = contactsById.get(diff.id);
    if (!contact) {
      continue;
    }

    const fullName = getContactFullName(contact);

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
        const created = (await response.json().catch(() => ({}))) as GooglePersonPayload &
          GoogleErrorPayload;
        if (!response.ok) {
          throw classifyGoogleResponseError(
            response.status,
            created,
            `No se pudo crear ${fullName} en Google Contacts.`,
            { contactName: fullName, contactId: contact.id },
          );
        }

        let syncedContact: Contact = {
          ...contact,
          id: created.resourceName ?? contact.id,
          resourceName: created.resourceName ?? contact.resourceName,
          etag: created.etag ?? contact.etag,
        };

        if (created.resourceName && isValidGoogleResourceName(created.resourceName)) {
          createdIdMap.set(contact.id, created.resourceName);
          if (contact.photoBase64) {
            if (options.photoStore && options.userId) {
              await options.photoStore.archive({
                userId: options.userId,
                contactId: normalizePhotoContactId(created.resourceName),
                bytes: decodeBase64ToBytes(contact.photoBase64),
                mimeType: PHOTO_MIME_TYPE,
                width: PHOTO_MAX_DIMENSION,
                height: PHOTO_MAX_DIMENSION,
              });
            }
            const photoResult = await uploadGoogleContactPhoto(
              created.resourceName,
              contact.photoBase64,
              clientId,
            );
            syncedContact = {
              ...syncedContact,
              etag: photoResult.etag ?? syncedContact.etag,
              photoUrl: photoResult.photoUrl ?? syncedContact.photoUrl,
              photoBase64: null,
              photoRemoved: false,
              photoSource: 'contact',
            };
          }
        }

        updatedContactsById.set(contact.id, syncedContact);
        appliedIds.push(contact.id);
        applied += 1;
        continue;
      }

      const targetResourceName = assertValidGoogleResourceName(
        contact.resourceName || contact.id,
        contact.id,
      );
      const patchBody = buildGooglePatchBody(contact);
      patchBody.resourceName = targetResourceName;
      const patchUrl =
        `https://people.googleapis.com/v1/${targetResourceName}:updateContact` +
        `?updatePersonFields=${encodeURIComponent(UPDATE_FIELDS)}` +
        `&personFields=${encodeURIComponent(PERSON_FIELDS)}`;
      const response = await googleFetch(
        patchUrl,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patchBody),
        },
        clientId,
      );
      const updated = (await response.json().catch(() => ({}))) as GooglePersonPayload &
        GoogleErrorPayload;
      if (!response.ok) {
        throw classifyGoogleResponseError(
          response.status,
          updated,
          `No se pudo actualizar ${fullName} en Google Contacts.`,
          { contactName: fullName, contactId: contact.id },
        );
      }

      let syncedContact: Contact = {
        ...contact,
        etag: updated.etag ?? contact.etag,
      };

      if (contact.photoBase64) {
        let archivedPhotoRef = contact.photoRef;
        if (options.photoStore && options.userId) {
          const archivedPhoto = await options.photoStore.archive({
            userId: options.userId,
            contactId: normalizePhotoContactId(targetResourceName),
            bytes: decodeBase64ToBytes(contact.photoBase64),
            mimeType: PHOTO_MIME_TYPE,
            width: PHOTO_MAX_DIMENSION,
            height: PHOTO_MAX_DIMENSION,
          });
          archivedPhotoRef = archivedPhoto.storageRef;
        }
        const photoResult = await uploadGoogleContactPhoto(
          targetResourceName,
          contact.photoBase64,
          clientId,
        );
        syncedContact = {
          ...syncedContact,
          etag: photoResult.etag ?? syncedContact.etag,
          photoUrl: photoResult.photoUrl ?? syncedContact.photoUrl,
          photoBase64: null,
          ...(archivedPhotoRef ? { photoRef: archivedPhotoRef } : {}),
          photoRemoved: false,
          photoSource: 'contact',
        };
      } else if (contact.photoRemoved) {
        const deletedPhotoResult = await deleteGoogleContactPhoto(targetResourceName, clientId);
        syncedContact = {
          ...syncedContact,
          etag: deletedPhotoResult.etag ?? syncedContact.etag,
          photoUrl: null,
          photoBase64: null,
          photoRemoved: false,
          photoSource: undefined,
        };
      }

      updatedContactsById.set(contact.id, syncedContact);
      appliedIds.push(contact.id);
      applied += 1;
    } catch (error) {
      const apiError =
        error instanceof GoogleApiError
          ? error
          : error instanceof GoogleDrivePhotoStoreError
            ? new GoogleApiError(
                error.code === 'TOKEN_EXPIRED'
                  ? 'TOKEN_EXPIRED'
                  : error.code === 'FORBIDDEN'
                    ? 'FORBIDDEN'
                    : 'API_ERROR',
                error.message,
                { status: error.status, contactId: diff.id },
              )
            : new GoogleApiError(
                'API_ERROR',
                error instanceof Error ? error.message : 'Error desconocido al actualizar contacto.',
                { contactId: diff.id },
              );

      if (apiError.code === 'ETAG_CONFLICT') {
        hasConflicts = true;
      }
      if (apiError.code === 'TOKEN_EXPIRED') {
        clearExpiredToken();
        tokenExpired = true;
      }

      failures.push({
        id: diff.id,
        name: diff.name,
        error: apiError.message,
        code: apiError.code,
        status: apiError.status,
      });

      if (apiError.code === 'TOKEN_EXPIRED') {
        break;
      }
    }
  }

  return {
    applied,
    appliedIds,
    updatedContactsById,
    failures,
    createdIdMap,
    tokenExpired,
    hasConflicts,
  };
}
