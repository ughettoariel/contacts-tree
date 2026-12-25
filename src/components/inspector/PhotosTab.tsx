import { useRef, useState, type ChangeEvent, type ClipboardEvent } from 'react';
import type { Contact } from '../../core';
import type { BulkPhotoPromoteProgress } from '../../hooks/useContactPhotoPipeline';
import {
  formatExtensionPlatformLabel,
  isGoogleProfileOnlyPhoto,
  type CandidateContactPhoto,
} from '../../integrations';
import { cropImageBlobToSquareJpeg, hasContactPhoto } from '../avatarUtils';
import { ContactAvatar } from '../ContactAvatar';

interface PhotosTabProps {
  fieldIdPrefix: string;
  selectedContact: Contact;
  fullName: string;
  candidatePhotos: readonly CandidateContactPhoto[];
  isGoogleConnected: boolean;
  isUploadingPhoto: boolean;
  isPromotingPhotos?: boolean;
  bulkPromoteProgress?: BulkPhotoPromoteProgress | null;
  profileOnlyPhotosCount?: number;
  onUpdateContactPhoto: (contactId: string, photoBase64: string) => void;
  onProcessContactPhotoFile?: (contactId: string, file: File) => Promise<void>;
  onPromoteProfilePhoto?: (contactId: string) => Promise<void>;
  onPromoteAllProfilePhotos?: () => Promise<void>;
  onRemoveContactPhoto: (contactId: string) => void;
  onApplyCandidatePhoto?: (contactId: string, candidateId: string) => Promise<void>;
  onDismissCandidatePhoto?: (contactId: string, candidateId: string) => void;
  onOpenExtensionCapture?: () => void;
  onOpenSocialImporter: (initialTab?: 'exports' | 'lookup') => void;
  onReportError: (message: string) => void;
}

