import {
  assertSafeIdentifier,
  assertValidArchivePhotoInput,
  encodeBytesToBase64,
  hasJpegMagicBytes,
  MAX_PHOTO_ID_LENGTH,
  PHOTO_ID_PREFIX,
  PHOTO_MAX_BYTES,
  PHOTO_MAX_DIMENSION,
  PHOTO_MIME_TYPE,
  type ArchivedPhoto,
  type ArchivePhotoInput,
  type PhotoStore,
} from './photoStore';

export const GOOGLE_DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const DEFAULT_GOOGLE_DRIVE_FOLDER_NAME = 'Contacts Tree Photos';

const DRIVE_FILES_ENDPOINT = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_ENDPOINT = 'https://www.googleapis.com/upload/drive/v3/files';
const DRIVE_FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';
const SAFE_DRIVE_FILE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

interface DriveFileRecord {
  id?: string;
  name?: string;
  size?: string | number;
  modifiedTime?: string;
  appProperties?: Record<string, string>;
}

interface DriveFileListResponse {
  files?: DriveFileRecord[];
  nextPageToken?: string;
  error?: { message?: string; code?: number };
}

export type GoogleDriveStoreErrorCode = 'TOKEN_EXPIRED' | 'FORBIDDEN' | 'DRIVE_ERROR';

export class GoogleDrivePhotoStoreError extends Error {
  readonly code: GoogleDriveStoreErrorCode;
  readonly status?: number;

  constructor(code: GoogleDriveStoreErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'GoogleDrivePhotoStoreError';
    this.code = code;
    this.status = status;
  }
}

export interface GoogleDrivePhotoStoreOptions {
  getAccessToken: () => Promise<string>;
  fetchImpl?: typeof fetch;
  folderName?: string;
  onUnauthorized?: () => void;
}

function escapeDriveQueryValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function assertValidDriveFileId(fileId: string | undefined): string {
  const trimmed = String(fileId ?? '').trim();
  if (!SAFE_DRIVE_FILE_ID_PATTERN.test(trimmed)) {
    throw new GoogleDrivePhotoStoreError(
      'DRIVE_ERROR',
      'Google Drive devolvió un identificador de archivo inválido.',
    );
  }
  return trimmed;
}

function buildMultipartRelatedBody(
  metadata: Record<string, unknown>,
  binaryContent: Uint8Array,
  contentType: string,
): { body: Uint8Array; boundary: string } {
  const boundary = `contacts-tree-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const encoder = new TextEncoder();
  const preamble = encoder.encode(
    `--${boundary}\r\n` +
      'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
      `${JSON.stringify(metadata)}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: ${contentType}\r\n\r\n`,
  );
  const epilogue = encoder.encode(`\r\n--${boundary}--\r\n`);

  const combined = new Uint8Array(preamble.byteLength + binaryContent.byteLength + epilogue.byteLength);
  combined.set(preamble, 0);
  combined.set(binaryContent, preamble.byteLength);
  combined.set(epilogue, preamble.byteLength + binaryContent.byteLength);

  return { body: combined, boundary };
}

function parseDimension(rawValue: string | undefined): number {
  const parsed = Number(rawValue);
  if (Number.isInteger(parsed) && parsed > 0 && parsed <= PHOTO_MAX_DIMENSION) {
    return parsed;
  }
  return PHOTO_MAX_DIMENSION;
}

function mapDriveFileToArchivedPhoto(
  file: DriveFileRecord,
  fallbackPhotoId?: string,
  dataUrl?: string,
): ArchivedPhoto | null {
  if (!file.id || !SAFE_DRIVE_FILE_ID_PATTERN.test(file.id)) {
    return null;
  }
  const properties = file.appProperties ?? {};
  const photoId = properties.contactsTreePhotoId || fallbackPhotoId || '';
  const contactId =
    properties.contactsTreeContactId ||
    (photoId.startsWith(PHOTO_ID_PREFIX) ? photoId.slice(PHOTO_ID_PREFIX.length) : '');
  if (!photoId || !contactId) {
    return null;
  }

  const parsedSize = Number(file.size);
  return {
    id: photoId,
    contactId,
    provider: 'google-drive',
    mimeType: PHOTO_MIME_TYPE,
    width: parseDimension(properties.width),
    height: parseDimension(properties.height),
    byteLength: Number.isFinite(parsedSize) && parsedSize >= 0 ? parsedSize : 0,
    archivedAt: file.modifiedTime ?? new Date().toISOString(),
    storageRef: `gdrive://files/${file.id}`,
    ...(dataUrl ? { dataUrl } : {}),
  };
}

export class GoogleDrivePhotoStore implements PhotoStore {
  readonly provider = 'google-drive' as const;
  private readonly getAccessToken: () => Promise<string>;
  private readonly fetchImpl: typeof fetch;
  private readonly folderName: string;
  private readonly onUnauthorized?: () => void;
  private cachedFolderId: string | null = null;

