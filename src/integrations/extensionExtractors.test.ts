import { beforeAll, describe, expect, it } from 'vitest';
import extractorsScriptSource from '../../extension/lib/extractors.js?raw';
import imageCropScriptSource from '../../extension/lib/imageCrop.js?raw';

interface ExtractedProfileResult {
  platform: 'instagram' | 'linkedin' | 'x' | 'facebook';
  displayName: string;
  handle: string;
  profileUrl: string;
  avatarCandidateUrl: string | null;
  avatarElement: Element | null;
  avatarRect: { x: number; y: number; width: number; height: number; devicePixelRatio: number } | null;
}

interface ExtensionExtractorsApi {
  parseProfileRoute: (
    rawUrl: string,
  ) => { platform: string; handle: string; profileUrl: string } | null;
  parseListRoute: (
    rawUrl: string,
  ) => {
    platform: string;
    listKind: string;
    listLabel: string;
    ownerHandle: string | null;
    sourceUrl: string;
  } | null;
  detectListRouteFromDocument: (
    doc: Document,
    pageUrl: string,
  ) => {
    platform: string;
    listKind: string;
    listLabel: string;
    ownerHandle: string | null;
    sourceUrl: string;
  } | null;
  extractProfileFromDocument: (doc: Document, pageUrl: string) => ExtractedProfileResult | null;
  extractListItemsFromDocument: (doc: Document, pageUrl: string) => ExtractedProfileResult[];
  isBlockedSocialCdnUrl: (rawUrl: string) => boolean;
}

interface ExtensionImageCropApi {
  PHOTO_MAX_BYTES: number;
  cropImageBlobTo512Jpeg: (
    blob: Blob,
    options?: {
      decodeBlob?: (blob: Blob) => Promise<{ width: number; height: number; drawSource: unknown; cleanup?: () => void }>;
      encodeRegion?: (
        drawSource: unknown,
        cropRect: { sourceX: number; sourceY: number; sourceSize: number },
        targetSize: number,
        quality: number,
      ) => Promise<Uint8Array>;
    },
  ) => Promise<{
    dataUrl: string;
    mimeType: 'image/jpeg';
    width: number;
    height: number;
    byteLength: number;
  }>;
  buildSanitizedCapturePayload: (input: {
    platform: string;
    displayName: string;
    handle: string;
    profileUrl: string;
    photo: {
      dataUrl: string;
      mimeType: 'image/jpeg';
      width: number;
      height: number;
      byteLength: number;
    } | null;
  }) => {
    type: string;
    version: number;
    platform: string;
    displayName: string;
    handle: string;
    profileUrl: string;
    capturedAt: string;
    photo: { dataUrl: string; mimeType: string; width: number; height: number; byteLength: number } | null;
  };
  buildSanitizedBulkCapturePayload: (input: {
    platform: string;
    listKind: string;
    sourceUrl: string;
    profiles: Array<{
      platform: string;
      displayName: string;
      handle: string;
      profileUrl: string;
      photo: {
        dataUrl: string;
        mimeType: 'image/jpeg';
        width: number;
        height: number;
        byteLength: number;
      } | null;
    }>;
  }) => {
    type: string;
    version: number;
    platform: string;
    listKind: string;
    sourceUrl: string;
    capturedAt: string;
    profiles: Array<{
      platform: string;
      displayName: string;
      handle: string;
      profileUrl: string;
      photo: { dataUrl: string; mimeType: string; width: number; height: number; byteLength: number } | null;
    }>;
  };
}

function createDocumentFromHtml(html: string): Document {
  const parser = new DOMParser();
  return parser.parseFromString(html, 'text/html');
}

