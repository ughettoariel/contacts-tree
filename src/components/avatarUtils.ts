import { sanitizeContactPhotoBase64, sanitizeContactPhotoUrl } from '../adapters';
import type { Contact, RelationCategory } from '../core';

export const EDGE_COLORS: Record<RelationCategory, string> = {
  partner: 'var(--edge-partner)',
  family: 'var(--edge-family)',
  work: 'var(--edge-work)',
  social: 'var(--edge-social)',
  custom: 'var(--edge-custom)',
};

const AVATAR_PALETTE = ['#0f766e', '#2347d5', '#9a3412', '#6d28d9', '#be123c', '#334155'];

export function getAvatarColor(contactId: string): string {
  let hash = 0;
  for (let index = 0; index < contactId.length; index += 1) {
    hash = (hash * 31 + contactId.charCodeAt(index)) % AVATAR_PALETTE.length;
  }
  return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
}

export function getContactPhotoSource(contact: Contact): string | null {
  if (contact.photoRemoved) {
    return null;
  }
  return (
    sanitizeContactPhotoBase64(contact.photoBase64) ??
    sanitizeContactPhotoUrl(contact.photoUrl)
  );
}

export function hasContactPhoto(contact: Contact): boolean {
  return Boolean(getContactPhotoSource(contact));
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('No se pudo leer la imagen seleccionada.'));
      }
    };
    reader.onerror = () => reject(new Error('No se pudo leer la imagen seleccionada.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Center-crops an uploaded or pasted image to a 512x512 JPEG data URL on the client
 * so Contact photos stay uniform and never rely on external social CDN hotlinks.
 */
export async function cropImageBlobToSquareJpeg(blob: Blob, size = 512): Promise<string> {
  if (!blob || blob.size === 0 || blob.size > 15 * 1024 * 1024) {
    throw new Error('La imagen debe tener entre 1 byte y 15 MB.');
  }
  const normalizedType = blob.type.trim().toLowerCase();
  if (normalizedType === 'image/svg+xml' || (normalizedType && !normalizedType.startsWith('image/'))) {
    throw new Error('Formato de imagen no compatible. Usá JPG, PNG o WebP.');
  }
  const rawDataUrl = await readBlobAsDataUrl(blob);

  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return rawDataUrl;
  }

  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const context = canvas.getContext('2d');
        if (!context) {
          resolve(rawDataUrl);
          return;
        }
        const sourceWidth = image.naturalWidth || image.width || size;
        const sourceHeight = image.naturalHeight || image.height || size;
        const squareSide = Math.min(sourceWidth, sourceHeight);
        const offsetX = Math.max(0, Math.floor((sourceWidth - squareSide) / 2));
        const offsetY = Math.max(0, Math.floor((sourceHeight - squareSide) / 2));

        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, size, size);
        context.drawImage(image, offsetX, offsetY, squareSide, squareSide, 0, 0, size, size);
        const cropped = canvas.toDataURL('image/jpeg', 0.86);
        resolve(cropped.startsWith('data:image/') ? cropped : rawDataUrl);
      } catch {
        resolve(rawDataUrl);
      }
    };
    image.onerror = () => resolve(rawDataUrl);
    image.src = rawDataUrl;
  });
}
