import { useCallback, useMemo, useState, type Dispatch, type SetStateAction } from 'react';
import type {
  ArchivedPhoto,
  PhotoStore,
  VerifiedSocialLink,
  VerifiedSocialLinksMap,
} from '../adapters';
import type { MobileSheetTab } from '../components/MobileTabBar';
import type { SocialDialogTab } from '../components/SocialImportDialog';
import { getContactFullName, type Contact } from '../core';
import { isGoogleTokenExpiredError } from '../integrations';
import { buildSocialMatchSuggestions } from '../social/matcher';
import type { ParsedSocialProfile, SocialMatchSuggestion } from '../social/types';
import { getSocialPlatformLabel, sanitizeHttpsProfileUrl } from '../social/urlSafety';
import type { GraphStateRefs, PersistGraphToCloudFn } from './types';

interface UseSocialLinksFlowOptions {
  refs: GraphStateRefs;
  contacts: Contact[];
  socialLinks: VerifiedSocialLinksMap;
  activePhotoStore: PhotoStore;
  activePhotoUserId: string;
  setSocialLinks: Dispatch<SetStateAction<VerifiedSocialLinksMap>>;
  setMobileTab: Dispatch<SetStateAction<MobileSheetTab>>;
  setGoogleTokenExpired: Dispatch<SetStateAction<boolean>>;
  setStatusMessage: Dispatch<SetStateAction<string>>;
  persistGraphToCloud: PersistGraphToCloudFn;
  showToast: (message: string, onUndo?: () => void) => void;
  onUpdateContactPhoto: (contactId: string, photoBase64: string) => void;
}