describe('extension DOM extractors and 512x512 JPEG cropper', () => {
  let extractors: ExtensionExtractorsApi;
  let imageCrop: ExtensionImageCropApi;

  beforeAll(() => {
    const runExtractorsScript = new Function(extractorsScriptSource);
    runExtractorsScript();

    const runImageCropScript = new Function(imageCropScriptSource);
    runImageCropScript();

    const globalApi = globalThis as unknown as {
      ContactsTreeExtractors: ExtensionExtractorsApi;
      ContactsTreeImageCrop: ExtensionImageCropApi;
    };
    extractors = globalApi.ContactsTreeExtractors;
    imageCrop = globalApi.ContactsTreeImageCrop;
  });

  it('extracts Instagram profile name, handle, canonical URL, and avatar from DOM fixture', () => {
    const doc = createDocumentFromHtml(`
      <!doctype html>
      <html>
        <head>
          <title>Sofía Méndez (@sofia.mendez) • Instagram photos and videos</title>
          <meta property="og:title" content="Sofía Méndez (@sofia.mendez) • Instagram photos and videos" />
        </head>
        <body>
          <header>
            <img alt="Foto del perfil de sofia.mendez" src="https://scontent.cdninstagram.com/v/t51.2885-19/sofia.jpg" />
            <section>
              <h2>sofia.mendez</h2>
              <span dir="auto">Sofía Méndez</span>
              <span dir="auto">42 posts</span>
            </section>
          </header>
        </body>
      </html>
    `);

    const result = extractors.extractProfileFromDocument(
      doc,
      'https://www.instagram.com/Sofia.Mendez/?hl=es&igshid=tracking123',
    );

    expect(result).not.toBeNull();
    expect(result?.platform).toBe('instagram');
    expect(result?.displayName).toBe('Sofía Méndez');
    expect(result?.handle).toBe('sofia.mendez');
    expect(result?.profileUrl).toBe('https://www.instagram.com/sofia.mendez/');
    expect(result?.avatarCandidateUrl).toBe(
      'https://scontent.cdninstagram.com/v/t51.2885-19/sofia.jpg',
    );

    expect(extractors.parseProfileRoute('https://www.instagram.com/p/C8abc123/')).toBeNull();
    expect(extractors.parseProfileRoute('https://www.instagram.com/explore/')).toBeNull();
  });

  it('extracts LinkedIn profile name, handle, canonical URL, and avatar from DOM fixture', () => {
    const doc = createDocumentFromHtml(`
      <!doctype html>
      <html>
        <head>
          <title>(2) Martín Ríos | LinkedIn</title>
        </head>
        <body>
          <main>
            <section class="artdeco-card">
              <img
                class="pv-top-card-profile-picture__image--show"
                alt="Martín Ríos"
                src="https://media.licdn.com/dms/image/v2/martin-rios.jpg"
              />
              <h1 class="text-heading-xlarge">Martín Ríos</h1>
            </section>
          </main>
        </body>
      </html>
    `);

    const result = extractors.extractProfileFromDocument(
      doc,
      'https://www.linkedin.com/in/martin-rios-ar/?originalSubdomain=ar',
    );

    expect(result).not.toBeNull();
    expect(result?.platform).toBe('linkedin');
    expect(result?.displayName).toBe('Martín Ríos');
    expect(result?.handle).toBe('martin-rios-ar');
    expect(result?.profileUrl).toBe('https://www.linkedin.com/in/martin-rios-ar/');
    expect(result?.avatarCandidateUrl).toBe('https://media.licdn.com/dms/image/v2/martin-rios.jpg');

    expect(extractors.parseProfileRoute('https://www.linkedin.com/feed/')).toBeNull();
    expect(extractors.parseProfileRoute('https://www.linkedin.com/company/acme/')).toBeNull();
  });

  it('extracts X profile name, handle, canonical x.com URL, and upgrades _normal avatar variant', () => {
    const doc = createDocumentFromHtml(`
      <!doctype html>
      <html>
        <head>
          <title>Luciano Paredes (@lucianoparedes) / X</title>
        </head>
        <body>
          <div data-testid="primaryColumn">
            <div data-testid="UserAvatar-Container-lucianoparedes">
              <img src="https://pbs.twimg.com/profile_images/12345/avatar_normal.jpg" alt="Avatar" />
            </div>
            <div data-testid="UserName">
              <span>Luciano Paredes</span>
              <span>@lucianoparedes</span>
            </div>
          </div>
        </body>
      </html>
    `);

    const result = extractors.extractProfileFromDocument(
      doc,
      'https://twitter.com/lucianoparedes?s=20&t=tracking',
    );

    expect(result).not.toBeNull();
    expect(result?.platform).toBe('x');
    expect(result?.displayName).toBe('Luciano Paredes');
    expect(result?.handle).toBe('lucianoparedes');
    expect(result?.profileUrl).toBe('https://x.com/lucianoparedes');
    expect(result?.avatarCandidateUrl).toBe(
      'https://pbs.twimg.com/profile_images/12345/avatar_400x400.jpg',
    );

    expect(extractors.parseProfileRoute('https://x.com/home')).toBeNull();
    expect(extractors.parseProfileRoute('https://x.com/lucianoparedes/status/999999')).toBeNull();
  });

  it('extracts Facebook profile from both username and profile.php?id routes including SVG avatars', () => {
    const svgAvatarDoc = createDocumentFromHtml(`
      <!doctype html>
      <html>
        <head><title>Paula Gómez | Facebook</title></head>
        <body>
          <div role="main">
            <h1>Paula Gómez</h1>
            <svg width="168" height="168">
              <image href="https://scontent.fbue1-1.fna.fbcdn.net/v/t39.30808-1/paula.jpg" />
            </svg>
          </div>
        </body>
      </html>
    `);

    const usernameResult = extractors.extractProfileFromDocument(
      svgAvatarDoc,
      'https://www.facebook.com/paula.gomez?mibextid=tracking',
    );
    expect(usernameResult?.platform).toBe('facebook');
    expect(usernameResult?.displayName).toBe('Paula Gómez');
    expect(usernameResult?.handle).toBe('paula.gomez');
    expect(usernameResult?.profileUrl).toBe('https://www.facebook.com/paula.gomez');
    expect(usernameResult?.avatarCandidateUrl).toBe(
      'https://scontent.fbue1-1.fna.fbcdn.net/v/t39.30808-1/paula.jpg',
    );

    const numericIdResult = extractors.extractProfileFromDocument(
      svgAvatarDoc,
      'https://m.facebook.com/profile.php?id=10001234567890&ref=bookmarks',
    );
    expect(numericIdResult?.handle).toBe('10001234567890');
    expect(numericIdResult?.profileUrl).toBe(
      'https://www.facebook.com/profile.php?id=10001234567890',
    );

    expect(extractors.parseProfileRoute('https://www.facebook.com/marketplace/')).toBeNull();
    expect(extractors.parseProfileRoute('https://www.facebook.com/groups/developers')).toBeNull();
  });

  it('crops images to 512x512 JPEG under 512 KB, steps down quality, and builds payloads free of CDN URLs', async () => {
    const sampleBlob = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], { type: 'image/jpeg' });
    const attemptedQualities: number[] = [];

    const cropped = await imageCrop.cropImageBlobTo512Jpeg(sampleBlob, {
      decodeBlob: async () => ({ width: 1200, height: 800, drawSource: {} }),
      encodeRegion: async (_source, cropRect, targetSize, quality) => {
        expect(cropRect).toEqual({ sourceX: 200, sourceY: 0, sourceSize: 800 });
        expect(targetSize).toBe(512);
        attemptedQualities.push(quality);
        if (quality > 0.75) {
          const oversized = new Uint8Array(imageCrop.PHOTO_MAX_BYTES + 128);
          oversized[0] = 0xff;
          oversized[1] = 0xd8;
          oversized[2] = 0xff;
          return oversized;
        }
        return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
      },
    });

    expect(attemptedQualities).toEqual([0.86, 0.75]);
    expect(cropped.width).toBe(512);
    expect(cropped.height).toBe(512);
    expect(cropped.mimeType).toBe('image/jpeg');
    expect(cropped.byteLength).toBe(8);
    expect(cropped.dataUrl.startsWith('data:image/jpeg;base64,')).toBe(true);

    const payload = imageCrop.buildSanitizedCapturePayload({
      platform: 'linkedin',
      displayName: 'Martín Ríos',
      handle: 'martin-rios',
      profileUrl: 'https://www.linkedin.com/in/martin-rios/?trk=abc',
      photo: cropped,
    });
    expect(payload.profileUrl).toBe('https://www.linkedin.com/in/martin-rios/');
    expect(JSON.stringify(payload)).not.toContain('licdn.com');
    expect(extractors.isBlockedSocialCdnUrl('https://media.licdn.com/photo.jpg')).toBe(true);
    expect(extractors.isBlockedSocialCdnUrl('https://scontent.cdninstagram.com/a.jpg')).toBe(true);
    expect(extractors.isBlockedSocialCdnUrl('https://pbs.twimg.com/a.jpg')).toBe(true);
  });

  it('detects and extracts deduplicated followed/followers/connections/friends lists across Instagram, LinkedIn, X, and Facebook', () => {
    const igDoc = createDocumentFromHtml(`
      <!doctype html>
      <html><body>
        <div role="dialog">
          <div role="listitem">
            <a href="/ariel.owner/">ariel.owner</a>
          </div>
          <div role="listitem">
            <img src="https://scontent.cdninstagram.com/v/sofia.jpg" alt="Avatar" />
            <a href="/sofia.mendez/">sofia.mendez</a>
            <span dir="auto">Sofía Méndez</span>
            <button>Siguiendo</button>
          </div>
          <div role="listitem">
            <a href="/sofia.mendez/">sofia.mendez</a>
          </div>
        </div>
      </body></html>
    `);
    const igRoute = extractors.parseListRoute('https://www.instagram.com/ariel.owner/following/');
    expect(igRoute).toEqual(
      expect.objectContaining({ platform: 'instagram', listKind: 'following', listLabel: 'Seguidos' }),
    );
    const igItems = extractors.extractListItemsFromDocument(
      igDoc,
      'https://www.instagram.com/ariel.owner/following/',
    );
    expect(igItems).toHaveLength(1);
    expect(igItems[0]).toEqual(
      expect.objectContaining({
        platform: 'instagram',
        handle: 'sofia.mendez',
        displayName: 'Sofía Méndez',
        profileUrl: 'https://www.instagram.com/sofia.mendez/',
      }),
    );

    const liDoc = createDocumentFromHtml(`
      <!doctype html>
      <html><body>
        <main>
          <ul>
            <li class="mn-connection-card">
              <img src="https://media.licdn.com/dms/image/martin.jpg" alt="Martín Ríos" />
              <a href="/in/martin-rios/">
                <span class="mn-connection-card__name">Martín Ríos</span>
              </a>
              <button>Enviar mensaje</button>
            </li>
          </ul>
        </main>
      </body></html>
    `);
    expect(
      extractors.parseListRoute('https://www.linkedin.com/mynetwork/invite-connect/connections/'),
    ).toEqual(expect.objectContaining({ platform: 'linkedin', listKind: 'connections' }));
    const liItems = extractors.extractListItemsFromDocument(
      liDoc,
      'https://www.linkedin.com/mynetwork/invite-connect/connections/',
    );
    expect(liItems).toHaveLength(1);
    expect(liItems[0]).toEqual(
      expect.objectContaining({
        platform: 'linkedin',
        handle: 'martin-rios',
        displayName: 'Martín Ríos',
        profileUrl: 'https://www.linkedin.com/in/martin-rios/',
      }),
    );

    const xDoc = createDocumentFromHtml(`
      <!doctype html>
      <html><body>
        <div data-testid="primaryColumn">
          <div data-testid="UserCell">
            <img src="https://pbs.twimg.com/profile_images/99/luciano_normal.jpg" alt="Avatar" />
            <a role="link" href="/lucianoparedes"><span>Luciano Paredes</span></a>
            <span>@lucianoparedes</span>
            <button>Following</button>
          </div>
        </div>
      </body></html>
    `);
    const xItems = extractors.extractListItemsFromDocument(
      xDoc,
      'https://x.com/ariel/following',
    );
    expect(xItems).toHaveLength(1);
    expect(xItems[0]).toEqual(
      expect.objectContaining({
        platform: 'x',
        handle: 'lucianoparedes',
        displayName: 'Luciano Paredes',
        profileUrl: 'https://x.com/lucianoparedes',
        avatarCandidateUrl: 'https://pbs.twimg.com/profile_images/99/luciano_400x400.jpg',
      }),
    );

    const fbDoc = createDocumentFromHtml(`
      <!doctype html>
      <html><body>
        <div role="main">
          <div role="listitem">
            <svg><image href="https://scontent.fbue1-1.fna.fbcdn.net/v/paula.jpg" /></svg>
            <a href="https://www.facebook.com/paula.gomez">Paula Gómez</a>
            <span>12 amigos en común</span>
          </div>
        </div>
      </body></html>
    `);
    const fbItems = extractors.extractListItemsFromDocument(
      fbDoc,
      'https://www.facebook.com/friends/list',
    );
    expect(fbItems).toHaveLength(1);
    expect(fbItems[0]).toEqual(
      expect.objectContaining({
        platform: 'facebook',
        handle: 'paula.gomez',
        displayName: 'Paula Gómez',
        profileUrl: 'https://www.facebook.com/paula.gomez',
      }),
    );

    const sanitizedBatch = imageCrop.buildSanitizedBulkCapturePayload({
      platform: 'instagram',
      listKind: 'following',
      sourceUrl: 'https://www.instagram.com/ariel.owner/following/',
      profiles: [
        {
          platform: 'instagram',
          displayName: 'Sofía Méndez',
          handle: 'sofia.mendez',
          profileUrl: 'https://www.instagram.com/sofia.mendez/?hl=es',
          photo: null,
        },
        {
          platform: 'instagram',
          displayName: 'Sofía Méndez',
          handle: 'sofia.mendez',
          profileUrl: 'https://www.instagram.com/sofia.mendez/',
          photo: null,
        },
      ],
    });
    expect(sanitizedBatch.type).toBe('CONTACTS_TREE_BULK_PROFILE_CAPTURE');
    expect(sanitizedBatch.profiles).toHaveLength(1);
    expect(JSON.stringify(sanitizedBatch)).not.toContain('cdninstagram.com');
  });

  it('detects Instagram Seguidores/Seguidos/Followers/Following modals on profile URLs without /followers/ or /following/ path', () => {
    const profileUrl = 'https://www.instagram.com/ariel.owner/';
    expect(extractors.parseListRoute(profileUrl)).toBeNull();

    const followersEsDoc = createDocumentFromHtml(`
      <!doctype html>
      <html><body>
        <div role="dialog">
          <h1>Seguidores</h1>
          <div role="listitem">
            <img src="https://scontent.cdninstagram.com/v/sofia.jpg" alt="Avatar" />
            <a href="/sofia.mendez/">sofia.mendez</a>
            <span dir="auto">Sofía Méndez</span>
            <button>Siguiendo</button>
          </div>
          <div role="listitem">
            <a href="/ariel.owner/">ariel.owner</a>
          </div>
        </div>
      </body></html>
    `);
    expect(extractors.detectListRouteFromDocument(followersEsDoc, profileUrl)).toEqual({
      platform: 'instagram',
      listKind: 'followers',
      listLabel: 'Seguidores',
      ownerHandle: 'ariel.owner',
      sourceUrl: 'https://www.instagram.com/ariel.owner/followers/',
    });
    const followersItems = extractors.extractListItemsFromDocument(followersEsDoc, profileUrl);
    expect(followersItems).toHaveLength(1);
    expect(followersItems[0]).toEqual(
      expect.objectContaining({
        platform: 'instagram',
        handle: 'sofia.mendez',
        displayName: 'Sofía Méndez',
        profileUrl: 'https://www.instagram.com/sofia.mendez/',
      }),
    );

    const followingEsDoc = createDocumentFromHtml(`
      <!doctype html>
      <html><body>
        <div role="dialog">
          <div><span>Seguidos</span></div>
          <div>
            <a href="/martin.rios/">martin.rios</a>
            <span dir="auto">Martín Ríos</span>
            <button>Siguiendo</button>
          </div>
        </div>
      </body></html>
    `);
    expect(extractors.detectListRouteFromDocument(followingEsDoc, profileUrl)).toEqual({
      platform: 'instagram',
      listKind: 'following',
      listLabel: 'Seguidos',
      ownerHandle: 'ariel.owner',
      sourceUrl: 'https://www.instagram.com/ariel.owner/following/',
    });

    const followersEnDoc = createDocumentFromHtml(`
      <!doctype html>
      <html><body>
        <div role="dialog">
          <h2>Opciones</h2>
          <button>Cerrar</button>
        </div>
        <div role="dialog" aria-label="Followers">
          <div>
            <a href="/paula.gomez/">paula.gomez</a>
            <span dir="auto">Paula Gómez</span>
            <button>Following</button>
          </div>
        </div>
      </body></html>
    `);
    expect(extractors.detectListRouteFromDocument(followersEnDoc, profileUrl)).toEqual(
      expect.objectContaining({
        platform: 'instagram',
        listKind: 'followers',
        listLabel: 'Seguidores',
      }),
    );
    expect(extractors.extractListItemsFromDocument(followersEnDoc, profileUrl)).toEqual([
      expect.objectContaining({
        handle: 'paula.gomez',
        displayName: 'Paula Gómez',
      }),
    ]);

    const followingEnDoc = createDocumentFromHtml(`
      <!doctype html>
      <html><body>
        <div role="dialog">
          <div role="heading">Following</div>
          <div>
            <a href="/luciano.p/">luciano.p</a>
            <span dir="auto">Luciano Paredes</span>
          </div>
        </div>
      </body></html>
    `);
    expect(extractors.detectListRouteFromDocument(followingEnDoc, profileUrl)).toEqual(
      expect.objectContaining({
        platform: 'instagram',
        listKind: 'following',
        listLabel: 'Seguidos',
      }),
    );

    const unrelatedDialogDoc = createDocumentFromHtml(`
      <!doctype html>
      <html><body>
        <div role="dialog">
          <h1>Configuración</h1>
          <button>Seguidos</button>
          <a href="/p/C8abc123/">Publicación</a>
        </div>
      </body></html>
    `);
    expect(extractors.detectListRouteFromDocument(unrelatedDialogDoc, profileUrl)).toBeNull();
    expect(extractors.extractListItemsFromDocument(unrelatedDialogDoc, profileUrl)).toEqual([]);
  });
});
