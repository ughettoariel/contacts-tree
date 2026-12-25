import {
  encodeBytesToBase64,
  hasJpegMagicBytes,
  PHOTO_MAX_BYTES,
  PHOTO_MAX_DIMENSION,
  PHOTO_MIME_TYPE,
  sanitizeContactPhotoUrl,
} from '../adapters/photoStore';

export const TARGET_PHOTO_DIMENSION = PHOTO_MAX_DIMENSION;
export const MAX_RAW_IMAGE_BYTES = 15 * 1024 * 1024;
export const JPEG_QUALITY_STEPS = [0.86, 0.75, 0.62, 0.5] as const;

export const ALLOWED_INPUT_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/bmp',
]);

export interface SquareCropRect {
  sourceX: number;
  sourceY: number;
  sourceSize: number;
}

export interface CroppedContactPhoto {
  bytes: Uint8Array;
  dataUrl: string;
  mimeType: typeof PHOTO_MIME_TYPE;
  width: number;
  height: number;
  byteLength: number;
}

export interface DecodedImageSource {
  width: number;
  height: number;
  drawSource: CanvasImageSource;
  cleanup?: () => void;
}

export interface CropImageOptions {
  targetSize?: number;
  maxBytes?: number;
  decodeImage?: (blob: Blob) => Promise<DecodedImageSource>;
  encodeSquareJpeg?: (
    source: DecodedImageSource,
    cropRect: SquareCropRect,
    targetSize: number,
    quality: number,
  ) => Promise<Uint8Array>;
}

export async function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') {
    return new Uint8Array(await blob.arrayBuffer());
  }
  return new Promise<Uint8Array>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) {
        resolve(new Uint8Array(reader.result));
      } else {
        reject(new Error('No se pudo leer el archivo de imagen.'));
      }
    };
    reader.onerror = () => reject(new Error('No se pudo leer el archivo de imagen.'));
    reader.readAsArrayBuffer(blob);
  });
}

export function detectRasterImageMimeType(bytes: Uint8Array): string | null {
  if (bytes.byteLength < 4) {
    return null;
  }
  if (hasJpegMagicBytes(bytes)) {
    return 'image/jpeg';
  }
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return 'image/gif';
  }
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'image/bmp';
  }
  if (
    bytes.byteLength >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70 &&
    bytes[8] === 0x61 &&
    bytes[9] === 0x76 &&
    bytes[10] === 0x69 &&
    (bytes[11] === 0x66 || bytes[11] === 0x73)
  ) {
    return 'image/avif';
  }
  return null;
}

export async function validateInputImageBlob(blob: Blob): Promise<string> {
  if (!blob || blob.size === 0) {
    throw new Error('La imagen seleccionada está vacía.');
  }
  if (blob.size > MAX_RAW_IMAGE_BYTES) {
    throw new Error('La imagen supera el límite de 15 MB. Elegí un archivo más liviano.');
  }

  const normalizedMime = blob.type.trim().toLowerCase();
  if (normalizedMime === 'image/svg+xml') {
    throw new Error('No se admiten archivos SVG. Usá una foto JPG, PNG o WebP.');
  }
  if (normalizedMime && !ALLOWED_INPUT_IMAGE_MIME_TYPES.has(normalizedMime)) {
    throw new Error('Formato de imagen no compatible. Usá JPG, PNG, WebP, GIF o AVIF.');
  }

  const headerSlice = typeof blob.slice === 'function' ? blob.slice(0, 16) : blob;
  const headerBytes = await readBlobBytes(headerSlice);
  const detectedMime = detectRasterImageMimeType(headerBytes);
  if (!detectedMime) {
    throw new Error('El archivo no contiene una imagen raster válida (JPG, PNG o WebP).');
  }
  return detectedMime;
}

export function computeCenterSquareCrop(
  sourceWidth: number,
  sourceHeight: number,
): SquareCropRect {
  if (
    !Number.isFinite(sourceWidth) ||
    !Number.isFinite(sourceHeight) ||
    sourceWidth <= 0 ||
    sourceHeight <= 0
  ) {
    throw new Error('Las dimensiones de la imagen no son válidas.');
  }

  const sourceSize = Math.min(sourceWidth, sourceHeight);
  const sourceX = Math.floor((sourceWidth - sourceSize) / 2);
  const sourceY = Math.floor((sourceHeight - sourceSize) / 2);
  return { sourceX, sourceY, sourceSize };
}

export function extractImageFileFromClipboard(
  clipboardData: DataTransfer | null | undefined,
): File | null {
  if (!clipboardData) {
    return null;
  }

  const items = clipboardData.items;
  if (items && items.length > 0) {
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      if (item.kind === 'file' && item.type.toLowerCase().startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          return file;
        }
      }
    }
  }

  const files = clipboardData.files;
  if (files && files.length > 0) {
    for (let index = 0; index < files.length; index += 1) {
      const file = files[index];
      if (file.type.toLowerCase().startsWith('image/')) {
        return file;
      }
    }
  }

  return null;
}

async function defaultDecodeImage(blob: Blob): Promise<DecodedImageSource> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    return {
      width: bitmap.width,
      height: bitmap.height,
      drawSource: bitmap,
      cleanup: () => bitmap.close(),
    };
  }

  if (typeof URL.createObjectURL !== 'function') {
    throw new Error('Este navegador no puede procesar imágenes localmente.');
  }

  const objectUrl = URL.createObjectURL(blob);
  return new Promise<DecodedImageSource>((resolve, reject) => {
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
      reject(new Error('No se pudo decodificar la imagen seleccionada.'));
    };
    image.src = objectUrl;
  });
}