export function useSocialLinksFlow({
  refs,
  contacts,
  socialLinks,
  activePhotoStore,
  activePhotoUserId,
  setSocialLinks,
  setMobileTab,
  setGoogleTokenExpired,
  setStatusMessage,
  persistGraphToCloud,
  showToast,
  onUpdateContactPhoto,
}: UseSocialLinksFlowOptions) {
  const [parsedSocialProfiles, setParsedSocialProfiles] = useState<ParsedSocialProfile[]>([]);
  const [dismissedSocialIds, setDismissedSocialIds] = useState<Set<string>>(() => new Set());
  const [isSocialDialogOpen, setIsSocialDialogOpen] = useState(false);
  const [socialDialogInitialTab, setSocialDialogInitialTab] = useState<SocialDialogTab>('exports');

  const { contactsRef, contactsByIdRef, edgesRef, positionsRef, socialLinksRef } = refs;

  const pendingSocialSuggestions = useMemo(
    () =>
      buildSocialMatchSuggestions(
        contacts,
        parsedSocialProfiles,
        socialLinks,
        dismissedSocialIds,
      ),
    [contacts, dismissedSocialIds, parsedSocialProfiles, socialLinks],
  );

  const resetSocialState = useCallback(() => {
    setParsedSocialProfiles([]);
    setDismissedSocialIds(new Set());
    setIsSocialDialogOpen(false);
  }, []);

  const handleOpenSocialImporter = useCallback((initialTab: SocialDialogTab = 'exports') => {
    setSocialDialogInitialTab(initialTab);
    setIsSocialDialogOpen(true);
  }, []);

  const handleCloseSocialDialog = useCallback(() => {
    setIsSocialDialogOpen(false);
  }, []);

  const handleMobileOpenSocialImporter = useCallback(
    (tab: SocialDialogTab = 'exports') => {
      setMobileTab('map');
      setSocialDialogInitialTab(tab);
      setIsSocialDialogOpen(true);
    },
    [setMobileTab],
  );

  function handleAddParsedSocialProfiles(incomingProfiles: ParsedSocialProfile[]) {
    setParsedSocialProfiles((current) => {
      const seen = new Set(
        current.map((item) =>
          [
            item.platform,
            item.handle.toLowerCase(),
            item.displayName.toLowerCase(),
            item.url.toLowerCase(),
          ].join('|'),
        ),
      );
      const merged = [...current];
      for (const profile of incomingProfiles) {
        const key = [
          profile.platform,
          profile.handle.toLowerCase(),
          profile.displayName.toLowerCase(),
          profile.url.toLowerCase(),
        ].join('|');
        if (!seen.has(key)) {
          seen.add(key);
          merged.push(profile);
        }
      }
      return merged;
    });
  }

  function handleClearParsedSocialProfiles() {
    setParsedSocialProfiles([]);
    setDismissedSocialIds(new Set());
  }

  function handleConfirmSocialLink(contactId: string, rawLink: VerifiedSocialLink) {
    const targetContact = contactsByIdRef.current.get(contactId);
    if (!targetContact) {
      return;
    }
    const safeUrl = sanitizeHttpsProfileUrl(rawLink.url);
    const cleanHandle = rawLink.handle.trim();
    if (!cleanHandle && !safeUrl) {
      return;
    }

    const sanitizedLink: VerifiedSocialLink = {
      platform: rawLink.platform,
      handle: cleanHandle,
      url: safeUrl,
      verifiedAt: rawLink.verifiedAt || new Date().toISOString(),
    };

    const previousSocialLinks = socialLinksRef.current;
    const currentList = previousSocialLinks[contactId] ?? [];
    const filteredList = currentList.filter(
      (existing) =>
        !(
          existing.platform === sanitizedLink.platform &&
          ((sanitizedLink.url && existing.url.toLowerCase() === sanitizedLink.url.toLowerCase()) ||
            (sanitizedLink.handle &&
              existing.handle.toLowerCase() === sanitizedLink.handle.toLowerCase()))
        ),
    );
    const nextSocialLinks: VerifiedSocialLinksMap = {
      ...previousSocialLinks,
      [contactId]: [...filteredList, sanitizedLink],
    };

    socialLinksRef.current = nextSocialLinks;
    setSocialLinks(nextSocialLinks);
    persistGraphToCloud(contactsRef.current, edgesRef.current, positionsRef.current, nextSocialLinks);

    const platformLabel = getSocialPlatformLabel(sanitizedLink.platform);
    const contactName = getContactFullName(targetContact);
    showToast(`Se vinculó ${platformLabel} a ${contactName}.`, () => {
      socialLinksRef.current = previousSocialLinks;
      setSocialLinks(previousSocialLinks);
      persistGraphToCloud(
        contactsRef.current,
        edgesRef.current,
        positionsRef.current,
        previousSocialLinks,
      );
      setStatusMessage(`Se deshizo el vínculo de ${platformLabel} en ${contactName}.`);
    });
  }

  function handleConfirmSocialSuggestion(suggestion: SocialMatchSuggestion) {
    handleConfirmSocialLink(suggestion.contactId, {
      platform: suggestion.profile.platform,
      handle: suggestion.profile.handle,
      url: suggestion.profile.url,
      verifiedAt: new Date().toISOString(),
    });
  }

  function handleDismissSocialSuggestion(suggestionId: string) {
    setDismissedSocialIds((current) => {
      const next = new Set(current);
      next.add(suggestionId);
      return next;
    });
    setStatusMessage('Sugerencia descartada sin modificar el contacto.');
  }

  const handleRemoveSocialLink = useCallback(
    (contactId: string, targetLink: VerifiedSocialLink) => {
      const targetContact = contactsByIdRef.current.get(contactId);
      if (!targetContact) {
        return;
      }
      const previousSocialLinks = socialLinksRef.current;
      const currentList = previousSocialLinks[contactId] ?? [];
      const remaining = currentList.filter(
        (item) =>
          !(
            item.platform === targetLink.platform &&
            item.handle === targetLink.handle &&
            item.url === targetLink.url
          ),
      );

      const nextSocialLinks: VerifiedSocialLinksMap = { ...previousSocialLinks };
      if (remaining.length > 0) {
        nextSocialLinks[contactId] = remaining;
      } else {
        delete nextSocialLinks[contactId];
      }

      socialLinksRef.current = nextSocialLinks;
      setSocialLinks(nextSocialLinks);
      persistGraphToCloud(
        contactsRef.current,
        edgesRef.current,
        positionsRef.current,
        nextSocialLinks,
      );

      const platformLabel = getSocialPlatformLabel(targetLink.platform);
      const contactName = getContactFullName(targetContact);
      showToast(`Se quitó ${platformLabel} de ${contactName}.`, () => {
        socialLinksRef.current = previousSocialLinks;
        setSocialLinks(previousSocialLinks);
        persistGraphToCloud(
          contactsRef.current,
          edgesRef.current,
          positionsRef.current,
          previousSocialLinks,
        );
        setStatusMessage(`Se restauró ${platformLabel} en ${contactName}.`);
      });
    },
    [
      contactsByIdRef,
      contactsRef,
      edgesRef,
      persistGraphToCloud,
      positionsRef,
      setSocialLinks,
      setStatusMessage,
      showToast,
      socialLinksRef,
    ],
  );

  async function handleArchiveSocialAvatar(
    contactId: string,
    avatarUrl: string,
  ): Promise<ArchivedPhoto> {
    try {
      const { archiveSocialAvatar } = await import('../social/publicLookup');
      const archived = await archiveSocialAvatar({
        photoStore: activePhotoStore,
        userId: activePhotoUserId,
        contactId,
        avatarUrl,
      });
      if (archived.dataUrl) {
        onUpdateContactPhoto(contactId, archived.dataUrl);
      }
      return archived;
    } catch (error) {
      if (isGoogleTokenExpiredError(error)) {
        setGoogleTokenExpired(true);
      }
      throw error;
    }
  }

  return {
    parsedSocialProfiles,
    isSocialDialogOpen,
    socialDialogInitialTab,
    pendingSocialSuggestions,
    resetSocialState,
    handleOpenSocialImporter,
    handleCloseSocialDialog,
    handleMobileOpenSocialImporter,
    handleAddParsedSocialProfiles,
    handleClearParsedSocialProfiles,
    handleConfirmSocialLink,
    handleConfirmSocialSuggestion,
    handleDismissSocialSuggestion,
    handleRemoveSocialLink,
    handleArchiveSocialAvatar,
  };
}
