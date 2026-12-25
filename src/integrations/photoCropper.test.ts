import { afterEach, describe, expect, it, vi } from 'vitest';
import { PHOTO_MAX_BYTES, PHOTO_MAX_DIMENSION } from '../adapters/photoStore';
import {
  computeCenterSquareCrop,
  cropImageToSquareJpeg,
  detectRasterImageMimeType,
  extractImageFileFromClipboard,
  fetchAndCropRemotePhoto,
  fetchRemotePhotoBlob,
  JPEG_QUALITY_STEPS,
  MAX_RAW_IMAGE_BYTES,
  validateInputImageBlob,
} from './photoCropper';

const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const WEBP_BYTES = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);

describe('client-side 512x512 JPEG photo cropper and validation', () => {
  it('computes centered square crops for landscape, portrait, and square images', () => {
    expect(computeCenterSquareCrop(1200, 800)).toEqual({
      sourceX: 200,
      sourceY: 0,
      sourceSize: 800,
    });
    expect(computeCenterSquareCrop(600, 1000)).toEqual({
      sourceX: 0,
      sourceY: 200,
      sourceSize: 600,
    });
    expect(computeCenterSquareCrop(512, 512)).toEqual({
      sourceX: 0,
      sourceY: 0,
      sourceSize: 512,
    });
    expect(() => computeCenterSquareCrop(0, 500)).toThrow(/dimensiones/);
    expect(() => computeCenterSquareCrop(Number.NaN, 500)).toThrow(/dimensiones/);
  });

  it('detects raster image magic bytes and rejects SVG, HTML, empty, and oversized uploads', async () => {
    expect(detectRasterImageMimeType(JPEG_BYTES)).toBe('image/jpeg');
    expect(detectRasterImageMimeType(PNG_BYTES)).toBe('image/png');
    expect(detectRasterImageMimeType(WEBP_BYTES)).toBe('image/webp');
    expect(detectRasterImageMimeType(new TextEncoder().encode('<svg></svg>'))).toBeNull();

    const validPng = new File([PNG_BYTES], 'avatar.png', { type: 'image/png' });
    await expect(validateInputImageBlob(validPng)).resolves.toBe('image/png');

    const emptyFile = new File([], 'empty.jpg', { type: 'image/jpeg' });
    await expect(validateInputImageBlob(emptyFile)).rejects.toThrow(/vacía/);

    const svgFile = new File(['<svg xmlns="http://www.w3.org/2000/svg"></svg>'], 'icon.svg', {
      type: 'image/svg+xml',
    });
    await expect(validateInputImageBlob(svgFile)).rejects.toThrow(/SVG/);

    const spoofedJpeg = new File(['<html><script>alert(1)</script></html>'], 'spoof.jpg', {
      type: 'image/jpeg',
    });
    await expect(validateInputImageBlob(spoofedJpeg)).rejects.toThrow(/raster válida/);

    const oversizedBlob = new Blob([JPEG_BYTES], { type: 'image/jpeg' });
    Object.defineProperty(oversizedBlob, 'size', { value: MAX_RAW_IMAGE_BYTES + 1 });
    await expect(validateInputImageBlob(oversizedBlob)).rejects.toThrow(/15 MB/);

    // Reject polyglot payload with disallowed MIME type even if JPEG magic bytes are present.
    const polyglotHtml = new File([JPEG_BYTES], 'payload.html', { type: 'text/html' });
    await expect(validateInputImageBlob(polyglotHtml)).rejects.toThrow(/no compatible/);

    // Reject disguised SVG with blank MIME type.
    const disguisedSvg = new File(['<svg onload="alert(1)"></svg>'], 'avatar.jpg', { type: '' });
    await expect(validateInputImageBlob(disguisedSvg)).rejects.toThrow(/raster válida/);

    // Reject invalid target sizes before decoding.
    await expect(cropImageToSquareJpeg(validPng, { targetSize: 513 })).rejects.toThrow(/512/);
    await expect(cropImageToSquareJpeg(validPng, { targetSize: 0 })).rejects.toThrow(/512/);
  });

  it('crops to 512x512 JPEG, steps down quality to stay within 512 KB, and always cleans up decoded resources', async () => {
    const cleanup = vi.fn();
    const qualitiesTried: number[] = [];
    const seenCrops: Array<{ sourceX: number; sourceY: number; sourceSize: number; targetSize: number }> =
      [];

    const pngFile = new File([PNG_BYTES], 'portrait.png', { type: 'image/png' });
    const result = await cropImageToSquareJpeg(pngFile, {
      decodeImage: async () => ({
        width: 900,
        height: 1200,
        drawSource: {} as CanvasImageSource,
        cleanup,
      }),
      encodeSquareJpeg: async (_source, cropRect, targetSize, quality) => {
        qualitiesTried.push(quality);
        seenCrops.push({ ...cropRect, targetSize });
        // Simulate first quality attempt exceeding 512 KB, second succeeding.
        if (qualitiesTried.length === 1) {
          const tooBig = new Uint8Array(PHOTO_MAX_BYTES + 100);
          tooBig.set(JPEG_BYTES, 0);
          return tooBig;
        }
        return JPEG_BYTES;
      },
    });

    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(qualitiesTried).toEqual([JPEG_QUALITY_STEPS[0], JPEG_QUALITY_STEPS[1]]);
    expect(seenCrops[0]).toEqual({
      sourceX: 0,
      sourceY: 150,
      sourceSize: 900,
      targetSize: PHOTO_MAX_DIMENSION,
    });
    expect(result).toMatchObject({
      mimeType: 'image/jpeg',
      width: 512,
      height: 512,
      byteLength: JPEG_BYTES.byteLength,
    });
    expect(result.dataUrl).toMatch(/^data:image\/jpeg;base64,/);
  });

  it('rejects when compressed output still exceeds 512 KB or produces invalid JPEG bytes', async () => {
    const cleanup = vi.fn();
    const jpegFile = new File([JPEG_BYTES], 'huge.jpg', { type: 'image/jpeg' });

    await expect(
      cropImageToSquareJpeg(jpegFile, {
        decodeImage: async () => ({
          width: 1000,
          height: 1000,
          drawSource: {} as CanvasImageSource,
          cleanup,
        }),
        encodeSquareJpeg: async () => {
          const tooBig = new Uint8Array(PHOTO_MAX_BYTES + 10);
          tooBig.set(JPEG_BYTES, 0);
          return tooBig;
        },
      }),
    ).rejects.toThrow(/512 KB/);
    expect(cleanup).toHaveBeenCalledTimes(1);

    await expect(
      cropImageToSquareJpeg(jpegFile, {
        decodeImage: async () => ({
          width: 512,
          height: 512,
          drawSource: {} as CanvasImageSource,
        }),
        encodeSquareJpeg: async () => PNG_BYTES,
      }),
    ).rejects.toThrow(/JPEG válido/);
  });

  it('extracts pasted image files from clipboard items or files while ignoring plain text paste', () => {
    const pastedImage = new File([PNG_BYTES], 'pasted.png', { type: 'image/png' });

    const itemsClipboard = {
      items: [
        { kind: 'string', type: 'text/plain', getAsFile: () => null },
        { kind: 'file', type: 'image/png', getAsFile: () => pastedImage },
      ],
      files: [],
    } as unknown as DataTransfer;
    expect(extractImageFileFromClipboard(itemsClipboard)).toBe(pastedImage);

    const filesClipboard = {
      items: [],
      files: [pastedImage],
    } as unknown as DataTransfer;
    expect(extractImageFileFromClipboard(filesClipboard)).toBe(pastedImage);

    const textOnlyClipboard = {
      items: [{ kind: 'string', type: 'text/plain', getAsFile: () => null }],
      files: [],
    } as unknown as DataTransfer;
    expect(extractImageFileFromClipboard(textOnlyClipboard)).toBeNull();
  });
});

