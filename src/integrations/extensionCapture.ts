import {
  decodeBase64ToBytes,
  hasJpegMagicBytes,
  isBlockedSocialCdnUrl,
  PHOTO_MAX_BYTES,
  PHOTO_MAX_DIMENSION,
  PHOTO_MIME_TYPE,
  type ArchivedPhoto,
  type VerifiedSocialLink,
  type VerifiedSocialLinksMap,
} from '../adapters';
import { getContactFullName, type Contact } from '../core';
import { buildSocialMatchSuggestions } from '../social/matcher';
import type { ParsedSocialProfile, SocialMatchSuggestion } from '../social/types';

export const EXTENSION_CAPTURE_MESSAGE_SOURCE = 'contacts-tree-extension' as const;
export const EXTENSION_CAPTURE_MESSAGE_TYPE = 'CONTACTS_TREE_PROFILE_CAPTURE' as const;
export const EXTENSION_BULK_CAPTURE_MESSAGE_TYPE = 'CONTACTS_TREE_BULK_PROFILE_CAPTURE' as const;
export const EXTENSION_CAPTURE_VERSION = 1 as const;
export const MAX_EXTENSION_CAPTURE_JSON_CHARS = 1_200_000;
export const MAX_EXTENSION_BULK_CAPTURE_JSON_CHARS = 20_000_000;
export const MAX_BULK_CAPTURE_PROFILES = 200;

export const SUPPORTED_EXTENSION_PLATFORMS = [
  'instagram',
  'linkedin',
  'x',
  'facebook',
] as const;

export const SUPPORTED_BULK_LIST_KINDS = [
  'following',
  'followers',
  'connections',
  'friends',
] as const;

export type ExtensionPlatform = (typeof SUPPORTED_EXTENSION_PLATFORMS)[number];
export type BulkCaptureListKind = (typeof SUPPORTED_BULK_LIST_KINDS)[number];

const EXTENSION_PLATFORM_SET = new Set<string>(SUPPORTED_EXTENSION_PLATFORMS);
const BULK_LIST_KIND_SET = new Set<string>(SUPPORTED_BULK_LIST_KINDS);
const SAFE_JPEG_DATA_URL_PATTERN = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/;
const EXTRA_BLOCKED_CDN_HOSTS = ['fbcdn.net'] as const;

const PLATFORM_ALLOWED_HOSTS: Readonly<Record<ExtensionPlatform, ReadonlySet<string>>> = {
  instagram: new Set(['instagram.com', 'www.instagram.com']),
  linkedin: new Set(['linkedin.com', 'www.linkedin.com']),
  x: new Set(['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com']),
  facebook: new Set(['facebook.com', 'www.facebook.com', 'm.facebook.com']),
};

const PLATFORM_DISPLAY_LABELS: Readonly<Record<ExtensionPlatform, string>> = {
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  x: 'X',
  facebook: 'Facebook',
};

const LIST_KIND_DISPLAY_LABELS: Readonly<Record<BulkCaptureListKind, string>> = {
  following: 'Seguidos',
  followers: 'Seguidores',
  connections: 'Contactos',
  friends: 'Amigos',
};

const FORBIDDEN_EXTERNAL_PHOTO_FIELDS = ['photoUrl', 'avatarUrl', 'imageUrl', 'cdnUrl'] as const;

export interface CapturedProfilePhoto {
  dataUrl: string;
  bytes: Uint8Array;
  mimeType: typeof PHOTO_MIME_TYPE;
  width: number;
  height: number;
  byteLength: number;
}

export interface CapturedProfilePayload {
  id: string;
  type: typeof EXTENSION_CAPTURE_MESSAGE_TYPE;
  version: typeof EXTENSION_CAPTURE_VERSION;
  platform: ExtensionPlatform;
  displayName: string;
  handle: string;
  profileUrl: string;
  capturedAt: string;
  photo: CapturedProfilePhoto | null;
}

