import { describe, expect, it } from 'vitest';
import {
  InMemoryPhotoStore,
  isBlockedSocialCdnUrl,
  MAX_IDENTIFIER_LENGTH,
  PHOTO_MAX_BYTES,
  PHOTO_MAX_DIMENSION,
  PHOTO_MIME_TYPE,
  sanitizeContactPhotoBase64,
  sanitizeContactPhotoUrl,
  sanitizeExternalHttpUrl,
} from './photoStore';

const VALID_JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

describe('social CDN hotlink prevention and URL sanitization', () => {
  it('blocks external social CDN URLs including protocol-relative URLs and trailing DNS dots', () => {
    expect(isBlockedSocialCdnUrl('https://media.licdn.com/dms/image/avatar.jpg')).toBe(true);
    expect(isBlockedSocialCdnUrl('https://licdn.com/photo.jpg')).toBe(true);
    expect(isBlockedSocialCdnUrl('https://media.licdn.com./dms/image/avatar.jpg')).toBe(true);
    expect(isBlockedSocialCdnUrl('//media.licdn.com/dms/image/avatar.jpg')).toBe(true);
    expect(isBlockedSocialCdnUrl('https://scontent-eze1-1.cdninstagram.com/v/img.jpg')).toBe(true);
    expect(isBlockedSocialCdnUrl('https://cdninstagram.com./v/img.jpg')).toBe(true);
    expect(isBlockedSocialCdnUrl('//scontent.cdninstagram.com/v/img.jpg')).toBe(true);
    expect(isBlockedSocialCdnUrl('https://pbs.twimg.com/profile_images/42/pic.jpg')).toBe(true);
    expect(isBlockedSocialCdnUrl('https://pbs.twimg.com./profile_images/42/pic.jpg')).toBe(true);
    expect(isBlockedSocialCdnUrl('//pbs.twimg.com/profile_images/42/pic.jpg')).toBe(true);

    expect(sanitizeContactPhotoUrl('//media.licdn.com/dms/image/avatar.jpg')).toBeNull();
    expect(sanitizeContactPhotoUrl('https://media.licdn.com./dms/image/avatar.jpg')).toBeNull();
    expect(sanitizeContactPhotoUrl('https://pbs.twimg.com/profile_images/42/pic.jpg')).toBeNull();
  });

  it('enforces https-only URLs for photoUrl and rejects unsafe schemes', () => {
    const safeUrl = 'https://lh3.googleusercontent.com/contacts/avatar';
    expect(isBlockedSocialCdnUrl(safeUrl)).toBe(false);
    expect(sanitizeContactPhotoUrl(safeUrl)).toBe(safeUrl);

    expect(sanitizeContactPhotoUrl('http://example.com/avatar.jpg')).toBeNull();
    expect(sanitizeContactPhotoUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeContactPhotoUrl('file:///etc/passwd')).toBeNull();
    expect(sanitizeContactPhotoUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBeNull();
    expect(sanitizeContactPhotoUrl('/relative/path.jpg')).toBeNull();
  });

  it('allows only raster JPEG/PNG base64 data URLs in photoBase64 and http(s) in social links', () => {
    const validJpegDataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
    const validPngDataUrl = 'data:image/png;base64,iVBORw0KGgo=';

    expect(sanitizeContactPhotoBase64(validJpegDataUrl)).toBe(validJpegDataUrl);
    expect(sanitizeContactPhotoBase64(validPngDataUrl)).toBe(validPngDataUrl);
    expect(sanitizeContactPhotoBase64('data:image/svg+xml;base64,PHN2Zz4=')).toBeNull();
    expect(sanitizeContactPhotoBase64('https://media.licdn.com/avatar.jpg')).toBeNull();
    expect(sanitizeContactPhotoBase64('javascript:alert(1)')).toBeNull();

    expect(sanitizeExternalHttpUrl('https://github.com/octocat')).toBe(
      'https://github.com/octocat',
    );
    expect(sanitizeExternalHttpUrl('javascript:alert(1)')).toBe('');
    expect(sanitizeExternalHttpUrl('data:text/html,<script>alert(1)</script>')).toBe('');
    expect(sanitizeExternalHttpUrl('//evil.example/path')).toBe('');
  });
});

describe('InMemoryPhotoStore', () => {
  it('archives valid 512x512 JPEG bytes isolated per user and supports 128-char contact IDs', async () => {
    const store = new InMemoryPhotoStore();
    expect(store.provider).toBe('memory');

    const maxLengthContactId = 'c'.repeat(MAX_IDENTIFIER_LENGTH);
    const archived = await store.archive({
      userId: 'user-alice',
      contactId: maxLengthContactId,
      bytes: VALID_JPEG_BYTES,
      mimeType: PHOTO_MIME_TYPE,
      width: PHOTO_MAX_DIMENSION,
      height: PHOTO_MAX_DIMENSION,
    });

    expect(archived.mimeType).toBe('image/jpeg');
    expect(archived.width).toBe(512);
    expect(archived.height).toBe(512);
    expect(archived.dataUrl).toMatch(/^data:image\/jpeg;base64,/);
    expect(archived.storageRef).toContain('users/user-alice/photos/');

    expect(await store.get('user-alice', archived.id)).toEqual(archived);
    expect(await store.get('user-bob', archived.id)).toBeNull();
    expect(await store.listByUser('user-alice')).toHaveLength(1);

    await store.delete('user-alice', archived.id);
    expect(await store.get('user-alice', archived.id)).toBeNull();
  });

  it('rejects non-JPEG bytes, oversized dimensions, oversized payloads, and traversal IDs', async () => {
    const store = new InMemoryPhotoStore();
    const fakePngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    await expect(
      store.archive({
        userId: 'user-alice',
        contactId: 'contact-1',
        bytes: fakePngBytes,
        mimeType: PHOTO_MIME_TYPE,
        width: 512,
        height: 512,
      }),
    ).rejects.toThrow(/valid JPEG/);

    await expect(
      store.archive({
        userId: 'user-alice',
        contactId: 'contact-1',
        bytes: VALID_JPEG_BYTES,
        mimeType: PHOTO_MIME_TYPE,
        width: 513,
        height: 512,
      }),
    ).rejects.toThrow(/between 1 and 512/);

    const oversizedBytes = new Uint8Array(PHOTO_MAX_BYTES + 1);
    oversizedBytes.set(VALID_JPEG_BYTES, 0);
    await expect(
      store.archive({
        userId: 'user-alice',
        contactId: 'contact-1',
        bytes: oversizedBytes,
        mimeType: PHOTO_MIME_TYPE,
        width: 512,
        height: 512,
      }),
    ).rejects.toThrow(/byte limit/);

    await expect(
      store.archive({
        userId: '../escape',
        contactId: 'contact-1',
        bytes: VALID_JPEG_BYTES,
        mimeType: PHOTO_MIME_TYPE,
        width: 512,
        height: 512,
      }),
    ).rejects.toThrow(/Invalid userId/);
  });
});
