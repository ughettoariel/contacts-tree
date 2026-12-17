import { useCallback, type Dispatch, type SetStateAction } from 'react';
import type { PhotoStore, VerifiedSocialLinksMap } from '../adapters';
import type { MobileSheetTab } from '../components/MobileTabBar';
import type { Contact } from '../core';
import type { AccountSource, GraphStateRefs, PersistGraphToCloudFn } from './types';
import { useExtensionCaptureFlow } from './useExtensionCaptureFlow';
import { useSocialLinksFlow } from './useSocialLinksFlow';

interface UseSocialAndExtensionFlowOptions {
  refs: GraphStateRefs;
  contacts: Contact[];
  socialLinks: VerifiedSocialLinksMap;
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
  onUpdateContactPhoto: (contactId: string, photoBase64: string) => void;
}

export function useSocialAndExtensionFlow(options: UseSocialAndExtensionFlowOptions) {
  const social = useSocialLinksFlow({
    refs: options.refs,
    contacts: options.contacts,
    socialLinks: options.socialLinks,
    activePhotoStore: options.activePhotoStore,
    activePhotoUserId: options.activePhotoUserId,
    setSocialLinks: options.setSocialLinks,
    setMobileTab: options.setMobileTab,
    setGoogleTokenExpired: options.setGoogleTokenExpired,
    setStatusMessage: options.setStatusMessage,
    persistGraphToCloud: options.persistGraphToCloud,
    showToast: options.showToast,
    onUpdateContactPhoto: options.onUpdateContactPhoto,
  });

  const extension = useExtensionCaptureFlow({
    refs: options.refs,
    activeSource: options.activeSource,
    activePhotoStore: options.activePhotoStore,
    activePhotoUserId: options.activePhotoUserId,
    googleClientId: options.googleClientId,
    setContacts: options.setContacts,
    setBaselineContacts: options.setBaselineContacts,
    setSocialLinks: options.setSocialLinks,
    setSelectedContactId: options.setSelectedContactId,
    setMobileTab: options.setMobileTab,
    setIsUploadingPhoto: options.setIsUploadingPhoto,
    setGoogleTokenExpired: options.setGoogleTokenExpired,
    setGoogleConflictDetected: options.setGoogleConflictDetected,
    setErrorMessage: options.setErrorMessage,
    setStatusMessage: options.setStatusMessage,
    persistGraphToCloud: options.persistGraphToCloud,
    showToast: options.showToast,
  });

  const { resetSocialState } = social;
  const { resetCandidatePhotos } = extension;

  const resetSocialAndExtensionState = useCallback(() => {
    resetSocialState();
    resetCandidatePhotos();
  }, [resetCandidatePhotos, resetSocialState]);

  return {
    ...social,
    ...extension,
    resetSocialAndExtensionState,
  };
}