export interface CapturedBulkListPayload {
  id: string;
  type: typeof EXTENSION_BULK_CAPTURE_MESSAGE_TYPE;
  version: typeof EXTENSION_CAPTURE_VERSION;
  platform: ExtensionPlatform;
  listKind: BulkCaptureListKind;
  sourceUrl: string;
  capturedAt: string;
  profiles: CapturedProfilePayload[];
}

export interface BulkCaptureMatchItem {
  capture: CapturedProfilePayload;
  suggestion: SocialMatchSuggestion;
  contact: Contact;
}

export interface BulkCaptureMatchSummary {
  matched: BulkCaptureMatchItem[];
  unmatched: CapturedProfilePayload[];
}

export interface CandidateContactPhoto {
  id: string;
  contactId: string;
  platform: ExtensionPlatform;
  displayName: string;
  handle: string;
  profileUrl: string;
  archivedPhoto: ArchivedPhoto;
  photoBytes: Uint8Array;
  photoDataUrl: string;
  width: number;
  height: number;
  capturedAt: string;
}

export interface RankedCaptureContactMatch {
  contact: Contact;
  score: number;
  reason: string;
}

let captureSequence = 0;

function createCaptureId(platform: ExtensionPlatform, handle: string): string {
  captureSequence += 1;
  return `capture-${platform}-${handle.slice(0, 24)}-${captureSequence}`;
}

function normalizeHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/\.+$/, '');
}

function isAnyBlockedSocialCdnUrl(rawUrl: string): boolean {
  if (isBlockedSocialCdnUrl(rawUrl)) {
    return true;
  }
  try {
    const parsed = new URL(rawUrl);
    const hostname = normalizeHostname(parsed.hostname);
    return EXTRA_BLOCKED_CDN_HOSTS.some(
      (blockedHost) => hostname === blockedHost || hostname.endsWith(`.${blockedHost}`),
    );
  } catch {
    return false;
  }
}

function stripControlChars(raw: string): string {
  let clean = '';
  for (let index = 0; index < raw.length; index += 1) {
    const code = raw.charCodeAt(index);
    if (code >= 0x20 && code !== 0x7f) {
      clean += raw[index];
    }
  }
  return clean.replace(/\s+/g, ' ').trim();
}

export function formatExtensionPlatformLabel(platform: ExtensionPlatform): string {
  return PLATFORM_DISPLAY_LABELS[platform];
}

export function formatBulkListKindLabel(listKind: BulkCaptureListKind): string {
  return LIST_KIND_DISPLAY_LABELS[listKind];
}

