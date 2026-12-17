import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { sanitizeContactPhotoBase64, type PhotoStore } from '../adapters';
import { getContactFullName, type Contact } from '../core';
import {
  archiveAndUploadContactPhoto,
  cropImageToSquareJpeg,
  extractImageFileFromClipboard,
  isGoogleEtagConflictError,
  isGoogleTokenExpiredError,
  type CroppedContactPhoto,
} from '../integrations';
import type { AccountSource, GraphStateRefs, PersistGraphToCloudFn } from './types';

interface UseContactPhotoPipelineOptions {
  refs: GraphStateRefs;
  activeSource: AccountSource;
  selectedContact: Contact | null;
  activePhotoStore: PhotoStore;
  activePhotoUserId: string;
  googleClientId: string;
  cropPhoto?: (blob: Blob) => Promise<CroppedContactPhoto>;
  setContacts: Dispatch<SetStateAction<Contact[]>>;
  setBaselineContacts: Dispatch<SetStateAction<Contact[]>>;
  setGoogleTokenExpired: Dispatch<SetStateAction<boolean>>;
  setGoogleConflictDetected: Dispatch<SetStateAction<boolean>>;
  setErrorMessage: Dispatch<SetStateAction<string>>;
  setStatusMessage: Dispatch<SetStateAction<string>>;
  persistGraphToCloud: PersistGraphToCloudFn;
  showToast: (message: string, onUndo?: () => void) => void;
}

