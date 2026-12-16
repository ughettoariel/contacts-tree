import type { SocialPlatform, VerifiedSocialLink } from '../adapters';

const PLATFORM_LABELS: Record<SocialPlatform, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  linkedin: 'LinkedIn',
  x: 'X',
  github: 'GitHub',
  bluesky: 'Bluesky',
  other: 'Web',
};

const HANDLE_PREFIX_PLATFORMS = new Set<SocialPlatform>([
  'instagram',
  'x',
  'github',
  'bluesky',
]);

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * Enforces strictly https:// URLs without embedded credentials or control characters
 * so rendered social badges can never execute javascript:, data:, or downgraded http: links.
 */
export function sanitizeHttpsProfileUrl(rawUrl: string | null | undefined): string {
  if (typeof rawUrl !== 'string') {
    return '';
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith('//') || hasControlCharacter(trimmed)) {
    return '';
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return '';
  }

  if (parsed.protocol !== 'https:') {
    return '';
  }
  if (parsed.username || parsed.password) {
    return '';
  }
  if (!parsed.hostname) {
    return '';
  }
  return parsed.href;
}

export function normalizeInstagramProfileUrl(
  rawUrl: string | null | undefined,
  fallbackHandle: string,
): string {
  const cleanHandle = fallbackHandle.replace(/^@+/, '').trim();
  const safeUrl = sanitizeHttpsProfileUrl(rawUrl);
  if (safeUrl) {
    try {
      const parsed = new URL(safeUrl);
      const hostname = parsed.hostname.toLowerCase();
      if (hostname === 'instagram.com' || hostname.endsWith('.instagram.com')) {
        const cleanedPath = parsed.pathname.replace(/^\/_u\//i, '/').replace(/\/+$/, '');
        if (cleanedPath && cleanedPath !== '/') {
          return `https://www.instagram.com${cleanedPath}`;
        }
      }
      return safeUrl;
    } catch {
      // Fall through to canonical handle URL.
    }
  }
  if (cleanHandle && /^[A-Za-z0-9._]{1,64}$/.test(cleanHandle)) {
    return `https://www.instagram.com/${encodeURIComponent(cleanHandle)}`;
  }
  return '';
}

export function getSocialPlatformLabel(platform: SocialPlatform): string {
  return PLATFORM_LABELS[platform] ?? 'Web';
}

export function formatSocialBadgeText(
  link: Pick<VerifiedSocialLink, 'platform' | 'handle' | 'url'>,
): string {
  const cleanHandle = link.handle.replace(/^@+/, '').trim();
  if (cleanHandle) {
    if (HANDLE_PREFIX_PLATFORMS.has(link.platform) && !cleanHandle.startsWith('id:')) {
      return `@${cleanHandle}`;
    }
    return cleanHandle;
  }
  const safeUrl = sanitizeHttpsProfileUrl(link.url);
  if (safeUrl) {
    try {
      const parsed = new URL(safeUrl);
      return `${parsed.hostname}${parsed.pathname}`.replace(/\/+$/, '');
    } catch {
      return getSocialPlatformLabel(link.platform);
    }
  }
  return getSocialPlatformLabel(link.platform);
}
