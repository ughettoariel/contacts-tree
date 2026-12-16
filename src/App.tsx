import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  InMemoryPhotoStore,
  sanitizeContactPhotoBase64,
  sanitizeContactPhotoUrl,
  type PhotoStore,
  type StoredContactGraph,
  type VerifiedSocialLinksMap,
} from './adapters';
import { CloudAccountCard, useCloudGraph, type UseCloudGraphOptions } from './auth';
import {
  computeAutoPositions,
  computeCoupleBranchGeometry,
  computePendingDiffs,
  computeTreeLayout,
  exportContactsToVCard,
  findCoupleBranches,
  getContactFullName,
  getContactInitials,
  getRelationInfo,
  inferEdgesFromRelations,
  parseVCardText,
  removeBidirectionalEdge,
  syncRelationsFromEdges,
  upsertBidirectionalEdge,
  type Contact,
  type NodePositionMap,
  type RelationCategory,
  type RelationshipEdge,
} from './core';
import {
  applyGoogleDiffs,
  archiveAndUploadContactPhoto,
  ContactPhotoEditor,
  createGoogleDrivePhotoStore,
  cropImageToSquareJpeg,
  extractImageFileFromClipboard,
  isGoogleEtagConflictError,
  isGoogleTokenExpiredError,
  pullGoogleContacts,
  RelationshipEditor,
  requestGoogleAccessToken,
  signOutGoogle,
  type BidirectionalLinkItem,
  type CroppedContactPhoto,
  type SaveRelationshipPayload,
} from './integrations';

type LayoutMode = 'graph' | 'tree';
type TrayFilter = 'unlinked' | 'all';
type AccountSource = 'google' | 'vcard' | 'cloud' | null;

export interface AppProps {
  cloudOptions?: UseCloudGraphOptions;
  photoStore?: PhotoStore;
  cropPhoto?: (blob: Blob) => Promise<CroppedContactPhoto>;
}

const GOOGLE_CLIENT_ID_STORAGE_KEY = 'contacts-tree:google-client-id';

const EDGE_COLORS: Record<RelationCategory, string> = {
  partner: '#c23b5a',
  family: '#0f766e',
  work: '#2347d5',
  social: '#b45309',
  custom: '#64748b',
};

const AVATAR_PALETTE = ['#0f766e', '#2347d5', '#9a3412', '#6d28d9', '#be123c', '#334155'];

