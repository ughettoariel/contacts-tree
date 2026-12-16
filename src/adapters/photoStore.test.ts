import { describe, expect, it } from 'vitest';
import {
  InMemoryPhotoStore,
  isBlockedSocialCdnUrl,
  PHOTO_MAX_BYTES,
  PHOTO_MAX_DIMENSION,
  PHOTO_MIME_TYPE,
  sanitizeContactPhotoUrl,
} from './photoStore';

const VALID_JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

describe('social CDN hotlink prevention', () => {
  it('blocks external social CDN URLs across LinkedIn, Instagram, and X', () => {
    expect(isBlockedSocialCdnUrl('https://media.licdn.com/dms/image/avatar.jpg')).toBe(true);
    expect(isBlockedSocialCdnUrl('https://licdn.com/photo.jpg')).toBe(true);
    expect(isBlockedSocialCdnUrl('https://scontent-eze1-1.cdninstagram.com/v/img.jpg')).toBe(true);
    expect(isBlockedSocialCdnUrl('https://pbs.twimg.com/profile_images/42/pic.jpg')).toBe(true);
    expect(sanitizeContactPhotoUrl('https://pbs.twimg.com/profile_images/42/pic.jpg')).toBeNull();
  });

  it('allows non-social archived or Google photo URLs', () => {
    const safeUrl = 'https://lh3.googleusercontent.com/contacts/avatar';
    expect(isBlockedSocialCdnUrl(safeUrl)).toBe(false);
    expect(sanitizeContactPhotoUrl(safeUrl)).toBe(safeUrl);
  });
});

describe('InMemoryPhotoStore', () => {
  it('archives valid 512x512 JPEG bytes isolated per user and supports lookup and deletion', async () => {
    const store = new InMemoryPhotoStore();
    expect(store.provider).toBe('memory');

    const archived = await store.archive({
      userId: 'user-alice',
      contactId: 'contact-1',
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
