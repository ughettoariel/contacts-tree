(function initializeContactsTreeImageCrop(root) {
  'use strict';

  const PHOTO_MAX_DIMENSION = 512;
  const PHOTO_MAX_BYTES = 512 * 1024;
  const PHOTO_MIME_TYPE = 'image/jpeg';
  const MAX_BULK_CAPTURE_ITEMS = 200;
  const VALID_LIST_KINDS = new Set(['following', 'followers', 'connections', 'friends']);
  const JPEG_QUALITY_STEPS = Object.freeze([0.86, 0.75, 0.62, 0.5]);
  const SAFE_JPEG_DATA_URL_PATTERN = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/;

  function hasJpegMagicBytes(bytes) {
    return (
      bytes instanceof Uint8Array &&
      bytes.byteLength >= 3 &&
      bytes[0] === 0xff &&
      bytes[1] === 0xd8 &&
      bytes[2] === 0xff
    );
  }

  function encodeBytesToBase64(bytes) {
    let binary = '';
    for (let index = 0; index < bytes.byteLength; index += 1) {
      binary += String.fromCharCode(bytes[index]);
    }
    return btoa(binary);
  }

  function decodeBase64ToBytes(dataUrlOrBase64) {
    const raw = String(dataUrlOrBase64 || '');
    const cleaned = raw.includes(',') ? raw.split(',').pop() || '' : raw;
    const binary = atob(cleaned.trim());
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  }

  function computeCenterSquareCrop(sourceWidth, sourceHeight) {
    if (
      !Number.isFinite(sourceWidth) ||
      !Number.isFinite(sourceHeight) ||
      sourceWidth <= 0 ||
      sourceHeight <= 0
    ) {
      throw new Error('Las dimensiones de la imagen no son válidas.');
    }
    const sourceSize = Math.min(sourceWidth, sourceHeight);
    return {
      sourceX: Math.floor((sourceWidth - sourceSize) / 2),
      sourceY: Math.floor((sourceHeight - sourceSize) / 2),
      sourceSize,
    };
  }

  async function readBlobBytes(blob) {
    if (typeof blob.arrayBuffer === 'function') {
      return new Uint8Array(await blob.arrayBuffer());
    }
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) {
          resolve(new Uint8Array(reader.result));
        } else {
          reject(new Error('No se pudo leer la imagen.'));
        }
      };
      reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
      reader.readAsArrayBuffer(blob);
    });
  }

  async function decodeImageBlob(blob) {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(blob);
      return {
        width: bitmap.width,
        height: bitmap.height,
        drawSource: bitmap,
        cleanup: () => bitmap.close(),
      };
    }

    const objectUrl = URL.createObjectURL(blob);
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => {
        resolve({
          width: image.naturalWidth || image.width,
          height: image.naturalHeight || image.height,
          drawSource: image,
          cleanup: () => URL.revokeObjectURL(objectUrl),
        });
      };
      image.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('No se pudo decodificar la foto del perfil.'));
      };
      image.src = objectUrl;
    });
  }

  async function encodeCanvasRegionToJpeg(drawSource, cropRect, targetSize, quality) {
    const canvas = document.createElement('canvas');
    canvas.width = targetSize;
    canvas.height = targetSize;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('No se pudo inicializar el lienzo de recorte.');
    }

    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, targetSize, targetSize);
    context.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in context) {
      context.imageSmoothingQuality = 'high';
    }
    context.drawImage(
      drawSource,
      cropRect.sourceX,
      cropRect.sourceY,
      cropRect.sourceSize,
      cropRect.sourceSize,
      0,
      0,
      targetSize,
      targetSize,
    );

    const blob = await new Promise((resolve) => {
      canvas.toBlob(resolve, PHOTO_MIME_TYPE, quality);
    });
    if (!blob) {
      throw new Error('No se pudo generar la foto JPEG.');
    }
    return readBlobBytes(blob);
  }

  async function encodeWithQualityLadder(drawSource, cropRect, options) {
    const targetSize = options?.targetSize ?? PHOTO_MAX_DIMENSION;
    const maxBytes = options?.maxBytes ?? PHOTO_MAX_BYTES;
    const encodeRegion = options?.encodeRegion ?? encodeCanvasRegionToJpeg;

    let selectedBytes = null;
    for (const quality of JPEG_QUALITY_STEPS) {
      const candidate = await encodeRegion(drawSource, cropRect, targetSize, quality);
      if (!hasJpegMagicBytes(candidate)) {
        throw new Error('La foto recortada no tiene un encabezado JPEG válido.');
      }
      if (candidate.byteLength <= maxBytes) {
        selectedBytes = candidate;
        break;
      }
    }

    if (!selectedBytes) {
      throw new Error('La foto supera el límite de 512 KB incluso comprimida.');
    }

    return {
      dataUrl: `data:${PHOTO_MIME_TYPE};base64,${encodeBytesToBase64(selectedBytes)}`,
      mimeType: PHOTO_MIME_TYPE,
      width: targetSize,
      height: targetSize,
      byteLength: selectedBytes.byteLength,
    };
  }

  async function cropImageBlobTo512Jpeg(blob, options) {
    if (!blob || blob.size === 0) {
      throw new Error('La imagen del perfil está vacía.');
    }
    const mimeType = String(blob.type || '').trim().toLowerCase();
    if (mimeType === 'image/svg+xml') {
      throw new Error('No se admiten imágenes SVG.');
    }
    const decodeBlob = options?.decodeBlob ?? decodeImageBlob;
    const decoded = await decodeBlob(blob);
    try {
      const cropRect = computeCenterSquareCrop(decoded.width, decoded.height);
      return await encodeWithQualityLadder(decoded.drawSource, cropRect, options);
    } finally {
      decoded.cleanup?.();
    }
  }

  async function cropImageElementTo512Jpeg(imageElement, options) {
    if (
      !imageElement ||
      !imageElement.complete ||
      !imageElement.naturalWidth ||
      !imageElement.naturalHeight
    ) {
      return null;
    }
    const cropRect = computeCenterSquareCrop(imageElement.naturalWidth, imageElement.naturalHeight);
    return encodeWithQualityLadder(imageElement, cropRect, options);
  }

  async function cropViewportScreenshotTo512Jpeg(screenshotDataUrl, rect, options) {
    if (typeof screenshotDataUrl !== 'string' || !screenshotDataUrl.startsWith('data:image/')) {
      throw new Error('La captura de pantalla no es una imagen válida.');
    }
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      throw new Error('No se encontró la posición visible del avatar en la pestaña.');
    }

    const response = await fetch(screenshotDataUrl);
    const screenshotBlob = await response.blob();
    const decodeBlob = options?.decodeBlob ?? decodeImageBlob;
    const decoded = await decodeBlob(screenshotBlob);
    try {
      const ratio = rect.devicePixelRatio > 0 ? rect.devicePixelRatio : 1;
      const rawX = Math.max(0, Math.round(rect.x * ratio));
      const rawY = Math.max(0, Math.round(rect.y * ratio));
      const rawWidth = Math.min(decoded.width - rawX, Math.round(rect.width * ratio));
      const rawHeight = Math.min(decoded.height - rawY, Math.round(rect.height * ratio));
      if (rawWidth <= 0 || rawHeight <= 0) {
        throw new Error('El avatar quedó fuera del área visible de la pestaña.');
      }
      const squareSize = Math.min(rawWidth, rawHeight);
      const cropRect = {
        sourceX: rawX + Math.floor((rawWidth - squareSize) / 2),
        sourceY: rawY + Math.floor((rawHeight - squareSize) / 2),
        sourceSize: squareSize,
      };
      return await encodeWithQualityLadder(decoded.drawSource, cropRect, options);
    } finally {
      decoded.cleanup?.();
    }
  }

  function validateCroppedPhotoObject(photo) {
    if (photo === null || photo === undefined) {
      return null;
    }
    if (typeof photo !== 'object') {
      throw new Error('La foto capturada no tiene un formato válido.');
    }
    if (photo.mimeType !== PHOTO_MIME_TYPE) {
      throw new Error('La foto capturada debe estar en formato image/jpeg.');
    }
    if (
      !Number.isInteger(photo.width) ||
      !Number.isInteger(photo.height) ||
      photo.width <= 0 ||
      photo.height <= 0 ||
      photo.width > PHOTO_MAX_DIMENSION ||
      photo.height > PHOTO_MAX_DIMENSION
    ) {
      throw new Error('Las dimensiones de la foto capturada no son válidas.');
    }
    if (typeof photo.dataUrl !== 'string' || !SAFE_JPEG_DATA_URL_PATTERN.test(photo.dataUrl)) {
      throw new Error('La foto capturada debe codificarse como data:image/jpeg;base64.');
    }
    const bytes = decodeBase64ToBytes(photo.dataUrl);
    if (bytes.byteLength === 0 || bytes.byteLength > PHOTO_MAX_BYTES) {
      throw new Error('La foto capturada supera el límite de 512 KB.');
    }
    if (!hasJpegMagicBytes(bytes)) {
      throw new Error('Los bytes de la foto capturada no corresponden a un JPEG válido.');
    }
    return {
      dataUrl: photo.dataUrl,
      mimeType: PHOTO_MIME_TYPE,
      width: photo.width,
      height: photo.height,
      byteLength: bytes.byteLength,
    };
  }

  function buildSanitizedCapturePayload(input) {
    const extractors = root.ContactsTreeExtractors;
    if (!extractors) {
      throw new Error('Falta cargar el módulo de extractores.');
    }
    const route = extractors.parseProfileRoute(input?.profileUrl);
    if (!route || route.platform !== input?.platform) {
      throw new Error('La URL del perfil no pertenece a una plataforma compatible.');
    }
    if (extractors.isBlockedSocialCdnUrl(route.profileUrl)) {
      throw new Error('No se permiten URLs de CDN externas.');
    }
    const displayName = String(input?.displayName || '').trim().slice(0, 160);
    const validatedPhoto = validateCroppedPhotoObject(input?.photo ?? null);

    return {
      type: 'CONTACTS_TREE_PROFILE_CAPTURE',
      version: 1,
      platform: route.platform,
      displayName: displayName || route.handle,
      handle: route.handle,
      profileUrl: route.profileUrl,
      capturedAt:
        typeof input?.capturedAt === 'string' && input.capturedAt
          ? input.capturedAt
          : new Date().toISOString(),
      photo: validatedPhoto,
    };
  }

  function buildSanitizedBulkCapturePayload(input) {
    const extractors = root.ContactsTreeExtractors;
    if (!extractors) {
      throw new Error('Falta cargar el módulo de extractores.');
    }
    const listRoute = extractors.parseListRoute(input?.sourceUrl);
    if (!listRoute || listRoute.platform !== input?.platform) {
      throw new Error('La URL de la lista no pertenece a una plataforma compatible.');
    }
    const listKind = VALID_LIST_KINDS.has(input?.listKind) ? input.listKind : listRoute.listKind;
    if (extractors.isBlockedSocialCdnUrl(listRoute.sourceUrl)) {
      throw new Error('No se permiten URLs de CDN externas.');
    }

    const rawProfiles = Array.isArray(input?.profiles) ? input.profiles : [];
    const capturedAt =
      typeof input?.capturedAt === 'string' && input.capturedAt
        ? input.capturedAt
        : new Date().toISOString();

    const deduplicated = new Map();
    for (const rawItem of rawProfiles) {
      if (deduplicated.size >= MAX_BULK_CAPTURE_ITEMS) {
        break;
      }
      const sanitizedItem = buildSanitizedCapturePayload({
        platform: listRoute.platform,
        displayName: rawItem?.displayName,
        handle: rawItem?.handle,
        profileUrl: rawItem?.profileUrl,
        capturedAt: rawItem?.capturedAt || capturedAt,
        photo: rawItem?.photo ?? null,
      });
      const key = `${sanitizedItem.platform}:${sanitizedItem.handle.toLowerCase()}`;
      const existing = deduplicated.get(key);
      if (!existing || (!existing.photo && sanitizedItem.photo)) {
        deduplicated.set(key, {
          platform: sanitizedItem.platform,
          displayName: sanitizedItem.displayName,
          handle: sanitizedItem.handle,
          profileUrl: sanitizedItem.profileUrl,
          capturedAt: sanitizedItem.capturedAt,
          photo: sanitizedItem.photo,
        });
      }
    }

    if (deduplicated.size === 0) {
      throw new Error('No se capturaron perfiles válidos en la lista.');
    }

    return {
      type: 'CONTACTS_TREE_BULK_PROFILE_CAPTURE',
      version: 1,
      platform: listRoute.platform,
      listKind,
      sourceUrl: listRoute.sourceUrl,
      capturedAt,
      profiles: Array.from(deduplicated.values()),
    };
  }

  root.ContactsTreeImageCrop = Object.freeze({
    PHOTO_MAX_DIMENSION,
    PHOTO_MAX_BYTES,
    PHOTO_MIME_TYPE,
    MAX_BULK_CAPTURE_ITEMS,
    JPEG_QUALITY_STEPS,
    hasJpegMagicBytes,
    encodeBytesToBase64,
    decodeBase64ToBytes,
    computeCenterSquareCrop,
    cropImageBlobTo512Jpeg,
    cropImageElementTo512Jpeg,
    cropViewportScreenshotTo512Jpeg,
    validateCroppedPhotoObject,
    buildSanitizedCapturePayload,
    buildSanitizedBulkCapturePayload,
  });
})(globalThis);
