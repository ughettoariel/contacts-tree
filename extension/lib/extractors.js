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

  const LIST_KIND_LABELS = Object.freeze({
    following: 'Seguidos',
    followers: 'Seguidores',
    connections: 'Contactos',
    friends: 'Amigos',
  });

  const LIST_ACTION_WORDS = new Set([
    'follow',
    'following',
    'follows you',
    'follow back',
    'seguir',
    'siguiendo',
    'te sigue',
    'seguir también',
    'requested',
    'solicitado',
    'remove',
    'eliminar',
    'message',
    'mensaje',
    'enviar mensaje',
    'connect',
    'conectar',
    'pending',
    'pendiente',
    'add friend',
    'agregar a amigos',
    'friends',
    'amigos',
    'unfriend',
    'cancel',
    'cancelar',
    'more',
    'más',
  ]);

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

  function parseListRoute(rawUrl) {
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
      if (segments.length >= 2) {
        const ownerHandle = segments[0];
        const listSegment = segments[1].toLowerCase();
        if (
          !INSTAGRAM_RESERVED_SEGMENTS.has(ownerHandle.toLowerCase()) &&
          /^[A-Za-z0-9._]{1,30}$/.test(ownerHandle) &&
          (listSegment === 'following' || listSegment === 'followers')
        ) {
          const normalizedOwner = ownerHandle.toLowerCase();
          return {
            platform: 'instagram',
            listKind: listSegment,
            listLabel: LIST_KIND_LABELS[listSegment],
            ownerHandle: normalizedOwner,
            sourceUrl: `https://www.instagram.com/${normalizedOwner}/${listSegment}/`,
          };
        }
      }
      return null;
    }

    if (hostname === 'linkedin.com' || hostname === 'www.linkedin.com') {
      const lowerPath = `/${segments.map((segment) => segment.toLowerCase()).join('/')}`;
      if (lowerPath === '/mynetwork/invite-connect/connections') {
        return {
          platform: 'linkedin',
          listKind: 'connections',
          listLabel: LIST_KIND_LABELS.connections,
          ownerHandle: null,
          sourceUrl: 'https://www.linkedin.com/mynetwork/invite-connect/connections/',
        };
      }
      if (
        lowerPath === '/mynetwork/network-manager/people-follow/following' ||
        lowerPath === '/feed/following'
      ) {
        return {
          platform: 'linkedin',
          listKind: 'following',
          listLabel: LIST_KIND_LABELS.following,
          ownerHandle: null,
          sourceUrl: `https://www.linkedin.com${lowerPath}/`,
        };
      }
      if (lowerPath === '/mynetwork/network-manager/people-follow/followers') {
        return {
          platform: 'linkedin',
          listKind: 'followers',
          listLabel: LIST_KIND_LABELS.followers,
          ownerHandle: null,
          sourceUrl: 'https://www.linkedin.com/mynetwork/network-manager/people-follow/followers/',
        };
      }
      return null;
    }

    if (
      hostname === 'x.com' ||
      hostname === 'www.x.com' ||
      hostname === 'twitter.com' ||
      hostname === 'www.twitter.com'
    ) {
      if (segments.length >= 2) {
        const ownerHandle = segments[0].replace(/^@/, '');
        const listSegment = segments[1].toLowerCase();
        if (
          !X_RESERVED_SEGMENTS.has(ownerHandle.toLowerCase()) &&
          /^[A-Za-z0-9_]{1,15}$/.test(ownerHandle)
        ) {
          if (listSegment === 'following') {
            return {
              platform: 'x',
              listKind: 'following',
              listLabel: LIST_KIND_LABELS.following,
              ownerHandle: ownerHandle.toLowerCase(),
              sourceUrl: `https://x.com/${ownerHandle}/following`,
            };
          }
          if (
            listSegment === 'followers' ||
            listSegment === 'verified_followers' ||
            listSegment === 'followers_you_follow'
          ) {
            return {
              platform: 'x',
              listKind: 'followers',
              listLabel: LIST_KIND_LABELS.followers,
              ownerHandle: ownerHandle.toLowerCase(),
              sourceUrl: `https://x.com/${ownerHandle}/followers`,
            };
          }
        }
      }
      return null;
    }

    if (
      hostname === 'facebook.com' ||
      hostname === 'www.facebook.com' ||
      hostname === 'm.facebook.com'
    ) {
      if (
        segments.length >= 1 &&
        segments[0].toLowerCase() === 'friends' &&
        (segments.length === 1 || ['list', 'all'].includes(segments[1].toLowerCase()))
      ) {
        return {
          platform: 'facebook',
          listKind: 'friends',
          listLabel: LIST_KIND_LABELS.friends,
          ownerHandle: null,
          sourceUrl: 'https://www.facebook.com/friends/list',
        };
      }
      if (segments.length === 1 && segments[0].toLowerCase() === 'profile.php') {
        const numericId = parsed.searchParams.get('id')?.trim() ?? '';
        const sectionKey = (parsed.searchParams.get('sk') || '').trim().toLowerCase();
        if (
          /^\d{4,32}$/.test(numericId) &&
          (sectionKey === 'friends' ||
            sectionKey === 'friends_all' ||
            sectionKey === 'friends_mutual')
        ) {
          return {
            platform: 'facebook',
            listKind: 'friends',
            listLabel: LIST_KIND_LABELS.friends,
            ownerHandle: numericId,
            sourceUrl: `https://www.facebook.com/profile.php?id=${numericId}&sk=friends`,
          };
        }
      }
      if (segments.length >= 2) {
        const ownerHandle = segments[0];
        const listSegment = segments[1].toLowerCase();
        if (
          !FACEBOOK_RESERVED_SEGMENTS.has(ownerHandle.toLowerCase()) &&
          /^[A-Za-z0-9.]{3,64}$/.test(ownerHandle) &&
          (listSegment === 'friends' ||
            listSegment === 'friends_all' ||
            listSegment === 'friends_mutual')
        ) {
          return {
            platform: 'facebook',
            listKind: 'friends',
            listLabel: LIST_KIND_LABELS.friends,
            ownerHandle: ownerHandle.toLowerCase(),
            sourceUrl: `https://www.facebook.com/${ownerHandle}/friends`,
          };
        }
      }
      return null;
    }

    return null;
  }

  function resolveAnchorUrl(anchor, baseOrigin) {
    if (!anchor) {
      return null;
    }
    const rawHref = anchor.getAttribute('href') || anchor.href || '';
    if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:')) {
      return null;
    }
    try {
      return new URL(rawHref, baseOrigin).href;
    } catch {
      return null;
    }
  }

  function isIgnoredListText(text, handle) {
    const normalized = stripControlCharacters(text).toLowerCase();
    if (!normalized || normalized.length > 100) {
      return true;
    }
    if (normalized === handle.toLowerCase() || normalized === `@${handle.toLowerCase()}`) {
      return true;
    }
    if (LIST_ACTION_WORDS.has(normalized)) {
      return true;
    }
    if (/^\d+\s+(mutual friends|amigos en común|followers|seguidores)/i.test(normalized)) {
      return true;
    }
    return false;
  }

  function findRowContainerForAnchor(anchor, rootContainer, maxLevels) {
    let current = anchor;
    let bestWithImage = null;
    for (let depth = 0; depth < maxLevels && current && current !== rootContainer; depth += 1) {
      const parent = current.parentElement;
      if (!parent || parent === rootContainer) {
        break;
      }
      const tag = String(parent.tagName || '').toLowerCase();
      const role = (parent.getAttribute('role') || '').toLowerCase();
      const testId = (parent.getAttribute('data-testid') || '').toLowerCase();
      if (tag === 'li' || role === 'listitem' || testId === 'usercell') {
        return parent;
      }
      if (!bestWithImage && parent.querySelector('img, svg image')) {
        bestWithImage = parent;
      }
      current = parent;
    }
    return bestWithImage || anchor.parentElement || anchor;
  }

  function findAvatarInRow(rowElement, doc) {
    if (!rowElement) {
      return { element: null, sourceUrl: null, rect: null };
    }
    const candidates = rowElement.querySelectorAll('img[src], svg image');
    for (const element of candidates) {
      const sourceUrl = readImageSource(element);
      if (sourceUrl) {
        return {
          element,
          sourceUrl,
          rect: readElementRect(element, doc),
        };
      }
    }
    return { element: null, sourceUrl: null, rect: null };
  }

  function extractRowDisplayName(rowElement, anchor, handle, preferredSelectors) {
    for (const selector of preferredSelectors) {
      const elements = rowElement.querySelectorAll(selector);
      for (const element of elements) {
        if (element.closest && element.closest('button')) {
          continue;
        }
        const text = stripControlCharacters(element.textContent || '');
        if (!isIgnoredListText(text, handle)) {
          return text;
        }
      }
    }

    const anchorText = stripControlCharacters(anchor.textContent || '');
    if (!isIgnoredListText(anchorText, handle)) {
      return anchorText;
    }

    const spans = rowElement.querySelectorAll('span, strong, a');
    for (const element of spans) {
      if (element.closest && element.closest('button')) {
        continue;
      }
      const text = stripControlCharacters(element.textContent || '');
      if (!isIgnoredListText(text, handle)) {
        return text;
      }
    }
    return handle;
  }

  function matchInstagramListHeadingKind(rawText) {
    const normalized = stripControlCharacters(rawText).toLowerCase();
    if (normalized === 'seguidores' || normalized === 'followers') {
      return 'followers';
    }
    if (normalized === 'seguidos' || normalized === 'following') {
      return 'following';
    }
    return null;
  }

  function dialogHasInstagramProfileLinks(dialog, ownerHandle) {
    const anchors = dialog.querySelectorAll('a[href]');
    const normalizedOwner = ownerHandle ? ownerHandle.toLowerCase() : null;
    for (const anchor of anchors) {
      const resolvedUrl = resolveAnchorUrl(anchor, 'https://www.instagram.com');
      if (!resolvedUrl) {
        continue;
      }
      const profileRoute = parseProfileRoute(resolvedUrl);
      if (!profileRoute || profileRoute.platform !== 'instagram') {
        continue;
      }
      if (normalizedOwner && profileRoute.handle.toLowerCase() === normalizedOwner) {
        continue;
      }
      return true;
    }
    return false;
  }

  function detectInstagramDialogListKind(dialog) {
    const ariaKind = matchInstagramListHeadingKind(dialog.getAttribute('aria-label') || '');
    if (ariaKind) {
      return ariaKind;
    }

    const headingElements = dialog.querySelectorAll('h1, h2, h3, [role="heading"]');
    let hasExplicitHeading = false;
    for (const element of headingElements) {
      if (element.closest && element.closest('button, [role="button"], a')) {
        continue;
      }
      const text = stripControlCharacters(element.textContent || '');
      if (!text) {
        continue;
      }
      hasExplicitHeading = true;
      const kind = matchInstagramListHeadingKind(text);
      if (kind) {
        return kind;
      }
    }
    if (hasExplicitHeading) {
      return null;
    }

    const headerCandidates = dialog.querySelectorAll('div, span');
    for (const element of headerCandidates) {
      if (element.closest && element.closest('button, [role="button"], a, li, [role="listitem"]')) {
        continue;
      }
      const kind = matchInstagramListHeadingKind(element.textContent || '');
      if (kind) {
        return kind;
      }
    }

    return null;
  }

  function findInstagramListDialog(doc, ownerHandle) {
    if (!doc) {
      return null;
    }
    const dialogs = doc.querySelectorAll('div[role="dialog"]');
    for (const dialog of dialogs) {
      const listKind = detectInstagramDialogListKind(dialog);
      if (!listKind) {
        continue;
      }
      if (!dialogHasInstagramProfileLinks(dialog, ownerHandle)) {
        continue;
      }
      return { dialog, listKind };
    }
    return null;
  }

  function detectListRouteFromDocument(doc, pageUrl) {
    const urlListRoute = parseListRoute(pageUrl);
    if (urlListRoute) {
      return urlListRoute;
    }
    if (!doc) {
      return null;
    }
    const profileRoute = parseProfileRoute(pageUrl);
    if (!profileRoute || profileRoute.platform !== 'instagram') {
      return null;
    }
    const modalMatch = findInstagramListDialog(doc, profileRoute.handle);
    if (!modalMatch) {
      return null;
    }
    const listKind = modalMatch.listKind;
    return {
      platform: 'instagram',
      listKind,
      listLabel: LIST_KIND_LABELS[listKind],
      ownerHandle: profileRoute.handle,
      sourceUrl: `https://www.instagram.com/${profileRoute.handle}/${listKind}/`,
    };
  }

  function extractListItemsFromDocument(doc, pageUrl) {
    if (!doc) {
      return [];
    }
    const listRoute = detectListRouteFromDocument(doc, pageUrl);
    if (!listRoute) {
      return [];
    }

    let rootContainer = doc.body;
    let baseOrigin = 'https://www.instagram.com';
    let preferredNameSelectors = ['span[dir="auto"]', 'span'];

    if (listRoute.platform === 'instagram') {
      const modalMatch = findInstagramListDialog(doc, listRoute.ownerHandle);
      rootContainer =
        modalMatch?.dialog || doc.querySelector('div[role="dialog"]') || doc.querySelector('main') || doc.body;
      baseOrigin = 'https://www.instagram.com';
      preferredNameSelectors = ['span[dir="auto"]', 'span'];
    } else if (listRoute.platform === 'linkedin') {
      rootContainer = doc.querySelector('main') || doc.body;
      baseOrigin = 'https://www.linkedin.com';
      preferredNameSelectors = [
        '.mn-connection-card__name',
        '.entity-result__title-text span[aria-hidden="true"]',
        'span[aria-hidden="true"]',
        'strong',
      ];
    } else if (listRoute.platform === 'x') {
      rootContainer =
        doc.querySelector('[data-testid="primaryColumn"]') || doc.querySelector('main') || doc.body;
      baseOrigin = 'https://x.com';
      preferredNameSelectors = ['a[role="link"] span', 'div[dir="ltr"] span', 'span'];
    } else if (listRoute.platform === 'facebook') {
      rootContainer = doc.querySelector('div[role="main"]') || doc.body;
      baseOrigin = 'https://www.facebook.com';
      preferredNameSelectors = ['span[dir="auto"]', 'strong', 'a'];
    }

    if (!rootContainer) {
      return [];
    }

    const anchors = rootContainer.querySelectorAll('a[href]');
    const seenByKey = new Map();

    for (const anchor of anchors) {
      const resolvedUrl = resolveAnchorUrl(anchor, baseOrigin);
      if (!resolvedUrl) {
        continue;
      }
      const profileRoute = parseProfileRoute(resolvedUrl);
      if (!profileRoute || profileRoute.platform !== listRoute.platform) {
        continue;
      }
      if (
        listRoute.ownerHandle &&
        profileRoute.handle.toLowerCase() === listRoute.ownerHandle.toLowerCase()
      ) {
        continue;
      }

      const key = `${profileRoute.platform}:${profileRoute.handle.toLowerCase()}`;
      const rowElement = findRowContainerForAnchor(anchor, rootContainer, 6);
      const displayName = extractRowDisplayName(
        rowElement,
        anchor,
        profileRoute.handle,
        preferredNameSelectors,
      );
      const avatar = findAvatarInRow(rowElement, doc);
      let avatarCandidateUrl = avatar.sourceUrl;
      if (
        profileRoute.platform === 'x' &&
        avatarCandidateUrl &&
        /_normal\.(jpg|jpeg|png|webp)(\?|$)/i.test(avatarCandidateUrl)
      ) {
        avatarCandidateUrl = avatarCandidateUrl.replace(
          /_normal\.(jpg|jpeg|png|webp)/i,
          '_400x400.$1',
        );
      }

      const existing = seenByKey.get(key);
      if (!existing) {
        seenByKey.set(key, {
          platform: profileRoute.platform,
          displayName,
          handle: profileRoute.handle,
          profileUrl: profileRoute.profileUrl,
          avatarCandidateUrl,
          avatarElement: avatar.element,
          avatarRect: avatar.rect,
        });
      } else {
        // Merge richer name or avatar if a second anchor in the same row holds it.
        if (
          existing.displayName.toLowerCase() === existing.handle.toLowerCase() &&
          displayName.toLowerCase() !== existing.handle.toLowerCase()
        ) {
          existing.displayName = displayName;
        }
        if (!existing.avatarCandidateUrl && avatarCandidateUrl) {
          existing.avatarCandidateUrl = avatarCandidateUrl;
          existing.avatarElement = avatar.element;
          existing.avatarRect = avatar.rect;
        }
      }
    }

    return Array.from(seenByKey.values());
  }

  function findListScrollContainer(doc, platform) {
    if (!doc) {
      return null;
    }
    const view = doc.defaultView;
    if (platform === 'instagram') {
      const dialog =
        findInstagramListDialog(doc, null)?.dialog || doc.querySelector('div[role="dialog"]');
      if (dialog) {
        const descendants = dialog.querySelectorAll('div');
        for (const candidate of descendants) {
          if (candidate.scrollHeight > candidate.clientHeight + 20) {
            if (!view || typeof view.getComputedStyle !== 'function') {
              return candidate;
            }
            const overflowY = view.getComputedStyle(candidate).overflowY;
            if (overflowY === 'auto' || overflowY === 'scroll') {
              return candidate;
            }
          }
        }
        return dialog;
      }
    }
    return doc.scrollingElement || doc.documentElement || doc.body;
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
    LIST_KIND_LABELS,
    isBlockedSocialCdnUrl,
    parseProfileRoute,
    parseListRoute,
    detectListRouteFromDocument,
    extractProfileFromDocument,
    extractListItemsFromDocument,
    findListScrollContainer,
  });
})(globalThis);
