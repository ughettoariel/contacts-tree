import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_GOOGLE_DRIVE_FOLDER_NAME,
  GOOGLE_DRIVE_FILE_SCOPE,
  GoogleDrivePhotoStore,
  GoogleDrivePhotoStoreError,
} from './googleDrivePhotoStore';
import { normalizePhotoContactId, PHOTO_MAX_DIMENSION, PHOTO_MIME_TYPE } from './photoStore';

const VALID_JPEG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
]);

describe('GoogleDrivePhotoStore (drive.file)', () => {
  it('uses the non-sensitive drive.file scope and creates, updates, reads, lists, and deletes 512x512 JPEG photos', async () => {
    expect(GOOGLE_DRIVE_FILE_SCOPE).toBe('https://www.googleapis.com/auth/drive.file');

    const fetchMock = vi.fn<typeof fetch>();
    // 1. Folder lookup (not found)
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ files: [] }), { status: 200 }));
    // 2. Folder creation
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({ id: 'folder_123', name: DEFAULT_GOOGLE_DRIVE_FOLDER_NAME }),
        { status: 200 },
      ),
    );
    // 3. Existing photo lookup (not found)
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ files: [] }), { status: 200 }));
    // 4. Multipart POST upload
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 'drive_file_01',
          name: 'photo-people_c100.jpg',
          size: String(VALID_JPEG_BYTES.byteLength),
          modifiedTime: '2026-12-16T18:00:00.000Z',
          appProperties: {
            contactsTreeUserId: 'uid-alice',
            contactsTreePhotoId: 'photo-people_c100',
            contactsTreeContactId: 'people_c100',
            width: '512',
            height: '512',
          },
        }),
        { status: 200 },
      ),
    );

    const store = new GoogleDrivePhotoStore({
      getAccessToken: async () => 'drive-mem-token',
      fetchImpl: fetchMock,
    });

    const normalizedContactId = normalizePhotoContactId('people/c100');
    expect(normalizedContactId).toBe('people_c100');

    const archived = await store.archive({
      userId: 'uid-alice',
      contactId: normalizedContactId,
      bytes: VALID_JPEG_BYTES,
      mimeType: PHOTO_MIME_TYPE,
      width: PHOTO_MAX_DIMENSION,
      height: PHOTO_MAX_DIMENSION,
    });

    expect(archived).toMatchObject({
      id: 'photo-people_c100',
      contactId: 'people_c100',
      provider: 'google-drive',
      mimeType: 'image/jpeg',
      width: 512,
      height: 512,
      byteLength: VALID_JPEG_BYTES.byteLength,
      storageRef: 'gdrive://files/drive_file_01',
    });
    expect(archived.dataUrl).toMatch(/^data:image\/jpeg;base64,/);

    // Ensure token is sent strictly via Authorization header and never in query string.
    for (const [url, init] of fetchMock.mock.calls) {
      expect(String(url)).not.toContain('drive-mem-token');
      const headers = new Headers(init?.headers);
      expect(headers.get('Authorization')).toBe('Bearer drive-mem-token');
    }

    // Verify upload call used multipart/related POST with parents: [folder_123].
    const uploadCall = fetchMock.mock.calls[3];
    expect(String(uploadCall?.[0])).toContain(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart',
    );
    expect(uploadCall?.[1]?.method).toBe('POST');
    const uploadBodyText = new TextDecoder().decode(uploadCall?.[1]?.body as Uint8Array);
    expect(uploadBodyText).toContain('"parents":["folder_123"]');
    expect(uploadBodyText).toContain('"contactsTreePhotoId":"photo-people_c100"');

    // Second archive should reuse cached folder ID and PATCH the existing Drive file.
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ files: [{ id: 'drive_file_01' }] }), { status: 200 }),
    );
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 'drive_file_01',
          modifiedTime: '2026-12-16T18:05:00.000Z',
        }),
        { status: 200 },
      ),
    );
    const updated = await store.archive({
      userId: 'uid-alice',
      contactId: normalizedContactId,
      bytes: VALID_JPEG_BYTES,
      mimeType: PHOTO_MIME_TYPE,
      width: 512,
      height: 512,
    });
    expect(updated.storageRef).toBe('gdrive://files/drive_file_01');
    expect(fetchMock.mock.calls[5]?.[1]?.method).toBe('PATCH');
    expect(String(fetchMock.mock.calls[5]?.[0])).toContain('/files/drive_file_01');

    // Get fetches metadata + media bytes and validates JPEG magic bytes.
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          files: [
            {
              id: 'drive_file_01',
              size: String(VALID_JPEG_BYTES.byteLength),
              modifiedTime: '2026-12-16T18:05:00.000Z',
              appProperties: {
                contactsTreeUserId: 'uid-alice',
                contactsTreePhotoId: 'photo-people_c100',
                contactsTreeContactId: 'people_c100',
                width: '512',
                height: '512',
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );
    fetchMock.mockResolvedValueOnce(
      new Response(VALID_JPEG_BYTES, {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      }),
    );

    const fetched = await store.get('uid-alice', 'photo-people_c100');
    expect(fetched?.storageRef).toBe('gdrive://files/drive_file_01');
    expect(fetched?.dataUrl).toMatch(/^data:image\/jpeg;base64,/);

    // List by user returns archived metadata.
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          files: [
            {
              id: 'drive_file_01',
              size: '12',
              modifiedTime: '2026-12-16T18:05:00.000Z',
              appProperties: {
                contactsTreeUserId: 'uid-alice',
                contactsTreePhotoId: 'photo-people_c100',
                contactsTreeContactId: 'people_c100',
                width: '512',
                height: '512',
              },
            },
          ],
        }),
        { status: 200 },
      ),
    );
    const listed = await store.listByUser('uid-alice');
    expect(listed).toHaveLength(1);
    expect(listed[0].id).toBe('photo-people_c100');

    // Delete finds and deletes the Drive file.
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ files: [{ id: 'drive_file_01' }] }), { status: 200 }),
    );
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await store.delete('uid-alice', 'photo-people_c100');
    expect(fetchMock.mock.calls.at(-1)?.[1]?.method).toBe('DELETE');
  });

  it('throws typed TOKEN_EXPIRED and FORBIDDEN errors and rejects tampered Drive payloads', async () => {
    const expiredFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: 401 } }), { status: 401 }));

    const expiredStore = new GoogleDrivePhotoStore({
      getAccessToken: async () => 'expired-token',
      fetchImpl: expiredFetch,
    });

    await expect(expiredStore.listByUser('uid-alice')).rejects.toMatchObject({
      name: 'GoogleDrivePhotoStoreError',
      code: 'TOKEN_EXPIRED',
      status: 401,
    });

    const forbiddenFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { code: 403 } }), { status: 403 }));
    const forbiddenStore = new GoogleDrivePhotoStore({
      getAccessToken: async () => 'missing-drive-scope-token',
      fetchImpl: forbiddenFetch,
    });

    await expect(forbiddenStore.listByUser('uid-alice')).rejects.toMatchObject({
      code: 'FORBIDDEN',
      status: 403,
    });

    // Reject non-JPEG media bytes returned on get().
    const corruptFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            files: [
              {
                id: 'drive_bad_01',
                appProperties: {
                  contactsTreeUserId: 'uid-alice',
                  contactsTreePhotoId: 'photo-c1',
                  contactsTreeContactId: 'c1',
                },
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response(new Uint8Array([0x3c, 0x73, 0x76, 0x67]), { status: 200 }));

    const corruptStore = new GoogleDrivePhotoStore({
      getAccessToken: async () => 'valid-token',
      fetchImpl: corruptFetch,
    });

    await expect(corruptStore.get('uid-alice', 'photo-c1')).rejects.toBeInstanceOf(
      GoogleDrivePhotoStoreError,
    );

    // Reject traversal identifiers before issuing any network request.
    const unusedFetch = vi.fn<typeof fetch>();
    const safeStore = new GoogleDrivePhotoStore({
      getAccessToken: async () => 'valid-token',
      fetchImpl: unusedFetch,
    });
    await expect(
      safeStore.archive({
        userId: '../escape',
        contactId: 'c1',
        bytes: VALID_JPEG_BYTES,
        mimeType: PHOTO_MIME_TYPE,
        width: 512,
        height: 512,
      }),
    ).rejects.toThrow(/Invalid userId/);
    expect(unusedFetch).not.toHaveBeenCalled();
  });

  it('rejects tampered Drive file IDs, oversized Drive downloads, and blank access tokens', async () => {
    const unusedFetch = vi.fn<typeof fetch>();
    const blankTokenStore = new GoogleDrivePhotoStore({
      getAccessToken: async () => '   ',
      fetchImpl: unusedFetch,
    });
    await expect(blankTokenStore.listByUser('uid-alice')).rejects.toMatchObject({
      code: 'TOKEN_EXPIRED',
      status: 401,
    });
    expect(unusedFetch).not.toHaveBeenCalled();

    // Tampered file ID with path traversal must be rejected before issuing media/delete requests.
    const traversalGetFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          files: [{ id: '../../evil-file' }],
        }),
        { status: 200 },
      ),
    );
    const traversalGetStore = new GoogleDrivePhotoStore({
      getAccessToken: async () => 'valid-token',
      fetchImpl: traversalGetFetch,
    });
    await expect(traversalGetStore.get('uid-alice', 'photo-c1')).rejects.toBeInstanceOf(
      GoogleDrivePhotoStoreError,
    );
    expect(traversalGetFetch).toHaveBeenCalledTimes(1);

    const traversalDeleteFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          files: [{ id: 'file?alt=media#inject' }],
        }),
        { status: 200 },
      ),
    );
    const traversalDeleteStore = new GoogleDrivePhotoStore({
      getAccessToken: async () => 'valid-token',
      fetchImpl: traversalDeleteFetch,
    });
    await expect(traversalDeleteStore.delete('uid-alice', 'photo-c1')).rejects.toBeInstanceOf(
      GoogleDrivePhotoStoreError,
    );
    expect(traversalDeleteFetch).toHaveBeenCalledTimes(1);

    // listByUser silently drops Drive entries with invalid IDs while keeping valid ones.
    const mixedListFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          files: [
            {
              id: '../bad',
              appProperties: { contactsTreePhotoId: 'photo-bad', contactsTreeContactId: 'bad' },
            },
            {
              id: 'good_file_1',
              size: '12',
              appProperties: { contactsTreePhotoId: 'photo-c1', contactsTreeContactId: 'c1' },
            },
          ],
        }),
        { status: 200 },
      ),
    );
    const mixedListStore = new GoogleDrivePhotoStore({
      getAccessToken: async () => 'valid-token',
      fetchImpl: mixedListFetch,
    });
    const listed = await mixedListStore.listByUser('uid-alice');
    expect(listed).toHaveLength(1);
    expect(listed[0]?.storageRef).toBe('gdrive://files/good_file_1');

    // Oversized JPEG returned from Drive on get() is rejected.
    const oversizedJpeg = new Uint8Array(512 * 1024 + 1);
    oversizedJpeg.set(VALID_JPEG_BYTES, 0);
    const oversizedFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            files: [
              {
                id: 'drive_oversized_01',
                appProperties: { contactsTreePhotoId: 'photo-c1', contactsTreeContactId: 'c1' },
              },
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(new Response(oversizedJpeg, { status: 200 }));
    const oversizedStore = new GoogleDrivePhotoStore({
      getAccessToken: async () => 'valid-token',
      fetchImpl: oversizedFetch,
    });
    await expect(oversizedStore.get('uid-alice', 'photo-c1')).rejects.toBeInstanceOf(
      GoogleDrivePhotoStoreError,
    );
  });
});
