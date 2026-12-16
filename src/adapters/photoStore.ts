export const PHOTO_MAX_DIMENSION = 512;
export const PHOTO_MIME_TYPE = 'image/jpeg' as const;
export const PHOTO_MAX_BYTES = 512 * 1024;

export const BLOCKED_SOCIAL_CDN_HOSTS = [
  'licdn.com',
  'cdninstagram.com',
  'twimg.com',
] as const;

const SAFE_SEGMENT_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;

export type PhotoStoreProvider =
  | 'memory'
  | 'google-drive'
  | 'firebase-storage'
  | 'cloudflare-r2';

export interface ArchivedPhoto {
  id: string;
  contactId: string;
  provider: PhotoStoreProvider;
  mimeType: typeof PHOTO_MIME_TYPE;
  width: number;
  height: number;
  byteLength: number;
  archivedAt: string;
  storageRef: string;
  dataUrl?: string;
}

export interface ArchivePhotoInput {
  userId: string;
  contactId: string;
  bytes: Uint8Array;
  mimeType: typeof PHOTO_MIME_TYPE;
  width: number;
  height: number;
}

export interface PhotoStore {
  readonly provider: PhotoStoreProvider;
  archive(input: ArchivePhotoInput): Promise<ArchivedPhoto>;
  get(userId: string, photoId: string): Promise<ArchivedPhoto | null>;
  delete(userId: string, photoId: string): Promise<void>;
  listByUser(userId: string): Promise<ArchivedPhoto[]>;
}

export function assertSafeIdentifier(value: string, fieldName: string): string {
  const trimmed = value.trim();
  if (!SAFE_SEGMENT_PATTERN.test(trimmed) || trimmed === '.' || trimmed === '..') {
    throw new Error(`Invalid ${fieldName} identifier.`);
  }
  return trimmed;
}

export function isBlockedSocialCdnUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) {
    return false;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return false;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  const hostname = parsed.hostname.toLowerCase();
  return BLOCKED_SOCIAL_CDN_HOSTS.some(
    (blockedHost) => hostname === blockedHost || hostname.endsWith(`.${blockedHost}`),
  );
}

export function sanitizeContactPhotoUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || isBlockedSocialCdnUrl(trimmed)) {
    return null;
  }
  return trimmed;
}

function hasJpegMagicBytes(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

export function assertValidArchivePhotoInput(input: ArchivePhotoInput): void {
  assertSafeIdentifier(input.userId, 'userId');
  assertSafeIdentifier(input.contactId, 'contactId');

  if (input.mimeType !== PHOTO_MIME_TYPE) {
    throw new Error(`Archived photos must use ${PHOTO_MIME_TYPE}.`);
  }
  if (!(input.bytes instanceof Uint8Array) || input.bytes.byteLength === 0) {
    throw new Error('Archived photo bytes must not be empty.');
  }
  if (input.bytes.byteLength > PHOTO_MAX_BYTES) {
    throw new Error(`Archived photo exceeds ${PHOTO_MAX_BYTES} byte limit.`);
  }
  if (!hasJpegMagicBytes(input.bytes)) {
    throw new Error('Archived photo bytes must be a valid JPEG image.');
  }
  if (
    !Number.isInteger(input.width) ||
    !Number.isInteger(input.height) ||
    input.width <= 0 ||
    input.height <= 0 ||
    input.width > PHOTO_MAX_DIMENSION ||
    input.height > PHOTO_MAX_DIMENSION
  ) {
    throw new Error(
      `Archived photo dimensions must be integers between 1 and ${PHOTO_MAX_DIMENSION} pixels.`,
    );
  }
}

function encodeBytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let index = 0; index < bytes.byteLength; index += 1) {
    binary += String.fromCharCode(bytes[index]);
  }
  return btoa(binary);
}

export class InMemoryPhotoStore implements PhotoStore {
  readonly provider = 'memory' as const;
  private readonly recordsByUser = new Map<string, Map<string, ArchivedPhoto>>();

  async archive(input: ArchivePhotoInput): Promise<ArchivedPhoto> {
    assertValidArchivePhotoInput(input);
    const userId = assertSafeIdentifier(input.userId, 'userId');
    const contactId = assertSafeIdentifier(input.contactId, 'contactId');
    const photoId = `photo-${contactId}`;
    const archived: ArchivedPhoto = {
      id: photoId,
      contactId,
      provider: this.provider,
      mimeType: PHOTO_MIME_TYPE,
      width: input.width,
      height: input.height,
      byteLength: input.bytes.byteLength,
      archivedAt: new Date().toISOString(),
      storageRef: `memory://users/${userId}/photos/${photoId}.jpg`,
      dataUrl: `data:${PHOTO_MIME_TYPE};base64,${encodeBytesToBase64(input.bytes)}`,
    };

    let userBucket = this.recordsByUser.get(userId);
    if (!userBucket) {
      userBucket = new Map<string, ArchivedPhoto>();
      this.recordsByUser.set(userId, userBucket);
    }
    userBucket.set(photoId, archived);
    return { ...archived };
  }

  async get(userId: string, photoId: string): Promise<ArchivedPhoto | null> {
    const safeUserId = assertSafeIdentifier(userId, 'userId');
    const safePhotoId = assertSafeIdentifier(photoId, 'photoId');
    const record = this.recordsByUser.get(safeUserId)?.get(safePhotoId);
    return record ? { ...record } : null;
  }

  async delete(userId: string, photoId: string): Promise<void> {
    const safeUserId = assertSafeIdentifier(userId, 'userId');
    const safePhotoId = assertSafeIdentifier(photoId, 'photoId');
    this.recordsByUser.get(safeUserId)?.delete(safePhotoId);
  }

  async listByUser(userId: string): Promise<ArchivedPhoto[]> {
    const safeUserId = assertSafeIdentifier(userId, 'userId');
    const bucket = this.recordsByUser.get(safeUserId);
    if (!bucket) {
      return [];
    }
    return Array.from(bucket.values(), (record) => ({ ...record }));
  }
}