export function canonicalizeCapturedProfileUrl(
  platform: ExtensionPlatform,
  rawUrl: string,
): { profileUrl: string; handleFromUrl: string } {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('//')) {
    throw new Error('La URL del perfil capturado no es válida.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('La URL del perfil capturado no es válida.');
  }

  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new Error('La URL del perfil debe usar HTTPS sin credenciales.');
  }

  if (isAnyBlockedSocialCdnUrl(parsed.href)) {
    throw new Error('No se admiten URLs de CDN externas en capturas de perfil.');
  }

  const hostname = normalizeHostname(parsed.hostname);
  if (!PLATFORM_ALLOWED_HOSTS[platform].has(hostname)) {
    throw new Error(`El dominio ${hostname} no coincide con la plataforma ${platform}.`);
  }

  const segments = parsed.pathname
    .split('/')
    .map((segment) => segment.trim())
    .filter(Boolean);

  if (platform === 'instagram') {
    const handle = segments[0]?.toLowerCase() ?? '';
    if (!/^[a-z0-9._]{1,30}$/.test(handle)) {
      throw new Error('La URL de Instagram no apunta a un perfil válido.');
    }
    return {
      profileUrl: `https://www.instagram.com/${handle}/`,
      handleFromUrl: handle,
    };
  }

  if (platform === 'linkedin') {
    if (segments.length < 2 || segments[0].toLowerCase() !== 'in') {
      throw new Error('La URL de LinkedIn debe corresponder a un perfil (/in/...).');
    }
    let decodedHandle: string;
    try {
      decodedHandle = decodeURIComponent(segments[1]);
    } catch {
      throw new Error('El identificador del perfil de LinkedIn no es válido.');
    }
    if (!decodedHandle || decodedHandle.length > 100 || /[/?#\\]/.test(decodedHandle)) {
      throw new Error('El identificador del perfil de LinkedIn no es válido.');
    }
    return {
      profileUrl: `https://www.linkedin.com/in/${encodeURIComponent(decodedHandle)}/`,
      handleFromUrl: decodedHandle,
    };
  }

  if (platform === 'x') {
    const handle = (segments[0] ?? '').replace(/^@/, '');
    if (!/^[A-Za-z0-9_]{1,15}$/.test(handle)) {
      throw new Error('La URL de X no apunta a un perfil válido.');
    }
    return {
      profileUrl: `https://x.com/${handle}`,
      handleFromUrl: handle,
    };
  }

  if (segments.length === 1 && segments[0].toLowerCase() === 'profile.php') {
    const numericId = parsed.searchParams.get('id')?.trim() ?? '';
    if (!/^\d{4,32}$/.test(numericId)) {
      throw new Error('La URL de Facebook no tiene un ID de perfil válido.');
    }
    return {
      profileUrl: `https://www.facebook.com/profile.php?id=${numericId}`,
      handleFromUrl: numericId,
    };
  }

  const facebookHandle = segments[0] ?? '';
  if (!/^[A-Za-z0-9.]{3,64}$/.test(facebookHandle)) {
    throw new Error('La URL de Facebook no apunta a un perfil válido.');
  }
  return {
    profileUrl: `https://www.facebook.com/${facebookHandle}`,
    handleFromUrl: facebookHandle,
  };
}

function validateCapturedPhoto(rawPhoto: unknown): CapturedProfilePhoto | null {
  if (rawPhoto === null || rawPhoto === undefined) {
    return null;
  }
  if (typeof rawPhoto !== 'object' || Array.isArray(rawPhoto)) {
    throw new Error('La foto capturada no tiene un formato válido.');
  }

  const candidate = rawPhoto as Record<string, unknown>;
  for (const forbiddenField of FORBIDDEN_EXTERNAL_PHOTO_FIELDS) {
    if (forbiddenField in candidate && candidate[forbiddenField]) {
      throw new Error('No se permiten URLs de fotos externas en capturas de la extensión.');
    }
  }

  if (candidate.mimeType !== PHOTO_MIME_TYPE) {
    throw new Error('La foto capturada debe estar en formato image/jpeg.');
  }

  const width = candidate.width;
  const height = candidate.height;
  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    width > PHOTO_MAX_DIMENSION ||
    height > PHOTO_MAX_DIMENSION
  ) {
    throw new Error(
      `Las dimensiones de la foto capturada deben estar entre 1 y ${PHOTO_MAX_DIMENSION} píxeles.`,
    );
  }

  const dataUrl = candidate.dataUrl;
  if (typeof dataUrl !== 'string' || !SAFE_JPEG_DATA_URL_PATTERN.test(dataUrl.trim())) {
    throw new Error('La foto capturada debe venir como data:image/jpeg;base64.');
  }

  const trimmedDataUrl = dataUrl.trim();
  let bytes: Uint8Array;
  try {
    bytes = decodeBase64ToBytes(trimmedDataUrl);
  } catch {
    throw new Error('No se pudo decodificar la imagen JPEG capturada.');
  }

  if (bytes.byteLength === 0 || bytes.byteLength > PHOTO_MAX_BYTES) {
    throw new Error('La foto capturada supera el límite de 512 KB.');
  }
  if (!hasJpegMagicBytes(bytes)) {
    throw new Error('Los bytes de la foto capturada no corresponden a un archivo JPEG válido.');
  }

  return {
    dataUrl: trimmedDataUrl,
    bytes,
    mimeType: PHOTO_MIME_TYPE,
    width,
    height,
    byteLength: bytes.byteLength,
  };
}

