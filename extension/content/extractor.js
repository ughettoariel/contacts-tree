(function initializeContactsTreeContentExtractor() {
  'use strict';

  const EXTRACT_MESSAGE_TYPE = 'CONTACTS_TREE_EXTRACT_PROFILE';
  const BULK_START_MESSAGE_TYPE = 'CONTACTS_TREE_BULK_START';
  const BULK_PAUSE_MESSAGE_TYPE = 'CONTACTS_TREE_BULK_PAUSE';
  const BULK_RESUME_MESSAGE_TYPE = 'CONTACTS_TREE_BULK_RESUME';
  const BULK_STOP_MESSAGE_TYPE = 'CONTACTS_TREE_BULK_STOP';
  const BULK_STATUS_MESSAGE_TYPE = 'CONTACTS_TREE_BULK_STATUS';
  const BULK_GET_PAYLOAD_MESSAGE_TYPE = 'CONTACTS_TREE_BULK_GET_PAYLOAD';
  const BULK_CLEAR_MESSAGE_TYPE = 'CONTACTS_TREE_BULK_CLEAR';
  const BULK_PROGRESS_MESSAGE_TYPE = 'CONTACTS_TREE_BULK_PROGRESS';

  const DEFAULT_SCROLL_DELAY_MS = 850;
  const MAX_STALE_SCROLL_ROUNDS = 3;

  let bulkSessionCounter = 0;
  let bulkSession = null;

  function sleep(delayMs) {
    return new Promise((resolve) => {
      window.setTimeout(resolve, delayMs);
    });
  }

  async function extractAvatarBytes(extractedProfile, imageCrop) {
    if (extractedProfile.avatarElement && extractedProfile.avatarElement.tagName === 'IMG') {
      try {
        const directCrop = await imageCrop.cropImageElementTo512Jpeg(
          extractedProfile.avatarElement,
        );
        if (directCrop) {
          return directCrop;
        }
      } catch {
        // Cross-origin <img> taints canvas; continue with CORS fetch or activeTab screenshot crop.
      }
    }

    if (extractedProfile.avatarCandidateUrl) {
      try {
        const response = await fetch(extractedProfile.avatarCandidateUrl, {
          mode: 'cors',
          credentials: 'omit',
          cache: 'force-cache',
        });
        if (response.ok) {
          const blob = await response.blob();
          return await imageCrop.cropImageBlobTo512Jpeg(blob);
        }
      } catch {
        // Fallback to activeTab visible screenshot crop in single-profile mode without leaking CDN URLs.
      }
    }

    return null;
  }

  async function handleExtractRequest() {
    const extractors = globalThis.ContactsTreeExtractors;
    const imageCrop = globalThis.ContactsTreeImageCrop;
    if (!extractors || !imageCrop) {
      return {
        ok: false,
        error: 'No se pudo inicializar el extractor en esta pestaña.',
      };
    }

    const extracted = extractors.extractProfileFromDocument(document, window.location.href);
    if (!extracted) {
      return {
        ok: false,
        error:
          'Esta pestaña no parece ser un perfil individual de Instagram, LinkedIn, X o Facebook.',
      };
    }

    const croppedPhoto = await extractAvatarBytes(extracted, imageCrop);
    const sanitizedPayload = imageCrop.buildSanitizedCapturePayload({
      platform: extracted.platform,
      displayName: extracted.displayName,
      handle: extracted.handle,
      profileUrl: extracted.profileUrl,
      photo: croppedPhoto,
      capturedAt: new Date().toISOString(),
    });

    // Never return avatarCandidateUrl so expiring social CDN URLs never leave this tab.
    return {
      ok: true,
      payload: sanitizedPayload,
      avatarRect: croppedPhoto ? null : extracted.avatarRect,
    };
  }

  function isSameListRoute(routeA, routeB) {
    if (!routeA || !routeB) {
      return false;
    }
    return (
      routeA.platform === routeB.platform &&
      routeA.listKind === routeB.listKind &&
      routeA.sourceUrl === routeB.sourceUrl
    );
  }

  function buildBulkStateSnapshot() {
    if (!bulkSession) {
      return {
        status: 'idle',
        platform: null,
        listKind: null,
        listLabel: null,
        capturedCount: 0,
        photosCount: 0,
      };
    }
    let photosCount = 0;
    for (const item of bulkSession.itemsByKey.values()) {
      if (item.photo) {
        photosCount += 1;
      }
    }
    return {
      status: bulkSession.status,
      platform: bulkSession.listRoute.platform,
      listKind: bulkSession.listRoute.listKind,
      listLabel: bulkSession.listRoute.listLabel,
      capturedCount: bulkSession.itemsByKey.size,
      photosCount,
    };
  }

  function emitBulkProgress() {
    if (typeof chrome === 'undefined' || !chrome.runtime || typeof chrome.runtime.sendMessage !== 'function') {
      return;
    }
    try {
      const maybePromise = chrome.runtime.sendMessage({
        type: BULK_PROGRESS_MESSAGE_TYPE,
        state: buildBulkStateSnapshot(),
      });
      if (maybePromise && typeof maybePromise.catch === 'function') {
        maybePromise.catch(() => {
          // Popup may be closed while assisted scroll is active.
        });
      }
    } catch {
      // Ignore disconnected popup listener.
    }
  }

  function advanceScrollContainer(container) {
    if (!container) {
      return false;
    }
    const previousTop = typeof container.scrollTop === 'number' ? container.scrollTop : 0;
    const clientHeight =
      typeof container.clientHeight === 'number' && container.clientHeight > 0
        ? container.clientHeight
        : window.innerHeight || 600;
    const step = Math.max(240, Math.round(clientHeight * 0.72));

    if (typeof container.scrollBy === 'function') {
      container.scrollBy({ top: step, behavior: 'auto' });
    } else if (typeof container.scrollTop === 'number') {
      container.scrollTop = previousTop + step;
    } else if (typeof window.scrollBy === 'function') {
      window.scrollBy(0, step);
    }

    const nextTop = typeof container.scrollTop === 'number' ? container.scrollTop : previousTop;
    return nextTop > previousTop;
  }

  async function harvestVisibleListItems(session, generation, extractors, imageCrop) {
    const visibleItems = extractors.extractListItemsFromDocument(document, window.location.href);
    let newlyAdded = 0;
    const maxItems = imageCrop.MAX_BULK_CAPTURE_ITEMS || 200;

    for (const item of visibleItems) {
      if (
        session.status !== 'running' ||
        session !== bulkSession ||
        session.loopGeneration !== generation
      ) {
        break;
      }
      if (session.itemsByKey.size >= maxItems) {
        break;
      }

      const key = `${item.platform}:${item.handle.toLowerCase()}`;
      const existing = session.itemsByKey.get(key);
      if (existing && existing.photo) {
        continue;
      }

      const croppedPhoto = await extractAvatarBytes(item, imageCrop);
      if (
        session !== bulkSession ||
        session.status !== 'running' ||
        session.loopGeneration !== generation
      ) {
        break;
      }

      const sanitized = imageCrop.buildSanitizedCapturePayload({
        platform: item.platform,
        displayName: item.displayName,
        handle: item.handle,
        profileUrl: item.profileUrl,
        photo: croppedPhoto || existing?.photo || null,
        capturedAt: new Date().toISOString(),
      });

      if (!existing) {
        session.itemsByKey.set(key, {
          platform: sanitized.platform,
          displayName: sanitized.displayName,
          handle: sanitized.handle,
          profileUrl: sanitized.profileUrl,
          capturedAt: sanitized.capturedAt,
          photo: sanitized.photo,
        });
        newlyAdded += 1;
        emitBulkProgress();
      } else if (!existing.photo && sanitized.photo) {
        existing.photo = sanitized.photo;
        emitBulkProgress();
      }
    }

    return newlyAdded;
  }

  async function runBulkCaptureLoop(session, generation) {
    const extractors = globalThis.ContactsTreeExtractors;
    const imageCrop = globalThis.ContactsTreeImageCrop;
    if (!extractors || !imageCrop) {
      return;
    }

    const maxItems = imageCrop.MAX_BULK_CAPTURE_ITEMS || 200;

    while (
      session === bulkSession &&
      session.status === 'running' &&
      session.loopGeneration === generation
    ) {
      const liveListRoute = extractors.detectListRouteFromDocument(document, window.location.href);
      if (!isSameListRoute(session.listRoute, liveListRoute)) {
        session.loopGeneration += 1;
        session.status = 'stopped';
        emitBulkProgress();
        break;
      }

      const addedCount = await harvestVisibleListItems(session, generation, extractors, imageCrop);
      if (
        session !== bulkSession ||
        session.status !== 'running' ||
        session.loopGeneration !== generation
      ) {
        break;
      }

      if (session.itemsByKey.size >= maxItems) {
        session.status = 'completed';
        emitBulkProgress();
        break;
      }

      const scrollContainer = extractors.findListScrollContainer(
        document,
        session.listRoute.platform,
      );
      const didScroll = advanceScrollContainer(scrollContainer);

      if (addedCount > 0 || didScroll) {
        session.staleRounds = 0;
      } else {
        session.staleRounds += 1;
      }

      if (session.staleRounds >= MAX_STALE_SCROLL_ROUNDS) {
        session.status = 'completed';
        emitBulkProgress();
        break;
      }

      await sleep(session.stepDelayMs);
    }
  }

  function handleBulkStart(message) {
    const extractors = globalThis.ContactsTreeExtractors;
    const imageCrop = globalThis.ContactsTreeImageCrop;
    if (!extractors || !imageCrop) {
      return {
        ok: false,
        error: 'No se pudo inicializar el extractor en esta pestaña.',
      };
    }

    const listRoute = extractors.detectListRouteFromDocument(document, window.location.href);
    if (!listRoute) {
      return {
        ok: false,
        error:
          'Abrí una lista de seguidos, seguidores, contactos o amigos en Instagram, LinkedIn, X o Facebook.',
      };
    }

    const requestedDelay =
      typeof message?.stepDelayMs === 'number' && Number.isFinite(message.stepDelayMs)
        ? Math.max(0, Math.min(5000, Math.round(message.stepDelayMs)))
        : DEFAULT_SCROLL_DELAY_MS;

    bulkSessionCounter += 1;
    bulkSession = {
      id: bulkSessionCounter,
      loopGeneration: 1,
      listRoute,
      status: 'running',
      itemsByKey: new Map(),
      staleRounds: 0,
      stepDelayMs: requestedDelay,
    };

    emitBulkProgress();
    void runBulkCaptureLoop(bulkSession, bulkSession.loopGeneration);

    return {
      ok: true,
      state: buildBulkStateSnapshot(),
    };
  }

  function handleBulkPause() {
    if (!bulkSession) {
      return { ok: true, state: buildBulkStateSnapshot() };
    }
    if (bulkSession.status === 'running') {
      bulkSession.loopGeneration += 1;
      bulkSession.status = 'paused';
      emitBulkProgress();
    }
    return { ok: true, state: buildBulkStateSnapshot() };
  }

  function handleBulkResume() {
    if (!bulkSession) {
      return { ok: false, error: 'No hay una captura masiva en pausa para reanudar.' };
    }
    if (bulkSession.status === 'paused') {
      bulkSession.loopGeneration += 1;
      bulkSession.status = 'running';
      bulkSession.staleRounds = 0;
      emitBulkProgress();
      void runBulkCaptureLoop(bulkSession, bulkSession.loopGeneration);
    }
    return { ok: true, state: buildBulkStateSnapshot() };
  }

  function handleBulkStop() {
    if (!bulkSession) {
      return { ok: true, state: buildBulkStateSnapshot() };
    }
    bulkSession.loopGeneration += 1;
    bulkSession.status = 'stopped';
    emitBulkProgress();
    return { ok: true, state: buildBulkStateSnapshot() };
  }

  function handleBulkGetPayload() {
    const imageCrop = globalThis.ContactsTreeImageCrop;
    if (!imageCrop || !bulkSession || bulkSession.itemsByKey.size === 0) {
      return {
        ok: false,
        error: 'Todavía no se capturaron perfiles en esta lista.',
      };
    }

    try {
      const payload = imageCrop.buildSanitizedBulkCapturePayload({
        platform: bulkSession.listRoute.platform,
        listKind: bulkSession.listRoute.listKind,
        sourceUrl: bulkSession.listRoute.sourceUrl,
        capturedAt: new Date().toISOString(),
        profiles: Array.from(bulkSession.itemsByKey.values()),
      });
      return {
        ok: true,
        payload,
        state: buildBulkStateSnapshot(),
      };
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : 'No se pudo preparar el lote capturado.',
      };
    }
  }

  function handleBulkClear() {
    bulkSession = null;
    return { ok: true, state: buildBulkStateSnapshot() };
  }

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (!sender || sender.id !== chrome.runtime.id) {
        return false;
      }
      if (!message || typeof message.type !== 'string') {
        return false;
      }

      if (message.type === EXTRACT_MESSAGE_TYPE) {
        handleExtractRequest()
          .then((result) => sendResponse(result))
          .catch((error) => {
            sendResponse({
              ok: false,
              error:
                error instanceof Error
                  ? error.message
                  : 'No se pudo leer los datos del perfil abierto.',
            });
          });
        return true;
      }

      if (message.type === BULK_START_MESSAGE_TYPE) {
        sendResponse(handleBulkStart(message));
        return false;
      }
      if (message.type === BULK_PAUSE_MESSAGE_TYPE) {
        sendResponse(handleBulkPause());
        return false;
      }
      if (message.type === BULK_RESUME_MESSAGE_TYPE) {
        sendResponse(handleBulkResume());
        return false;
      }
      if (message.type === BULK_STOP_MESSAGE_TYPE) {
        sendResponse(handleBulkStop());
        return false;
      }
      if (message.type === BULK_STATUS_MESSAGE_TYPE) {
        const extractors = globalThis.ContactsTreeExtractors;
        const detectedListRoute = extractors
          ? extractors.detectListRouteFromDocument(document, window.location.href)
          : null;
        if (bulkSession && !isSameListRoute(bulkSession.listRoute, detectedListRoute)) {
          bulkSession.loopGeneration += 1;
          bulkSession = null;
        }
        sendResponse({
          ok: true,
          state: buildBulkStateSnapshot(),
          listRoute: detectedListRoute,
        });
        return false;
      }
      if (message.type === BULK_GET_PAYLOAD_MESSAGE_TYPE) {
        sendResponse(handleBulkGetPayload());
        return false;
      }
      if (message.type === BULK_CLEAR_MESSAGE_TYPE) {
        sendResponse(handleBulkClear());
        return false;
      }

      return false;
    });
  }
})();
