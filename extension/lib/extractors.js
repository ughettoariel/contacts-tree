(function initializeContactsTreeExtractors(root) {
  'use strict';

  const SUPPORTED_PLATFORMS = Object.freeze(['instagram', 'linkedin', 'x', 'facebook']);

  const BLOCKED_SOCIAL_CDN_HOSTS = Object.freeze([
    'licdn.com',
    'cdninstagram.com',
    'twimg.com',
    'fbcdn.net',
  ]);

  const PLATFORM_LABELS = Object.freeze({
    instagram: 'Instagram',
    linkedin: 'LinkedIn',
    x: 'X',
    facebook: 'Facebook',
  });

  const INSTAGRAM_RESERVED_SEGMENTS = new Set([
    'p',
    'reel',
    'reels',
    'stories',
    'explore',
    'direct',
    'accounts',
    'about',
    'developer',
    'legal',
    'api',
    'tv',
    'channel',
    'tags',
  ]);

  const X_RESERVED_SEGMENTS = new Set([
    'home',
    'explore',
    'notifications',
    'messages',
    'i',
    'search',
    'settings',
    'compose',
    'login',
    'signup',
    'tos',
    'privacy',
    'intent',
    'hashtag',
    'share',
  ]);

  const X_PROFILE_TABS = new Set([
    'with_replies',
    'highlights',
    'media',
    'likes',
    'articles',
    'subs',
  ]);

  const FACEBOOK_RESERVED_SEGMENTS = new Set([
    'home.php',
    'watch',
    'marketplace',
    'groups',
    'gaming',
    'events',
    'messages',
    'notifications',
    'settings',
    'friends',
    'bookmarks',
    'login',
    'recover',
    'pages',
    'photo',
    'photo.php',
    'story.php',
    'permalink.php',
    'reel',
    'reels',
    'share',
    'sharer',
    'sharer.php',
    'help',
    'privacy',
    'policies',
    'search',
    'feed',
  ]);

  function normalizeHostname(hostname) {
    return String(hostname || '')
      .toLowerCase()
      .replace(/\.+$/, '');
  }

  function isBlockedSocialCdnUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
      return false;
    }
    const candidate = rawUrl.trim().startsWith('//') ? `https:${rawUrl.trim()}` : rawUrl.trim();
    let parsed;
    try {
      parsed = new URL(candidate);
    } catch {
      return false;
    }
    const hostname = normalizeHostname(parsed.hostname);
    return BLOCKED_SOCIAL_CDN_HOSTS.some(
      (blockedHost) => hostname === blockedHost || hostname.endsWith(`.${blockedHost}`),
    );
  }

  function normalizeWhitespace(value) {
    return String(value || '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function stripControlCharacters(value) {
    let result = '';
    const text = String(value || '');
    for (let index = 0; index < text.length; index += 1) {
      const code = text.charCodeAt(index);
      if (code >= 0x20 && code !== 0x7f) {
        result += text[index];
      }
    }
    return normalizeWhitespace(result);
  }

  function parseProfileRoute(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
      return null;
    }
    let parsed;
    try {
      parsed = new URL(rawUrl.trim());
    } catch {
      return null;
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      return null;
    }

    const hostname = normalizeHostname(parsed.hostname);
    const segments = parsed.pathname
      .split('/')
      .map((segment) => segment.trim())
      .filter(Boolean);

    if (hostname === 'instagram.com' || hostname === 'www.instagram.com') {
      if (segments.length === 0) {
        return null;
      }
      const handle = segments[0];
      if (
        INSTAGRAM_RESERVED_SEGMENTS.has(handle.toLowerCase()) ||
        !/^[A-Za-z0-9._]{1,30}$/.test(handle)
      ) {
        return null;
      }
      if (segments.length > 1 && !['reels', 'tagged', 'channel'].includes(segments[1].toLowerCase())) {
        return null;
      }
      const normalizedHandle = handle.toLowerCase();
      return {
        platform: 'instagram',
        handle: normalizedHandle,
        profileUrl: `https://www.instagram.com/${normalizedHandle}/`,
      };
    }

    if (hostname === 'linkedin.com' || hostname === 'www.linkedin.com') {
      if (segments.length < 2 || segments[0].toLowerCase() !== 'in') {
        return null;
      }
      const rawHandle = segments[1];
      let decodedHandle = rawHandle;
      try {
        decodedHandle = decodeURIComponent(rawHandle);
      } catch {
        return null;
      }
      if (!decodedHandle || decodedHandle.length > 100 || /[/?#\\]/.test(decodedHandle)) {
        return null;
      }
      const encodedHandle = encodeURIComponent(decodedHandle);
      return {
        platform: 'linkedin',
        handle: decodedHandle,
        profileUrl: `https://www.linkedin.com/in/${encodedHandle}/`,
      };
    }

    if (
      hostname === 'x.com' ||
      hostname === 'www.x.com' ||
      hostname === 'twitter.com' ||
      hostname === 'www.twitter.com'
    ) {
      if (segments.length === 0) {
        return null;
      }
      const handle = segments[0].replace(/^@/, '');
      if (X_RESERVED_SEGMENTS.has(handle.toLowerCase()) || !/^[A-Za-z0-9_]{1,15}$/.test(handle)) {
        return null;
      }
      if (segments.length > 1 && !X_PROFILE_TABS.has(segments[1].toLowerCase())) {
        return null;
      }
      return {
        platform: 'x',
        handle,
        profileUrl: `https://x.com/${handle}`,
      };
    }

    if (
      hostname === 'facebook.com' ||
      hostname === 'www.facebook.com' ||
      hostname === 'm.facebook.com'
    ) {
      if (segments.length === 1 && segments[0].toLowerCase() === 'profile.php') {
        const numericId = parsed.searchParams.get('id')?.trim() ?? '';
        if (!/^\d{4,32}$/.test(numericId)) {
          return null;
        }
        return {
          platform: 'facebook',
          handle: numericId,
          profileUrl: `https://www.facebook.com/profile.php?id=${numericId}`,
        };
      }
      if (segments.length === 0) {
        return null;
      }
      const handle = segments[0];
      if (
        FACEBOOK_RESERVED_SEGMENTS.has(handle.toLowerCase()) ||
        !/^[A-Za-z0-9.]{3,64}$/.test(handle)
      ) {
        return null;
      }
      if (
        segments.length > 1 &&
        !['about', 'friends', 'photos', 'videos', 'reels', 'mentions'].includes(
          segments[1].toLowerCase(),
        )
      ) {
        return null;
      }
      return {
        platform: 'facebook',
        handle,
        profileUrl: `https://www.facebook.com/${handle}`,
      };
    }

    return null;
  }

  function readMetaContent(doc, selector) {
    const element = doc.querySelector(selector);
    if (!element) {
      return '';
    }
    return stripControlCharacters(element.getAttribute('content') || '');
  }

  function sanitizeAvatarSourceUrl(rawSrc) {
    if (typeof rawSrc !== 'string') {
      return null;
    }
    const trimmed = rawSrc.trim();
    if (!trimmed) {
      return null;
    }
    if (/^data:image\/(jpeg|png|webp|gif|avif|bmp);base64,[A-Za-z0-9+/]+=*$/i.test(trimmed)) {
      return trimmed;
    }
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      return null;
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      return null;
    }
    return parsed.href;
  }

  function readImageSource(element) {
    if (!element) {
      return null;
    }
    const tagName = String(element.tagName || '').toLowerCase();
    if (tagName === 'img') {
      const candidate =
        element.currentSrc || element.getAttribute('src') || element.src || '';
      return sanitizeAvatarSourceUrl(candidate);
    }
    if (tagName === 'image') {
      const candidate =
        element.getAttribute('xlink:href') ||
        element.getAttribute('href') ||
        '';
      return sanitizeAvatarSourceUrl(candidate);
    }
    return null;
  }

  function readElementRect(element, doc) {
    if (!element || typeof element.getBoundingClientRect !== 'function') {
      return null;
    }
    const rect = element.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      return null;
    }
    const view = doc.defaultView;
    const devicePixelRatio =
      view && typeof view.devicePixelRatio === 'number' && view.devicePixelRatio > 0
        ? view.devicePixelRatio
        : 1;
    return {
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      devicePixelRatio,
    };
  }

  function queryFirstNonEmptyText(doc, selectors, rejectPredicate) {
    for (const selector of selectors) {
      const matches = doc.querySelectorAll(selector);
      for (const element of matches) {
        const text = stripControlCharacters(element.textContent || '');
        if (!text) {
          continue;
        }
        if (rejectPredicate && rejectPredicate(text, element)) {
          continue;
        }
        return text;
      }
    }
    return '';
  }

  function queryFirstImage(doc, selectors) {
    for (const selector of selectors) {
      const matches = doc.querySelectorAll(selector);
      for (const element of matches) {
        const sourceUrl = readImageSource(element);
        if (sourceUrl) {
          return { element, sourceUrl };
        }
      }
    }
    return { element: null, sourceUrl: null };
  }

  function cleanInstagramDisplayName(rawText, handle) {
    const cleaned = stripControlCharacters(rawText)
      .replace(/\s*\(@[^)]+\)\s*[•·-].*$/i, '')
      .replace(/\s*\(@[^)]+\)\s*$/i, '')
      .replace(/\s*[•·|]\s*Instagram.*$/i, '')
      .trim();
    if (!cleaned || cleaned.toLowerCase() === handle.toLowerCase()) {
      return '';
    }
    return cleaned;
  }

  function extractInstagramProfile(doc, route) {
    const domName = queryFirstNonEmptyText(
      doc,
      [
        'header section h1',
        'header h1',
        'header section span[dir="auto"]',
        'header h2',
      ],
      (text) => {
        const normalized = text.toLowerCase();
        if (normalized === route.handle.toLowerCase() || normalized === `@${route.handle.toLowerCase()}`) {
          return true;
        }
        if (/^\d[\d.,\s]*(posts|publicaciones|followers|seguidores|following|seguidos)$/i.test(text)) {
          return true;
        }
        return text.length > 100;
      },
    );

    const ogTitleName = cleanInstagramDisplayName(
      readMetaContent(doc, 'meta[property="og:title"]'),
      route.handle,
    );
    const titleName = cleanInstagramDisplayName(doc.title || '', route.handle);
    const displayName = domName || ogTitleName || titleName || route.handle;

    const avatarMatch = queryFirstImage(doc, [
      'header img[alt*="profile picture" i]',
      'header img[alt*="foto del perfil" i]',
      'header img[alt*="foto de perfil" i]',
      'header img[data-testid="user-avatar"]',
      'header img[src]',
    ]);
    const fallbackOgImage = sanitizeAvatarSourceUrl(
      readMetaContent(doc, 'meta[property="og:image"]'),
    );

    return {
      platform: 'instagram',
      displayName,
      handle: route.handle,
      profileUrl: route.profileUrl,
      avatarCandidateUrl: avatarMatch.sourceUrl || fallbackOgImage,
      avatarElement: avatarMatch.element,
      avatarRect: readElementRect(avatarMatch.element, doc),
    };
  }

  function cleanLinkedInDisplayName(rawText) {
    return stripControlCharacters(rawText)
      .replace(/\s*[|\-–]\s*LinkedIn\s*$/i, '')
      .replace(/^\(\d+\)\s*/, '')
      .trim();
  }

  function extractLinkedInProfile(doc, route) {
    const domName = queryFirstNonEmptyText(
      doc,
      [
        'main h1.text-heading-xlarge',
        'main section h1',
        'main h1',
        'h1',
      ],
      (text) => text.toLowerCase() === 'linkedin' || text.length > 120,
    );

    const ogTitleName = cleanLinkedInDisplayName(
      readMetaContent(doc, 'meta[property="og:title"]'),
    );
    const titleName = cleanLinkedInDisplayName(doc.title || '');
    const displayName = domName || ogTitleName || titleName || route.handle;

    const avatarMatch = queryFirstImage(doc, [
      'img.pv-top-card-profile-picture__image--show',
      'img.pv-top-card-profile-picture__image',
      'img.profile-photo-edit__preview',
      'main section img[alt*="profile" i]',
      'main section img[src]',
    ]);
    const fallbackOgImage = sanitizeAvatarSourceUrl(
      readMetaContent(doc, 'meta[property="og:image"]'),
    );

    return {
      platform: 'linkedin',
      displayName,
      handle: route.handle,
      profileUrl: route.profileUrl,
      avatarCandidateUrl: avatarMatch.sourceUrl || fallbackOgImage,
      avatarElement: avatarMatch.element,
      avatarRect: readElementRect(avatarMatch.element, doc),
    };
  }

  function cleanXDisplayName(rawText, handle) {
    const cleaned = stripControlCharacters(rawText)
      .replace(/\s*\(@[^)]+\)\s*\/\s*(X|Twitter)\s*$/i, '')
      .replace(/\s*\/\s*(X|Twitter)\s*$/i, '')
      .replace(/\s+on\s+(X|Twitter):.*$/i, '')
      .trim();
    if (!cleaned || cleaned.toLowerCase() === `@${handle.toLowerCase()}`) {
      return '';
    }
    return cleaned;
  }

  function extractXProfile(doc, route) {
    let domName = '';
    const userNameContainer = doc.querySelector('[data-testid="UserName"]');
    if (userNameContainer) {
      const spans = userNameContainer.querySelectorAll('span');
      for (const span of spans) {
        const text = stripControlCharacters(span.textContent || '');
        if (!text || text.startsWith('@') || text.toLowerCase() === route.handle.toLowerCase()) {
          continue;
        }
        domName = text;
        break;
      }
    }

    const ogTitleName = cleanXDisplayName(
      readMetaContent(doc, 'meta[property="og:title"]'),
      route.handle,
    );
    const titleName = cleanXDisplayName(doc.title || '', route.handle);
    const displayName = domName || ogTitleName || titleName || route.handle;

    const avatarMatch = queryFirstImage(doc, [
      '[data-testid^="UserAvatar-Container-"] img',
      'a[href$="/photo"] img',
      '[data-testid="primaryColumn"] img[src*="profile_images"]',
    ]);
    let avatarCandidateUrl =
      avatarMatch.sourceUrl ||
      sanitizeAvatarSourceUrl(readMetaContent(doc, 'meta[property="og:image"]'));

    // Prefer the standard 400x400 avatar variant when X renders a smaller _normal thumbnail.
    if (avatarCandidateUrl && /_normal\.(jpg|jpeg|png|webp)(\?|$)/i.test(avatarCandidateUrl)) {
      avatarCandidateUrl = avatarCandidateUrl.replace(/_normal\.(jpg|jpeg|png|webp)/i, '_400x400.$1');
    }

    return {
      platform: 'x',
      displayName,
      handle: route.handle,
      profileUrl: route.profileUrl,
      avatarCandidateUrl,
      avatarElement: avatarMatch.element,
      avatarRect: readElementRect(avatarMatch.element, doc),
    };
  }

  function cleanFacebookDisplayName(rawText) {
    return stripControlCharacters(rawText)
      .replace(/^\(\d+\)\s*/, '')
      .replace(/\s*[|\-–]\s*Facebook\s*$/i, '')
      .trim();
  }

  function extractFacebookProfile(doc, route) {
    const domName = queryFirstNonEmptyText(
      doc,
      [
        'div[role="main"] h1',
        'h1',
      ],
      (text) => {
        const lower = text.toLowerCase();
        return lower === 'facebook' || lower === 'notifications' || text.length > 120;
      },
    );

    const ogTitleName = cleanFacebookDisplayName(
      readMetaContent(doc, 'meta[property="og:title"]'),
    );
    const titleName = cleanFacebookDisplayName(doc.title || '');
    const displayName = domName || ogTitleName || titleName || route.handle;

    const avatarMatch = queryFirstImage(doc, [
      'div[role="main"] svg image',
      'div[role="main"] img[aria-label*="profile picture" i]',
      'div[role="main"] img[aria-label*="foto del perfil" i]',
      'div[role="main"] img[alt*="profile" i]',
      'div[role="main"] a[href*="photo"] img',
      'div[role="main"] img[src]',
    ]);
    const fallbackOgImage = sanitizeAvatarSourceUrl(
      readMetaContent(doc, 'meta[property="og:image"]'),
    );

    return {
      platform: 'facebook',
      displayName,
      handle: route.handle,
      profileUrl: route.profileUrl,
      avatarCandidateUrl: avatarMatch.sourceUrl || fallbackOgImage,
      avatarElement: avatarMatch.element,
      avatarRect: readElementRect(avatarMatch.element, doc),
    };
  }

  function extractProfileFromDocument(doc, pageUrl) {
    if (!doc) {
      return null;
    }
    const route = parseProfileRoute(pageUrl);
    if (!route) {
      return null;
    }

    if (route.platform === 'instagram') {
      return extractInstagramProfile(doc, route);
    }
    if (route.platform === 'linkedin') {
      return extractLinkedInProfile(doc, route);
    }
    if (route.platform === 'x') {
      return extractXProfile(doc, route);
    }
    if (route.platform === 'facebook') {
      return extractFacebookProfile(doc, route);
    }
    return null;
  }

  root.ContactsTreeExtractors = Object.freeze({
    SUPPORTED_PLATFORMS,
    BLOCKED_SOCIAL_CDN_HOSTS,
    PLATFORM_LABELS,
    isBlockedSocialCdnUrl,
    parseProfileRoute,
    extractProfileFromDocument,
  });
})(globalThis);
