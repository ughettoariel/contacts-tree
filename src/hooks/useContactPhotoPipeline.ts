import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { sanitizeContactPhotoBase64, type PhotoStore } from '../adapters';
import { getContactFullName, type Contact } from '../core';
import {
  archiveAndUploadContactPhoto,
  cropImageToSquareJpeg,
  extractImageFileFromClipboard,
  isGoogleEtagConflictError,
  isGoogleProfileOnlyPhoto,
  isGoogleTokenExpiredError,
  promoteGoogleProfilePhoto,
  promoteGoogleProfilePhotosBulk,
  type CroppedContactPhoto,
} from '../integrations';
import type { AccountSource, GraphStateRefs, PersistGraphToCloudFn } from './types';

export interface BulkPhotoPromoteProgress {
  completed: number;
  total: number;
}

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
  const [isPromotingPhotos, setIsPromotingPhotos] = useState(false);
  const [bulkPromoteProgress, setBulkPromoteProgress] = useState<BulkPhotoPromoteProgress | null>(
    null,
  );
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
          ? {
              ...contact,
              photoBase64: sanitizedPhoto,
              photoUrl: null,
              photoRemoved: false,
              photoSource: undefined,
            }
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
                    photoSource: 'contact',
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

  const handlePromoteProfilePhoto = useCallback(
    async (contactId: string) => {
      if (activeSource !== 'google') {
        return;
      }
      const target = contactsByIdRef.current.get(contactId);
      if (!target || !isGoogleProfileOnlyPhoto(target)) {
        return;
      }

      setErrorMessage('');
      setIsPromotingPhotos(true);
      try {
        const result = await promoteGoogleProfilePhoto({
          contact: target,
          userId: activePhotoUserId,
          photoStore: activePhotoStore,
          clientId: googleClientId.trim(),
          cropPhoto: activeCropPhoto,
        });

        const nextContacts = contactsRef.current.map((contact) =>
          contact.id === contactId ? result.updatedContact : contact,
        );
        setContacts(nextContacts);
        setBaselineContacts((previous) =>
          previous.map((contact) =>
            contact.id === contactId
              ? {
                  ...contact,
                  etag: result.updatedContact.etag,
                  photoUrl: result.updatedContact.photoUrl,
                  photoBase64: result.updatedContact.photoBase64,
                  photoRemoved: false,
                  photoSource: 'contact',
                }
              : contact,
          ),
        );
        setGoogleTokenExpired(false);
        persistGraphToCloud(nextContacts, edgesRef.current, positionsRef.current);
        setStatusMessage(
          `Foto de ${getContactFullName(target)} guardada en Google Contacts para sincronizar con Apple Contacts.`,
        );
      } catch (error) {
        if (isGoogleTokenExpiredError(error)) {
          setGoogleTokenExpired(true);
        }
        if (isGoogleEtagConflictError(error)) {
          setGoogleConflictDetected(true);
        }
        setErrorMessage(
          error instanceof Error
            ? error.message
            : 'No se pudo guardar la foto de perfil en Google Contacts.',
        );
      } finally {
        setIsPromotingPhotos(false);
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

  const handlePromoteAllProfilePhotos = useCallback(async () => {
    if (activeSource !== 'google') {
      return;
    }
    const eligibleContacts = contactsRef.current.filter(isGoogleProfileOnlyPhoto);
    if (eligibleContacts.length === 0) {
      return;
    }

    setErrorMessage('');
    setIsPromotingPhotos(true);
    setBulkPromoteProgress({ completed: 0, total: eligibleContacts.length });
    try {
      const result = await promoteGoogleProfilePhotosBulk({
        contacts: eligibleContacts,
        userId: activePhotoUserId,
        photoStore: activePhotoStore,
        clientId: googleClientId.trim(),
        cropPhoto: activeCropPhoto,
        onProgress: ({ completed, total }) => {
          setBulkPromoteProgress({ completed, total });
        },
      });

      if (result.updatedContactsById.size > 0) {
        const nextContacts = contactsRef.current.map(
          (contact) => result.updatedContactsById.get(contact.id) ?? contact,
        );
        setContacts(nextContacts);
        setBaselineContacts((previous) =>
          previous.map((contact) => {
            const promoted = result.updatedContactsById.get(contact.id);
            if (!promoted) {
              return contact;
            }
            return {
              ...contact,
              etag: promoted.etag,
              photoUrl: promoted.photoUrl,
              photoBase64: promoted.photoBase64,
              photoRemoved: false,
              photoSource: 'contact',
            };
          }),
        );
        persistGraphToCloud(nextContacts, edgesRef.current, positionsRef.current);
      }

      if (result.tokenExpired) {
        setGoogleTokenExpired(true);
      }

      if (result.failures.length > 0) {
        const firstFailure = result.failures[0];
        if (result.promotedCount > 0) {
          setErrorMessage(
            `Se ${result.promotedCount === 1 ? 'guardó 1 foto' : `guardaron ${result.promotedCount} fotos`} para Apple Contacts, pero ${result.failures.length} ${result.failures.length === 1 ? 'falló' : 'fallaron'}. ${firstFailure.name}: ${firstFailure.error}`,
          );
        } else {
          setErrorMessage(
            `No se pudieron guardar las fotos (${result.failures.length} ${result.failures.length === 1 ? 'error' : 'errores'}). ${firstFailure.name}: ${firstFailure.error}`,
          );
        }
      } else {
        setGoogleTokenExpired(false);
        setStatusMessage(
          `Se ${result.promotedCount === 1 ? 'guardó 1 foto' : `guardaron ${result.promotedCount} fotos`} en Google Contacts para sincronizar con Apple Contacts.`,
        );
      }
    } finally {
      setIsPromotingPhotos(false);
      setBulkPromoteProgress(null);
    }
  }, [
    activeCropPhoto,
    activePhotoStore,
    activePhotoUserId,
    activeSource,
    contactsRef,
    edgesRef,
    googleClientId,
    persistGraphToCloud,
    positionsRef,
    setBaselineContacts,
    setContacts,
    setErrorMessage,
    setGoogleTokenExpired,
    setStatusMessage,
  ]);

  const handleRemoveContactPhoto = useCallback(
    (contactId: string) => {
      const target = contactsByIdRef.current.get(contactId);
      if (!target) {
        return;
      }
      const previousPhotoBase64 = target.photoBase64;
      const previousPhotoUrl = target.photoUrl;
      const previousPhotoRemoved = target.photoRemoved;
      const previousPhotoSource = target.photoSource;

      const nextContacts = contactsRef.current.map((contact) =>
        contact.id === contactId
          ? {
              ...contact,
              photoBase64: null,
              photoUrl: null,
              photoRemoved: true,
              photoSource: undefined,
            }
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
                photoSource: previousPhotoSource,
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
    isPromotingPhotos,
    bulkPromoteProgress,
    handleUpdateContactPhoto,
    handleProcessContactPhotoFile,
    handlePromoteProfilePhoto,
    handlePromoteAllProfilePhotos,
    handleRemoveContactPhoto,
  };
}