export function PhotosTab({
  fieldIdPrefix,
  selectedContact,
  fullName,
  candidatePhotos,
  isGoogleConnected,
  isUploadingPhoto,
  isPromotingPhotos = false,
  bulkPromoteProgress = null,
  profileOnlyPhotosCount = 0,
  onUpdateContactPhoto,
  onProcessContactPhotoFile,
  onPromoteProfilePhoto,
  onPromoteAllProfilePhotos,
  onRemoveContactPhoto,
  onApplyCandidatePhoto,
  onDismissCandidatePhoto,
  onOpenExtensionCapture,
  onOpenSocialImporter,
  onReportError,
}: PhotosTabProps) {
  const [isProcessingPhoto, setIsProcessingPhoto] = useState(false);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  const contactHasPhoto = hasContactPhoto(selectedContact);
  const hasGoogleProfileOnlyPhoto =
    isGoogleConnected && isGoogleProfileOnlyPhoto(selectedContact);
  const isBusy = isProcessingPhoto || isUploadingPhoto || isPromotingPhotos;

  async function processPhotoBlob(blob: Blob) {
    if (onProcessContactPhotoFile) {
      const file =
        blob instanceof File
          ? blob
          : new File([blob], 'contact-photo.jpg', { type: blob.type || 'image/jpeg' });
      await onProcessContactPhotoFile(selectedContact.id, file);
      return;
    }
    if (!blob.type.startsWith('image/')) {
      onReportError('Elegí o pegá una imagen válida (JPG, PNG o WebP).');
      return;
    }
    setIsProcessingPhoto(true);
    try {
      const croppedJpeg = await cropImageBlobToSquareJpeg(blob, 512);
      onUpdateContactPhoto(selectedContact.id, croppedJpeg);
    } catch {
      onReportError('No se pudo procesar la foto seleccionada.');
    } finally {
      setIsProcessingPhoto(false);
    }
  }

  async function handlePhotoFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }
    await processPhotoBlob(file);
  }

  async function handlePhotoPaste(event: ClipboardEvent<HTMLDivElement>) {
    const items = Array.from(event.clipboardData?.items ?? []);
    const imageItem = items.find((item) => item.type.startsWith('image/'));
    const blob = imageItem?.getAsFile();
    if (!blob) {
      return;
    }
    event.preventDefault();
    await processPhotoBlob(blob);
  }

  async function handleClipboardButtonClick() {
    if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
      onReportError(
        'Tu navegador no permite leer imágenes directamente. Pegá con Ctrl+V o Cmd+V en la zona de foto.',
      );
      return;
    }
    try {
      const clipboardItems = await navigator.clipboard.read();
      for (const item of clipboardItems) {
        const imageType = item.types.find((type) => type.startsWith('image/'));
        if (imageType) {
          const blob = await item.getType(imageType);
          await processPhotoBlob(blob);
          return;
        }
      }
      onReportError('No se encontró ninguna imagen en el portapapeles.');
    } catch {
      onReportError('No se pudo leer el portapapeles. Probá pegar con Ctrl+V o Cmd+V.');
    }
  }

  return (
    <div className="inspector-panel-body">
      <input
        ref={photoInputRef}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif,image/avif,image/bmp"
        className="visually-hidden"
        aria-label={`Subir foto para ${fullName}`}
        onChange={(event) => {
          void handlePhotoFileChange(event);
        }}
      />
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="user"
        className="visually-hidden"
        aria-label={`Sacar foto con cámara para ${fullName}`}
        onChange={(event) => {
          void handlePhotoFileChange(event);
        }}
      />

      <div
        role="group"
        className="photo-paste-zone"
        tabIndex={0}
        aria-label="Zona para pegar foto con Ctrl+V o Cmd+V"
        onPaste={(event) => {
          void handlePhotoPaste(event);
        }}
      >
        <ContactAvatar contact={selectedContact} size="lg" />
        <div className="photo-paste-copy">
          <p className="subsection-heading">
            {hasGoogleProfileOnlyPhoto
              ? 'Foto de perfil de Google (no sincroniza con Apple)'
              : contactHasPhoto
                ? 'Foto guardada (512 × 512)'
                : 'Sin foto de perfil'}
          </p>
          <p className="muted-text">
            Subí un archivo, sacá una foto o pegá una imagen con Ctrl+V o Cmd+V. Se recorta
            localmente a 512×512 JPEG
            {isGoogleConnected ? ' y se archiva en Google Drive y Google Contacts' : ''}.
          </p>
        </div>
      </div>

      {hasGoogleProfileOnlyPhoto && onPromoteProfilePhoto ? (
        <section
          className="photo-apple-sync-notice"
          aria-labelledby={`${fieldIdPrefix}-apple-sync-heading`}
        >
          <h3 id={`${fieldIdPrefix}-apple-sync-heading`} className="photo-apple-sync-title">
            Foto solo de perfil de Google
          </h3>
          <p className="photo-apple-sync-copy">
            Apple Contacts solo sincroniza fotos guardadas en la tarjeta del contacto. Guardala en
            Google Contacts para que aparezca en tu iPhone o Mac.
          </p>
          <button
            type="button"
            className="btn btn-primary btn-full"
            disabled={isBusy}
            onClick={() => {
              void onPromoteProfilePhoto(selectedContact.id);
            }}
          >
            {isPromotingPhotos && !bulkPromoteProgress
              ? 'Guardando en Google Contacts…'
              : 'Guardar foto para Apple Contacts'}
          </button>
        </section>
      ) : null}

      {isGoogleConnected && profileOnlyPhotosCount > 0 && onPromoteAllProfilePhotos ? (
        <section
          className="photo-bulk-sync-card"
          aria-labelledby={`${fieldIdPrefix}-bulk-apple-sync-heading`}
        >
          <h3 id={`${fieldIdPrefix}-bulk-apple-sync-heading`} className="subsection-heading">
            Sincronización con Apple Contacts
          </h3>
          <p className="muted-text">
            {profileOnlyPhotosCount === 1
              ? 'Hay 1 contacto con foto solo de perfil de Google que todavía no se sincroniza con Apple Contacts.'
              : `Hay ${profileOnlyPhotosCount} contactos con foto solo de perfil de Google que todavía no se sincronizan con Apple Contacts.`}
          </p>
          <button
            type="button"
            className="btn btn-full"
            disabled={isBusy}
            onClick={() => {
              void onPromoteAllProfilePhotos();
            }}
          >
            {bulkPromoteProgress
              ? `Guardando fotos (${bulkPromoteProgress.completed}/${bulkPromoteProgress.total})…`
              : profileOnlyPhotosCount === 1
                ? 'Guardar 1 foto para Apple Contacts'
                : `Guardar todas para Apple Contacts (${profileOnlyPhotosCount})`}
          </button>
        </section>
      ) : null}

      <div className="photo-actions">
        <button
          type="button"
          className="btn btn-primary btn-full"
          disabled={isBusy}
          onClick={() => photoInputRef.current?.click()}
        >
          {isBusy ? 'Procesando foto…' : 'Subir foto'}
        </button>
        <button
          type="button"
          className="btn btn-full"
          disabled={isBusy}
          onClick={() => cameraInputRef.current?.click()}
        >
          Sacar foto
        </button>
        <button
          type="button"
          className="btn btn-full"
          disabled={isBusy}
          onClick={() => {
            void handleClipboardButtonClick();
          }}
        >
          Pegar desde portapapeles
        </button>
        {onOpenExtensionCapture ? (
          <button
            type="button"
            className="btn btn-full"
            disabled={isBusy}
            onClick={onOpenExtensionCapture}
          >
            Recibir captura de extensión
          </button>
        ) : null}
        <button
          type="button"
          className="btn btn-full"
          disabled={isBusy}
          onClick={() => onOpenSocialImporter('lookup')}
        >
          Buscar avatar en GitHub o Bluesky
        </button>
        {contactHasPhoto ? (
          <button
            type="button"
            className="btn btn-danger btn-full"
            disabled={isBusy}
            onClick={() => onRemoveContactPhoto(selectedContact.id)}
          >
            Quitar foto
          </button>
        ) : null}
      </div>

      {candidatePhotos.length > 0 ? (
        <section
          className="inspector-section inspector-divider"
          aria-labelledby={`${fieldIdPrefix}-candidates-heading`}
        >
          <h3 id={`${fieldIdPrefix}-candidates-heading`} className="subsection-heading">
            Fotos candidatas ({candidatePhotos.length})
          </h3>
          <ul className="candidate-photos-list" role="list">
            {candidatePhotos.map((candidate) => (
              <li key={candidate.id} className="candidate-photo-card">
                <div className="candidate-photo-head">
                  <img
                    src={candidate.photoDataUrl}
                    alt={`Foto candidata de ${fullName} desde ${formatExtensionPlatformLabel(candidate.platform)}`}
                    width={52}
                    height={52}
                    decoding="async"
                    loading="lazy"
                    className="candidate-photo-thumb"
                  />
                  <div className="candidate-photo-copy">
                    <p className="candidate-photo-title">
                      {formatExtensionPlatformLabel(candidate.platform)} · @{candidate.handle}
                    </p>
                    <p className="muted-text">
                      {candidate.width}×{candidate.height} JPEG guardada en{' '}
                      {candidate.archivedPhoto.provider === 'google-drive'
                        ? 'Google Drive'
                        : 'tu biblioteca local'}
                    </p>
                  </div>
                </div>
                <div className="candidate-photo-actions">
                  {onApplyCandidatePhoto ? (
                    <button
                      type="button"
                      className="btn btn-primary btn-compact"
                      disabled={isBusy}
                      onClick={() => {
                        void onApplyCandidatePhoto(selectedContact.id, candidate.id);
                      }}
                    >
                      {isGoogleConnected ? 'Aplicar en Google Contacts' : 'Aplicar foto'}
                    </button>
                  ) : null}
                  {onDismissCandidatePhoto ? (
                    <button
                      type="button"
                      className="btn btn-compact btn-danger-subtle"
                      disabled={isBusy}
                      onClick={() => onDismissCandidatePhoto(selectedContact.id, candidate.id)}
                    >
                      Descartar
                    </button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