export function useContactPhotoPipeline({
  refs,
  activeSource,
  selectedContact,
  activePhotoStore,
  activePhotoUserId,
  googleClientId,
  cropPhoto,
  setContacts,
  setBaselineContacts,
  setGoogleTokenExpired,
  setGoogleConflictDetected,
  setErrorMessage,
  setStatusMessage,
  persistGraphToCloud,
  showToast,
}: UseContactPhotoPipelineOptions) {
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const { contactsRef, contactsByIdRef, edgesRef, positionsRef } = refs;
  const activeCropPhoto = cropPhoto ?? cropImageToSquareJpeg;

  const handleUpdateContactPhoto = useCallback(
    (contactId: string, photoBase64: string) => {
      const target = contactsByIdRef.current.get(contactId);
      if (!target) {
        return;
      }
      const sanitizedPhoto = sanitizeContactPhotoBase64(photoBase64);
      if (!sanitizedPhoto) {
        setErrorMessage('Formato de imagen no válido.');
        return;
      }
      const nextContacts = contactsRef.current.map((contact) =>
        contact.id === contactId
          ? { ...contact, photoBase64: sanitizedPhoto, photoUrl: null, photoRemoved: false }
          : contact,
      );
      setContacts(nextContacts);
      persistGraphToCloud(nextContacts, edgesRef.current, positionsRef.current);
      setStatusMessage(`Foto actualizada para ${getContactFullName(target)}.`);
    },
    [
      contactsByIdRef,
      contactsRef,
      edgesRef,
      persistGraphToCloud,
      positionsRef,
      setContacts,
      setErrorMessage,
      setStatusMessage,
    ],
  );

  const handleProcessContactPhotoFile = useCallback(
    async (contactId: string, file: File) => {
      const target = contactsByIdRef.current.get(contactId);
      if (!target) {
        return;
      }

      setErrorMessage('');
      setIsUploadingPhoto(true);
      let cropped: CroppedContactPhoto | null = null;
      try {
        cropped = await activeCropPhoto(file);
        const result = await archiveAndUploadContactPhoto({
          contact: target,
          photoBytes: cropped.bytes,
          photoDataUrl: cropped.dataUrl,
          width: cropped.width,
          height: cropped.height,
          userId: activePhotoUserId,
          photoStore: activePhotoStore,
          clientId: googleClientId.trim(),
          uploadToGoogle: activeSource === 'google',
        });

        const nextContacts = contactsRef.current.map((contact) =>
          contact.id === contactId ? result.updatedContact : contact,
        );
        setContacts(nextContacts);

        if (result.uploadedToGoogle) {
          setBaselineContacts((previous) =>
            previous.map((contact) =>
              contact.id === contactId
                ? {
                    ...contact,
                    etag: result.updatedContact.etag,
                    photoUrl: result.updatedContact.photoUrl,
                    photoBase64: result.updatedContact.photoBase64,
                    photoRemoved: false,
                  }
                : contact,
            ),
          );
          setGoogleTokenExpired(false);
          setStatusMessage(
            'Foto recortada a 512×512 JPEG, archivada en Google Drive y subida a Google Contacts.',
          );
        } else {
          setStatusMessage(`Foto actualizada para ${getContactFullName(target)}.`);
        }

        persistGraphToCloud(nextContacts, edgesRef.current, positionsRef.current);
      } catch (error) {
        if (cropped && isGoogleTokenExpiredError(error)) {
          const pendingContact: Contact = {
            ...target,
            photoBase64: cropped.dataUrl,
            photoRemoved: false,
          };
          const nextContacts = contactsRef.current.map((contact) =>
            contact.id === contactId ? pendingContact : contact,
          );
          setContacts(nextContacts);
          setGoogleTokenExpired(true);
          setErrorMessage(
            'Tu sesión de Google venció. La foto quedó recortada localmente como pendiente; reconectá tu cuenta para subirla a Google Drive y Google Contacts.',
          );
        } else {
          if (isGoogleTokenExpiredError(error)) {
            setGoogleTokenExpired(true);
          }
          if (isGoogleEtagConflictError(error)) {
            setGoogleConflictDetected(true);
          }
          setErrorMessage(
            error instanceof Error
              ? error.message
              : 'No se pudo procesar ni subir la foto del contacto.',
          );
        }
      } finally {
        setIsUploadingPhoto(false);
      }
    },
    [
      activeCropPhoto,
      activePhotoStore,
      activePhotoUserId,
      activeSource,
      contactsByIdRef,
      contactsRef,
      edgesRef,
      googleClientId,
      persistGraphToCloud,
      positionsRef,
      setBaselineContacts,
      setContacts,
      setErrorMessage,
      setGoogleConflictDetected,
      setGoogleTokenExpired,
      setStatusMessage,
    ],
  );

  const handleRemoveContactPhoto = useCallback(
    (contactId: string) => {
      const target = contactsByIdRef.current.get(contactId);
      if (!target) {
        return;
      }
      const previousPhotoBase64 = target.photoBase64;
      const previousPhotoUrl = target.photoUrl;
      const previousPhotoRemoved = target.photoRemoved;

      const nextContacts = contactsRef.current.map((contact) =>
        contact.id === contactId
          ? { ...contact, photoBase64: null, photoUrl: null, photoRemoved: true }
          : contact,
      );
      setContacts(nextContacts);
      persistGraphToCloud(nextContacts, edgesRef.current, positionsRef.current);

      showToast(`Se quitó la foto de ${getContactFullName(target)}.`, () => {
        const restoredContacts = contactsRef.current.map((contact) =>
          contact.id === contactId
            ? {
                ...contact,
                photoBase64: previousPhotoBase64,
                photoUrl: previousPhotoUrl,
                photoRemoved: previousPhotoRemoved,
              }
            : contact,
        );
        setContacts(restoredContacts);
        persistGraphToCloud(restoredContacts, edgesRef.current, positionsRef.current);
        setStatusMessage(`Se restauró la foto de ${getContactFullName(target)}.`);
      });
    },
    [
      contactsByIdRef,
      contactsRef,
      edgesRef,
      persistGraphToCloud,
      positionsRef,
      setContacts,
      setStatusMessage,
      showToast,
    ],
  );

  useEffect(() => {
    if (!selectedContact) {
      return;
    }

    function handleWindowPaste(event: ClipboardEvent) {
      if (event.defaultPrevented) {
        return;
      }
      const imageFile = extractImageFileFromClipboard(event.clipboardData);
      if (!imageFile) {
        return;
      }
      event.preventDefault();
      void handleProcessContactPhotoFile(selectedContact!.id, imageFile);
    }

    window.addEventListener('paste', handleWindowPaste);
    return () => {
      window.removeEventListener('paste', handleWindowPaste);
    };
  }, [handleProcessContactPhotoFile, selectedContact]);

  return {
    isUploadingPhoto,
    setIsUploadingPhoto,
    handleUpdateContactPhoto,
    handleProcessContactPhotoFile,
    handleRemoveContactPhoto,
  };
}
