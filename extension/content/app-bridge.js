(function initializeContactsTreeAppBridge() {
  'use strict';

  const DELIVER_MESSAGE_TYPE = 'CONTACTS_TREE_DELIVER_CAPTURE';
  const CAPTURE_MESSAGE_SOURCE = 'contacts-tree-extension';
  const SINGLE_CAPTURE_MESSAGE_TYPE = 'CONTACTS_TREE_PROFILE_CAPTURE';
  const BULK_CAPTURE_MESSAGE_TYPE = 'CONTACTS_TREE_BULK_PROFILE_CAPTURE';
  const MAX_BULK_ITEMS = 200;
  const VALID_LIST_KINDS = new Set(['following', 'followers', 'connections', 'friends']);
  const BLOCKED_SOCIAL_CDN_HOSTS = ['licdn.com', 'cdninstagram.com', 'twimg.com', 'fbcdn.net'];
  const FORBIDDEN_PHOTO_URL_FIELDS = ['photoUrl', 'avatarUrl', 'imageUrl', 'cdnUrl'];
  const ALLOWED_APP_ORIGINS = new Set([
    'https://contacts-tree-ughetto.web.app',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
  ]);

  function containsBlockedCdnUrl(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
      return false;
    }
    let parsed;
    try {
      parsed = new URL(rawUrl.trim());
    } catch {
      return false;
    }
    const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, '');
    return BLOCKED_SOCIAL_CDN_HOSTS.some(
      (blockedHost) => hostname === blockedHost || hostname.endsWith(`.${blockedHost}`),
    );
  }

  function hasForbiddenPhotoField(record) {
    if (!record || typeof record !== 'object') {
      return false;
    }
    return FORBIDDEN_PHOTO_URL_FIELDS.some((field) => field in record);
  }

  function isSupportedPlatform(platform) {
    return (
      platform === 'instagram' ||
      platform === 'linkedin' ||
      platform === 'x' ||
      platform === 'facebook'
    );
  }

  function isValidPhoto(photo) {
    if (photo === null || photo === undefined) {
      return true;
    }
    if (typeof photo !== 'object' || Array.isArray(photo) || hasForbiddenPhotoField(photo)) {
      return false;
    }
    return (
      photo.mimeType === 'image/jpeg' &&
      Number.isInteger(photo.width) &&
      Number.isInteger(photo.height) &&
      photo.width > 0 &&
      photo.width <= 512 &&
      photo.height > 0 &&
      photo.height <= 512 &&
      typeof photo.byteLength === 'number' &&
      photo.byteLength > 0 &&
      photo.byteLength <= 512 * 1024 &&
      typeof photo.dataUrl === 'string' &&
      photo.dataUrl.startsWith('data:image/jpeg;base64,')
    );
  }

  function isValidProfileRecord(profile, requireTypeAndVersion) {
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
      return false;
    }
    if (requireTypeAndVersion) {
      if (profile.type !== SINGLE_CAPTURE_MESSAGE_TYPE || profile.version !== 1) {
        return false;
      }
    }
    if (!isSupportedPlatform(profile.platform)) {
      return false;
    }
    if (typeof profile.profileUrl !== 'string' || containsBlockedCdnUrl(profile.profileUrl)) {
      return false;
    }
    if (hasForbiddenPhotoField(profile)) {
      return false;
    }
    return isValidPhoto(profile.photo);
  }

  function isValidDeliverablePayload(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return false;
    }
    if (payload.type === SINGLE_CAPTURE_MESSAGE_TYPE) {
      return isValidProfileRecord(payload, true);
    }
    if (payload.type === BULK_CAPTURE_MESSAGE_TYPE) {
      if (payload.version !== 1) {
        return false;
      }
      if (!isSupportedPlatform(payload.platform)) {
        return false;
      }
      if (!VALID_LIST_KINDS.has(payload.listKind)) {
        return false;
      }
      if (typeof payload.sourceUrl !== 'string' || containsBlockedCdnUrl(payload.sourceUrl)) {
        return false;
      }
      if (hasForbiddenPhotoField(payload)) {
        return false;
      }
      if (
        !Array.isArray(payload.profiles) ||
        payload.profiles.length === 0 ||
        payload.profiles.length > MAX_BULK_ITEMS
      ) {
        return false;
      }
      return payload.profiles.every(
        (profile) =>
          isValidProfileRecord(profile, false) && profile.platform === payload.platform,
      );
    }
    return false;
  }

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (!sender || sender.id !== chrome.runtime.id) {
        return false;
      }
      if (!message || message.type !== DELIVER_MESSAGE_TYPE) {
        return false;
      }
      if (!ALLOWED_APP_ORIGINS.has(window.location.origin)) {
        sendResponse({ ok: false, error: 'Origen de Contacts Tree no autorizado.' });
        return false;
      }
      if (!isValidDeliverablePayload(message.payload)) {
        sendResponse({ ok: false, error: 'La captura recibida no pasó la validación de seguridad.' });
        return false;
      }

      window.postMessage(
        {
          source: CAPTURE_MESSAGE_SOURCE,
          type: message.payload.type,
          version: 1,
          payload: message.payload,
        },
        window.location.origin,
      );
      sendResponse({ ok: true });
      return false;
    });
  }
})();