function readInitialGoogleClientId(): string {
  const envClientId = String(import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '').trim();
  if (envClientId) {
    return envClientId;
  }
  try {
    return window.localStorage.getItem(GOOGLE_CLIENT_ID_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function getAvatarColor(contactId: string): string {
  let hash = 0;
  for (let index = 0; index < contactId.length; index += 1) {
    hash = (hash * 31 + contactId.charCodeAt(index)) % AVATAR_PALETTE.length;
  }
  return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
}

function getContactAvatarSrc(contact: Contact | null | undefined): string | null {
  if (!contact || contact.photoRemoved) {
    return null;
  }
  return (
    sanitizeContactPhotoBase64(contact.photoBase64) ?? sanitizeContactPhotoUrl(contact.photoUrl)
  );
}

function matchesSearchQuery(contact: Contact, normalizedQuery: string): boolean {
  if (!normalizedQuery) {
    return true;
  }
  const searchableFields = [
    getContactFullName(contact),
    contact.nickname,
    contact.organizationName,
    contact.jobTitle,
    contact.notes,
  ];
  return searchableFields.some((field) => field.toLowerCase().includes(normalizedQuery));
}

export function App({ cloudOptions, photoStore: injectedPhotoStore, cropPhoto }: AppProps = {}) {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [baselineContacts, setBaselineContacts] = useState<Contact[]>([]);
  const [edges, setEdges] = useState<RelationshipEdge[]>([]);
  const [positions, setPositions] = useState<NodePositionMap>({});
  const [socialLinks, setSocialLinks] = useState<VerifiedSocialLinksMap>({});
  const [activeSource, setActiveSource] = useState<AccountSource>(null);
  const [selectedContactId, setSelectedContactId] = useState<string>('');
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('graph');
  const [coupleBranchesEnabled, setCoupleBranchesEnabled] = useState(true);
  const [trayFilter, setTrayFilter] = useState<TrayFilter>('unlinked');
  const [searchQuery, setSearchQuery] = useState('');
  const [googleClientId, setGoogleClientId] = useState<string>(() => readInitialGoogleClientId());
  const [isConnectingGoogle, setIsConnectingGoogle] = useState(false);
  const [isPushingGoogle, setIsPushingGoogle] = useState(false);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [googleTokenExpired, setGoogleTokenExpired] = useState(false);
  const [googleConflictDetected, setGoogleConflictDetected] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [statusMessage, setStatusMessage] = useState('');

  const searchInputId = useId();
  const googleClientInputId = useId();
  const googleHintId = useId();
  const vcardInputRef = useRef<HTMLInputElement | null>(null);
  const canvasViewportRef = useRef<HTMLDivElement | null>(null);

  const fallbackPhotoStore = useMemo(() => new InMemoryPhotoStore(), []);
  const googleDrivePhotoStore = useMemo(
    () => createGoogleDrivePhotoStore(googleClientId.trim()),
    [googleClientId],
  );
  const activePhotoStore: PhotoStore =
    injectedPhotoStore ??
    (activeSource === 'google' ? googleDrivePhotoStore : fallbackPhotoStore);
  const activeCropPhoto = cropPhoto ?? cropImageToSquareJpeg;

  const hasContacts = contacts.length > 0;

  const contactsById = useMemo(
    () => new Map(contacts.map((contact) => [contact.id, contact])),
    [contacts],
  );

  const pendingDiffs = useMemo(
    () => computePendingDiffs(contacts, baselineContacts),
    [contacts, baselineContacts],
  );

  const pendingDiffsById = useMemo(
    () => new Map(pendingDiffs.map((diff) => [diff.id, diff])),
    [pendingDiffs],
  );

  const linkedContactIds = useMemo(() => {
    const linked = new Set<string>();
    for (const edge of edges) {
      linked.add(edge.fromId);
      linked.add(edge.toId);
    }
    return linked;
  }, [edges]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const matchingIds = useMemo(() => {
    if (!normalizedQuery) {
      return null;
    }
    return new Set(
      contacts
        .filter((contact) => matchesSearchQuery(contact, normalizedQuery))
        .map((contact) => contact.id),
    );
  }, [contacts, normalizedQuery]);

  const visibleGraph = useMemo(() => {
    if (!hasContacts) {
      return { contacts: [] as Contact[], edges: [] as RelationshipEdge[], positions: {} };
    }

    if (layoutMode === 'tree') {
      const treePositions = computeTreeLayout(contacts, edges, selectedContactId);
      const visibleIds = new Set(Object.keys(treePositions));
      return {
        contacts: contacts.filter((contact) => visibleIds.has(contact.id)),
        edges: edges.filter((edge) => visibleIds.has(edge.fromId) && visibleIds.has(edge.toId)),
        positions: treePositions,
      };
    }

    const graphContacts = contacts.filter((contact) => linkedContactIds.has(contact.id));
    const graphPositions = computeAutoPositions(graphContacts, edges, positions);

    return {
      contacts: graphContacts,
      edges,
      positions: graphPositions,
    };
  }, [contacts, edges, hasContacts, layoutMode, linkedContactIds, positions, selectedContactId]);

  const canvasBounds = useMemo(() => {
    const coordinates = visibleGraph.contacts
      .map((contact) => visibleGraph.positions[contact.id])
      .filter((position): position is { x: number; y: number } => Boolean(position));

    if (coordinates.length === 0) {
      return { minX: 0, minY: 0, width: 940, height: 590 };
    }

    const rawMinX = Math.min(...coordinates.map((point) => point.x));
    const rawMaxX = Math.max(...coordinates.map((point) => point.x));
    const rawMinY = Math.min(...coordinates.map((point) => point.y));
    const rawMaxY = Math.max(...coordinates.map((point) => point.y));

    const minX = rawMinX - 110;
    const minY = rawMinY - 65;
    const width = Math.max(760, rawMaxX - rawMinX + 220);
    const height = Math.max(460, rawMaxY - rawMinY + 130);

    return { minX, minY, width, height };
  }, [visibleGraph]);

  const coupleRenderData = useMemo(() => {
    if (!coupleBranchesEnabled) {
      return { geometries: [], consumedEdgeIds: new Set<string>() };
    }
    const result = findCoupleBranches(visibleGraph.contacts, visibleGraph.edges);
    const geometries = result.branches
      .map((branch) =>
        computeCoupleBranchGeometry(branch, visibleGraph.positions, selectedContactId),
      )
      .filter((geometry): geometry is NonNullable<typeof geometry> => Boolean(geometry));
    return { geometries, consumedEdgeIds: result.consumedEdgeIds };
  }, [coupleBranchesEnabled, visibleGraph, selectedContactId]);

  const trayContacts = useMemo(() => {
    const baseList =
      trayFilter === 'unlinked'
        ? contacts.filter((contact) => !linkedContactIds.has(contact.id))
        : contacts;

    if (!matchingIds) {
      return baseList;
    }
    return baseList.filter((contact) => matchingIds.has(contact.id));
  }, [contacts, linkedContactIds, matchingIds, trayFilter]);

  const selectedContact = contactsById.get(selectedContactId) ?? contacts[0] ?? null;
  const selectedContactAvatarSrc = getContactAvatarSrc(selectedContact);
  const selectedContactPendingDiff = selectedContact
    ? (pendingDiffsById.get(selectedContact.id) ?? null)
    : null;

  const selectedBidirectionalLinks: BidirectionalLinkItem[] = useMemo(() => {
    if (!selectedContact) {
      return [];
    }
    return edges
      .filter((edge) => edge.fromId === selectedContact.id || edge.toId === selectedContact.id)
      .map((edge) => {
        const isOrigin = edge.fromId === selectedContact.id;
        const otherId = isOrigin ? edge.toId : edge.fromId;
        const otherContact = contactsById.get(otherId);
        if (!otherContact) {
          return null;
        }
        const forwardKey = isOrigin ? edge.fromLabel : edge.toLabel;
        const inverseKey = isOrigin ? edge.toLabel : edge.fromLabel;
        return {
          edgeId: edge.id,
          otherId,
          otherName: getContactFullName(otherContact),
          otherGivenName: otherContact.givenName || getContactFullName(otherContact),
          forwardKey,
          inverseKey,
          forwardLabel: getRelationInfo(forwardKey).label,
          inverseLabel: getRelationInfo(inverseKey).label,
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
  }, [contactsById, edges, selectedContact]);

  useEffect(() => {
    const viewport = canvasViewportRef.current;
    if (!viewport || viewport.scrollWidth <= viewport.clientWidth) {
      return;
    }
    viewport.scrollLeft = Math.round((viewport.scrollWidth - viewport.clientWidth) / 2);
  }, [layoutMode, contacts.length]);

  const handleRemoteGraphLoaded = useCallback(
    (graph: StoredContactGraph, meta: { initialized: boolean }) => {
      setSocialLinks(graph.socialLinks);
      if (graph.contacts.length === 0) {
        if (meta.initialized) {
          setStatusMessage('Grafo inicializado en Firestore sin contactos.');
        }
        return;
      }

      const resolvedEdges =
        graph.edges.length > 0 ? graph.edges : inferEdgesFromRelations(graph.contacts);
      const syncedContacts = syncRelationsFromEdges(graph.contacts, resolvedEdges);
      const linkedIds = new Set<string>();
      for (const edge of resolvedEdges) {
        linkedIds.add(edge.fromId);
        linkedIds.add(edge.toId);
      }
      const resolvedPositions = computeAutoPositions(
        syncedContacts.filter((contact) => linkedIds.has(contact.id)),
        resolvedEdges,
        graph.positions,
      );
      const firstConnected = syncedContacts.find((contact) => linkedIds.has(contact.id));

      setContacts(syncedContacts);
      setBaselineContacts(syncedContacts);
      setEdges(resolvedEdges);
      setPositions(resolvedPositions);
      setActiveSource('cloud');
      setSelectedContactId(firstConnected?.id ?? syncedContacts[0]?.id ?? '');
      setTrayFilter(resolvedEdges.length > 0 ? 'unlinked' : 'all');
      setSearchQuery('');
      setErrorMessage('');
      setGoogleTokenExpired(false);
      setGoogleConflictDetected(false);
      setStatusMessage(`Se cargaron ${syncedContacts.length} contactos desde Firebase.`);
    },
    [],
  );

  const cloud = useCloudGraph({
    ...cloudOptions,
    onRemoteGraphLoaded: handleRemoteGraphLoaded,
  });

  const activePhotoUserId = cloud.user?.uid ?? 'google-session';

  function loadContactsIntoGraph(rawContacts: Contact[], source: 'google' | 'vcard') {
    const sanitizedRawContacts = rawContacts.map((contact) => ({
      ...contact,
      photoUrl: sanitizeContactPhotoUrl(contact.photoUrl),
      photoBase64: sanitizeContactPhotoBase64(contact.photoBase64),
    }));
    const inferredEdges = inferEdgesFromRelations(sanitizedRawContacts);
    const syncedContacts = syncRelationsFromEdges(sanitizedRawContacts, inferredEdges);
    const linkedIds = new Set<string>();
    for (const edge of inferredEdges) {
      linkedIds.add(edge.fromId);
      linkedIds.add(edge.toId);
    }
    const initialPositions = computeAutoPositions(
      syncedContacts.filter((contact) => linkedIds.has(contact.id)),
      inferredEdges,
    );
    const firstConnected = syncedContacts.find((contact) => linkedIds.has(contact.id));

    setContacts(syncedContacts);
    setBaselineContacts(source === 'google' ? sanitizedRawContacts : syncedContacts);
    setEdges(inferredEdges);
    setPositions(initialPositions);
    setActiveSource(source);
    setSelectedContactId(firstConnected?.id ?? syncedContacts[0]?.id ?? '');
    setTrayFilter(inferredEdges.length > 0 ? 'unlinked' : 'all');
    setSearchQuery('');
    setErrorMessage('');
    setGoogleTokenExpired(false);
    setGoogleConflictDetected(false);
    void cloud.saveGraph({
      contacts: syncedContacts,
      edges: inferredEdges,
      positions: initialPositions,
      socialLinks,
    });
  }

  async function handleConnectGoogle(
    event?: React.FormEvent<HTMLFormElement>,
    options: { forceConsent?: boolean } = {},
  ) {
    event?.preventDefault();
    const trimmedClientId = googleClientId.trim();
    if (!trimmedClientId) {
      setErrorMessage('Ingresá tu Google OAuth Client ID antes de conectar Google Contacts.');
      return;
    }

    setErrorMessage('');
    setIsConnectingGoogle(true);
    try {
      try {
        window.localStorage.setItem(GOOGLE_CLIENT_ID_STORAGE_KEY, trimmedClientId);
      } catch {
        // Ignore storage write errors in restricted browsing modes.
      }
      await requestGoogleAccessToken(trimmedClientId, {
        prompt: options.forceConsent || activeSource !== 'google' ? 'consent' : '',
      });
      const pulledContacts = await pullGoogleContacts(trimmedClientId);
      if (pulledContacts.length === 0) {
        setErrorMessage('Tu cuenta de Google no devolvió contactos.');
        return;
      }
      loadContactsIntoGraph(pulledContacts, 'google');
      setStatusMessage(`Se sincronizaron ${pulledContacts.length} contactos desde Google Contacts.`);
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

  async function handleReconnectGoogle() {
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

  async function handlePushGoogleDiffs() {
    if (pendingDiffs.length === 0 || activeSource !== 'google') {
      return;
    }
    const trimmedClientId = googleClientId.trim();
    if (!trimmedClientId) {
      setErrorMessage('Ingresá tu Google OAuth Client ID antes de guardar cambios en Google.');
      return;
    }

    setErrorMessage('');
    setGoogleConflictDetected(false);
    setIsPushingGoogle(true);
    try {
      const result = await applyGoogleDiffs(pendingDiffs, contacts, trimmedClientId, {
        photoStore: activePhotoStore,
        userId: activePhotoUserId,
      });

      if (result.appliedIds.length > 0) {
        const remapId = (id: string) => result.createdIdMap.get(id) ?? id;
        const nextContacts = contacts.map((contact) => {
          const updated = result.updatedContactsById.get(contact.id);
          return updated ?? contact;
        });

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

        setContacts(nextContacts);
        setBaselineContacts(nextBaseline);
        setEdges(nextEdges);
        setPositions(nextPositions);
        if (result.createdIdMap.has(selectedContactId)) {
          setSelectedContactId(remapId(selectedContactId));
        }

        void cloud.saveGraph({
          contacts: nextContacts,
          edges: nextEdges,
          positions: nextPositions,
          socialLinks,
        });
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
      } else {
        setGoogleTokenExpired(false);
        setGoogleConflictDetected(false);
        setStatusMessage(
          `Se sincronizaron ${result.applied} ${result.applied === 1 ? 'contacto' : 'contactos'} con Google Contacts.`,
        );
      }
    } finally {
      setIsPushingGoogle(false);
    }
  }

  function handleSaveRelationship(payload: SaveRelationshipPayload) {
    if (!selectedContact) {
      return;
    }

    const result = upsertBidirectionalEdge(contacts, edges, {
      fromId: selectedContact.id,
      toId: payload.targetId,
      fromLabel: payload.fromLabel,
      toLabel: payload.toLabel,
      edgeId: payload.edgeId,
    });
    if (!result.edge) {
      return;
    }

    const linkedIds = new Set<string>();
    for (const edge of result.edges) {
      linkedIds.add(edge.fromId);
      linkedIds.add(edge.toId);
    }
    const nextPositions = computeAutoPositions(
      result.contacts.filter((contact) => linkedIds.has(contact.id)),
      result.edges,
      positions,
    );

    setContacts(result.contacts);
    setEdges(result.edges);
    setPositions(nextPositions);
    setErrorMessage('');
    setStatusMessage(
      activeSource === 'google'
        ? 'Vínculo bidireccional guardado en ambas tarjetas. Quedó pendiente para sincronizar con Google.'
        : 'Vínculo bidireccional guardado en ambas tarjetas.',
    );

    void cloud.saveGraph({
      contacts: result.contacts,
      edges: result.edges,
      positions: nextPositions,
      socialLinks,
    });
  }

  function handleDeleteRelationship(edgeId: string) {
    const result = removeBidirectionalEdge(contacts, edges, edgeId);
    if (!result.edge) {
      return;
    }

    setContacts(result.contacts);
    setEdges(result.edges);
    setErrorMessage('');
    setStatusMessage(
      activeSource === 'google'
        ? 'Vínculo bidireccional eliminado de ambas tarjetas. Quedó pendiente para sincronizar con Google.'
        : 'Vínculo bidireccional eliminado de ambas tarjetas.',
    );

    void cloud.saveGraph({
      contacts: result.contacts,
      edges: result.edges,
      positions,
      socialLinks,
    });
  }

  const handleContactPhotoFile = useCallback(
    async (file: File) => {
      if (!selectedContact) {
        return;
      }

      setErrorMessage('');
      setIsUploadingPhoto(true);
      let cropped: CroppedContactPhoto | null = null;
      try {
        cropped = await activeCropPhoto(file);
        const result = await archiveAndUploadContactPhoto({
          contact: selectedContact,
          photoBytes: cropped.bytes,
          photoDataUrl: cropped.dataUrl,
          width: cropped.width,
          height: cropped.height,
          userId: activePhotoUserId,
          photoStore: activePhotoStore,
          clientId: googleClientId.trim(),
          uploadToGoogle: activeSource === 'google',
        });

        const nextContacts = contacts.map((contact) =>
          contact.id === selectedContact.id ? result.updatedContact : contact,
        );
        setContacts(nextContacts);

        if (result.uploadedToGoogle) {
          setBaselineContacts((previous) =>
            previous.map((contact) =>
              contact.id === selectedContact.id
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
          setStatusMessage('Foto recortada a 512×512 JPEG y guardada en la ficha.');
        }

        void cloud.saveGraph({
          contacts: nextContacts,
          edges,
          positions,
          socialLinks,
        });
      } catch (error) {
        if (cropped && isGoogleTokenExpiredError(error)) {
          const pendingContact: Contact = {
            ...selectedContact,
            photoBase64: cropped.dataUrl,
            photoRemoved: false,
          };
          const nextContacts = contacts.map((contact) =>
            contact.id === selectedContact.id ? pendingContact : contact,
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
      cloud,
      contacts,
      edges,
      googleClientId,
      positions,
      selectedContact,
      socialLinks,
    ],
  );

  function handleRemoveContactPhoto() {
    if (!selectedContact) {
      return;
    }

    const updatedContact: Contact = {
      ...selectedContact,
      photoUrl: null,
      photoBase64: null,
      photoRemoved: true,
    };
    const nextContacts = contacts.map((contact) =>
      contact.id === selectedContact.id ? updatedContact : contact,
    );
    setContacts(nextContacts);
    setErrorMessage('');
    setStatusMessage(
      activeSource === 'google'
        ? 'Foto marcada para quitar. Sincronizá con Google para aplicarlo.'
        : 'Foto eliminada de la ficha.',
    );

    void cloud.saveGraph({
      contacts: nextContacts,
      edges,
      positions,
      socialLinks,
    });
  }

  useEffect(() => {
    if (!selectedContact) {
      return;
    }

    function handleWindowPaste(event: ClipboardEvent) {
      const imageFile = extractImageFileFromClipboard(event.clipboardData);
      if (!imageFile) {
        return;
      }
      event.preventDefault();
      void handleContactPhotoFile(imageFile);
    }

    window.addEventListener('paste', handleWindowPaste);
    return () => {
      window.removeEventListener('paste', handleWindowPaste);
    };
  }, [handleContactPhotoFile, selectedContact]);

  async function handleImportVCardFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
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
    } catch {
      setErrorMessage('No se pudo leer el archivo .vcf seleccionado.');
    }
  }

  function handleExportVCard() {
    if (!hasContacts) {
      return;
    }
    const vcardText = exportContactsToVCard(contacts);
    if (typeof URL.createObjectURL !== 'function') {
      setStatusMessage(`Se prepararon ${contacts.length} tarjetas en formato .vcf.`);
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
    setStatusMessage(`Se exportaron ${contacts.length} contactos a contacts-tree.vcf.`);
  }

  function handleDisconnect() {
    if (activeSource === 'google') {
      signOutGoogle();
      googleDrivePhotoStore.clearCache();
    }
    if (cloud.user) {
      void cloud.signOut();
    }
    setContacts([]);
    setBaselineContacts([]);
    setEdges([]);
    setPositions({});
    setSocialLinks({});
    setActiveSource(null);
    setSelectedContactId('');
    setSearchQuery('');
    setErrorMessage('');
    setGoogleTokenExpired(false);
    setGoogleConflictDetected(false);
    cloud.clearCloudError();
    setStatusMessage('Cuenta desconectada.');
  }

  const sourceLabel =
    activeSource === 'google'
      ? 'Google Contacts'
      : activeSource === 'vcard'
        ? 'Apple vCard'
        : activeSource === 'cloud'
          ? 'Firebase Firestore'
          : null;

  const activeErrorMessage = errorMessage || cloud.cloudError;

  return (
    <div className="app-shell">
      <a href="#contenido-principal" className="skip-link visually-hidden">
        Saltar al contenido principal
      </a>

      <input
        ref={vcardInputRef}
        type="file"
        accept=".vcf,.vcard,text/vcard"
        className="visually-hidden"
        aria-label="Seleccionar archivo Apple vCard"
        onChange={(event) => {
          void handleImportVCardFile(event);
        }}
      />

      <header className="topbar">
        <div className="topbar-brand">
          <img
            src="/icons/icon.svg"
            alt=""
            width={32}
            height={32}
            className="brand-mark"
          />
          <div>
            <h1 className="brand-title">Contacts Tree</h1>
            <div className="brand-meta">
              <span>{contacts.length} contactos</span>
              {sourceLabel ? <span className="source-pill">{sourceLabel}</span> : null}
              {activeSource === 'google' && pendingDiffs.length > 0 ? (
                <span className="source-pill pending-pill">
                  {pendingDiffs.length}{' '}
                  {pendingDiffs.length === 1 ? 'pendiente' : 'pendientes'}
                </span>
              ) : null}
              {cloud.user ? (
                <span className="source-pill cloud-pill-connected">
                  {cloud.syncState === 'saving'
                    ? 'Guardando…'
                    : cloud.user.displayName || cloud.user.email || 'Nube activa'}
                </span>
              ) : null}
            </div>
          </div>
        </div>

        {hasContacts ? (
          <>
            <search className="topbar-search">
              <label htmlFor={searchInputId} className="visually-hidden">
                Buscar contacto por nombre o empresa
              </label>
              <input
                id={searchInputId}
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Buscar por nombre o empresa"
              />
            </search>

            <div className="topbar-controls">
              <fieldset className="segmented" aria-label="Vista del mapa">
                <legend className="visually-hidden">Vista del mapa</legend>
                <label className="segmented-option">
                  <input
                    type="radio"
                    name="layout-mode"
                    value="graph"
                    checked={layoutMode === 'graph'}
                    onChange={() => {
                      setLayoutMode('graph');
                      setStatusMessage('Vista cambiada a grafo completo.');
                    }}
                  />
                  <span>Grafo</span>
                </label>
                <label className="segmented-option">
                  <input
                    type="radio"
                    name="layout-mode"
                    value="tree"
                    checked={layoutMode === 'tree'}
                    onChange={() => {
                      setLayoutMode('tree');
                      setStatusMessage('Vista cambiada a árbol enfocado.');
                    }}
                  />
                  <span>Árbol</span>
                </label>
              </fieldset>

              <button
                type="button"
                className={`btn ${coupleBranchesEnabled ? 'btn-active' : ''}`}
                aria-pressed={coupleBranchesEnabled}
                onClick={() => {
                  const nextValue = !coupleBranchesEnabled;
                  setCoupleBranchesEnabled(nextValue);
                  setStatusMessage(
                    nextValue
                      ? 'Ramas de parejas activadas.'
                      : 'Mostrando vínculos directos entre parejas e hijos.',
                  );
                }}
              >
                {coupleBranchesEnabled ? 'Parejas: ramas' : 'Parejas: directas'}
              </button>

              {activeSource === 'google' ? (
                <>
                  {pendingDiffs.length > 0 ? (
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={isPushingGoogle || isConnectingGoogle}
                      onClick={() => {
                        void handlePushGoogleDiffs();
                      }}
                    >
                      {isPushingGoogle
                        ? 'Guardando en Google…'
                        : `Guardar en Google (${pendingDiffs.length})`}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="btn"
                    disabled={isConnectingGoogle || isPushingGoogle}
                    onClick={() => {
                      void handleConnectGoogle();
                    }}
                  >
                    {isConnectingGoogle ? 'Sincronizando…' : 'Sincronizar'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn"
                  onClick={() => vcardInputRef.current?.click()}
                >
                  Importar .vcf
                </button>
              )}

              <button
                type="button"
                className={activeSource === 'google' && pendingDiffs.length > 0 ? 'btn' : 'btn btn-primary'}
                onClick={handleExportVCard}
              >
                Exportar .vcf
              </button>

              <button type="button" className="btn" onClick={handleDisconnect}>
                Desconectar
              </button>
            </div>
          </>
        ) : null}
      </header>

      {activeErrorMessage ? (
        <div role="alert" className="error-banner">
          <span>{activeErrorMessage}</span>
          <div className="banner-actions">
            {googleTokenExpired && activeSource === 'google' ? (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={isConnectingGoogle}
                onClick={() => {
                  void handleReconnectGoogle();
                }}
              >
                {isConnectingGoogle ? 'Reconectando…' : 'Reconectar con Google'}
              </button>
            ) : null}
            {googleConflictDetected && activeSource === 'google' ? (
              <button
                type="button"
                className="btn btn-sm"
                disabled={isConnectingGoogle}
                onClick={() => {
                  void handleConnectGoogle();
                }}
              >
                Recargar desde Google
              </button>
            ) : null}
            <button
              type="button"
              className="btn-inline"
              onClick={() => {
                setErrorMessage('');
                setGoogleConflictDetected(false);
                cloud.clearCloudError();
              }}
            >
              Cerrar
            </button>
          </div>
        </div>
      ) : null}

      {!hasContacts ? (
        <main id="contenido-principal" tabIndex={-1} className="connect-stage">
          <div className="connect-shell">
            <div className="connect-intro">
              <h2 className="connect-heading">Conectá tus cuentas</h2>
              <p className="connect-copy">
                Iniciá sesión con Google en Firebase Spark para guardar tu grafo privado, conectá
                Google Contacts o importá un archivo Apple vCard (<code>.vcf</code>) con tus
                contactos reales.
              </p>
            </div>

            <CloudAccountCard cloud={cloud} />

            <div className="connect-grid">
              <section className="connect-card" aria-labelledby="google-connect-heading">
                <h3 id="google-connect-heading" className="connect-card-title">
                  Google Contacts y Drive
                </h3>
                <p className="muted-text">
                  Iniciá sesión con Google People API y Google Drive (<code>drive.file</code>) para
                  sincronizar vínculos bidireccionales y archivar fotos recortadas a 512×512 JPEG en
                  tu propia cuenta.
                </p>

                <form
                  className="connect-form"
                  onSubmit={(event) => {
                    void handleConnectGoogle(event);
                  }}
                >
                  <label htmlFor={googleClientInputId} className="field-label">
                    Google OAuth Client ID
                  </label>
                  <p id={googleHintId} className="field-hint">
                    El token de acceso queda solo en memoria y nunca se guarda en{' '}
                    <code>localStorage</code>. También podés definir{' '}
                    <code>VITE_GOOGLE_CLIENT_ID</code> en tu entorno.
                  </p>
                  <input
                    id={googleClientInputId}
                    type="text"
                    className="field-input"
                    value={googleClientId}
                    onChange={(event) => setGoogleClientId(event.target.value)}
                    aria-describedby={googleHintId}
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder="1234567890-xxxx.apps.googleusercontent.com"
                  />
                  <button
                    type="submit"
                    className="btn btn-primary btn-full"
                    disabled={isConnectingGoogle}
                  >
                    {isConnectingGoogle ? 'Conectando…' : 'Conectar Google Contacts'}
                  </button>
                </form>
              </section>

              <section className="connect-card" aria-labelledby="apple-connect-heading">
                <h3 id="apple-connect-heading" className="connect-card-title">
                  Apple Contacts / iCloud (.vcf)
                </h3>
                <p className="muted-text">
                  Importá tu exportación <code>.vcf</code> de iCloud o la app Contactos de macOS e
                  iOS conservando <code>X-ABRELATEDNAMES</code> y etiquetas personalizadas.
                </p>
                <div className="connect-card-actions">
                  <button
                    type="button"
                    className="btn btn-full"
                    onClick={() => vcardInputRef.current?.click()}
                  >
                    Importar archivo .vcf
                  </button>
                </div>
              </section>
            </div>
          </div>
        </main>
      ) : (
        <div className="workspace">
          <aside className="tray" aria-label="Bandeja de agenda">
            <div className="tray-header">
              <h2 className="panel-heading">Agenda</h2>
              <span className="count-badge">{trayContacts.length}</span>
            </div>

            <fieldset className="segmented segmented-full" aria-label="Filtro de agenda">
              <legend className="visually-hidden">Filtro de agenda</legend>
              <label className="segmented-option">
                <input
                  type="radio"
                  name="tray-filter"
                  value="unlinked"
                  checked={trayFilter === 'unlinked'}
                  onChange={() => setTrayFilter('unlinked')}
                />
                <span>Libres</span>
              </label>
              <label className="segmented-option">
                <input
                  type="radio"
                  name="tray-filter"
                  value="all"
                  checked={trayFilter === 'all'}
                  onChange={() => setTrayFilter('all')}
                />
                <span>Todos</span>
              </label>
            </fieldset>

            <p className="muted-text">
              {trayFilter === 'unlinked'
                ? 'Contactos sin vínculos detectados todavía.'
                : 'Todos los contactos cargados desde tu cuenta.'}
            </p>

            {trayContacts.length > 0 ? (
              <ul className="tray-list" role="list">
                {trayContacts.map((contact) => {
                  const contactName = getContactFullName(contact);
                  const isSelected = contact.id === selectedContact?.id;
                  const hasPending = pendingDiffsById.has(contact.id);
                  const avatarSrc = getContactAvatarSrc(contact);
                  return (
                    <li key={contact.id}>
                      <button
                        type="button"
                        className={`tray-card ${isSelected ? 'is-selected' : ''} ${hasPending ? 'is-pending' : ''}`}
                        aria-pressed={isSelected}
                        onClick={() => setSelectedContactId(contact.id)}
                      >
                        {avatarSrc ? (
                          <img
                            src={avatarSrc}
                            alt=""
                            width={34}
                            height={34}
                            className="avatar-photo-sm"
                          />
                        ) : (
                          <span
                            className="avatar"
                            aria-hidden="true"
                            style={
                              { '--avatar-bg': getAvatarColor(contact.id) } as React.CSSProperties
                            }
                          >
                            {getContactInitials(contact)}
                          </span>
                        )}
                        <span className="tray-card-body">
                          <span className="tray-card-name-row">
                            <span className="tray-card-name">{contactName}</span>
                            {hasPending ? <span className="pending-tag">Pendiente</span> : null}
                          </span>
                          <span className="tray-card-sub">
                            {contact.organizationName || contact.jobTitle || 'Sin organización'}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="empty-state">No hay contactos en este filtro.</p>
            )}
          </aside>

          <main className="canvas-stage" aria-labelledby="contenido-principal">
            <h2 id="contenido-principal" tabIndex={-1} className="visually-hidden">
              Mapa visual de contactos
            </h2>

            {visibleGraph.contacts.length === 0 ? (
              <div className="stage-empty">
                <p className="stage-empty-title">Todavía no hay vínculos en esta cuenta</p>
                <p className="muted-text">
                  Tus {contacts.length} contactos están listos en la Agenda. Elegí cualquier persona
                  para agregar un vínculo o cambiá a vista Árbol.
                </p>
              </div>
            ) : (
              <div className="canvas-viewport" ref={canvasViewportRef}>
                <div className="canvas-board">
                  <svg
                    className="edges-svg"
                    role="img"
                    aria-label={`Red de ${visibleGraph.contacts.length} contactos y ${visibleGraph.edges.length} vínculos`}
                    viewBox={`${canvasBounds.minX} ${canvasBounds.minY} ${canvasBounds.width} ${canvasBounds.height}`}
                    preserveAspectRatio="none"
                  >
                    {coupleRenderData.geometries.map((geometry) => {
                      const isHighlighted = Boolean(
                        selectedContact &&
                          (geometry.branch.partnerA === selectedContact.id ||
                            geometry.branch.partnerB === selectedContact.id ||
                            geometry.branch.childIds.includes(selectedContact.id)),
                      );
                      const stateClass = isHighlighted
                        ? 'is-highlighted'
                        : selectedContact
                          ? 'is-dimmed'
                          : '';
                      const partnerPillWidth = Math.max(58, geometry.partnerLabel.length * 7.6 + 18);
                      const familyPillWidth = Math.max(58, geometry.familyLabel.length * 7.6 + 18);

                      return (
                        <g
                          key={geometry.branch.partnerEdge.id}
                          className={`edge-group ${stateClass}`}
                        >
                          <path
                            d={geometry.partnerPath}
                            stroke={EDGE_COLORS.partner}
                            className="edge-path"
                          />
                          <rect
                            x={geometry.partnerLabelPoint.x - partnerPillWidth / 2}
                            y={geometry.partnerLabelPoint.y - 12}
                            width={partnerPillWidth}
                            height={24}
                            rx={12}
                            className="edge-label-bg"
                          />
                          <text
                            x={geometry.partnerLabelPoint.x}
                            y={geometry.partnerLabelPoint.y}
                            className="edge-label-text"
                          >
                            {geometry.partnerLabel}
                          </text>

                          <path
                            d={geometry.familyPath}
                            stroke={EDGE_COLORS.family}
                            className="edge-path"
                          />
                          <rect
                            x={geometry.familyLabelPoint.x - familyPillWidth / 2}
                            y={geometry.familyLabelPoint.y - 12}
                            width={familyPillWidth}
                            height={24}
                            rx={12}
                            className="edge-label-bg"
                          />
                          <text
                            x={geometry.familyLabelPoint.x}
                            y={geometry.familyLabelPoint.y}
                            className="edge-label-text"
                          >
                            {geometry.familyLabel}
                          </text>

                          <circle
                            cx={geometry.hubPoint.x}
                            cy={geometry.hubPoint.y}
                            r={5.5}
                            className="couple-hub"
                          />
                        </g>
                      );
                    })}

                    {visibleGraph.edges
                      .filter((edge) => !coupleRenderData.consumedEdgeIds.has(edge.id))
                      .map((edge) => {
                        const start = visibleGraph.positions[edge.fromId];
                        const end = visibleGraph.positions[edge.toId];
                        if (!start || !end) {
                          return null;
                        }

                        const deltaX = end.x - start.x;
                        const deltaY = end.y - start.y;
                        const distance = Math.hypot(deltaX, deltaY) || 1;
                        const midX = (start.x + end.x) / 2;
                        const midY = (start.y + end.y) / 2;
                        const curveOffset = Math.min(34, distance * 0.12);
                        const controlX = midX + (-deltaY / distance) * curveOffset;
                        const controlY = midY + (deltaX / distance) * curveOffset;
                        const labelX = 0.25 * start.x + 0.5 * controlX + 0.25 * end.x;
                        const labelY = 0.25 * start.y + 0.5 * controlY + 0.25 * end.y;

                        const activeLabel =
                          selectedContact?.id === edge.toId ? edge.toLabel : edge.fromLabel;
                        const relationInfo = getRelationInfo(activeLabel);
                        const strokeColor = EDGE_COLORS[relationInfo.category];
                        const touchesSelected = Boolean(
                          selectedContact &&
                            (edge.fromId === selectedContact.id ||
                              edge.toId === selectedContact.id),
                        );
                        const stateClass = touchesSelected
                          ? 'is-highlighted'
                          : selectedContact
                            ? 'is-dimmed'
                            : '';
                        const pillWidth = Math.max(58, relationInfo.label.length * 7.6 + 18);

                        return (
                          <g key={edge.id} className={`edge-group ${stateClass}`}>
                            <path
                              d={`M ${start.x} ${start.y} Q ${controlX} ${controlY} ${end.x} ${end.y}`}
                              stroke={strokeColor}
                              className="edge-path"
                            />
                            <rect
                              x={labelX - pillWidth / 2}
                              y={labelY - 12}
                              width={pillWidth}
                              height={24}
                              rx={12}
                              className="edge-label-bg"
                            />
                            <text x={labelX} y={labelY} className="edge-label-text">
                              {relationInfo.label}
                            </text>
                          </g>
                        );
                      })}
                  </svg>

                  <div className="nodes-layer">
                    {visibleGraph.contacts.map((contact) => {
                      const position = visibleGraph.positions[contact.id];
                      if (!position) {
                        return null;
                      }
                      const leftPercent =
                        ((position.x - canvasBounds.minX) / canvasBounds.width) * 100;
                      const topPercent =
                        ((position.y - canvasBounds.minY) / canvasBounds.height) * 100;
                      const isSelected = contact.id === selectedContact?.id;
                      const isDimmed = Boolean(matchingIds && !matchingIds.has(contact.id));
                      const hasPending = pendingDiffsById.has(contact.id);
                      const contactName = getContactFullName(contact);
                      const avatarSrc = getContactAvatarSrc(contact);

                      return (
                        <button
                          key={contact.id}
                          type="button"
                          className={`contact-node ${isSelected ? 'is-selected' : ''} ${isDimmed ? 'is-dimmed' : ''} ${hasPending ? 'is-pending' : ''}`}
                          aria-pressed={isSelected}
                          style={
                            {
                              '--node-x': `${leftPercent}%`,
                              '--node-y': `${topPercent}%`,
                            } as React.CSSProperties
                          }
                          onClick={() => setSelectedContactId(contact.id)}
                        >
                          {avatarSrc ? (
                            <img
                              src={avatarSrc}
                              alt=""
                              width={34}
                              height={34}
                              className="avatar-photo-sm"
                            />
                          ) : (
                            <span
                              className="avatar"
                              aria-hidden="true"
                              style={
                                { '--avatar-bg': getAvatarColor(contact.id) } as React.CSSProperties
                              }
                            >
                              {getContactInitials(contact)}
                            </span>
                          )}
                          <span className="contact-node-text">
                            <span className="contact-node-name">{contactName}</span>
                            <span className="contact-node-role">
                              {hasPending
                                ? 'Pendiente de sincronizar'
                                : contact.jobTitle || contact.organizationName || 'Contacto'}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            <div className="canvas-hud">
              <div className="legend" aria-label="Tipos de vínculo">
                <span className="legend-item">
                  <span className="legend-dot legend-dot-partner" aria-hidden="true" />
                  Pareja
                </span>
                <span className="legend-item">
                  <span className="legend-dot legend-dot-family" aria-hidden="true" />
                  Familia
                </span>
                <span className="legend-item">
                  <span className="legend-dot legend-dot-work" aria-hidden="true" />
                  Trabajo
                </span>
                <span className="legend-item">
                  <span className="legend-dot legend-dot-social" aria-hidden="true" />
                  Social
                </span>
              </div>

              <div className="canvas-summary">
                {visibleGraph.contacts.length} en mapa · {visibleGraph.edges.length} vínculos ·{' '}
                {coupleRenderData.geometries.length} ramas de pareja
              </div>
            </div>
          </main>

          <aside className="inspector" aria-label="Ficha del contacto">
            {selectedContact ? (
              <>
                <div className="inspector-header">
                  {selectedContactAvatarSrc ? (
                    <img
                      src={selectedContactAvatarSrc}
                      alt=""
                      width={56}
                      height={56}
                      className="avatar-photo"
                    />
                  ) : (
                    <span
                      className="avatar avatar-lg"
                      aria-hidden="true"
                      style={
                        { '--avatar-bg': getAvatarColor(selectedContact.id) } as React.CSSProperties
                      }
                    >
                      {getContactInitials(selectedContact)}
                    </span>
                  )}
                  <div className="inspector-identity">
                    <h2 className="inspector-name">{getContactFullName(selectedContact)}</h2>
                    <p className="muted-text">
                      {[selectedContact.jobTitle, selectedContact.organizationName]
                        .filter(Boolean)
                        .join(', ') || 'Sin datos laborales'}
                    </p>
                    <p className="inspector-origin">Origen: {selectedContact.containerName}</p>
                    {selectedContactPendingDiff ? (
                      <span className="pending-tag pending-tag-inline">Cambios sin sincronizar</span>
                    ) : null}
                  </div>
                </div>

                {selectedContactPendingDiff ? (
                  <div className="pending-card" aria-label="Cambios pendientes de sincronizar">
                    <p className="pending-card-title">Pendiente de guardar en Google</p>
                    <ul className="pending-card-list">
                      {selectedContactPendingDiff.changes.map((change) => (
                        <li key={change}>{change}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                <ContactPhotoEditor
                  contact={selectedContact}
                  hasPhoto={Boolean(selectedContactAvatarSrc)}
                  isGoogleConnected={activeSource === 'google'}
                  isUploading={isUploadingPhoto}
                  onSelectImageFile={(file) => {
                    void handleContactPhotoFile(file);
                  }}
                  onRemovePhoto={handleRemoveContactPhoto}
                />

                <RelationshipEditor
                  selectedContact={selectedContact}
                  contacts={contacts}
                  links={selectedBidirectionalLinks}
                  onSelectContact={setSelectedContactId}
                  onSaveRelationship={handleSaveRelationship}
                  onDeleteRelationship={handleDeleteRelationship}
                />

                <section className="inspector-section" aria-labelledby="datos-heading">
                  <h3 id="datos-heading" className="subsection-heading">
                    Datos de la ficha
                  </h3>
                  <dl className="detail-list">
                    {selectedContact.nickname ? (
                      <div className="detail-row">
                        <dt>Apodo</dt>
                        <dd>{selectedContact.nickname}</dd>
                      </div>
                    ) : null}
                    {selectedContact.phones[0]?.value ? (
                      <div className="detail-row">
                        <dt>Teléfono</dt>
                        <dd>{selectedContact.phones[0].value}</dd>
                      </div>
                    ) : null}
                    {selectedContact.emails[0]?.value ? (
                      <div className="detail-row">
                        <dt>Correo</dt>
                        <dd>{selectedContact.emails[0].value}</dd>
                      </div>
                    ) : null}
                    {selectedContact.birthday ? (
                      <div className="detail-row">
                        <dt>Cumpleaños</dt>
                        <dd>{selectedContact.birthday}</dd>
                      </div>
                    ) : null}
                    {selectedContact.notes ? (
                      <div className="detail-row">
                        <dt>Notas</dt>
                        <dd>{selectedContact.notes}</dd>
                      </div>
                    ) : null}
                  </dl>
                </section>
              </>
            ) : null}
          </aside>
        </div>
      )}

      <p className="visually-hidden" aria-live="polite" aria-atomic="true">
        {statusMessage}
      </p>
    </div>
  );
}