export function validateCapturedProfilePayload(raw: unknown): CapturedProfilePayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('La captura recibida no es un objeto válido.');
  }

  const candidate = raw as Record<string, unknown>;
  for (const forbiddenField of FORBIDDEN_EXTERNAL_PHOTO_FIELDS) {
    if (forbiddenField in candidate && candidate[forbiddenField]) {
      throw new Error('No se admiten URLs externas de avatar; usá bytes JPEG recortados.');
    }
  }

  if (candidate.type !== EXTENSION_CAPTURE_MESSAGE_TYPE) {
    throw new Error('El tipo de mensaje de la extensión no es compatible.');
  }
  if (candidate.version !== EXTENSION_CAPTURE_VERSION) {
    throw new Error('La versión de captura de la extensión no es compatible.');
  }

  const rawPlatform = typeof candidate.platform === 'string' ? candidate.platform.trim() : '';
  if (!EXTENSION_PLATFORM_SET.has(rawPlatform)) {
    throw new Error('La plataforma social de la captura no es compatible.');
  }
  const platform = rawPlatform as ExtensionPlatform;

  if (typeof candidate.profileUrl !== 'string') {
    throw new Error('Falta la URL canónica del perfil capturado.');
  }
  const { profileUrl, handleFromUrl } = canonicalizeCapturedProfileUrl(
    platform,
    candidate.profileUrl,
  );

  const rawHandle =
    typeof candidate.handle === 'string'
      ? stripControlChars(candidate.handle).replace(/^@/, '').slice(0, 80)
      : '';
  const handle = rawHandle || handleFromUrl;

  const rawDisplayName =
    typeof candidate.displayName === 'string'
      ? stripControlChars(candidate.displayName).slice(0, 160)
      : '';
  const displayName = rawDisplayName || handle;

  const rawCapturedAt =
    typeof candidate.capturedAt === 'string' && !Number.isNaN(Date.parse(candidate.capturedAt))
      ? new Date(candidate.capturedAt).toISOString()
      : new Date().toISOString();

  const photo = validateCapturedPhoto(candidate.photo ?? null);

  return {
    id: createCaptureId(platform, handle),
    type: EXTENSION_CAPTURE_MESSAGE_TYPE,
    version: EXTENSION_CAPTURE_VERSION,
    platform,
    displayName,
    handle,
    profileUrl,
    capturedAt: rawCapturedAt,
    photo,
  };
}

export function parseCapturedProfileJson(rawJson: string): CapturedProfilePayload {
  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    throw new Error('Pegá el JSON generado por la extensión para importar la captura.');
  }
  if (rawJson.length > MAX_EXTENSION_CAPTURE_JSON_CHARS) {
    throw new Error('El texto pegado supera el tamaño máximo permitido para una captura.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('El texto pegado no es un JSON válido.');
  }

  return validateCapturedProfilePayload(parsed);
}

export function parseExtensionCaptureMessageEvent(
  event: Pick<MessageEvent, 'origin' | 'source' | 'data'>,
  expectedOrigin: string,
  expectedSource: Window | null,
): CapturedProfilePayload | null {
  // Reject any cross-origin, opaque ("null"), frame, or popup message; extension bridge posts strictly to same-origin window.
  if (!expectedOrigin || expectedOrigin === 'null' || event.origin !== expectedOrigin) {
    return null;
  }
  if (!expectedSource || event.source !== expectedSource) {
    return null;
  }

  const envelope = event.data;
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
    return null;
  }

  const record = envelope as Record<string, unknown>;
  if (
    record.source !== EXTENSION_CAPTURE_MESSAGE_SOURCE ||
    record.type !== EXTENSION_CAPTURE_MESSAGE_TYPE ||
    record.version !== EXTENSION_CAPTURE_VERSION
  ) {
    return null;
  }

  return validateCapturedProfilePayload(record.payload);
}

