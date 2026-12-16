(function initializeContactsTreeContentExtractor() {
  'use strict';

  const EXTRACT_MESSAGE_TYPE = 'CONTACTS_TREE_EXTRACT_PROFILE';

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
        // Fallback to activeTab visible screenshot crop in the popup without leaking CDN URLs.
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

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (!sender || sender.id !== chrome.runtime.id) {
        return false;
      }
      if (!message || message.type !== EXTRACT_MESSAGE_TYPE) {
        return false;
      }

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
    });
  }
})();
