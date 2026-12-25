import { describe, expect, it } from 'vitest';
import { encodeBytesToBase64, PHOTO_MAX_BYTES } from '../adapters';
import { createSampleGraphFixture } from '../test/fixtures';
import {
  EXTENSION_BULK_CAPTURE_MESSAGE_TYPE,
  EXTENSION_CAPTURE_MESSAGE_SOURCE,
  EXTENSION_CAPTURE_MESSAGE_TYPE,
  EXTENSION_CAPTURE_VERSION,
  matchBulkCapturedProfiles,
  mergeVerifiedSocialLink,
  parseCapturedExtensionJson,
  parseCapturedProfileJson,
  parseExtensionBulkCaptureMessageEvent,
  parseExtensionCaptureMessageEvent,
  rankContactsForCapturedProfile,
  validateCapturedBulkPayload,
  validateCapturedProfilePayload,
} from './extensionCapture';

const VALID_JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const VALID_JPEG_DATA_URL = `data:image/jpeg;base64,${encodeBytesToBase64(VALID_JPEG_BYTES)}`;

function createValidRawPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: EXTENSION_CAPTURE_MESSAGE_TYPE,
    version: EXTENSION_CAPTURE_VERSION,
    platform: 'linkedin',
    displayName: 'Martín Ríos',
    handle: 'martin-rios',
    profileUrl: 'https://www.linkedin.com/in/martin-rios/?trk=public_profile',
    capturedAt: '2026-12-16T18:00:00.000Z',
    photo: {
      dataUrl: VALID_JPEG_DATA_URL,
      mimeType: 'image/jpeg',
      width: 512,
      height: 512,
      byteLength: VALID_JPEG_BYTES.byteLength,
    },
    ...overrides,
  };
}