function validateBulkSourceUrl(platform: ExtensionPlatform, rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('//')) {
    throw new Error('La URL de la lista capturada no es válida.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('La URL de la lista capturada no es válida.');
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new Error('La URL de la lista debe usar HTTPS sin credenciales.');
  }
  if (isAnyBlockedSocialCdnUrl(parsed.href)) {
    throw new Error('No se admiten URLs de CDN externas en capturas de lista.');
  }
  const hostname = normalizeHostname(parsed.hostname);
  if (!PLATFORM_ALLOWED_HOSTS[platform].has(hostname)) {
    throw new Error(`El dominio ${hostname} no coincide con la plataforma ${platform}.`);
  }
  return parsed.href;
}

export function validateCapturedBulkPayload(raw: unknown): CapturedBulkListPayload {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('El lote capturado no es un objeto válido.');
  }

  const candidate = raw as Record<string, unknown>;
  for (const forbiddenField of FORBIDDEN_EXTERNAL_PHOTO_FIELDS) {
    if (forbiddenField in candidate && candidate[forbiddenField]) {
      throw new Error('No se admiten URLs externas de avatar en lotes capturados.');
    }
  }

  if (candidate.type !== EXTENSION_BULK_CAPTURE_MESSAGE_TYPE) {
    throw new Error('El tipo de mensaje de lote de la extensión no es compatible.');
  }
  if (candidate.version !== EXTENSION_CAPTURE_VERSION) {
    throw new Error('La versión de lote de la extensión no es compatible.');
  }

  const rawPlatform = typeof candidate.platform === 'string' ? candidate.platform.trim() : '';
  if (!EXTENSION_PLATFORM_SET.has(rawPlatform)) {
    throw new Error('La plataforma social del lote no es compatible.');
  }
  const platform = rawPlatform as ExtensionPlatform;

  const rawListKind = typeof candidate.listKind === 'string' ? candidate.listKind.trim() : '';
  if (!BULK_LIST_KIND_SET.has(rawListKind)) {
    throw new Error('El tipo de lista capturada no es compatible.');
  }
  const listKind = rawListKind as BulkCaptureListKind;

  if (typeof candidate.sourceUrl !== 'string') {
    throw new Error('Falta la URL de origen de la lista capturada.');
  }
  const sourceUrl = validateBulkSourceUrl(platform, candidate.sourceUrl);

  if (!Array.isArray(candidate.profiles) || candidate.profiles.length === 0) {
    throw new Error('El lote capturado no contiene perfiles válidos.');
  }
  if (candidate.profiles.length > MAX_BULK_CAPTURE_PROFILES) {
    throw new Error(`El lote supera el máximo de ${MAX_BULK_CAPTURE_PROFILES} perfiles.`);
  }

  const batchCapturedAt =
    typeof candidate.capturedAt === 'string' && !Number.isNaN(Date.parse(candidate.capturedAt))
      ? new Date(candidate.capturedAt).toISOString()
      : new Date().toISOString();

  const deduplicated = new Map<string, CapturedProfilePayload>();
  for (const rawItem of candidate.profiles) {
    if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      throw new Error('Uno de los perfiles del lote no tiene un formato válido.');
    }
    const itemRecord = rawItem as Record<string, unknown>;
    const normalizedItem = validateCapturedProfilePayload({
      ...itemRecord,
      type: EXTENSION_CAPTURE_MESSAGE_TYPE,
      version: EXTENSION_CAPTURE_VERSION,
      capturedAt: itemRecord.capturedAt ?? batchCapturedAt,
    });
    if (normalizedItem.platform !== platform) {
      throw new Error('Todos los perfiles del lote deben pertenecer a la misma plataforma.');
    }
    const key = `${normalizedItem.platform}:${normalizedItem.handle.toLowerCase()}`;
    const existing = deduplicated.get(key);
    if (!existing || (!existing.photo && normalizedItem.photo)) {
      deduplicated.set(key, normalizedItem);
    }
  }

  return {
    id: `bulk-${createCaptureId(platform, listKind)}`,
    type: EXTENSION_BULK_CAPTURE_MESSAGE_TYPE,
    version: EXTENSION_CAPTURE_VERSION,
    platform,
    listKind,
    sourceUrl,
    capturedAt: batchCapturedAt,
    profiles: Array.from(deduplicated.values()),
  };
}

