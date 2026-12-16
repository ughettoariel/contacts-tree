(function initializeContactsTreePopup() {
  'use strict';

  const ALLOWED_APP_ORIGINS = new Set([
    'https://contacts-tree.vercel.app',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
  ]);

  const platformBadge = document.getElementById('platform-badge');
  const tabHint = document.getElementById('tab-hint');
  const captureButton = document.getElementById('capture-button');
  const resultCard = document.getElementById('result-card');
  const photoMetaBadge = document.getElementById('photo-meta-badge');
  const avatarPreview = document.getElementById('avatar-preview');
  const avatarPlaceholder = document.getElementById('avatar-placeholder');
  const profileName = document.getElementById('profile-name');
  const profileHandle = document.getElementById('profile-handle');
  const profileUrl = document.getElementById('profile-url');
  const manualPhotoFallback = document.getElementById('manual-photo-fallback');
  const manualPhotoInput = document.getElementById('manual-photo-input');
  const appOriginSelect = document.getElementById('app-origin-select');
  const sendButton = document.getElementById('send-button');
  const copyButton = document.getElementById('copy-button');
  const feedbackBanner = document.getElementById('feedback-banner');

  const extractors = globalThis.ContactsTreeExtractors;
  const imageCrop = globalThis.ContactsTreeImageCrop;

  let activeTab = null;
  let capturedPayload = null;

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
  }

  async function detectActiveTab() {
    if (!extractors || typeof chrome === 'undefined' || !chrome.tabs) {
      showFeedback('Esta vista funciona únicamente dentro de la extensión del navegador.', 'error');
      return;
    }

    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    activeTab = tabs[0] || null;
    const route = activeTab?.url ? extractors.parseProfileRoute(activeTab.url) : null;

    if (!route) {
      platformBadge.textContent = 'No compatible';
      platformBadge.className = 'badge badge-muted';
      tabHint.textContent =
        'Abrí un perfil individual de Instagram, LinkedIn, X o Facebook para capturarlo.';
      captureButton.disabled = true;
      return;
    }

    const platformLabel = extractors.PLATFORM_LABELS[route.platform] || route.platform;
    platformBadge.textContent = platformLabel;
    platformBadge.className = 'badge badge-accent';
    tabHint.textContent = `Perfil detectado: @${route.handle}. Hacé clic para capturar los datos visibles y recortar el avatar a 512×512 JPEG.`;
    captureButton.disabled = false;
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

  async function handleSendToContactsTree() {
    if (!capturedPayload) {
      return;
    }
    const targetOrigin = appOriginSelect.value;
    if (!ALLOWED_APP_ORIGINS.has(targetOrigin)) {
      showFeedback('El origen seleccionado de Contacts Tree no está autorizado.', 'error');
      return;
    }

    clearFeedback();
    sendButton.disabled = true;
    sendButton.textContent = 'Enviando…';

    try {
      const sanitizedPayload = imageCrop.buildSanitizedCapturePayload(capturedPayload);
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

  void detectActiveTab();
  void detectPreferredAppOrigin();
})();
