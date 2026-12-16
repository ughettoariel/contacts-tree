import type { CSSProperties } from 'react';
import { getContactInitials, type Contact } from '../core';
import { getAvatarColor, getContactPhotoSource } from './avatarUtils';

interface ContactAvatarProps {
  contact: Contact;
  size?: 'sm' | 'md' | 'lg';
}

const SIZE_PIXELS: Record<'sm' | 'md' | 'lg', number> = {
  sm: 32,
  md: 36,
  lg: 56,
};

export function ContactAvatar({ contact, size = 'md' }: ContactAvatarProps) {
  const photoSource = getContactPhotoSource(contact);
  const pixelSize = SIZE_PIXELS[size];

  if (photoSource) {
    return (
      <img
        src={photoSource}
        alt=""
        width={pixelSize}
        height={pixelSize}
        className={`avatar-photo avatar-photo-${size}`}
      />
    );
  }

  return (
    <span
      className={`avatar avatar-${size}`}
      aria-hidden="true"
      style={{ '--avatar-bg': getAvatarColor(contact.id) } as CSSProperties}
    >
      {getContactInitials(contact)}
    </span>
  );
}
