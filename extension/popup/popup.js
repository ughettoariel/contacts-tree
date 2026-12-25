(function initializeContactsTreePopup() {
  'use strict';

  const ALLOWED_APP_ORIGINS = new Set([
    'https://contacts-tree-ughetto.web.app',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
  ]);

  const BULK_STATUS_LABELS = Object.freeze({
    idle: 'Listo',
    running: 'Capturando…',
    paused: 'En pausa',
    stopped: 'Detenido',
    completed: 'Finalizado',
  });

  const platformBadge = document.getElementById('platform-badge');
  const tabHint = document.getElementById('tab-hint');
  const captureButton = document.getElementById('capture-button');
  const bulkCard = document.getElementById('bulk-card');
  const bulkStatusBadge = document.getElementById('bulk-status-badge');
  const bulkCount = document.getElementById('bulk-count');
  const bulkPhotoCount = document.getElementById('bulk-photo-count');
  const bulkStartButton = document.getElementById('bulk-start-button');
  const bulkPauseButton = document.getElementById('bulk-pause-button');
  const bulkStopButton = document.getElementById('bulk-stop-button');
  const bulkSendActions = document.getElementById('bulk-send-actions');
  const bulkSendButton = document.getElementById('bulk-send-button');
  const bulkCopyButton = document.getElementById('bulk-copy-button');
  const resultCard = document.getElementById('result-card');
  const photoMetaBadge = document.getElementById('photo-meta-badge');
  const avatarPreview = document.getElementById('avatar-preview');
  const avatarPlaceholder = document.getElementById('avatar-placeholder');
  const profileName = document.getElementById('profile-name');
  const profileHandle = document.getElementById('profile-handle');
  const profileUrl = document.getElementById('profile-url');
  const manualPhotoFallback = document.getElementById('manual-photo-fallback');
  const manualPhotoInput = document.getElementById('manual-photo-input');
  const destinationCard = document.getElementById('destination-card');
  const appOriginSelect = document.getElementById('app-origin-select');
  const sendButton = document.getElementById('send-button');
  const copyButton = document.getElementById('copy-button');
  const feedbackBanner = document.getElementById('feedback-banner');

  const extractors = globalThis.ContactsTreeExtractors;
  const imageCrop = globalThis.ContactsTreeImageCrop;

  let activeTab = null;
  let activeListRoute = null;
  let capturedPayload = null;
  let bulkState = {
    status: 'idle',
    platform: null,
    listKind: null,
    listLabel: null,
    capturedCount: 0,
    photosCount: 0,
  };

  function showFeedback(message, kind) {
    feedbackBanner.textContent = message;
    feedbackBanner.className = 'feedback-banner';
    if (kind === 'error') {
      feedbackBanner.classList.add('is-error');
    } else if (kind === 'success') {
      feedbackBanner.classList.add('is-success');
    }
    feedbackBanner.hidden = false;
  }

  function clearFeedback() {
    feedbackBanner.textContent = '';
    feedbackBanner.hidden = true;
  }

  function syncDestinationCardVisibility() {
    const showForSingle = !resultCard.hidden;
    const showForBulk = !bulkCard.hidden && !bulkSendActions.hidden;
    destinationCard.hidden = !(showForSingle || showForBulk);
  }

  function renderCapturedPayload(payload) {
    capturedPayload = payload;
    resultCard.hidden = false;
    profileName.textContent = payload.displayName;
    profileHandle.textContent = `@${payload.handle}`;
    profileUrl.textContent = payload.profileUrl;

    if (payload.photo && payload.photo.dataUrl) {
      const sizeKb = Math.max(1, Math.round(payload.photo.byteLength / 1024));
      avatarPreview.src = payload.photo.dataUrl;
      avatarPreview.hidden = false;
      avatarPlaceholder.hidden = true;
      photoMetaBadge.textContent = `${payload.photo.width}×${payload.photo.height} JPEG · ${sizeKb} KB`;
      manualPhotoFallback.hidden = true;
    } else {
      avatarPreview.removeAttribute('src');
      avatarPreview.hidden = true;
      avatarPlaceholder.hidden = false;
      photoMetaBadge.textContent = 'Sin foto capturada';
      manualPhotoFallback.hidden = false;
    }

    syncDestinationCardVisibility();
  }

  function renderBulkState(nextState) {
    if (!nextState) {
      return;
    }
    bulkState = {
      status: nextState.status || 'idle',
      platform: nextState.platform || activeListRoute?.platform || null,
      listKind: nextState.listKind || activeListRoute?.listKind || null,
      listLabel: nextState.listLabel || activeListRoute?.listLabel || null,
      capturedCount: Number(nextState.capturedCount) || 0,
      photosCount: Number(nextState.photosCount) || 0,
    };

    const status = bulkState.status;
    bulkStatusBadge.textContent = BULK_STATUS_LABELS[status] || 'Listo';
    bulkStatusBadge.className =
      status === 'running' || status === 'completed'
        ? 'badge badge-accent'
        : 'badge badge-muted';

    const profileLabel = bulkState.capturedCount === 1 ? 'perfil capturado' : 'perfiles capturados';
    bulkCount.textContent = `${bulkState.capturedCount} ${profileLabel}`;
    bulkPhotoCount.textContent = `${bulkState.photosCount} con foto 512×512 JPEG`;

    const isRunning = status === 'running';
    const isPaused = status === 'paused';
    const hasItems = bulkState.capturedCount > 0;

    bulkStartButton.hidden = isRunning || isPaused;
    bulkStartButton.textContent =
      status === 'stopped' || status === 'completed'
        ? 'Reiniciar captura masiva'
        : 'Iniciar captura masiva';

    bulkPauseButton.hidden = !(isRunning || isPaused);
    bulkPauseButton.textContent = isPaused ? 'Reanudar' : 'Pausar';

    bulkStopButton.hidden = !(isRunning || isPaused);
    bulkSendActions.hidden = !hasItems || isRunning;

    syncDestinationCardVisibility();
  }

  function renderBulkListHeader(listRoute, initialState) {
    activeListRoute = listRoute;
    const platformLabel =
      extractors.PLATFORM_LABELS[listRoute.platform] || listRoute.platform;
    platformBadge.textContent = `${platformLabel} · ${listRoute.listLabel}`;
    platformBadge.className = 'badge badge-accent';
    tabHint.textContent =
      'Lista detectada. Iniciá la captura masiva para desplazar la lista con pausas controladas y recortar los avatares localmente a 512×512 JPEG.';
    captureButton.hidden = true;
    captureButton.disabled = true;
    bulkCard.hidden = false;
    renderBulkState(initialState || bulkState);
  }

  async function queryBulkStatus(tabId) {
    if (typeof tabId !== 'number') {
      return { reachable: false, response: null };
    }
    try {
      const response = await chrome.tabs.sendMessage(tabId, {
        type: 'CONTACTS_TREE_BULK_STATUS',
      });
      return { reachable: true, response: response || null };
    } catch {
      return { reachable: false, response: null };
    }
  }

  async function detectActiveTab() {
    if (!extractors || typeof chrome === 'undefined' || !chrome.tabs) {
      showFeedback('Esta vista funciona únicamente dentro de la extensión del navegador.', 'error');
      return;
    }

    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    activeTab = tabs[0] || null;
    const activeUrl = activeTab?.url || '';

    activeListRoute = activeUrl ? extractors.parseListRoute(activeUrl) : null;
    if (activeListRoute) {
      renderBulkListHeader(activeListRoute, bulkState);
      const statusResult = await queryBulkStatus(activeTab?.id);
      if (statusResult.response && statusResult.response.ok && statusResult.response.state) {
        renderBulkState(statusResult.response.state);
      }
      return;
    }

    bulkCard.hidden = true;
    captureButton.hidden = false;
    const route = activeUrl ? extractors.parseProfileRoute(activeUrl) : null;

    if (!route) {
      platformBadge.textContent = 'No compatible';
      platformBadge.className = 'badge badge-muted';
      tabHint.textContent =
        'Abrí un perfil o una lista de seguidos, seguidores, contactos o amigos en Instagram, LinkedIn, X o Facebook.';
      captureButton.disabled = true;
      syncDestinationCardVisibility();
      return;
    }

    const statusResult = await queryBulkStatus(activeTab?.id);
    if (
      statusResult.response &&
      statusResult.response.ok &&
      statusResult.response.listRoute &&
      statusResult.response.listRoute.platform &&
      statusResult.response.listRoute.listLabel
    ) {
      renderBulkListHeader(statusResult.response.listRoute, statusResult.response.state);
      return;
    }

    const platformLabel = extractors.PLATFORM_LABELS[route.platform] || route.platform;
    platformBadge.textContent = platformLabel;
    platformBadge.className = 'badge badge-accent';
    const reloadHint =
      route.platform === 'instagram'
        ? `Perfil detectado: @${route.handle}. Si recargaste la extensión o abriste Seguidores/Seguidos, recargá la pestaña para activar el extractor.`
        : `Perfil detectado: @${route.handle}. Si recargaste la extensión, recargá la pestaña para activar el extractor.`;
    tabHint.textContent = statusResult.reachable
      ? `Perfil detectado: @${route.handle}. Hacé clic para capturar los datos visibles y recortar el avatar a 512×512 JPEG.`
      : reloadHint;
    captureButton.disabled = false;
    syncDestinationCardVisibility();
  }

  async function detectPreferredAppOrigin() {
    if (typeof chrome === 'undefined' || !chrome.tabs) {
      return;
    }
    for (const origin of ALLOWED_APP_ORIGINS) {
      try {
        const existingTabs = await chrome.tabs.query({ url: `${origin}/*` });
        if (existingTabs.length > 0) {
          appOriginSelect.value = origin;
          return;
        }
      } catch {
        // Ignore query failures for origins without open tabs.
      }
    }
  }

  async function captureAvatarFromVisibleTab(avatarRect) {
    if (!avatarRect || typeof chrome.tabs.captureVisibleTab !== 'function') {
      return null;
    }
    const screenshotDataUrl = await chrome.tabs.captureVisibleTab(activeTab.windowId, {
      format: 'png',
    });
    return imageCrop.cropViewportScreenshotTo512Jpeg(screenshotDataUrl, avatarRect);
  }

  async function handleManualCapture() {
    if (!activeTab || typeof activeTab.id !== 'number') {
      return;
    }

    clearFeedback();
    captureButton.disabled = true;
    captureButton.textContent = 'Capturando…';

    try {
      const response = await chrome.tabs.sendMessage(activeTab.id, {
        type: 'CONTACTS_TREE_EXTRACT_PROFILE',
      });

      if (!response || !response.ok || !response.payload) {
        throw new Error(
          response?.error ||
            'No se pudo leer el perfil. Recargá la pestaña del perfil e intentá de nuevo.',
        );
      }

      let finalPayload = response.payload;
      if (!finalPayload.photo && response.avatarRect) {
        try {
          const croppedFromViewport = await captureAvatarFromVisibleTab(response.avatarRect);
          if (croppedFromViewport) {
            finalPayload = imageCrop.buildSanitizedCapturePayload({
              ...finalPayload,
              photo: croppedFromViewport,
            });
          }
        } catch {
          // Leave photo null so manual paste/file fallback stays available.
        }
      }

      renderCapturedPayload(finalPayload);
      showFeedback(
        finalPayload.photo
          ? 'Perfil y foto 512×512 JPEG listos para enviar a Contacts Tree.'
          : 'Perfil capturado sin foto. Podés enviarlo igual o pegar una imagen manualmente.',
        'success',
      );
    } catch (error) {
      const message =
        error instanceof Error && !error.message.includes('Receiving end does not exist')
          ? error.message
          : 'Recargá la pestaña del perfil para activar el extractor y volvé a hacer clic en Capturar perfil.';
      showFeedback(message, 'error');
    } finally {
      captureButton.disabled = false;
      captureButton.textContent = 'Capturar perfil';
    }
  }

  async function sendBulkControlMessage(type) {
    if (!activeTab || typeof activeTab.id !== 'number') {
      return null;
    }
    clearFeedback();
    try {
      const response = await chrome.tabs.sendMessage(activeTab.id, { type });
      if (!response || !response.ok) {
        throw new Error(
          response?.error || 'Recargá la pestaña de la lista e intentá de nuevo.',
        );
      }
      if (response.state) {
        renderBulkState(response.state);
      }
      return response;
    } catch (error) {
      const message =
        error instanceof Error && !error.message.includes('Receiving end does not exist')
          ? error.message
          : 'Recargá la pestaña de la lista para activar el extractor y volvé a intentarlo.';
      showFeedback(message, 'error');
      return null;
    }
  }

  function createTabAndWaitForComplete(url) {
    return new Promise((resolve, reject) => {
      const completedTabIds = new Set();
      let targetTabId = null;
      let createdTabRef = null;
      let settled = false;

      const timeoutId = window.setTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        chrome.tabs.onUpdated.removeListener(onUpdated);
        reject(new Error('Contacts Tree tardó demasiado en abrirse.'));
      }, 12000);

      function finish(tab) {
        if (settled) {
          return;
        }
        settled = true;
        window.clearTimeout(timeoutId);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve(tab);
      }

      function fail(error) {
        if (settled) {
          return;
        }
        settled = true;
        window.clearTimeout(timeoutId);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        reject(error);
      }

      function onUpdated(updatedTabId, changeInfo) {
        if (changeInfo.status !== 'complete') {
          return;
        }
        if (targetTabId !== null && updatedTabId === targetTabId) {
          finish(createdTabRef || { id: targetTabId, status: 'complete' });
        } else {
          completedTabIds.add(updatedTabId);
        }
      }

      // Attach listener before tabs.create so fast-loading tabs cannot miss the complete event.
      chrome.tabs.onUpdated.addListener(onUpdated);

      Promise.resolve(chrome.tabs.create({ url, active: false }))
        .then((createdTab) => {
          if (!createdTab || typeof createdTab.id !== 'number') {
            fail(new Error('No se pudo abrir la pestaña de Contacts Tree.'));
            return;
          }
          createdTabRef = createdTab;
          targetTabId = createdTab.id;
          if (createdTab.status === 'complete' || completedTabIds.has(createdTab.id)) {
            finish(createdTab);
          }
        })
        .catch((error) => {
          fail(error);
        });
    });
  }

  function waitForTabComplete(tab) {
    if (!tab || typeof tab.id !== 'number') {
      return Promise.reject(new Error('No se pudo abrir la pestaña de Contacts Tree.'));
    }
    if (tab.status === 'complete') {
      return Promise.resolve();
    }

    const tabId = tab.id;
    return new Promise((resolve, reject) => {
      let settled = false;
      const timeoutId = window.setTimeout(() => {
        if (settled) {
          return;
        }
        settled = true;
        chrome.tabs.onUpdated.removeListener(onUpdated);
        reject(new Error('Contacts Tree tardó demasiado en abrirse.'));
      }, 12000);

      function finish() {
        if (settled) {
          return;
        }
        settled = true;
        window.clearTimeout(timeoutId);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve();
      }

      function onUpdated(updatedTabId, changeInfo) {
        if (updatedTabId === tabId && changeInfo.status === 'complete') {
          finish();
        }
      }

      chrome.tabs.onUpdated.addListener(onUpdated);

      // Guard against the tab finishing before the listener attached.
      if (typeof chrome.tabs.get === 'function') {
        Promise.resolve(chrome.tabs.get(tabId))
          .then((currentTab) => {
            if (currentTab && currentTab.status === 'complete') {
              finish();
            }
          })
          .catch(() => {
            // Rely on onUpdated or timeout if get is unavailable.
          });
      }
    });
  }

  async function deliverPayloadToContactsTree(sanitizedPayload) {
    const targetOrigin = appOriginSelect.value;
    if (!ALLOWED_APP_ORIGINS.has(targetOrigin)) {
      throw new Error('El origen seleccionado de Contacts Tree no está autorizado.');
    }

    const matchingTabs = await chrome.tabs.query({ url: `${targetOrigin}/*` });
    let destinationTab = matchingTabs[0] || null;

    // Keep the popup open until delivery succeeds; activating another tab closes MV3 popups.
    if (!destinationTab || typeof destinationTab.id !== 'number') {
      destinationTab = await createTabAndWaitForComplete(`${targetOrigin}/`);
    } else if (destinationTab.status && destinationTab.status !== 'complete') {
      await waitForTabComplete(destinationTab);
    }

    if (!destinationTab || typeof destinationTab.id !== 'number') {
      throw new Error('No se pudo abrir la pestaña de Contacts Tree.');
    }

    const delivery = await chrome.tabs.sendMessage(destinationTab.id, {
      type: 'CONTACTS_TREE_DELIVER_CAPTURE',
      payload: sanitizedPayload,
    });
    if (!delivery || !delivery.ok) {
      throw new Error(
        delivery?.error || 'Recargá la pestaña de Contacts Tree e intentá enviar de nuevo.',
      );
    }

    await chrome.tabs.update(destinationTab.id, { active: true });
  }

  async function handleSendToContactsTree() {
    if (!capturedPayload) {
      return;
    }

    clearFeedback();
    sendButton.disabled = true;
    sendButton.textContent = 'Enviando…';

    try {
      const sanitizedPayload = imageCrop.buildSanitizedCapturePayload(capturedPayload);
      await deliverPayloadToContactsTree(sanitizedPayload);
      showFeedback('Captura enviada a Contacts Tree. Revisala y vinculala en la app.', 'success');
    } catch (error) {
      showFeedback(
        error instanceof Error
          ? error.message
          : 'No se pudo entregar la captura. Podés usar "Copiar captura (JSON)".',
        'error',
      );
    } finally {
      sendButton.disabled = false;
      sendButton.textContent = 'Enviar a Contacts Tree';
    }
  }

  async function handleSendBulkToContactsTree() {
    if (!activeTab || typeof activeTab.id !== 'number') {
      return;
    }

    clearFeedback();
    bulkSendButton.disabled = true;
    bulkSendButton.textContent = 'Enviando lote…';

    try {
      const response = await chrome.tabs.sendMessage(activeTab.id, {
        type: 'CONTACTS_TREE_BULK_GET_PAYLOAD',
      });
      if (!response || !response.ok || !response.payload) {
        throw new Error(response?.error || 'Todavía no hay perfiles capturados para enviar.');
      }

      const sanitizedBatch = imageCrop.buildSanitizedBulkCapturePayload(response.payload);
      await deliverPayloadToContactsTree(sanitizedBatch);
      showFeedback(
        `Lote de ${sanitizedBatch.profiles.length} perfiles enviado a Contacts Tree para revisión.`,
        'success',
      );
    } catch (error) {
      showFeedback(
        error instanceof Error
          ? error.message
          : 'No se pudo entregar el lote. Podés usar "Copiar lote (JSON)".',
        'error',
      );
    } finally {
      bulkSendButton.disabled = false;
      bulkSendButton.textContent = 'Enviar lote a Contacts Tree';
    }
  }

  async function handleCopyJson() {
    if (!capturedPayload) {
      return;
    }
    clearFeedback();
    try {
      const sanitizedPayload = imageCrop.buildSanitizedCapturePayload(capturedPayload);
      await navigator.clipboard.writeText(JSON.stringify(sanitizedPayload));
      showFeedback(
        'Captura copiada al portapapeles. Pegala en Contacts Tree desde el botón Extensión.',
        'success',
      );
    } catch {
      showFeedback('No se pudo copiar al portapapeles en este navegador.', 'error');
    }
  }

  async function handleCopyBulkJson() {
    if (!activeTab || typeof activeTab.id !== 'number') {
      return;
    }
    clearFeedback();
    try {
      const response = await chrome.tabs.sendMessage(activeTab.id, {
        type: 'CONTACTS_TREE_BULK_GET_PAYLOAD',
      });
      if (!response || !response.ok || !response.payload) {
        throw new Error(response?.error || 'Todavía no hay perfiles capturados para copiar.');
      }
      const sanitizedBatch = imageCrop.buildSanitizedBulkCapturePayload(response.payload);
      await navigator.clipboard.writeText(JSON.stringify(sanitizedBatch));
      showFeedback(
        `Lote de ${sanitizedBatch.profiles.length} perfiles copiado al portapapeles.`,
        'success',
      );
    } catch (error) {
      showFeedback(
        error instanceof Error
          ? error.message
          : 'No se pudo copiar el lote al portapapeles en este navegador.',
        'error',
      );
    }
  }

  async function applyManualPhotoBlob(blob) {
    if (!capturedPayload || !blob) {
      return;
    }
    clearFeedback();
    try {
      const cropped = await imageCrop.cropImageBlobTo512Jpeg(blob);
      const updatedPayload = imageCrop.buildSanitizedCapturePayload({
        ...capturedPayload,
        photo: cropped,
      });
      renderCapturedPayload(updatedPayload);
      showFeedback('Foto recortada localmente a 512×512 JPEG.', 'success');
    } catch (error) {
      showFeedback(
        error instanceof Error ? error.message : 'No se pudo recortar la foto seleccionada.',
        'error',
      );
    }
  }

  captureButton.addEventListener('click', () => {
    void handleManualCapture();
  });

  bulkStartButton.addEventListener('click', () => {
    void sendBulkControlMessage('CONTACTS_TREE_BULK_START').then((response) => {
      if (response) {
        showFeedback('Captura masiva iniciada. Podés pausar o detenerla cuando quieras.', 'success');
      }
    });
  });

  bulkPauseButton.addEventListener('click', () => {
    const nextMessage =
      bulkState.status === 'paused' ? 'CONTACTS_TREE_BULK_RESUME' : 'CONTACTS_TREE_BULK_PAUSE';
    void sendBulkControlMessage(nextMessage);
  });

  bulkStopButton.addEventListener('click', () => {
    void sendBulkControlMessage('CONTACTS_TREE_BULK_STOP').then((response) => {
      if (response) {
        showFeedback('Captura detenida. Ya podés enviar el lote a Contacts Tree.', 'success');
      }
    });
  });

  bulkSendButton.addEventListener('click', () => {
    void handleSendBulkToContactsTree();
  });

  bulkCopyButton.addEventListener('click', () => {
    void handleCopyBulkJson();
  });

  sendButton.addEventListener('click', () => {
    void handleSendToContactsTree();
  });

  copyButton.addEventListener('click', () => {
    void handleCopyJson();
  });

  manualPhotoInput.addEventListener('change', (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) {
      void applyManualPhotoBlob(file);
    }
  });

  window.addEventListener('paste', (event) => {
    if (!capturedPayload || !event.clipboardData) {
      return;
    }
    for (const item of Array.from(event.clipboardData.items || [])) {
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          event.preventDefault();
          void applyManualPhotoBlob(file);
          return;
        }
      }
    }
  });

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message, sender) => {
      if (!sender || sender.id !== chrome.runtime.id) {
        return false;
      }
      if (!message || message.type !== 'CONTACTS_TREE_BULK_PROGRESS') {
        return false;
      }
      if (
        sender.tab &&
        typeof sender.tab.id === 'number' &&
        activeTab &&
        typeof activeTab.id === 'number' &&
        sender.tab.id !== activeTab.id
      ) {
        return false;
      }
      if (message.state) {
        renderBulkState(message.state);
        if (message.state.status === 'completed') {
          showFeedback(
            `Captura finalizada: ${message.state.capturedCount} perfiles listos para enviar.`,
            'success',
          );
        }
      }
      return false;
    });
  }

  void detectActiveTab();
  void detectPreferredAppOrigin();
})();
