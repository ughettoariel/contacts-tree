(function initializeContactsTreeAppBridge() {
  'use strict';

  const DELIVER_MESSAGE_TYPE = 'CONTACTS_TREE_DELIVER_CAPTURE';
  const CAPTURE_MESSAGE_SOURCE = 'contacts-tree-extension';
  const CAPTURE_MESSAGE_TYPE = 'CONTACTS_TREE_PROFILE_CAPTURE';
  const BLOCKED_SOCIAL_CDN_HOSTS = ['licdn.com', 'cdninstagram.com', 'twimg.com', 'fbcdn.net'];
  const ALLOWED_APP_ORIGINS = new Set([
    'https://contacts-tree.vercel.app',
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

  function isValidDeliverablePayload(payload) {
    if (!payload || typeof payload !== 'object') {
      return false;
    }
    if (payload.type !== CAPTURE_MESSAGE_TYPE || payload.version !== 1) {
      return false;
    }
    if (
      payload.platform !== 'instagram' &&
      payload.platform !== 'linkedin' &&
      payload.platform !== 'x' &&
      payload.platform !== 'facebook'
    ) {
      return false;
    }
    if (typeof payload.profileUrl !== 'string' || containsBlockedCdnUrl(payload.profileUrl)) {
      return false;
    }
    if (
      'photoUrl' in payload ||
      'avatarUrl' in payload ||
      'imageUrl' in payload ||
      'cdnUrl' in payload
    ) {
      return false;
    }
    if (payload.photo !== null && payload.photo !== undefined) {
      if (
        typeof payload.photo !== 'object' ||
        'photoUrl' in payload.photo ||
        'avatarUrl' in payload.photo ||
        'imageUrl' in payload.photo ||
        'cdnUrl' in payload.photo ||
        payload.photo.mimeType !== 'image/jpeg' ||
        !Number.isInteger(payload.photo.width) ||
        !Number.isInteger(payload.photo.height) ||
        payload.photo.width <= 0 ||
        payload.photo.width > 512 ||
        payload.photo.height <= 0 ||
        payload.photo.height > 512 ||
        typeof payload.photo.byteLength !== 'number' ||
        payload.photo.byteLength <= 0 ||
        payload.photo.byteLength > 512 * 1024 ||
        typeof payload.photo.dataUrl !== 'string' ||
        !payload.photo.dataUrl.startsWith('data:image/jpeg;base64,')
      ) {
        return false;
      }
    }
    return true;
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
          type: CAPTURE_MESSAGE_TYPE,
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