  constructor(options: GoogleDrivePhotoStoreOptions) {
    this.getAccessToken = options.getAccessToken;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.folderName = options.folderName?.trim() || DEFAULT_GOOGLE_DRIVE_FOLDER_NAME;
    this.onUnauthorized = options.onUnauthorized;
  }

  clearCache(): void {
    this.cachedFolderId = null;
  }

  private async authorizedFetch(url: string, init: RequestInit = {}): Promise<Response> {
    const token = (await this.getAccessToken()).trim();
    if (!token) {
      throw new GoogleDrivePhotoStoreError(
        'TOKEN_EXPIRED',
        'Tu sesión de Google venció. Volvé a conectar tu cuenta para guardar fotos en Google Drive.',
        401,
      );
    }

    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        ...init,
        headers,
      });
    } catch {
      throw new GoogleDrivePhotoStoreError(
        'DRIVE_ERROR',
        'No se pudo conectar con Google Drive. Revisá tu conexión e intentá nuevamente.',
      );
    }

    if (response.status === 401) {
      this.cachedFolderId = null;
      this.onUnauthorized?.();
      throw new GoogleDrivePhotoStoreError(
        'TOKEN_EXPIRED',
        'Tu sesión de Google venció. Volvé a conectar tu cuenta para guardar fotos en Google Drive.',
        401,
      );
    }
    if (response.status === 403) {
      throw new GoogleDrivePhotoStoreError(
        'FORBIDDEN',
        'Falta permiso de Google Drive (drive.file) para archivar la foto. Reconectá tu cuenta y aceptá el permiso.',
        403,
      );
    }
    if (!response.ok) {
      throw new GoogleDrivePhotoStoreError(
        'DRIVE_ERROR',
        `Error de Google Drive (${response.status}) al procesar la foto del contacto.`,
        response.status,
      );
    }

    return response;
  }

  private async ensurePhotosFolderId(): Promise<string> {
    if (this.cachedFolderId) {
      return this.cachedFolderId;
    }

    const query = [
      `mimeType = '${DRIVE_FOLDER_MIME_TYPE}'`,
      "appProperties has { key='contactsTreeFolder' and value='photos' }",
      'trashed = false',
    ].join(' and ');

    const searchUrl = new URL(DRIVE_FILES_ENDPOINT);
    searchUrl.searchParams.set('q', query);
    searchUrl.searchParams.set('spaces', 'drive');
    searchUrl.searchParams.set('pageSize', '1');
    searchUrl.searchParams.set('fields', 'files(id,name)');

    const searchResponse = await this.authorizedFetch(searchUrl.toString());
    const searchPayload = (await searchResponse.json()) as DriveFileListResponse;
    const existingFolderId = searchPayload.files?.[0]?.id;
    if (existingFolderId && SAFE_DRIVE_FILE_ID_PATTERN.test(existingFolderId)) {
      this.cachedFolderId = existingFolderId;
      return existingFolderId;
    }

    const createUrl = new URL(DRIVE_FILES_ENDPOINT);
    createUrl.searchParams.set('fields', 'id,name');
    const createResponse = await this.authorizedFetch(createUrl.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({
        name: this.folderName,
        mimeType: DRIVE_FOLDER_MIME_TYPE,
        appProperties: {
          contactsTreeFolder: 'photos',
        },
      }),
    });
    const createdFolder = (await createResponse.json()) as DriveFileRecord;
    const createdId = assertValidDriveFileId(createdFolder.id);
    this.cachedFolderId = createdId;
    return createdId;
  }

  private async findPhotoFile(userId: string, photoId: string): Promise<DriveFileRecord | null> {
    const query = [
      `appProperties has { key='contactsTreeUserId' and value='${escapeDriveQueryValue(userId)}' }`,
      `appProperties has { key='contactsTreePhotoId' and value='${escapeDriveQueryValue(photoId)}' }`,
      'trashed = false',
    ].join(' and ');

    const searchUrl = new URL(DRIVE_FILES_ENDPOINT);
    searchUrl.searchParams.set('q', query);
    searchUrl.searchParams.set('spaces', 'drive');
    searchUrl.searchParams.set('pageSize', '1');
    searchUrl.searchParams.set('fields', 'files(id,name,size,modifiedTime,appProperties)');

    const response = await this.authorizedFetch(searchUrl.toString());
    const payload = (await response.json()) as DriveFileListResponse;
    return payload.files?.[0] ?? null;
  }

  async archive(input: ArchivePhotoInput): Promise<ArchivedPhoto> {
    assertValidArchivePhotoInput(input);
    const safeUserId = assertSafeIdentifier(input.userId, 'userId');
    const safeContactId = assertSafeIdentifier(input.contactId, 'contactId');
    const photoId = `${PHOTO_ID_PREFIX}${safeContactId}`;

    const folderId = await this.ensurePhotosFolderId();
    const existingFile = await this.findPhotoFile(safeUserId, photoId);

    const baseMetadata: Record<string, unknown> = {
      name: `${photoId}.jpg`,
      mimeType: PHOTO_MIME_TYPE,
      appProperties: {
        contactsTreeUserId: safeUserId,
        contactsTreePhotoId: photoId,
        contactsTreeContactId: safeContactId,
        width: String(input.width),
        height: String(input.height),
      },
    };

    const isUpdate = Boolean(existingFile?.id && SAFE_DRIVE_FILE_ID_PATTERN.test(existingFile.id));
    if (!isUpdate) {
      baseMetadata.parents = [folderId];
    }

    const { body, boundary } = buildMultipartRelatedBody(baseMetadata, input.bytes, PHOTO_MIME_TYPE);
    const uploadUrl = isUpdate
      ? new URL(`${DRIVE_UPLOAD_ENDPOINT}/${assertValidDriveFileId(existingFile?.id)}`)
      : new URL(DRIVE_UPLOAD_ENDPOINT);
    uploadUrl.searchParams.set('uploadType', 'multipart');
    uploadUrl.searchParams.set('fields', 'id,name,size,modifiedTime,appProperties');

    const response = await this.authorizedFetch(uploadUrl.toString(), {
      method: isUpdate ? 'PATCH' : 'POST',
      headers: {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      },
      body: body as BodyInit,
    });
    const uploaded = (await response.json()) as DriveFileRecord;
    const fileId = assertValidDriveFileId(uploaded.id);

    return {
      id: photoId,
      contactId: safeContactId,
      provider: this.provider,
      mimeType: PHOTO_MIME_TYPE,
      width: input.width,
      height: input.height,
      byteLength: input.bytes.byteLength,
      archivedAt: uploaded.modifiedTime ?? new Date().toISOString(),
      storageRef: `gdrive://files/${fileId}`,
      dataUrl: `data:${PHOTO_MIME_TYPE};base64,${encodeBytesToBase64(input.bytes)}`,
    };
  }

  async get(userId: string, photoId: string): Promise<ArchivedPhoto | null> {
    const safeUserId = assertSafeIdentifier(userId, 'userId');
    const safePhotoId = assertSafeIdentifier(photoId, 'photoId', MAX_PHOTO_ID_LENGTH);

    const record = await this.findPhotoFile(safeUserId, safePhotoId);
    if (!record?.id) {
      return null;
    }
    const fileId = assertValidDriveFileId(record.id);

    const mediaUrl = new URL(`${DRIVE_FILES_ENDPOINT}/${fileId}`);
    mediaUrl.searchParams.set('alt', 'media');
    const mediaResponse = await this.authorizedFetch(mediaUrl.toString());
    const bytes = new Uint8Array(await mediaResponse.arrayBuffer());
    if (bytes.byteLength === 0 || bytes.byteLength > PHOTO_MAX_BYTES || !hasJpegMagicBytes(bytes)) {
      throw new GoogleDrivePhotoStoreError(
        'DRIVE_ERROR',
        'La foto archivada en Google Drive no es un archivo JPEG válido.',
      );
    }

    const dataUrl = `data:${PHOTO_MIME_TYPE};base64,${encodeBytesToBase64(bytes)}`;
    const archived = mapDriveFileToArchivedPhoto(record, safePhotoId, dataUrl);
    if (!archived) {
      return null;
    }
    return {
      ...archived,
      byteLength: bytes.byteLength,
    };
  }

  async delete(userId: string, photoId: string): Promise<void> {
    const safeUserId = assertSafeIdentifier(userId, 'userId');
    const safePhotoId = assertSafeIdentifier(photoId, 'photoId', MAX_PHOTO_ID_LENGTH);

    const record = await this.findPhotoFile(safeUserId, safePhotoId);
    if (!record?.id) {
      return;
    }
    const fileId = assertValidDriveFileId(record.id);
    await this.authorizedFetch(`${DRIVE_FILES_ENDPOINT}/${fileId}`, {
      method: 'DELETE',
    });
  }

  async listByUser(userId: string): Promise<ArchivedPhoto[]> {
    const safeUserId = assertSafeIdentifier(userId, 'userId');
    const query = [
      `appProperties has { key='contactsTreeUserId' and value='${escapeDriveQueryValue(safeUserId)}' }`,
      'trashed = false',
    ].join(' and ');

    const results: ArchivedPhoto[] = [];
    let nextPageToken = '';

    do {
      const listUrl = new URL(DRIVE_FILES_ENDPOINT);
      listUrl.searchParams.set('q', query);
      listUrl.searchParams.set('spaces', 'drive');
      listUrl.searchParams.set('pageSize', '100');
      listUrl.searchParams.set('fields', 'nextPageToken,files(id,name,size,modifiedTime,appProperties)');
      if (nextPageToken) {
        listUrl.searchParams.set('pageToken', nextPageToken);
      }

      const response = await this.authorizedFetch(listUrl.toString());
      const payload = (await response.json()) as DriveFileListResponse;
      for (const file of payload.files ?? []) {
        const mapped = mapDriveFileToArchivedPhoto(file);
        if (mapped) {
          results.push(mapped);
        }
      }
      nextPageToken = payload.nextPageToken ?? '';
    } while (nextPageToken);

    return results;
  }
}