describe('extensionCapture boundary validation and security', () => {
  it('validates and canonicalizes valid payloads from Instagram, LinkedIn, X, and Facebook', () => {
    const linkedin = validateCapturedProfilePayload(createValidRawPayload());
    expect(linkedin.profileUrl).toBe('https://www.linkedin.com/in/martin-rios/');
    expect(linkedin.photo?.width).toBe(512);
    expect(linkedin.photo?.bytes).toEqual(VALID_JPEG_BYTES);

    const instagram = validateCapturedProfilePayload(
      createValidRawPayload({
        platform: 'instagram',
        handle: '@Sofia.Mendez',
        profileUrl: 'https://instagram.com/Sofia.Mendez/?igshid=xyz',
      }),
    );
    expect(instagram.profileUrl).toBe('https://www.instagram.com/sofia.mendez/');
    expect(instagram.handle).toBe('Sofia.Mendez');

    const xProfile = validateCapturedProfilePayload(
      createValidRawPayload({
        platform: 'x',
        handle: '@luciano',
        profileUrl: 'https://twitter.com/luciano?s=20',
      }),
    );
    expect(xProfile.profileUrl).toBe('https://x.com/luciano');

    const facebookProfile = validateCapturedProfilePayload(
      createValidRawPayload({
        platform: 'facebook',
        handle: '10001234567890',
        profileUrl: 'https://m.facebook.com/profile.php?id=10001234567890&fbclid=abc',
      }),
    );
    expect(facebookProfile.profileUrl).toBe('https://www.facebook.com/profile.php?id=10001234567890');
  });

  it('rejects cross-origin messages and messages from non-window sources', () => {
    const validEnvelope = {
      source: EXTENSION_CAPTURE_MESSAGE_SOURCE,
      type: EXTENSION_CAPTURE_MESSAGE_TYPE,
      version: EXTENSION_CAPTURE_VERSION,
      payload: createValidRawPayload(),
    };

    const crossOriginResult = parseExtensionCaptureMessageEvent(
      {
        origin: 'https://evil.example',
        source: window,
        data: validEnvelope,
      },
      'https://contacts-tree-ughetto.web.app',
      window,
    );
    expect(crossOriginResult).toBeNull();

    const wrongSourceResult = parseExtensionCaptureMessageEvent(
      {
        origin: 'https://contacts-tree-ughetto.web.app',
        source: {} as MessageEventSource,
        data: validEnvelope,
      },
      'https://contacts-tree-ughetto.web.app',
      window,
    );
    expect(wrongSourceResult).toBeNull();

    const opaqueOriginResult = parseExtensionCaptureMessageEvent(
      {
        origin: 'null',
        source: window,
        data: validEnvelope,
      },
      'null',
      window,
    );
    expect(opaqueOriginResult).toBeNull();

    const accepted = parseExtensionCaptureMessageEvent(
      {
        origin: 'https://contacts-tree-ughetto.web.app',
        source: window,
        data: validEnvelope,
      },
      'https://contacts-tree-ughetto.web.app',
      window,
    );
    expect(accepted).not.toBeNull();
    expect(accepted?.displayName).toBe('Martín Ríos');
  });

  it('rejects external social CDN URLs, javascript URLs, mismatched hosts, SVG, and oversized JPEGs', () => {
    expect(() =>
      validateCapturedProfilePayload(
        createValidRawPayload({ photoUrl: 'https://media.licdn.com/dms/image/hotlink.jpg' }),
      ),
    ).toThrow(/URLs externas/i);

    expect(() =>
      validateCapturedProfilePayload(
        createValidRawPayload({
          photo: {
            dataUrl: VALID_JPEG_DATA_URL,
            avatarUrl: 'https://scontent.cdninstagram.com/v/avatar.jpg',
            mimeType: 'image/jpeg',
            width: 512,
            height: 512,
          },
        }),
      ),
    ).toThrow(/URLs de fotos externas/i);

    expect(() =>
      validateCapturedProfilePayload(
        createValidRawPayload({ profileUrl: 'javascript:alert(1)' }),
      ),
    ).toThrow(/HTTPS/i);

    expect(() =>
      validateCapturedProfilePayload(
        createValidRawPayload({
          platform: 'instagram',
          profileUrl: 'https://x.com/someone',
        }),
      ),
    ).toThrow(/no coincide/i);

    expect(() =>
      validateCapturedProfilePayload(
        createValidRawPayload({
          photo: {
            dataUrl: 'data:image/svg+xml;base64,PHN2Zy8+',
            mimeType: 'image/svg+xml',
            width: 512,
            height: 512,
          },
        }),
      ),
    ).toThrow(/image\/jpeg/i);

    const pngMagicBase64 = encodeBytesToBase64(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]));
    expect(() =>
      validateCapturedProfilePayload(
        createValidRawPayload({
          photo: {
            dataUrl: `data:image/jpeg;base64,${pngMagicBase64}`,
            mimeType: 'image/jpeg',
            width: 512,
            height: 512,
          },
        }),
      ),
    ).toThrow(/JPEG válido/i);

    const oversizedBytes = new Uint8Array(PHOTO_MAX_BYTES + 16);
    oversizedBytes[0] = 0xff;
    oversizedBytes[1] = 0xd8;
    oversizedBytes[2] = 0xff;
    expect(() =>
      validateCapturedProfilePayload(
        createValidRawPayload({
          photo: {
            dataUrl: `data:image/jpeg;base64,${encodeBytesToBase64(oversizedBytes)}`,
            mimeType: 'image/jpeg',
            width: 512,
            height: 512,
          },
        }),
      ),
    ).toThrow(/512 KB/i);

    expect(() => parseCapturedProfileJson('not-json')).toThrow(/JSON válido/i);
  });

  it('ranks matching contacts by normalized name/handle and deduplicates verified social links', () => {
    const fixture = createSampleGraphFixture();
    const capture = validateCapturedProfilePayload(
      createValidRawPayload({
        platform: 'instagram',
        displayName: 'Sofia Mendez',
        handle: 'sofiamendez',
        profileUrl: 'https://www.instagram.com/sofiamendez/',
      }),
    );

    const ranked = rankContactsForCapturedProfile(capture, fixture.contacts);
    expect(ranked[0]?.contact.givenName).toBe('Sofía');
    expect(ranked[0]?.contact.familyName).toBe('Méndez');
    expect(ranked[0]?.score).toBe(100);

    const firstMerge = mergeVerifiedSocialLink({}, ranked[0].contact.id, capture);
    expect(firstMerge[ranked[0].contact.id]).toHaveLength(1);
    const secondMerge = mergeVerifiedSocialLink(firstMerge, ranked[0].contact.id, capture);
    expect(secondMerge[ranked[0].contact.id]).toHaveLength(1);
    expect(secondMerge[ranked[0].contact.id][0]?.url).toBe('https://www.instagram.com/sofiamendez/');
  });

  it('validates bulk capture batches, rejects external CDN URL fields, and matches via src/social/matcher.ts', () => {
    const rawBatch = {
      type: EXTENSION_BULK_CAPTURE_MESSAGE_TYPE,
      version: EXTENSION_CAPTURE_VERSION,
      platform: 'instagram',
      listKind: 'following',
      sourceUrl: 'https://www.instagram.com/ariel/following/',
      capturedAt: '2026-12-25T18:00:00.000Z',
      profiles: [
        {
          platform: 'instagram',
          displayName: 'Sofia Mendez',
          handle: 'sofiamendez',
          profileUrl: 'https://www.instagram.com/sofiamendez/?hl=es',
          photo: {
            dataUrl: VALID_JPEG_DATA_URL,
            mimeType: 'image/jpeg',
            width: 512,
            height: 512,
            byteLength: VALID_JPEG_BYTES.byteLength,
          },
        },
        {
          platform: 'instagram',
          displayName: 'Persona Desconocida',
          handle: 'no_esta_en_agenda',
          profileUrl: 'https://www.instagram.com/no_esta_en_agenda/',
          photo: null,
        },
      ],
    };

    const validated = validateCapturedBulkPayload(rawBatch);
    expect(validated.profiles).toHaveLength(2);
    expect(validated.profiles[0]?.profileUrl).toBe('https://www.instagram.com/sofiamendez/');

    const parsedJson = parseCapturedExtensionJson(JSON.stringify(rawBatch));
    expect(parsedJson.kind).toBe('bulk');

    const acceptedEvent = parseExtensionBulkCaptureMessageEvent(
      {
        origin: 'https://contacts-tree-ughetto.web.app',
        source: window,
        data: {
          source: EXTENSION_CAPTURE_MESSAGE_SOURCE,
          type: EXTENSION_BULK_CAPTURE_MESSAGE_TYPE,
          version: EXTENSION_CAPTURE_VERSION,
          payload: rawBatch,
        },
      },
      'https://contacts-tree-ughetto.web.app',
      window,
    );
    expect(acceptedEvent?.profiles).toHaveLength(2);

    expect(() =>
      validateCapturedBulkPayload({
        ...rawBatch,
        photoUrl: 'https://scontent.cdninstagram.com/v/leaked.jpg',
      }),
    ).toThrow(/URLs externas/i);

    expect(() =>
      validateCapturedBulkPayload({
        ...rawBatch,
        profiles: [
          {
            ...rawBatch.profiles[0],
            avatarUrl: 'https://scontent.cdninstagram.com/v/leaked.jpg',
          },
        ],
      }),
    ).toThrow(/URLs externas/i);

    const fixture = createSampleGraphFixture();
    const summary = matchBulkCapturedProfiles(validated, fixture.contacts, {});
    expect(summary.matched).toHaveLength(1);
    expect(summary.matched[0]?.contact.givenName).toBe('Sofía');
    expect(summary.matched[0]?.capture.photo?.width).toBe(512);
    expect(summary.unmatched).toHaveLength(1);
    expect(summary.unmatched[0]?.handle).toBe('no_esta_en_agenda');
  });
});
