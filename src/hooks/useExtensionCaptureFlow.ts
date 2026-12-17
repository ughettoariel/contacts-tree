import { useCallback, useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import {
  normalizePhotoContactId,
  PHOTO_MIME_TYPE,
  type PhotoStore,
  type VerifiedSocialLinksMap,
} from '../adapters';
import type { MobileSheetTab } from '../components/MobileTabBar';
import { getContactFullName, type Contact } from '../core';
import {
  archiveAndUploadContactPhoto,
  formatExtensionPlatformLabel,
  isGoogleEtagConflictError,
  isGoogleTokenExpiredError,
  isValidGoogleResourceName,
  mergeVerifiedSocialLink,
  parseExtensionCaptureMessageEvent,
  uploadGoogleContactPhoto,
  type CandidateContactPhoto,
  type CapturedProfilePayload,
} from '../integrations';
import type { AccountSource, GraphStateRefs, PersistGraphToCloudFn } from './types';

const MAX_PENDING_EXTENSION_CAPTURES = 20;

interface UseExtensionCaptureFlowOptions {
  refs: GraphStateRefs;
  activeSource: AccountSource;
  activePhotoStore: PhotoStore;
  activePhotoUserId: string;
  googleClientId: string;
  setContacts: Dispatch<SetStateAction<Contact[]>>;
  setBaselineContacts: Dispatch<SetStateAction<Contact[]>>;
  setSocialLinks: Dispatch<SetStateAction<VerifiedSocialLinksMap>>;
  setSelectedContactId: Dispatch<SetStateAction<string>>;
  setMobileTab: Dispatch<SetStateAction<MobileSheetTab>>;
  setIsUploadingPhoto: Dispatch<SetStateAction<boolean>>;
  setGoogleTokenExpired: Dispatch<SetStateAction<boolean>>;
  setGoogleConflictDetected: Dispatch<SetStateAction<boolean>>;
  setErrorMessage: Dispatch<SetStateAction<string>>;
  setStatusMessage: Dispatch<SetStateAction<string>>;
  persistGraphToCloud: PersistGraphToCloudFn;
  showToast: (message: string, onUndo?: () => void) => void;
}

export function useExtensionCaptureFlow({
  refs,
  activeSource,
  activePhotoStore,
  activePhotoUserId,
  googleClientId,
  setContacts,
  setBaselineContacts,
  setSocialLinks,
  setSelectedContactId,
  setMobileTab,
  setIsUploadingPhoto,
  setGoogleTokenExpired,
  setGoogleConflictDetected,
  setErrorMessage,
  setStatusMessage,
  persistGraphToCloud,
  showToast,
}: UseExtensionCaptureFlowOptions) {
  const [pendingCaptures, setPendingCaptures] = useState<CapturedProfilePayload[]>([]);
  const [candidatePhotosByContact, setCandidatePhotosByContact] = useState<
    Record<string, CandidateContactPhoto[]>
  >({});
  const [isExtensionModalOpen, setIsExtensionModalOpen] = useState(false);

  const { contactsRef, contactsByIdRef, edgesRef, positionsRef, socialLinksRef } = refs;

  const resetCandidatePhotos = useCallback(() => {
    setCandidatePhotosByContact({});
  }, []);

  const handleReceiveCapturedProfile = useCallback(
    (capture: CapturedProfilePayload) => {
      setErrorMessage('');
      setPendingCaptures((current) =>
        [capture, ...current].slice(0, MAX_PENDING_EXTENSION_CAPTURES),
      );
      setIsExtensionModalOpen(true);
      setStatusMessage(
        `Perfil de ${capture.displayName} (${formatExtensionPlatformLabel(capture.platform)}) recibido desde la extensión.`,
      );
    },
    [setErrorMessage, setStatusMessage],
  );

  useEffect(() => {
    function handleWindowMessage(event: MessageEvent) {
      try {
        const capture = parseExtensionCaptureMessageEvent(event, window.location.origin, window);
        if (!capture) {
          return;
        }
        handleReceiveCapturedProfile(capture);
      } catch (error) {
        setErrorMessage(
          error instanceof Error
            ? error.message
            : 'La captura recibida desde la extensión no es válida.',
        );
      }
    }

    window.addEventListener('message', handleWindowMessage);
    return () => {
      window.removeEventListener('message', handleWindowMessage);
    };
  }, [handleReceiveCapturedProfile, setErrorMessage]);

  const handleSaveCapturedProfileAsCandidate = useCallback(
    async (capture: CapturedProfilePayload, contactId: string) => {
      const target = contactsByIdRef.current.get(contactId);
      if (!target) {
        return;
      }

      setErrorMessage('');
      setIsUploadingPhoto(true);
      try {
        const nextSocialLinks = mergeVerifiedSocialLink(socialLinksRef.current, contactId, capture);

        if (capture.photo) {
          const safeContactId = normalizePhotoContactId(target.resourceName || target.id);
          const archivedPhoto = await activePhotoStore.archive({
            userId: activePhotoUserId,
            contactId: safeContactId,
            bytes: capture.photo.bytes,
            mimeType: PHOTO_MIME_TYPE,
            width: capture.photo.width,
            height: capture.photo.height,
          });
          const candidateRecord: CandidateContactPhoto = {
            id: `candidate-${capture.id}`,
            contactId,
            platform: capture.platform,
            displayName: capture.displayName,
            handle: capture.handle,
            profileUrl: capture.profileUrl,
            archivedPhoto,
            photoBytes: capture.photo.bytes,
            photoDataUrl: archivedPhoto.dataUrl ?? capture.photo.dataUrl,
            width: capture.photo.width,
            height: capture.photo.height,
            capturedAt: capture.capturedAt,
          };
          setCandidatePhotosByContact((current) => ({
            ...current,
            [contactId]: [candidateRecord, ...(current[contactId] ?? [])],
          }));
        }

        socialLinksRef.current = nextSocialLinks;
        setSocialLinks(nextSocialLinks);
        persistGraphToCloud(
          contactsRef.current,
          edgesRef.current,
          positionsRef.current,
          nextSocialLinks,
        );
        setSelectedContactId(contactId);
        setPendingCaptures((current) => {
          const remaining = current.filter((item) => item.id !== capture.id);
          if (remaining.length === 0) {
            setIsExtensionModalOpen(false);
          }
          return remaining;
        });

        showToast(
          capture.photo
            ? `Perfil vinculado y foto candidata guardada para ${getContactFullName(target)}.`
            : `Perfil de ${formatExtensionPlatformLabel(capture.platform)} vinculado a ${getContactFullName(target)}.`,
        );
      } catch (error) {
        if (isGoogleTokenExpiredError(error)) {
          setGoogleTokenExpired(true);
        }
        setErrorMessage(
          error instanceof Error
            ? error.message
            : 'No se pudo archivar la foto candidata capturada.',
        );
      } finally {
        setIsUploadingPhoto(false);
      }
    },
    [
      activePhotoStore,
      activePhotoUserId,
      contactsByIdRef,
      contactsRef,
      edgesRef,
      persistGraphToCloud,
      positionsRef,
      setErrorMessage,
      setGoogleTokenExpired,
      setIsUploadingPhoto,
      setSelectedContactId,
      setSocialLinks,
      showToast,
      socialLinksRef,
    ],
  );

  const handleLinkAndApplyCapturedProfile = useCallback(
    async (capture: CapturedProfilePayload, contactId: string) => {
      const target = contactsByIdRef.current.get(contactId);
      if (!target) {
        return;
      }
      if (!capture.photo) {
        await handleSaveCapturedProfileAsCandidate(capture, contactId);
        return;
      }

      setErrorMessage('');
      setIsUploadingPhoto(true);
      try {
        const result = await archiveAndUploadContactPhoto({
          contact: target,
          photoBytes: capture.photo.bytes,
          photoDataUrl: capture.photo.dataUrl,
          width: capture.photo.width,
          height: capture.photo.height,
          userId: activePhotoUserId,
          photoStore: activePhotoStore,
          clientId: googleClientId.trim(),
          uploadToGoogle: activeSource === 'google',
        });

        const nextSocialLinks = mergeVerifiedSocialLink(socialLinksRef.current, contactId, capture);
        const nextContacts = contactsRef.current.map((contact) =>
          contact.id === contactId ? result.updatedContact : contact,
        );

        socialLinksRef.current = nextSocialLinks;
        setSocialLinks(nextSocialLinks);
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
        }

        persistGraphToCloud(nextContacts, edgesRef.current, positionsRef.current, nextSocialLinks);
        setSelectedContactId(contactId);
        setPendingCaptures((current) => {
          const remaining = current.filter((item) => item.id !== capture.id);
          if (remaining.length === 0) {
            setIsExtensionModalOpen(false);
          }
          return remaining;
        });

        showToast(
          result.uploadedToGoogle
            ? `Perfil vinculado y foto 512×512 aplicada en Google Contacts para ${getContactFullName(target)}.`
            : `Perfil vinculado y foto 512×512 aplicada a ${getContactFullName(target)}.`,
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
            : 'No se pudo aplicar la foto capturada al contacto.',
        );
      } finally {
        setIsUploadingPhoto(false);
      }
    },
    [
      activePhotoStore,
      activePhotoUserId,
      activeSource,
      contactsByIdRef,
      contactsRef,
      edgesRef,
      googleClientId,
      handleSaveCapturedProfileAsCandidate,
      persistGraphToCloud,
      positionsRef,
      setBaselineContacts,
      setContacts,
      setErrorMessage,
      setGoogleConflictDetected,
      setGoogleTokenExpired,
      setIsUploadingPhoto,
      setSelectedContactId,
      setSocialLinks,
      showToast,
      socialLinksRef,
    ],
  );

  const handleApplyCandidatePhoto = useCallback(
    async (contactId: string, candidateId: string) => {
      const target = contactsByIdRef.current.get(contactId);
      const candidate = (candidatePhotosByContact[contactId] ?? []).find(
        (item) => item.id === candidateId,
      );
      if (!target || !candidate) {
        return;
      }

      setErrorMessage('');
      setIsUploadingPhoto(true);
      try {
        const targetResourceName = target.resourceName || target.id;
        let updatedContact: Contact;
        let uploadedToGoogle = false;

        if (activeSource === 'google' && isValidGoogleResourceName(targetResourceName)) {
          const uploaded = await uploadGoogleContactPhoto(
            targetResourceName,
            candidate.photoDataUrl,
            googleClientId.trim(),
          );
          uploadedToGoogle = true;
          updatedContact = {
            ...target,
            etag: uploaded.etag ?? target.etag,
            photoUrl: uploaded.photoUrl ?? target.photoUrl,
            photoBase64: uploaded.photoUrl ? null : candidate.photoDataUrl,
            photoRemoved: false,
          };
        } else {
          updatedContact = {
            ...target,
            photoUrl: null,
            photoBase64: candidate.photoDataUrl,
            photoRemoved: false,
          };
        }

        const nextContacts = contactsRef.current.map((contact) =>
          contact.id === contactId ? updatedContact : contact,
        );
        setContacts(nextContacts);

        if (uploadedToGoogle) {
          setBaselineContacts((previous) =>
            previous.map((contact) =>
              contact.id === contactId
                ? {
                    ...contact,
                    etag: updatedContact.etag,
                    photoUrl: updatedContact.photoUrl,
                    photoBase64: updatedContact.photoBase64,
                    photoRemoved: false,
                  }
                : contact,
            ),
          );
          setGoogleTokenExpired(false);
        }

        setCandidatePhotosByContact((current) => {
          const remaining = (current[contactId] ?? []).filter((item) => item.id !== candidateId);
          if (remaining.length === 0) {
            const copy = { ...current };
            delete copy[contactId];
            return copy;
          }
          return { ...current, [contactId]: remaining };
        });

        persistGraphToCloud(nextContacts, edgesRef.current, positionsRef.current);
        showToast(
          uploadedToGoogle
            ? `Foto candidata aplicada en Google Contacts para ${getContactFullName(target)}.`
            : `Foto candidata aplicada a ${getContactFullName(target)}.`,
        );
      } catch (error) {
        if (isGoogleTokenExpiredError(error)) {
          setGoogleTokenExpired(true);
        }
        if (isGoogleEtagConflictError(error)) {
          setGoogleConflictDetected(true);
        }
        setErrorMessage(
          error instanceof Error ? error.message : 'No se pudo aplicar la foto candidata.',
        );
      } finally {
        setIsUploadingPhoto(false);
      }
    },
    [
      activeSource,
      candidatePhotosByContact,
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
      setIsUploadingPhoto,
      showToast,
    ],
  );

  const handleDismissCandidatePhoto = useCallback(
    (contactId: string, candidateId: string) => {
      setCandidatePhotosByContact((current) => {
        const remaining = (current[contactId] ?? []).filter((item) => item.id !== candidateId);
        if (remaining.length === 0) {
          const copy = { ...current };
          delete copy[contactId];
          return copy;
        }
        return { ...current, [contactId]: remaining };
      });
      setStatusMessage('Foto candidata descartada.');
    },
    [setStatusMessage],
  );

  const handleDismissCapture = useCallback(
    (captureId: string) => {
      setPendingCaptures((current) => {
        const remaining = current.filter((item) => item.id !== captureId);
        if (remaining.length === 0) {
          setIsExtensionModalOpen(false);
        }
        return remaining;
      });
      setStatusMessage('Captura de extensión descartada.');
    },
    [setStatusMessage],
  );

  const handleOpenExtensionModal = useCallback(() => {
    setIsExtensionModalOpen(true);
  }, []);

  const handleCloseExtensionModal = useCallback(() => {
    setIsExtensionModalOpen(false);
  }, []);

  const handleMobileOpenExtensionCapture = useCallback(() => {
    setMobileTab('map');
    setIsExtensionModalOpen(true);
  }, [setMobileTab]);

  return {
    pendingCaptures,
    candidatePhotosByContact,
    isExtensionModalOpen,
    resetCandidatePhotos,
    handleReceiveCapturedProfile,
    handleSaveCapturedProfileAsCandidate,
    handleLinkAndApplyCapturedProfile,
    handleApplyCandidatePhoto,
    handleDismissCandidatePhoto,
    handleDismissCapture,
    handleOpenExtensionModal,
    handleCloseExtensionModal,
    handleMobileOpenExtensionCapture,
  };
}