describe('remote photo fetching and cropping security and error handling', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects blocked social CDN URLs and non-HTTPS URLs before making any network request', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const customFetchImage = vi.fn();

    const blockedUrls = [
      'https://media.licdn.com/dms/image/v2/avatar.jpg',
      'https://scontent.cdninstagram.com/v/t51/avatar.jpg',
      'https://pbs.twimg.com/profile_images/123/avatar.jpg',
      'http://lh3.googleusercontent.com/insecure.jpg',
      '//lh3.googleusercontent.com/protocol-relative.jpg',
      'javascript:alert(1)',
    ];

    for (const blockedUrl of blockedUrls) {
      await expect(fetchRemotePhotoBlob(blockedUrl)).rejects.toThrow(/dominio bloqueado|no es válida/i);
      await expect(
        fetchAndCropRemotePhoto(blockedUrl, { fetchImage: customFetchImage }),
      ).rejects.toThrow(/dominio bloqueado|no es válida/i);
    }

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(customFetchImage).not.toHaveBeenCalled();
  });

  it('handles CORS/network failures, HTTP error responses, and empty blobs cleanly in Spanish', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(new Response('', { status: 403 }))
      .mockResolvedValueOnce(new Response(new Uint8Array(), { status: 200 }));

    await expect(
      fetchRemotePhotoBlob('https://lh3.googleusercontent.com/cors-blocked.jpg'),
    ).rejects.toThrow(/CORS|error de red/i);

    await expect(
      fetchRemotePhotoBlob('https://lh3.googleusercontent.com/forbidden.jpg'),
    ).rejects.toThrow(/HTTP 403/);

    await expect(
      fetchRemotePhotoBlob('https://lh3.googleusercontent.com/empty.jpg'),
    ).rejects.toThrow(/vacía/);

    expect(fetchSpy).toHaveBeenCalledWith(
      'https://lh3.googleusercontent.com/cors-blocked.jpg',
      expect.objectContaining({ mode: 'cors', credentials: 'omit' }),
    );
  });

  it('fetches allowed HTTPS remote photo with credentials omitted and crops to 512x512 JPEG', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JPEG_BYTES, {
        status: 200,
        headers: { 'Content-Type': 'image/jpeg' },
      }),
    );

    const cropped = await fetchAndCropRemotePhoto('https://lh3.googleusercontent.com/avatar.jpg', {
      decodeImage: async () => ({
        width: 800,
        height: 800,
        drawSource: {} as CanvasImageSource,
      }),
      encodeSquareJpeg: async () => JPEG_BYTES,
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      'https://lh3.googleusercontent.com/avatar.jpg',
      expect.objectContaining({ mode: 'cors', credentials: 'omit' }),
    );
    expect(cropped.width).toBe(PHOTO_MAX_DIMENSION);
    expect(cropped.height).toBe(PHOTO_MAX_DIMENSION);
    expect(cropped.mimeType).toBe('image/jpeg');
  });
});