async function defaultEncodeSquareJpeg(
  source: DecodedImageSource,
  cropRect: SquareCropRect,
  targetSize: number,
  quality: number,
): Promise<Uint8Array> {
  const canvas = document.createElement('canvas');
  canvas.width = targetSize;
  canvas.height = targetSize;
  const context = canvas.getContext('2d');
  if (!context) {
    throw new Error('No se pudo inicializar el lienzo para recortar la foto.');
  }

  // Fill with white so transparent PNG/WebP avatars render cleanly as JPEG.
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, targetSize, targetSize);
  context.imageSmoothingEnabled = true;
  if ('imageSmoothingQuality' in context) {
    context.imageSmoothingQuality = 'high';
  }
  context.drawImage(
    source.drawSource,
    cropRect.sourceX,
    cropRect.sourceY,
    cropRect.sourceSize,
    cropRect.sourceSize,
    0,
    0,
    targetSize,
    targetSize,
  );

  const jpegBlob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, PHOTO_MIME_TYPE, quality);
  });
  if (!jpegBlob) {
    throw new Error('No se pudo convertir la foto a formato JPEG.');
  }
  return readBlobBytes(jpegBlob);
}

export async function cropImageToSquareJpeg(
  input: Blob,
  options: CropImageOptions = {},
): Promise<CroppedContactPhoto> {
  const targetSize = options.targetSize ?? TARGET_PHOTO_DIMENSION;
  const maxBytes = options.maxBytes ?? PHOTO_MAX_BYTES;
  if (!Number.isInteger(targetSize) || targetSize <= 0 || targetSize > PHOTO_MAX_DIMENSION) {
    throw new Error(`El tamaño objetivo debe ser entre 1 y ${PHOTO_MAX_DIMENSION} píxeles.`);
  }

  await validateInputImageBlob(input);

  const decodeImage = options.decodeImage ?? defaultDecodeImage;
  const encodeSquareJpeg = options.encodeSquareJpeg ?? defaultEncodeSquareJpeg;
  const decoded = await decodeImage(input);

  try {
    const cropRect = computeCenterSquareCrop(decoded.width, decoded.height);

    let encodedBytes: Uint8Array | null = null;
    for (const quality of JPEG_QUALITY_STEPS) {
      const candidate = await encodeSquareJpeg(decoded, cropRect, targetSize, quality);
      if (!hasJpegMagicBytes(candidate)) {
        throw new Error('El recorte no generó un archivo JPEG válido.');
      }
      if (candidate.byteLength <= maxBytes) {
        encodedBytes = candidate;
        break;
      }
    }

    if (!encodedBytes) {
      throw new Error(
        'La foto recortada supera el límite de 512 KB incluso comprimida. Probá con otra imagen.',
      );
    }

    return {
      bytes: encodedBytes,
      dataUrl: `data:${PHOTO_MIME_TYPE};base64,${encodeBytesToBase64(encodedBytes)}`,
      mimeType: PHOTO_MIME_TYPE,
      width: targetSize,
      height: targetSize,
      byteLength: encodedBytes.byteLength,
    };
  } finally {
    decoded.cleanup?.();
  }
}

export interface FetchAndCropRemotePhotoOptions extends CropImageOptions {
  fetchImage?: (url: string) => Promise<Blob>;
  cropPhoto?: (blob: Blob, options?: CropImageOptions) => Promise<CroppedContactPhoto>;
}

export async function fetchRemotePhotoBlob(photoUrl: string): Promise<Blob> {
  const safeUrl = sanitizeContactPhotoUrl(photoUrl);
  if (!safeUrl) {
    throw new Error('La URL de la foto no es válida o pertenece a un dominio bloqueado.');
  }

  let response: Response;
  try {
    response = await fetch(safeUrl, {
      mode: 'cors',
      credentials: 'omit',
    });
  } catch {
    throw new Error(
      'No se pudo descargar la foto desde el servidor remoto (bloqueo CORS o error de red). Podés subirla o pegarla manualmente.',
    );
  }

  if (!response.ok) {
    throw new Error(`No se pudo descargar la foto remota (HTTP ${response.status}).`);
  }

  const blob = await response.blob();
  if (!blob || blob.size === 0) {
    throw new Error('La foto descargada está vacía.');
  }
  return blob;
}

export async function fetchAndCropRemotePhoto(
  photoUrl: string,
  options: FetchAndCropRemotePhotoOptions = {},
): Promise<CroppedContactPhoto> {
  const safeUrl = sanitizeContactPhotoUrl(photoUrl);
  if (!safeUrl) {
    throw new Error('La URL de la foto no es válida o pertenece a un dominio bloqueado.');
  }
  const fetchImage = options.fetchImage ?? fetchRemotePhotoBlob;
  const cropPhoto = options.cropPhoto ?? cropImageToSquareJpeg;
  const blob = await fetchImage(safeUrl);
  return cropPhoto(blob, {
    targetSize: options.targetSize ?? TARGET_PHOTO_DIMENSION,
    maxBytes: options.maxBytes ?? PHOTO_MAX_BYTES,
    decodeImage: options.decodeImage,
    encodeSquareJpeg: options.encodeSquareJpeg,
  });
}
