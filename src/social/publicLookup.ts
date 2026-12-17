import {
  isBlockedSocialCdnUrl,
  normalizePhotoContactId,
  PHOTO_MAX_BYTES,
  PHOTO_MAX_DIMENSION,
  PHOTO_MIME_TYPE,
  type ArchivedPhoto,
  type PhotoStore,
} from '../adapters';
import { cropImageBlobToSquareJpeg } from '../components/avatarUtils';
import type { PublicSocialProfile } from './types';
import { sanitizeHttpsProfileUrl } from './urlSafety';

const GITHUB_HANDLE_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
const BLUESKY_DID_PATTERN = /^did:[a-z]+:[A-Za-z0-9._:%-]{1,128}$/;
const BLUESKY_DOMAIN_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;
const BLUESKY_SINGLE_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

const ALLOWED_AVATAR_HOSTS = new Set([
  'avatars.githubusercontent.com',
  'cdn.bsky.app',
]);

const ALLOWED_RASTER_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);

const MAX_REMOTE_AVATAR_DOWNLOAD_BYTES = 8 * 1024 * 1024;

export interface ConvertedJpegPayload {
  bytes: Uint8Array;
  width: number;
  height: number;
}

export interface ArchiveSocialAvatarOptions {
  photoStore: PhotoStore;
  userId: string;
  contactId: string;
  avatarUrl: string;
  fetchImpl?: typeof fetch;
  convertBlobToJpeg?: (blob: Blob) => Promise<ConvertedJpegPayload>;
}

export function normalizeGitHubHandle(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return null;
  }

  let candidate = trimmed;
  if (/^https?:\/\//i.test(candidate)) {
    const safeUrl = sanitizeHttpsProfileUrl(candidate);
    if (!safeUrl) {
      return null;
    }
    try {
      const parsed = new URL(safeUrl);
      const hostname = parsed.hostname.toLowerCase();
      if (hostname !== 'github.com' && hostname !== 'www.github.com') {
        return null;
      }
      const segments = parsed.pathname.split('/').filter(Boolean);
      candidate = segments[0] ?? '';
    } catch {
      return null;
    }
  }

  candidate = candidate.replace(/^@+/, '').trim();
  if (!GITHUB_HANDLE_PATTERN.test(candidate)) {
    return null;
  }
  return candidate;
}

export function normalizeBlueskyHandle(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return null;
  }

  let candidate = trimmed;
  if (/^https?:\/\//i.test(candidate)) {
    const safeUrl = sanitizeHttpsProfileUrl(candidate);
    if (!safeUrl) {
      return null;
    }
    try {
      const parsed = new URL(safeUrl);
      const hostname = parsed.hostname.toLowerCase();
      if (hostname !== 'bsky.app' && hostname !== 'www.bsky.app') {
        return null;
      }
      const segments = parsed.pathname.split('/').filter(Boolean);
      if (segments[0]?.toLowerCase() === 'profile' && segments[1]) {
        candidate = decodeURIComponent(segments[1]);
      } else {
        return null;
      }
    } catch {
      return null;
    }
  }

  candidate = candidate.replace(/^@+/, '').trim();
  if (BLUESKY_DID_PATTERN.test(candidate)) {
    return candidate;
  }

  if (!candidate.includes('.') && BLUESKY_SINGLE_LABEL_PATTERN.test(candidate)) {
    candidate = `${candidate}.bsky.social`;
  }

  if (candidate.length > 253 || !BLUESKY_DOMAIN_PATTERN.test(candidate)) {
    return null;
  }
  return candidate.toLowerCase();
}

