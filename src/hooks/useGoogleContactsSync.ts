import {
  useCallback,
  useMemo,
  useState,
  type ChangeEvent,
  type Dispatch,
  type FormEvent,
  type SetStateAction,
} from 'react';
import {
  InMemoryPhotoStore,
  PHOTO_MAX_DIMENSION,
  type PhotoStore,
  type VerifiedSocialLinksMap,
} from '../adapters';
import type { CloudGraphController } from '../auth';
import {
  computePendingDiffs,
  exportContactsToVCard,
  exportContactsToVCardWithPhotos,
  hasHomonymContacts,
  MAX_VCARD_FILE_BYTES,
  parseVCardText,
  type Contact,
  type NodePositionMap,
  type RelationshipEdge,
} from '../core';
import {
  applyGoogleDiffs,
  createGoogleDrivePhotoStore,
  fetchAndCropRemotePhoto,
  hasActiveGoogleToken,
  isGoogleProfileOnlyPhoto,
  isGoogleTokenExpiredError,
  pullGoogleContacts,
  requestGoogleAccessToken,
  signOutGoogle,
  type CroppedContactPhoto,
} from '../integrations';
import { formatGoogleResyncSummary, type MergedGoogleGraphResult } from './graphHydration';
import type { AccountSource, GraphStateRefs, PersistGraphToCloudFn } from './types';
import { useContactPhotoPipeline } from './useContactPhotoPipeline';

const GOOGLE_CLIENT_ID_STORAGE_KEY = 'contacts-tree:google-client-id';

export function readConfiguredGoogleClientId(
  env: Record<string, unknown> = import.meta.env as unknown as Record<string, unknown>,
): string {
  const rawValue = env.VITE_GOOGLE_CLIENT_ID;
  return typeof rawValue === 'string' ? rawValue.trim() : '';
}

