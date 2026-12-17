import { describe, expect, it, vi } from 'vitest';
import { InMemoryPhotoStore } from '../adapters';
import {
  archiveSocialAvatar,
  fetchBlueskyProfile,
  fetchGitHubProfile,
  normalizeBlueskyHandle,
  normalizeGitHubHandle,
  sanitizeAllowedSocialAvatarUrl,
} from './publicLookup';

const VALID_JPEG_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46,
]);

describe('GitHub and Bluesky public lookup and PhotoStore avatar archival', () => {
  it('normalizes and validates GitHub and Bluesky handles strictly', () => {
    expect(normalizeGitHubHandle('@octocat')).toBe('octocat');
    expect(normalizeGitHubHandle('https://github.com/octocat/repos')).toBe('octocat');
    expect(normalizeGitHubHandle('../etc/passwd')).toBeNull();
    expect(normalizeGitHubHandle('http://github.com/octocat')).toBeNull();

    expect(normalizeBlueskyHandle('@alice.bsky.social')).toBe('alice.bsky.social');
    expect(normalizeBlueskyHandle('alice')).toBe('alice.bsky.social');
    expect(normalizeBlueskyHandle('https://bsky.app/profile/alice.dev')).toBe('alice.dev');
    expect(normalizeBlueskyHandle('did:plc:abcd1234')).toBe('did:plc:abcd1234');
    expect(normalizeBlueskyHandle('javascript:alert(1)')).toBeNull();
  });

  it('fetches public GitHub profile metadata and sanitizes URLs', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          login: 'mrios',
          name: 'Martín Ríos',
          bio: 'Ingeniero de software',
          company: 'Estudio Sur',
          html_url: 'https://github.com/mrios',
          avatar_url: 'https://avatars.githubusercontent.com/u/12345?v=4',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const profile = await fetchGitHubProfile('@mrios', fetchMock);
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.github.com/users/mrios',
      expect.objectContaining({ headers: { Accept: 'application/vnd.github+json' } }),
    );
    expect(profile).toEqual({
      platform: 'github',
      handle: 'mrios',
      displayName: 'Martín Ríos',
      url: 'https://github.com/mrios',
      bio: 'Ingeniero de software',
      company: 'Estudio Sur',
      avatarUrl: 'https://avatars.githubusercontent.com/u/12345?v=4',
    });
  });

  it('fetches public Bluesky profile metadata and handles 404/429 errors cleanly', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            handle: 'sofia.bsky.social',
            displayName: 'Sofía Méndez',
            description: 'Diseño de producto',
            avatar: 'https://cdn.bsky.app/img/avatar/plain/did:plc:123/cid@jpeg',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(new Response('{}', { status: 404 }))
      .mockResolvedValueOnce(new Response('{}', { status: 429 }));

    const profile = await fetchBlueskyProfile('sofia', fetchMock);
    expect(profile).toMatchObject({
      platform: 'bluesky',
      handle: 'sofia.bsky.social',
      displayName: 'Sofía Méndez',
      url: 'https://bsky.app/profile/sofia.bsky.social',
      avatarUrl: 'https://cdn.bsky.app/img/avatar/plain/did:plc:123/cid@jpeg',
    });

    await expect(fetchBlueskyProfile('noexiste.bsky.social', fetchMock)).rejects.toThrow(
      /No se encontró/i,
    );
    await expect(fetchBlueskyProfile('rate.bsky.social', fetchMock)).rejects.toThrow(/limitó/i);
  });

  it('archives public avatars strictly through PhotoStore and rejects blocked CDNs or SVG payloads', async () => {
    const photoStore = new InMemoryPhotoStore();
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(VALID_JPEG_BYTES, {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        }),
      )
      .mockResolvedValueOnce(
        new Response('<svg><script>alert(1)</script></svg>', {
          status: 200,
          headers: { 'Content-Type': 'image/svg+xml' },
        }),
      );

    const archived = await archiveSocialAvatar({
      photoStore,
      userId: 'uid-alice',
      contactId: 'contact-1',
      avatarUrl: 'https://avatars.githubusercontent.com/u/12345?v=4',
      fetchImpl: fetchMock,
    });

    expect(archived.mimeType).toBe('image/jpeg');
    expect(archived.width).toBe(512);
    expect(archived.height).toBe(512);
    expect(archived.dataUrl).toMatch(/^data:image\/jpeg;base64,/);
    expect(archived.dataUrl).not.toContain('githubusercontent.com');
    expect(await photoStore.listByUser('uid-alice')).toHaveLength(1);

    await expect(
      archiveSocialAvatar({
        photoStore,
        userId: 'uid-alice',
        contactId: 'contact-2',
        avatarUrl: 'https://cdn.bsky.app/img/avatar/plain/did:plc:1/bad.svg',
        fetchImpl: fetchMock,
      }),
    ).rejects.toThrow(/imagen raster/i);

    expect(sanitizeAllowedSocialAvatarUrl('https://media.licdn.com/dms/image/a.jpg')).toBeNull();
    expect(sanitizeAllowedSocialAvatarUrl('https://scontent.cdninstagram.com/a.jpg')).toBeNull();
    expect(sanitizeAllowedSocialAvatarUrl('https://pbs.twimg.com/a.jpg')).toBeNull();
    expect(sanitizeAllowedSocialAvatarUrl('http://avatars.githubusercontent.com/u/1')).toBeNull();

    await expect(
      archiveSocialAvatar({
        photoStore,
        userId: 'uid-alice',
        contactId: 'contact-3',
        avatarUrl: 'https://media.licdn.com/dms/image/hotlink.jpg',
        fetchImpl: fetchMock,
      }),
    ).rejects.toThrow(/HTTPS permitido/i);
  });

  it('sanitizes untrusted GitHub API URLs, handles 404/403 errors, and rejects spoofed non-JPEG avatar payloads', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            login: 'octocat',
            name: 'Octo',
            html_url: 'javascript:alert(1)',
            avatar_url: 'https://media.licdn.com/dms/image/hotlink.jpg',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(new Response('{}', { status: 404 }))
      .mockResolvedValueOnce(new Response('{}', { status: 403 }))
      .mockResolvedValueOnce(
        new Response(new TextEncoder().encode('<svg><script>alert(1)</script></svg>'), {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        }),
      );

    const profile = await fetchGitHubProfile('octocat', fetchMock);
    expect(profile.url).toBe('https://github.com/octocat');
    expect(profile.avatarUrl).toBeNull();

    await expect(fetchGitHubProfile('missing-user', fetchMock)).rejects.toThrow(/No se encontró/i);
    await expect(fetchGitHubProfile('rate-limited', fetchMock)).rejects.toThrow(/limitó/i);

    const photoStore = new InMemoryPhotoStore();
    await expect(
      archiveSocialAvatar({
        photoStore,
        userId: 'uid-alice',
        contactId: 'contact-headerless',
        avatarUrl: 'https://avatars.githubusercontent.com/u/999?v=4',
        fetchImpl: fetchMock,
      }),
    ).rejects.toThrow(/JPEG de 512/i);
    expect(await photoStore.listByUser('uid-alice')).toEqual([]);
  });

  it('normalizes Google People resourceName contact IDs (people/c1) before archiving avatars via PhotoStore', async () => {
    const photoStore = new InMemoryPhotoStore();
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(VALID_JPEG_BYTES, {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      }),
    );

    const archived = await archiveSocialAvatar({
      photoStore,
      userId: 'uid-google',
      contactId: 'people/c1',
      avatarUrl: 'https://avatars.githubusercontent.com/u/42?v=4',
      fetchImpl: fetchMock,
    });

    expect(archived.contactId).toBe('people_c1');
    expect(archived.dataUrl).toMatch(/^data:image\/jpeg;base64,/);
    expect(await photoStore.listByUser('uid-google')).toHaveLength(1);
  });

  it('rejects avatar downloads that redirect to a disallowed or blocked CDN origin', async () => {
    const photoStore = new InMemoryPhotoStore();
    const redirectedResponse = new Response(VALID_JPEG_BYTES, {
      status: 200,
      headers: { 'Content-Type': 'image/jpeg' },
    });
    Object.defineProperty(redirectedResponse, 'url', {
      value: 'https://media.licdn.com/dms/image/redirected.jpg',
    });
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(redirectedResponse);

    await expect(
      archiveSocialAvatar({
        photoStore,
        userId: 'uid-redirect',
        contactId: 'contact-1',
        avatarUrl: 'https://avatars.githubusercontent.com/u/42?v=4',
        fetchImpl: fetchMock,
      }),
    ).rejects.toThrow(/redirigió a un origen externo no permitido/i);
    expect(await photoStore.listByUser('uid-redirect')).toEqual([]);
  });
});
