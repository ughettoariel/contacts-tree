import { useId, useRef } from 'react';
import { getContactFullName } from '../core/graph';
import type { Contact } from '../core/types';

export interface ContactPhotoEditorProps {
  contact: Contact;
  hasPhoto: boolean;
  isGoogleConnected: boolean;
  isUploading: boolean;
  onSelectImageFile: (file: File) => void;
  onRemovePhoto: () => void;
}

export function ContactPhotoEditor({
  contact,
  hasPhoto,
  isGoogleConnected,
  isUploading,
  onSelectImageFile,
  onRemovePhoto,
}: ContactPhotoEditorProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputId = useId();
  const cameraInputId = useId();
  const contactName = getContactFullName(contact);

  function handleInputChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) {
      onSelectImageFile(file);
    }
  }

  return (
    <div className="photo-editor">
      <input
        id={fileInputId}
        ref={fileInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif,image/avif,image/bmp"
        className="visually-hidden"
        aria-label={`Subir foto para ${contactName}`}
        onChange={handleInputChange}
      />
      <input
        id={cameraInputId}
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="user"
        className="visually-hidden"
        aria-label={`Sacar foto con cámara para ${contactName}`}
        onChange={handleInputChange}
      />

      <div className="photo-editor-actions">
        <button
          type="button"
          className="btn btn-sm"
          disabled={isUploading}
          onClick={() => fileInputRef.current?.click()}
        >
          {isUploading ? 'Procesando…' : 'Subir foto'}
        </button>
        <button
          type="button"
          className="btn btn-sm"
          disabled={isUploading}
          onClick={() => cameraInputRef.current?.click()}
        >
          Sacar foto
        </button>
        {hasPhoto ? (
          <button
            type="button"
            className="btn btn-sm btn-danger-subtle"
            disabled={isUploading}
            onClick={onRemovePhoto}
          >
            Quitar
          </button>
        ) : null}
      </div>

      <p className="field-hint">
        Recorte automático a 512×512 JPEG
        {isGoogleConnected ? ' · se archiva en Google Drive y Google Contacts' : ''}. También podés
        pegar una imagen con <kbd>Ctrl+V</kbd>.
      </p>
    </div>
  );
}