export function parseCapturedBulkJson(rawJson: string): CapturedBulkListPayload {
  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    throw new Error('Pegá el JSON generado por la extensión para importar el lote.');
  }
  if (rawJson.length > MAX_EXTENSION_BULK_CAPTURE_JSON_CHARS) {
    throw new Error('El texto pegado supera el tamaño máximo permitido para un lote.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('El texto pegado no es un JSON válido.');
  }
  return validateCapturedBulkPayload(parsed);
}

export function parseCapturedExtensionJson(
  rawJson: string,
):
  | { kind: 'single'; payload: CapturedProfilePayload }
  | { kind: 'bulk'; payload: CapturedBulkListPayload } {
  if (typeof rawJson !== 'string' || !rawJson.trim()) {
    throw new Error('Pegá el JSON generado por la extensión para importar la captura.');
  }
  if (rawJson.length > MAX_EXTENSION_BULK_CAPTURE_JSON_CHARS) {
    throw new Error('El texto pegado supera el tamaño máximo permitido.');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('El texto pegado no es un JSON válido.');
  }
  if (
    parsed &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    (parsed as Record<string, unknown>).type === EXTENSION_BULK_CAPTURE_MESSAGE_TYPE
  ) {
    return {
      kind: 'bulk',
      payload: validateCapturedBulkPayload(parsed),
    };
  }
  if (rawJson.length > MAX_EXTENSION_CAPTURE_JSON_CHARS) {
    throw new Error('El texto pegado supera el tamaño máximo permitido para una captura.');
  }
  return {
    kind: 'single',
    payload: validateCapturedProfilePayload(parsed),
  };
}

export function parseExtensionBulkCaptureMessageEvent(
  event: Pick<MessageEvent, 'origin' | 'source' | 'data'>,
  expectedOrigin: string,
  expectedSource: Window | null,
): CapturedBulkListPayload | null {
  if (!expectedOrigin || expectedOrigin === 'null' || event.origin !== expectedOrigin) {
    return null;
  }
  if (!expectedSource || event.source !== expectedSource) {
    return null;
  }

  const envelope = event.data;
  if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
    return null;
  }

  const record = envelope as Record<string, unknown>;
  if (
    record.source !== EXTENSION_CAPTURE_MESSAGE_SOURCE ||
    record.type !== EXTENSION_BULK_CAPTURE_MESSAGE_TYPE ||
    record.version !== EXTENSION_CAPTURE_VERSION
  ) {
    return null;
  }

  return validateCapturedBulkPayload(record.payload);
}

export function matchBulkCapturedProfiles(
  batch: CapturedBulkListPayload,
  contacts: readonly Contact[],
  existingSocialLinks: VerifiedSocialLinksMap,
): BulkCaptureMatchSummary {
  if (batch.profiles.length === 0) {
    return { matched: [], unmatched: [] };
  }
  if (contacts.length === 0) {
    return { matched: [], unmatched: [...batch.profiles] };
  }

  const contactsById = new Map(contacts.map((contact) => [contact.id, contact]));
  const captureByKey = new Map<string, CapturedProfilePayload>();
  const parsedProfiles: ParsedSocialProfile[] = batch.profiles.map((capture) => {
    const key = `${capture.platform}:${capture.handle.toLowerCase()}`;
    captureByKey.set(key, capture);
    return {
      platform: capture.platform,
      handle: capture.handle,
      displayName: capture.displayName,
      url: capture.profileUrl,
    };
  });

  const suggestions = buildSocialMatchSuggestions(contacts, parsedProfiles, existingSocialLinks);
  const matchedCaptureIds = new Set<string>();
  const matched: BulkCaptureMatchItem[] = [];

  for (const suggestion of suggestions) {
    const key = `${suggestion.profile.platform}:${suggestion.profile.handle.toLowerCase()}`;
    const capture = captureByKey.get(key);
    const contact = contactsById.get(suggestion.contactId);
    if (!capture || !contact || matchedCaptureIds.has(capture.id)) {
      continue;
    }
    matchedCaptureIds.add(capture.id);
    matched.push({ capture, suggestion, contact });
  }

  const unmatched = batch.profiles.filter((capture) => !matchedCaptureIds.has(capture.id));
  return { matched, unmatched };
}

function normalizeMatchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactIdentifier(value: string): string {
  return normalizeMatchText(value).replace(/\s+/g, '');
}

export function rankContactsForCapturedProfile(
  capture: CapturedProfilePayload,
  contacts: readonly Contact[],
): RankedCaptureContactMatch[] {
  const captureNameNorm = normalizeMatchText(capture.displayName);
  const captureNameTokens = new Set(captureNameNorm.split(' ').filter((token) => token.length >= 2));
  const captureHandleCompact = compactIdentifier(capture.handle);

  const ranked = contacts.map((contact) => {
    const fullName = getContactFullName(contact);
    const contactNameNorm = normalizeMatchText(fullName);
    const contactCompact = compactIdentifier(fullName);
    const contactNicknameNorm = normalizeMatchText(contact.nickname);
    const contactTokens = contactNameNorm.split(' ').filter((token) => token.length >= 2);
    const emailPrefixes = contact.emails
      .map((email) => compactIdentifier(email.value.split('@')[0] ?? ''))
      .filter(Boolean);

    let score = 0;
    let reason = '';

    if (captureNameNorm && contactNameNorm === captureNameNorm) {
      score += 100;
      reason = 'Nombre exacto';
    } else if (captureHandleCompact && emailPrefixes.includes(captureHandleCompact)) {
      score += 90;
      reason = 'Coincide con correo';
    } else if (captureHandleCompact && contactCompact && captureHandleCompact === contactCompact) {
      score += 85;
      reason = 'Coincide con usuario';
    } else if (captureNameNorm && contactNicknameNorm && captureNameNorm === contactNicknameNorm) {
      score += 80;
      reason = 'Coincide con apodo';
    } else {
      let matchingTokenCount = 0;
      for (const token of contactTokens) {
        if (captureNameTokens.has(token) || captureHandleCompact.includes(token)) {
          matchingTokenCount += 1;
        }
      }
      if (matchingTokenCount > 0) {
        score += matchingTokenCount * 30;
        reason = matchingTokenCount > 1 ? 'Coincidencia de nombre y apellido' : 'Coincidencia parcial';
      }
    }

    return { contact, score, reason };
  });

  return ranked.sort((left, right) => {
    if (right.score !== left.score) {
      return right.score - left.score;
    }
    return getContactFullName(left.contact).localeCompare(getContactFullName(right.contact), 'es');
  });
}

export function mergeVerifiedSocialLink(
  existingLinks: VerifiedSocialLinksMap,
  contactId: string,
  capture: CapturedProfilePayload,
): VerifiedSocialLinksMap {
  const currentForContact = existingLinks[contactId] ?? [];
  const nextEntry: VerifiedSocialLink = {
    platform: capture.platform,
    handle: capture.handle,
    url: capture.profileUrl,
    verifiedAt: capture.capturedAt,
  };

  const filtered = currentForContact.filter(
    (entry) =>
      !(
        entry.platform === capture.platform &&
        (entry.url.toLowerCase() === capture.profileUrl.toLowerCase() ||
          entry.handle.toLowerCase() === capture.handle.toLowerCase())
      ),
  );

  return {
    ...existingLinks,
    [contactId]: [nextEntry, ...filtered],
  };
}