function readInitialGoogleClientId(configuredClientId: string): string {
  if (configuredClientId) {
    return configuredClientId;
  }
  try {
    return window.localStorage.getItem(GOOGLE_CLIENT_ID_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

interface UseGoogleContactsSyncOptions {
  refs: GraphStateRefs;
  cloud: CloudGraphController;
  contacts: Contact[];
  baselineContacts: Contact[];
  edges: RelationshipEdge[];
  positions: NodePositionMap;
  activeSource: AccountSource;
  selectedContact: Contact | null;
  selectedContactId: string;
  activePhotoUserId: string;
  injectedPhotoStore?: PhotoStore;
  cropPhoto?: (blob: Blob) => Promise<CroppedContactPhoto>;
  setContacts: Dispatch<SetStateAction<Contact[]>>;
  setBaselineContacts: Dispatch<SetStateAction<Contact[]>>;
  setEdges: Dispatch<SetStateAction<RelationshipEdge[]>>;
  setPositions: Dispatch<SetStateAction<NodePositionMap>>;
  setSelectedContactId: Dispatch<SetStateAction<string>>;
  setErrorMessage: Dispatch<SetStateAction<string>>;
  setStatusMessage: Dispatch<SetStateAction<string>>;
  loadContactsIntoGraph: (
    rawContacts: Contact[],
    source: 'google' | 'vcard',
    existingPositions?: NodePositionMap,
    existingSocialLinks?: VerifiedSocialLinksMap,
  ) => void;
  mergeGoogleContactsIntoGraph: (
    pulledContacts: Contact[],
    overrideExisting?: {
      contacts: Contact[];
      edges: RelationshipEdge[];
      positions: NodePositionMap;
      socialLinks: VerifiedSocialLinksMap;
    },
  ) => MergedGoogleGraphResult;
  persistGraphToCloud: PersistGraphToCloudFn;
  showToast: (message: string, onUndo?: () => void) => void;
}

export function useGoogleContactsSync({
  refs,
  cloud,
  contacts,
  baselineContacts,
  edges,
  positions,
  activeSource,
  selectedContact,
  selectedContactId,
  activePhotoUserId,
  injectedPhotoStore,
  cropPhoto,
  setContacts,
  setBaselineContacts,
  setEdges,
  setPositions,
  setSelectedContactId,
  setErrorMessage,
  setStatusMessage,
  loadContactsIntoGraph,
  mergeGoogleContactsIntoGraph,
  persistGraphToCloud,
  showToast,
}: UseGoogleContactsSyncOptions) {
  const configuredGoogleClientId = readConfiguredGoogleClientId();
  const isGoogleClientIdConfigured = configuredGoogleClientId.length > 0;
  const [googleClientId, setGoogleClientId] = useState<string>(() =>
    readInitialGoogleClientId(configuredGoogleClientId),
  );
  const [isConnectingGoogle, setIsConnectingGoogle] = useState(false);
  const [isPushingGoogle, setIsPushingGoogle] = useState(false);
  const [isResyncConfirmOpen, setIsResyncConfirmOpen] = useState(false);
  const [isExportingVCard, setIsExportingVCard] = useState(false);
  const [googleTokenExpired, setGoogleTokenExpired] = useState(false);
  const [googleConflictDetected, setGoogleConflictDetected] = useState(false);
  const [googleSyncWarning, setGoogleSyncWarning] = useState('');

  const effectiveGoogleClientId = cloud.isConfigured ? '' : googleClientId.trim();

  const fallbackPhotoStore = useMemo(() => new InMemoryPhotoStore(), []);
  const googleDrivePhotoStore = useMemo(
    () => createGoogleDrivePhotoStore(effectiveGoogleClientId),
    [effectiveGoogleClientId],
  );
  const activePhotoStore: PhotoStore =
    injectedPhotoStore ??
    (activeSource === 'google' ? googleDrivePhotoStore : fallbackPhotoStore);

  const photoPipeline = useContactPhotoPipeline({
    refs,
    activeSource,
    selectedContact,
    activePhotoStore,
    activePhotoUserId,
    googleClientId: effectiveGoogleClientId,
    cropPhoto,
    setContacts,
    setBaselineContacts,
    setGoogleTokenExpired,
    setGoogleConflictDetected,
    setErrorMessage,
    setStatusMessage,
    persistGraphToCloud,
    showToast,
  });

  const pendingDiffs = useMemo(
    () => (activeSource === 'google' ? computePendingDiffs(contacts, baselineContacts) : []),
    [activeSource, contacts, baselineContacts],
  );

  const pendingDiffsById = useMemo(
    () => new Map(pendingDiffs.map((diff) => [diff.id, diff])),
    [pendingDiffs],
  );

  const pendingContactIds = useMemo(
    () => new Set(pendingDiffs.map((diff) => diff.id)),
    [pendingDiffs],
  );

  const profileOnlyPhotosCount = useMemo(
    () => (activeSource === 'google' ? contacts.filter(isGoogleProfileOnlyPhoto).length : 0),
    [activeSource, contacts],
  );

  const resetGoogleSyncFlags = useCallback(() => {
    setGoogleTokenExpired(false);
    setGoogleConflictDetected(false);
    setGoogleSyncWarning('');
    setIsResyncConfirmOpen(false);
  }, []);

  const clearGoogleDriveCache = useCallback(() => {
    googleDrivePhotoStore.clearCache();
  }, [googleDrivePhotoStore]);

  const signOutGoogleSession = useCallback(() => {
    signOutGoogle();
    googleDrivePhotoStore.clearCache();
    setGoogleTokenExpired(false);
    setGoogleConflictDetected(false);
    setGoogleSyncWarning('');
    setIsResyncConfirmOpen(false);
  }, [googleDrivePhotoStore]);

  async function handleConnectGoogle(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();

    if (cloud.isConfigured) {
      setErrorMessage('');
      cloud.clearCloudError();
      setIsConnectingGoogle(true);
      try {
        let existingPositions: NodePositionMap | undefined;
        let existingSocialLinks: VerifiedSocialLinksMap | undefined;
        let remoteGraphForMerge:
          | {
              contacts: Contact[];
              edges: RelationshipEdge[];
              positions: NodePositionMap;
              socialLinks: VerifiedSocialLinksMap;
            }
          | undefined;
        let hasExistingCloudContacts = false;
        let isResyncingActiveWorkspace = false;

        if (!cloud.user) {
          const outcome = await cloud.signInWithGoogle();
          if (!outcome) {
            return;
          }
          if (outcome.remoteGraph) {
            hasExistingCloudContacts = outcome.remoteGraph.contacts.length > 0;
            if (hasExistingCloudContacts) {
              remoteGraphForMerge = outcome.remoteGraph;
            }
            if (Object.keys(outcome.remoteGraph.positions).length > 0) {
              existingPositions = outcome.remoteGraph.positions;
            }
            if (Object.keys(outcome.remoteGraph.socialLinks).length > 0) {
              existingSocialLinks = outcome.remoteGraph.socialLinks;
            }
          }
          if (!outcome.hasGoogleAccessToken) {
            return;
          }
        } else {
          if (!hasActiveGoogleToken() || googleTokenExpired) {
            await cloud.refreshGoogleAccessToken();
          }
          hasExistingCloudContacts = refs.contactsRef.current.length > 0;
          isResyncingActiveWorkspace = hasExistingCloudContacts;
          if (Object.keys(refs.positionsRef.current).length > 0) {
            existingPositions = refs.positionsRef.current;
          }
          if (Object.keys(refs.socialLinksRef.current).length > 0) {
            existingSocialLinks = refs.socialLinksRef.current;
          }
        }

        const pulledContacts = await pullGoogleContacts();
        if (pulledContacts.length === 0) {
          if (!hasExistingCloudContacts) {
            setErrorMessage('Tu cuenta de Google no devolvió contactos.');
          }
          return;
        }
        if (isResyncingActiveWorkspace) {
          const merged = mergeGoogleContactsIntoGraph(pulledContacts);
          const summaryMessage = formatGoogleResyncSummary(merged.summary);
          setGoogleTokenExpired(false);
          setGoogleConflictDetected(false);
          setGoogleSyncWarning('');
          setStatusMessage(summaryMessage);
          showToast(summaryMessage);
        } else if (remoteGraphForMerge) {
          mergeGoogleContactsIntoGraph(pulledContacts, remoteGraphForMerge);
          setGoogleTokenExpired(false);
          setGoogleConflictDetected(false);
          setStatusMessage(
            `Se sincronizaron ${pulledContacts.length} contactos desde Google Contacts.`,
          );
        } else {
          loadContactsIntoGraph(pulledContacts, 'google', existingPositions, existingSocialLinks);
          setGoogleTokenExpired(false);
          setStatusMessage(
            `Se sincronizaron ${pulledContacts.length} contactos desde Google Contacts.`,
          );
        }
      } catch (error) {
        if (isGoogleTokenExpiredError(error)) {
          setGoogleTokenExpired(true);
        }
        setErrorMessage(
          error instanceof Error ? error.message : 'No se pudo conectar con Google Contacts.',
        );
      } finally {
        setIsConnectingGoogle(false);
      }
      return;
    }

    const trimmedClientId = googleClientId.trim();
    if (!trimmedClientId) {
      setErrorMessage('Ingresá tu Google OAuth Client ID antes de conectar Google Contacts.');
      return;
    }

    setErrorMessage('');
    setIsConnectingGoogle(true);
    try {
      if (!isGoogleClientIdConfigured) {
        try {
          window.localStorage.setItem(GOOGLE_CLIENT_ID_STORAGE_KEY, trimmedClientId);
        } catch {
          // Ignore storage write errors in restricted browsing modes.
        }
      }
      await requestGoogleAccessToken(trimmedClientId, {
        prompt: activeSource === 'google' && !googleTokenExpired ? '' : 'consent',
      });
      const pulledContacts = await pullGoogleContacts(trimmedClientId);
      if (pulledContacts.length === 0) {
        setErrorMessage('Tu cuenta de Google no devolvió contactos.');
        return;
      }
      if (activeSource === 'google' && refs.contactsRef.current.length > 0) {
        const merged = mergeGoogleContactsIntoGraph(pulledContacts);
        const summaryMessage = formatGoogleResyncSummary(merged.summary);
        setGoogleTokenExpired(false);
        setGoogleConflictDetected(false);
        setGoogleSyncWarning('');
        setStatusMessage(summaryMessage);
        showToast(summaryMessage);
      } else {
        loadContactsIntoGraph(pulledContacts, 'google');
        setStatusMessage(
          `Se sincronizaron ${pulledContacts.length} contactos desde Google Contacts.`,
        );
      }
    } catch (error) {
      if (isGoogleTokenExpiredError(error)) {
        setGoogleTokenExpired(true);
      }
      setErrorMessage(
        error instanceof Error ? error.message : 'No se pudo conectar con Google Contacts.',
      );
    } finally {
      setIsConnectingGoogle(false);
    }
  }

  function handleRequestResyncGoogle() {
    if (activeSource === 'google' && pendingDiffs.length > 0) {
      setIsResyncConfirmOpen(true);
      return;
    }
    void handleConnectGoogle();
  }

  function handleCancelResyncConfirm() {
    setIsResyncConfirmOpen(false);
  }

  function handleConfirmResyncAnyway() {
    setIsResyncConfirmOpen(false);
    void handleConnectGoogle();
  }

  async function handleConfirmPushThenResync() {
    setIsResyncConfirmOpen(false);
    const pushed = await handlePushGoogleDiffs();
    if (pushed) {
      await handleConnectGoogle();
    }
  }

  async function handleReconnectGoogle() {
    if (cloud.isConfigured) {
      setErrorMessage('');
      cloud.clearCloudError();
      setIsConnectingGoogle(true);
      try {
        await cloud.refreshGoogleAccessToken();
        setGoogleTokenExpired(false);
        setStatusMessage(
          'Sesión de Google reconectada. Ya podés sincronizar tus cambios pendientes.',
        );
      } catch (error) {
        setErrorMessage(
          error instanceof Error ? error.message : 'No se pudo reconectar con Google.',
        );
      } finally {
        setIsConnectingGoogle(false);
      }
      return;
    }

    const trimmedClientId = googleClientId.trim();
    if (!trimmedClientId) {
      setErrorMessage('Ingresá tu Google OAuth Client ID antes de reconectar Google Contacts.');
      return;
    }

    setErrorMessage('');
    setIsConnectingGoogle(true);
    try {
      await requestGoogleAccessToken(trimmedClientId, { prompt: 'consent' });
      setGoogleTokenExpired(false);
      setStatusMessage(
        'Sesión de Google reconectada. Ya podés sincronizar tus cambios pendientes.',
      );
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'No se pudo reconectar con Google Contacts.',
      );
    } finally {
      setIsConnectingGoogle(false);
    }
  }

  async function handlePushGoogleDiffs(): Promise<boolean> {
    if (pendingDiffs.length === 0 || activeSource !== 'google') {
      return activeSource === 'google';
    }
    if (!cloud.isConfigured && !effectiveGoogleClientId && !hasActiveGoogleToken()) {
      setErrorMessage('Ingresá tu Google OAuth Client ID antes de guardar cambios en Google.');
      return false;
    }

    setErrorMessage('');
    setGoogleConflictDetected(false);
    setGoogleSyncWarning('');
    setIsPushingGoogle(true);
    try {
      const result = await applyGoogleDiffs(pendingDiffs, contacts, effectiveGoogleClientId, {
        photoStore: activePhotoStore,
        userId: activePhotoUserId,
      });

      let contactsAfterPush = contacts;

      if (result.appliedIds.length > 0) {
        const remapId = (id: string) => result.createdIdMap.get(id) ?? id;
        const nextContacts = contacts.map(
          (contact) => result.updatedContactsById.get(contact.id) ?? contact,
        );
        contactsAfterPush = nextContacts;

        const nextBaselineById = new Map(baselineContacts.map((contact) => [contact.id, contact]));
        for (const [originalId, syncedContact] of result.updatedContactsById.entries()) {
          nextBaselineById.delete(originalId);
          nextBaselineById.set(syncedContact.id, syncedContact);
        }
        const nextBaseline = Array.from(nextBaselineById.values());

        const nextEdges =
          result.createdIdMap.size > 0
            ? edges.map((edge) => ({
                ...edge,
                fromId: remapId(edge.fromId),
                toId: remapId(edge.toId),
              }))
            : edges;

        const nextPositions =
          result.createdIdMap.size > 0
            ? Object.fromEntries(
                Object.entries(positions).map(([id, point]) => [remapId(id), point]),
              )
            : positions;

        refs.contactsRef.current = nextContacts;
        refs.edgesRef.current = nextEdges;
        refs.positionsRef.current = nextPositions;

        setContacts(nextContacts);
        setBaselineContacts(nextBaseline);
        setEdges(nextEdges);
        setPositions(nextPositions);
        if (result.createdIdMap.has(selectedContactId)) {
          const remappedSelectedId = remapId(selectedContactId);
          refs.selectedContactIdRef.current = remappedSelectedId;
          setSelectedContactId(remappedSelectedId);
        }

        persistGraphToCloud(nextContacts, nextEdges, nextPositions);
      }

      if (result.tokenExpired) {
        setGoogleTokenExpired(true);
      }
      if (result.hasConflicts) {
        setGoogleConflictDetected(true);
      }

      if (result.failures.length > 0) {
        const firstError = result.failures[0].error;
        const summaryPrefix =
          result.applied > 0
            ? `Se guardaron ${result.applied} contactos, pero ${result.failures.length} fallaron. `
            : '';
        setErrorMessage(`${summaryPrefix}${firstError}`);
        return false;
      } else {
        setGoogleTokenExpired(false);
        setGoogleConflictDetected(false);
        if (hasHomonymContacts(contactsAfterPush)) {
          setGoogleSyncWarning(
            'Se sincronizaron los cambios sin modificar nombres. Como tenés contactos con el mismo nombre, Google Contacts guarda las relaciones solo por nombre; tu árbol en la nube mantiene cada vínculo por ID.',
          );
        }
        showToast(
          `Se sincronizaron ${result.applied} ${result.applied === 1 ? 'contacto' : 'contactos'} con Google Contacts.`,
        );
        return true;
      }
    } finally {
      setIsPushingGoogle(false);
    }
  }

  async function handleImportVCardFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }

    if (file.size > MAX_VCARD_FILE_BYTES) {
      setErrorMessage('El archivo .vcf supera el límite máximo permitido de 25 MB.');
      return;
    }

    setErrorMessage('');
    try {
      const text = await file.text();
      const parsedContacts = parseVCardText(text);
      if (parsedContacts.length === 0) {
        setErrorMessage('No se encontraron contactos válidos en el archivo .vcf seleccionado.');
        return;
      }
      loadContactsIntoGraph(parsedContacts, 'vcard');
      setStatusMessage(`Se importaron ${parsedContacts.length} contactos desde ${file.name}.`);
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'No se pudo leer el archivo .vcf seleccionado.',
      );
    }
  }

  function triggerVCardDownload(vcardText: string, statusSuffix = '') {
    if (typeof URL.createObjectURL !== 'function') {
      setStatusMessage(`Se prepararon ${contacts.length} tarjetas en formato .vcf.${statusSuffix}`);
      return;
    }
    const blob = new Blob([vcardText], { type: 'text/vcard;charset=utf-8' });
    const downloadUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = downloadUrl;
    link.download = 'contacts-tree.vcf';
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(downloadUrl);
    setStatusMessage(
      `Se exportaron ${contacts.length} contactos a contacts-tree.vcf.${statusSuffix}`,
    );
  }

  function handleExportVCard() {
    if (contacts.length === 0 || isExportingVCard) {
      return;
    }

    const hasRemotePhotosToEmbed = contacts.some(
      (contact) => !contact.photoRemoved && !contact.photoBase64 && Boolean(contact.photoUrl),
    );
    if (!hasRemotePhotosToEmbed) {
      const vcardText = exportContactsToVCard(contacts);
      triggerVCardDownload(vcardText);
      return;
    }

    setErrorMessage('');
    setIsExportingVCard(true);
    void exportContactsToVCardWithPhotos(contacts, {
      resolvePhotoUrlToBase64: async (photoUrl) => {
        const cropped = await fetchAndCropRemotePhoto(photoUrl, {
          cropPhoto,
          targetSize: PHOTO_MAX_DIMENSION,
        });
        return cropped.dataUrl;
      },
    })
      .then((result) => {
        let statusSuffix = '';
        if (result.embeddedRemotePhotos > 0 && result.failedRemotePhotos === 0) {
          statusSuffix = ` (${result.embeddedRemotePhotos} ${result.embeddedRemotePhotos === 1 ? 'foto incrustada' : 'fotos incrustadas'}).`;
        } else if (result.failedRemotePhotos > 0) {
          statusSuffix = ` (${result.embeddedRemotePhotos} ${result.embeddedRemotePhotos === 1 ? 'foto incrustada' : 'fotos incrustadas'}; ${result.failedRemotePhotos} ${result.failedRemotePhotos === 1 ? 'no se pudo descargar' : 'no se pudieron descargar'}).`;
        }
        triggerVCardDownload(result.vcardText, statusSuffix);
      })
      .catch((error) => {
        setErrorMessage(
          error instanceof Error ? error.message : 'No se pudo generar el archivo .vcf.',
        );
      })
      .finally(() => {
        setIsExportingVCard(false);
      });
  }

  return {
    googleClientId,
    effectiveGoogleClientId,
    isGoogleClientIdConfigured,
    setGoogleClientId,
    isConnectingGoogle,
    isPushingGoogle,
    isResyncConfirmOpen,
    isExportingVCard,
    isUploadingPhoto: photoPipeline.isUploadingPhoto,
    setIsUploadingPhoto: photoPipeline.setIsUploadingPhoto,
    isPromotingPhotos: photoPipeline.isPromotingPhotos,
    bulkPromoteProgress: photoPipeline.bulkPromoteProgress,
    profileOnlyPhotosCount,
    googleTokenExpired,
    setGoogleTokenExpired,
    googleConflictDetected,
    setGoogleConflictDetected,
    googleSyncWarning,
    setGoogleSyncWarning,
    activePhotoStore,
    pendingDiffs,
    pendingDiffsById,
    pendingContactIds,
    clearGoogleDriveCache,
    resetGoogleSyncFlags,
    signOutGoogleSession,
    handleConnectGoogle,
    handleRequestResyncGoogle,
    handleCancelResyncConfirm,
    handleConfirmResyncAnyway,
    handleConfirmPushThenResync,
    handleReconnectGoogle,
    handlePushGoogleDiffs,
    handleImportVCardFile,
    handleExportVCard,
    handleUpdateContactPhoto: photoPipeline.handleUpdateContactPhoto,
    handleProcessContactPhotoFile: photoPipeline.handleProcessContactPhotoFile,
    handlePromoteProfilePhoto: photoPipeline.handlePromoteProfilePhoto,
    handlePromoteAllProfilePhotos: photoPipeline.handlePromoteAllProfilePhotos,
    handleRemoveContactPhoto: photoPipeline.handleRemoveContactPhoto,
  };
}