export function sanitizeAllowedSocialAvatarUrl(rawUrl: string | null | undefined): string | null {
  const safeHttps = sanitizeHttpsProfileUrl(rawUrl);
  if (!safeHttps || isBlockedSocialCdnUrl(safeHttps)) {
    return null;
  }
  try {
    const parsed = new URL(safeHttps);
    const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    if (!ALLOWED_AVATAR_HOSTS.has(hostname)) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

export async function fetchGitHubProfile(
  rawHandle: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<PublicSocialProfile> {
  const normalizedHandle = normalizeGitHubHandle(rawHandle);
  if (!normalizedHandle) {
    throw new Error('Ingresá un usuario válido de GitHub (por ejemplo, octocat).');
  }

  const endpoint = `https://api.github.com/users/${encodeURIComponent(normalizedHandle)}`;
  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      headers: {
        Accept: 'application/vnd.github+json',
      },
    });
  } catch {
    throw new Error('No se pudo conectar con la API pública de GitHub.');
  }

  if (response.status === 404) {
    throw new Error(`No se encontró el perfil @${normalizedHandle} en GitHub.`);
  }
  if (response.status === 403 || response.status === 429) {
    throw new Error('GitHub limitó temporalmente las consultas públicas. Probá en unos minutos.');
  }
  if (!response.ok) {
    throw new Error(`GitHub devolvió un error (${response.status}).`);
  }

  let payload: Record<string, unknown>;
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    throw new Error('La respuesta de GitHub no tiene un formato válido.');
  }

  const login =
    typeof payload.login === 'string' && payload.login.trim()
      ? payload.login.trim()
      : normalizedHandle;
  const name = typeof payload.name === 'string' ? payload.name.trim() : '';
  const bio = typeof payload.bio === 'string' ? payload.bio.trim() : '';
  const company = typeof payload.company === 'string' ? payload.company.trim() : '';
  const safeProfileUrl =
    sanitizeHttpsProfileUrl(typeof payload.html_url === 'string' ? payload.html_url : '') ||
    `https://github.com/${encodeURIComponent(login)}`;
  const safeAvatarUrl = sanitizeAllowedSocialAvatarUrl(
    typeof payload.avatar_url === 'string' ? payload.avatar_url : null,
  );

  return {
    platform: 'github',
    handle: login,
    displayName: name || login,
    url: safeProfileUrl,
    bio,
    company,
    avatarUrl: safeAvatarUrl,
  };
}

export async function fetchBlueskyProfile(
  rawHandle: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<PublicSocialProfile> {
  const normalizedHandle = normalizeBlueskyHandle(rawHandle);
  if (!normalizedHandle) {
    throw new Error('Ingresá un handle válido de Bluesky (por ejemplo, usuario.bsky.social).');
  }

  const endpoint = `https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=${encodeURIComponent(
    normalizedHandle,
  )}`;
  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      headers: {
        Accept: 'application/json',
      },
    });
  } catch {
    throw new Error('No se pudo conectar con la API pública de Bluesky.');
  }

  if (response.status === 400 || response.status === 404) {
    throw new Error(`No se encontró el perfil @${normalizedHandle} en Bluesky.`);
  }
  if (response.status === 429) {
    throw new Error('Bluesky limitó temporalmente las consultas públicas. Probá en unos minutos.');
  }
  if (!response.ok) {
    throw new Error(`Bluesky devolvió un error (${response.status}).`);
  }

  let payload: Record<string, unknown>;
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    throw new Error('La respuesta de Bluesky no tiene un formato válido.');
  }

  const handle =
    typeof payload.handle === 'string' && payload.handle.trim()
      ? payload.handle.trim().toLowerCase()
      : normalizedHandle;
  const displayName =
    typeof payload.displayName === 'string' ? payload.displayName.trim() : '';
  const bio = typeof payload.description === 'string' ? payload.description.trim() : '';
  const safeAvatarUrl = sanitizeAllowedSocialAvatarUrl(
    typeof payload.avatar === 'string' ? payload.avatar : null,
  );

  return {
    platform: 'bluesky',
    handle,
    displayName: displayName || handle,
    url: `https://bsky.app/profile/${encodeURIComponent(handle)}`,
    bio,
    company: '',
    avatarUrl: safeAvatarUrl,
  };
}

function hasJpegMagicBytes(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

function decodeBase64DataUrlToBytes(dataUrl: string): Uint8Array | null {
  const match = dataUrl.match(/^data:image\/jpeg;base64,([A-Za-z0-9+/]+=*)$/);
  if (!match) {
    return null;
  }
  try {
    const binary = atob(match[1]);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer());
  }
  const response = new Response(blob);
  return new Uint8Array(await response.arrayBuffer());
}

function supportsCanvas2d(): boolean {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return false;
  }
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) {
    return false;
  }
  try {
    return Boolean(document.createElement('canvas').getContext('2d'));
  } catch {
    return false;
  }
}

async function defaultConvertBlobToSquareJpeg(
  blob: Blob,
  fallbackRawBytes?: Uint8Array,
): Promise<ConvertedJpegPayload> {
  const rawBytes = fallbackRawBytes ?? (await readBlobBytes(blob));
  if (rawBytes.byteLength === 0) {
    throw new Error('El avatar descargado está vacío.');
  }

  if (supportsCanvas2d()) {
    try {
      const croppedDataUrl = await cropImageBlobToSquareJpeg(blob, PHOTO_MAX_DIMENSION);
      const croppedBytes = decodeBase64DataUrlToBytes(croppedDataUrl);
      if (
        croppedBytes &&
        croppedBytes.byteLength > 0 &&
        croppedBytes.byteLength <= PHOTO_MAX_BYTES &&
        hasJpegMagicBytes(croppedBytes)
      ) {
        return {
          bytes: croppedBytes,
          width: PHOTO_MAX_DIMENSION,
          height: PHOTO_MAX_DIMENSION,
        };
      }
    } catch {
      // Fall through to direct JPEG validation when browser canvas encoding is unavailable.
    }
  }

  if (hasJpegMagicBytes(rawBytes) && rawBytes.byteLength <= PHOTO_MAX_BYTES) {
    return {
      bytes: rawBytes,
      width: PHOTO_MAX_DIMENSION,
      height: PHOTO_MAX_DIMENSION,
    };
  }

  throw new Error('No se pudo convertir el avatar a JPEG de 512 × 512 píxeles.');
}

/**
 * Downloads a validated GitHub/Bluesky avatar image, converts it to local 512x512 JPEG bytes,
 * and persists it strictly through PhotoStore so external CDN URLs are never hotlinked.
 */
export async function archiveSocialAvatar(
  options: ArchiveSocialAvatarOptions,
): Promise<ArchivedPhoto> {
  const {
    photoStore,
    userId,
    contactId,
    avatarUrl,
    fetchImpl = globalThis.fetch,
    convertBlobToJpeg,
  } = options;

  const safeAvatarUrl = sanitizeAllowedSocialAvatarUrl(avatarUrl);
  if (!safeAvatarUrl) {
    throw new Error('La URL del avatar no pertenece a un origen HTTPS permitido.');
  }

  let response: Response;
  try {
    response = await fetchImpl(safeAvatarUrl);
  } catch {
    throw new Error('No se pudo descargar el avatar público desde el navegador.');
  }

  if (!response.ok) {
    throw new Error(`No se pudo descargar el avatar público (HTTP ${response.status}).`);
  }

  if (response.url && !sanitizeAllowedSocialAvatarUrl(response.url)) {
    throw new Error('El avatar público redirigió a un origen externo no permitido.');
  }

  const contentType = (response.headers.get('content-type') ?? '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (contentType && !ALLOWED_RASTER_MIME_TYPES.has(contentType)) {
    throw new Error('El avatar público no es una imagen raster válida (JPG, PNG o WebP).');
  }

  const arrayBuffer = await response.arrayBuffer();
  if (arrayBuffer.byteLength === 0 || arrayBuffer.byteLength > MAX_REMOTE_AVATAR_DOWNLOAD_BYTES) {
    throw new Error('El avatar público está vacío o supera el límite permitido.');
  }

  const rawBytes = new Uint8Array(arrayBuffer);
  const blob = new Blob([rawBytes], {
    type: contentType || PHOTO_MIME_TYPE,
  });
  const converted = convertBlobToJpeg
    ? await convertBlobToJpeg(blob)
    : await defaultConvertBlobToSquareJpeg(blob, rawBytes);

  return photoStore.archive({
    userId,
    contactId: normalizePhotoContactId(contactId),
    bytes: converted.bytes,
    mimeType: PHOTO_MIME_TYPE,
    width: converted.width,
    height: converted.height,
  });
}
