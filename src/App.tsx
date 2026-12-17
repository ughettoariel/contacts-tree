import {
  lazy,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  InMemoryPhotoStore,
  normalizePhotoContactId,
  PHOTO_MIME_TYPE,
  sanitizeContactPhotoBase64,
  sanitizeContactPhotoUrl,
  type ArchivedPhoto,
  type PhotoStore,
  type StoredContactGraph,
  type VerifiedSocialLink,
  type VerifiedSocialLinksMap,
} from './adapters';
import { useCloudGraph, type UseCloudGraphOptions } from './auth';
import { AccountConnectView } from './components/AccountConnectView';
import { AgendaTray, type TrayFilter } from './components/AgendaTray';
import { hasContactPhoto } from './components/avatarUtils';
import { ContactInspector } from './components/ContactInspector';
import { computeInitialGraphPositions, findOpenSpotNear } from './components/layoutHelpers';
import { MobileActionsSheetContent } from './components/MobileActionsSheetContent';
import { MobileBottomSheet } from './components/MobileBottomSheet';
import { MobileTabBar, type MobileSheetTab } from './components/MobileTabBar';
import type { SocialDialogTab } from './components/SocialImportDialog';
import { TreeCanvas, type LayoutMode } from './components/TreeCanvas';
import { UndoToast, type ToastNotice } from './components/UndoToast';
import { useIsMobileViewport } from './components/useIsMobileViewport';
import {
  computeAutoPositions,
  computePendingDiffs,
  computeTreeLayout,
  createBidirectionalEdge,
  exportContactsToVCard,
  getContactFullName,
  inferEdgesFromRelations,
  MAX_VCARD_FILE_BYTES,
  parseVCardText,
  syncRelationsFromEdges,
  type Contact,
  type NodePosition,
  type NodePositionMap,
  type RelationshipEdge,
} from './core';
import {
  applyGoogleDiffs,
  archiveAndUploadContactPhoto,
  createGoogleDrivePhotoStore,
  cropImageToSquareJpeg,
  extractImageFileFromClipboard,
  formatExtensionPlatformLabel,
  isGoogleEtagConflictError,
  isGoogleTokenExpiredError,
  isValidGoogleResourceName,
  mergeVerifiedSocialLink,
  parseExtensionCaptureMessageEvent,
  pullGoogleContacts,
  requestGoogleAccessToken,
  signOutGoogle,
  uploadGoogleContactPhoto,
  type CandidateContactPhoto,
  type CapturedProfilePayload,
  type CroppedContactPhoto,
} from './integrations';
import { buildSocialMatchSuggestions } from './social/matcher';
import type { ParsedSocialProfile, SocialMatchSuggestion } from './social/types';
import { getSocialPlatformLabel, sanitizeHttpsProfileUrl } from './social/urlSafety';

const loadExtensionCapturePanel = () =>
  import('./components/ExtensionCapturePanel').then((module) => ({
    default: module.ExtensionCapturePanel,
  }));
const loadSocialImportDialog = () =>
  import('./components/SocialImportDialog').then((module) => ({
    default: module.SocialImportDialog,
  }));

const LazyExtensionCapturePanel = lazy(loadExtensionCapturePanel);
const LazySocialImportDialog = lazy(loadSocialImportDialog);

const MAX_PENDING_EXTENSION_CAPTURES = 20;
const EMPTY_CANDIDATE_PHOTOS: readonly CandidateContactPhoto[] = [];

type AccountSource = 'google' | 'vcard' | 'cloud' | null;

export interface AppProps {
  cloudOptions?: UseCloudGraphOptions;
  photoStore?: PhotoStore;
  cropPhoto?: (blob: Blob) => Promise<CroppedContactPhoto>;
}

const GOOGLE_CLIENT_ID_STORAGE_KEY = 'contacts-tree:google-client-id';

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
  const [parsedSocialProfiles, setParsedSocialProfiles] = useState<ParsedSocialProfile[]>([]);
  const [dismissedSocialIds, setDismissedSocialIds] = useState<Set<string>>(() => new Set());
  const [isSocialDialogOpen, setIsSocialDialogOpen] = useState(false);
  const [socialDialogInitialTab, setSocialDialogInitialTab] = useState<SocialDialogTab>('exports');
  const [pinnedContactIds, setPinnedContactIds] = useState<Set<string>>(() => new Set());
  const [activeSource, setActiveSource] = useState<AccountSource>(null);
  const [selectedContactId, setSelectedContactId] = useState('');
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('graph');
  const [coupleBranchesEnabled, setCoupleBranchesEnabled] = useState(true);
  const [trayFilter, setTrayFilter] = useState<TrayFilter>('unlinked');
  const [isTrayCollapsed, setIsTrayCollapsed] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [draggingTrayContactId, setDraggingTrayContactId] = useState<string | null>(null);
  const [activeEdgeEditId, setActiveEdgeEditId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ contactId: string; nonce: number } | null>(
    null,
  );
  const [datasetNonce, setDatasetNonce] = useState(0);
  const [googleClientId, setGoogleClientId] = useState<string>(() => readInitialGoogleClientId());
  const [isConnectingGoogle, setIsConnectingGoogle] = useState(false);
  const [isPushingGoogle, setIsPushingGoogle] = useState(false);
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const [googleTokenExpired, setGoogleTokenExpired] = useState(false);
  const [googleConflictDetected, setGoogleConflictDetected] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [statusMessage, setStatusMessage] = useState('');
  const [toast, setToast] = useState<ToastNotice | null>(null);
  const [pendingCaptures, setPendingCaptures] = useState<CapturedProfilePayload[]>([]);
  const [candidatePhotosByContact, setCandidatePhotosByContact] = useState<
    Record<string, CandidateContactPhoto[]>
  >({});
  const [isExtensionModalOpen, setIsExtensionModalOpen] = useState(false);
  const [mobileTab, setMobileTab] = useState<MobileSheetTab>('map');
  const isMobileViewport = useIsMobileViewport();

  const vcardInputRef = useRef<HTMLInputElement | null>(null);
  const toastCounterRef = useRef(0);
  const focusCounterRef = useRef(0);
  const latestSocialLinksRef = useRef<VerifiedSocialLinksMap>(socialLinks);
  latestSocialLinksRef.current = socialLinks;
  const contactsRef = useRef(contacts);
  contactsRef.current = contacts;
  const edgesRef = useRef(edges);
  edgesRef.current = edges;
  const positionsRef = useRef(positions);
  positionsRef.current = positions;
  const pinnedContactIdsRef = useRef(pinnedContactIds);
  pinnedContactIdsRef.current = pinnedContactIds;
  const layoutModeRef = useRef(layoutMode);
  layoutModeRef.current = layoutMode;
  const selectedContactIdRef = useRef(selectedContactId);
  selectedContactIdRef.current = selectedContactId;
  const isMobileViewportRef = useRef(isMobileViewport);
  isMobileViewportRef.current = isMobileViewport;
  const activeEdgeEditIdRef = useRef(activeEdgeEditId);
  activeEdgeEditIdRef.current = activeEdgeEditId;

  const fallbackPhotoStore = useMemo(() => new InMemoryPhotoStore(), []);
  const googleDrivePhotoStore = useMemo(
    () => createGoogleDrivePhotoStore(googleClientId.trim()),
    [googleClientId],
  );
  const activePhotoStore: PhotoStore =
    injectedPhotoStore ??
    (activeSource === 'google' ? googleDrivePhotoStore : fallbackPhotoStore);
  const activeCropPhoto = cropPhoto ?? cropImageToSquareJpeg;

  const handleRemoteGraphLoaded = useCallback(
    (graph: StoredContactGraph, meta: { initialized: boolean }) => {
      setSocialLinks(graph.socialLinks);
      if (graph.contacts.length === 0) {
        if (meta.initialized) {
          setStatusMessage('Grafo inicializado en Firestore sin contactos.');
        }
        return;
      }

      const sanitizedContacts = graph.contacts.map((contact) => ({
        ...contact,
        photoUrl: sanitizeContactPhotoUrl(contact.photoUrl),
        photoBase64: sanitizeContactPhotoBase64(contact.photoBase64),
      }));
      const resolvedEdges =
        graph.edges.length > 0 ? graph.edges : inferEdgesFromRelations(sanitizedContacts);
      const syncedContacts = syncRelationsFromEdges(sanitizedContacts, resolvedEdges);
      const linkedIds = new Set<string>();
      for (const edge of resolvedEdges) {
        linkedIds.add(edge.fromId);
        linkedIds.add(edge.toId);
      }
      const connectedContacts = syncedContacts.filter((contact) => linkedIds.has(contact.id));
      const resolvedPositions = computeInitialGraphPositions(
        connectedContacts,
        resolvedEdges,
        graph.positions,
      );
      const firstConnected = connectedContacts[0];

      setContacts(syncedContacts);
      setBaselineContacts(syncedContacts);
      setEdges(resolvedEdges);
      setPositions(resolvedPositions);
      setPinnedContactIds(new Set());
      setActiveSource('cloud');
      setSelectedContactId(firstConnected?.id ?? syncedContacts[0]?.id ?? '');
      setLayoutMode('graph');
      setTrayFilter(resolvedEdges.length > 0 ? 'unlinked' : 'all');
      setSearchQuery('');
      setActiveEdgeEditId(null);
      setErrorMessage('');
      setGoogleTokenExpired(false);
      setGoogleConflictDetected(false);
      setToast(null);
      setDatasetNonce((count) => count + 1);
      setStatusMessage(`Se cargaron ${syncedContacts.length} contactos desde Firebase.`);
    },
    [],
  );

  const cloud = useCloudGraph({
    ...cloudOptions,
    onRemoteGraphLoaded: handleRemoteGraphLoaded,
  });

  const activePhotoUserId = cloud.user?.uid ?? 'google-session';
  const hasContacts = contacts.length > 0;

  const contactsById = useMemo(
    () => new Map(contacts.map((contact) => [contact.id, contact])),
    [contacts],
  );
  const contactsByIdRef = useRef(contactsById);
  contactsByIdRef.current = contactsById;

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

  const linkedContactIds = useMemo(() => {
    const linked = new Set<string>();
    for (const edge of edges) {
      linked.add(edge.fromId);
      linked.add(edge.toId);
    }
    return linked;
  }, [edges]);
  const linkedContactIdsRef = useRef(linkedContactIds);
  linkedContactIdsRef.current = linkedContactIds;

  const deferredSearchQuery = useDeferredValue(searchQuery);
  const normalizedQuery = deferredSearchQuery.trim().toLowerCase();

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

  const graphContacts = useMemo(
    () =>
      contacts.filter(
        (contact) => linkedContactIds.has(contact.id) || pinnedContactIds.has(contact.id),
      ),
    [contacts, linkedContactIds, pinnedContactIds],
  );

  // Only pass selectedContactId into the layout memo in tree mode so clicking nodes in graph mode never re-runs auto-layout.
  const effectiveTreeRootId = layoutMode === 'tree' ? selectedContactId : '';

  const visibleGraph = useMemo(() => {
    if (!hasContacts) {
      return {
        contacts: [] as Contact[],
        edges: [] as RelationshipEdge[],
        positions: {} as NodePositionMap,
      };
    }

    if (layoutMode === 'tree') {
      const treePositions = computeTreeLayout(contacts, edges, effectiveTreeRootId);
      const visibleIds = new Set(Object.keys(treePositions));
      return {
        contacts: contacts.filter((contact) => visibleIds.has(contact.id)),
        edges: edges.filter((edge) => visibleIds.has(edge.fromId) && visibleIds.has(edge.toId)),
        positions: treePositions,
      };
    }

    const hasMissingGraphPosition = graphContacts.some((contact) => !positions[contact.id]);
    const graphPositions = hasMissingGraphPosition
      ? computeAutoPositions(graphContacts, edges, positions)
      : positions;

    return {
      contacts: graphContacts,
      edges,
      positions: graphPositions,
    };
  }, [contacts, edges, effectiveTreeRootId, graphContacts, hasContacts, layoutMode, positions]);

  const visibleGraphPositionsRef = useRef(visibleGraph.positions);
  visibleGraphPositionsRef.current = visibleGraph.positions;

  const visibleOnCanvasIds = useMemo(
    () => new Set(visibleGraph.contacts.map((contact) => contact.id)),
    [visibleGraph.contacts],
  );

  const { unlinkedCount, noPhotoCount } = useMemo(() => {
    let unlinked = 0;
    let withoutPhoto = 0;
    for (const contact of contacts) {
      if (!linkedContactIds.has(contact.id)) {
        unlinked += 1;
      }
      if (!hasContactPhoto(contact)) {
        withoutPhoto += 1;
      }
    }
    return { unlinkedCount: unlinked, noPhotoCount: withoutPhoto };
  }, [contacts, linkedContactIds]);

  const trayContacts = useMemo(() => {
    let baseList: Contact[];
    if (trayFilter === 'unlinked') {
      baseList = contacts.filter((contact) => !linkedContactIds.has(contact.id));
    } else if (trayFilter === 'no-photo') {
      baseList = contacts.filter((contact) => !hasContactPhoto(contact));
    } else {
      baseList = contacts;
    }

    if (!matchingIds) {
      return baseList;
    }
    return baseList.filter((contact) => matchingIds.has(contact.id));
  }, [contacts, linkedContactIds, matchingIds, trayFilter]);

  const selectedContact = contactsById.get(selectedContactId) ?? contacts[0] ?? null;
  const selectedContactSocialLinks = useMemo(
    () => (selectedContact ? (socialLinks[selectedContact.id] ?? []) : []),
    [selectedContact, socialLinks],
  );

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
  const selectedContactPendingDiff = selectedContact
    ? (pendingDiffsById.get(selectedContact.id) ?? null)
    : null;

  const showToast = useCallback((message: string, onUndo?: () => void) => {
    toastCounterRef.current += 1;
    setToast({
      id: toastCounterRef.current,
      message,
      undoLabel: onUndo ? 'Deshacer' : undefined,
      onUndo,
    });
    setStatusMessage(message);
  }, []);

  const dismissToast = useCallback(() => {
    setToast(null);
  }, []);

  const persistGraphToCloud = useCallback(
    (
      nextContacts: Contact[],
      nextEdges: RelationshipEdge[],
      nextPositions: NodePositionMap,
      nextSocialLinks: VerifiedSocialLinksMap = latestSocialLinksRef.current,
    ) => {
      if (!cloud.user) {
        return;
      }
      void cloud.saveGraph({
        contacts: nextContacts,
        edges: nextEdges,
        positions: nextPositions,
        socialLinks: nextSocialLinks,
      });
    },
    [cloud],
  );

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

    const connectedContacts = syncedContacts.filter((contact) => linkedIds.has(contact.id));
    const initialPositions = computeInitialGraphPositions(connectedContacts, inferredEdges);
    const firstConnected = connectedContacts[0];

    setContacts(syncedContacts);
    setBaselineContacts(source === 'google' ? sanitizedRawContacts : syncedContacts);
    setEdges(inferredEdges);
    setPositions(initialPositions);
    setPinnedContactIds(new Set());
    setActiveSource(source);
    setSelectedContactId(firstConnected?.id ?? syncedContacts[0]?.id ?? '');
    setLayoutMode('graph');
    setTrayFilter(inferredEdges.length > 0 ? 'unlinked' : 'all');
    setSearchQuery('');
    setActiveEdgeEditId(null);
    setErrorMessage('');
    setGoogleTokenExpired(false);
    setGoogleConflictDetected(false);
    setToast(null);
    setMobileTab('map');
    setDatasetNonce((count) => count + 1);
    persistGraphToCloud(syncedContacts, inferredEdges, initialPositions);
  }

  async function handleConnectGoogle(event?: FormEvent<HTMLFormElement>) {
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
        prompt: activeSource === 'google' && !googleTokenExpired ? '' : 'consent',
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
      } else {
        setGoogleTokenExpired(false);
        setGoogleConflictDetected(false);
        showToast(
          `Se sincronizaron ${result.applied} ${result.applied === 1 ? 'contacto' : 'contactos'} con Google Contacts.`,
        );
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
    setCandidatePhotosByContact({});
    setParsedSocialProfiles([]);
    setDismissedSocialIds(new Set());
    setIsSocialDialogOpen(false);
    setPinnedContactIds(new Set());
    setActiveSource(null);
    setSelectedContactId('');
    setSearchQuery('');
    setActiveEdgeEditId(null);
    setErrorMessage('');
    setGoogleTokenExpired(false);
    setGoogleConflictDetected(false);
    cloud.clearCloudError();
    setToast(null);
    setMobileTab('map');
    setStatusMessage('Cuenta desconectada.');
  }

  const requestFocusOnContact = useCallback((contactId: string) => {
    focusCounterRef.current += 1;
    setFocusRequest({ contactId, nonce: focusCounterRef.current });
  }, []);

  const handleBringToCanvas = useCallback(
    (contactId: string) => {
      const targetContact = contactsByIdRef.current.get(contactId);
      if (!targetContact) {
        return;
      }
      setSelectedContactId(contactId);
      if (isMobileViewportRef.current) {
        setMobileTab('map');
      }
      if (layoutModeRef.current === 'tree') {
        requestFocusOnContact(contactId);
        setStatusMessage(`Mostrando árbol enfocado en ${getContactFullName(targetContact)}.`);
        return;
      }
      const alreadyVisible =
        linkedContactIdsRef.current.has(contactId) || pinnedContactIdsRef.current.has(contactId);
      if (!alreadyVisible) {
        const currentPositions = positionsRef.current;
        const anchorPosition = currentPositions[selectedContactIdRef.current];
        const nextSpot = findOpenSpotNear(anchorPosition, visibleGraphPositionsRef.current);
        const nextPositions = { ...currentPositions, [contactId]: nextSpot };
        setPositions(nextPositions);
        setPinnedContactIds((current) => {
          const next = new Set(current);
          next.add(contactId);
          return next;
        });
        persistGraphToCloud(contactsRef.current, edgesRef.current, nextPositions);
        setStatusMessage(`Se trajo a ${getContactFullName(targetContact)} al mapa.`);
      }
      requestFocusOnContact(contactId);
    },
    [persistGraphToCloud, requestFocusOnContact],
  );

  const handleDropTrayContactOnCanvas = useCallback(
    (contactId: string, worldPosition: NodePosition) => {
      const contact = contactsByIdRef.current.get(contactId);
      if (!contact) {
        return;
      }
      if (layoutModeRef.current === 'tree') {
        setLayoutMode('graph');
      }
      const nextPositions = { ...positionsRef.current, [contactId]: worldPosition };
      setPositions(nextPositions);
      setPinnedContactIds((current) => {
        const next = new Set(current);
        next.add(contactId);
        return next;
      });
      setSelectedContactId(contactId);
      persistGraphToCloud(contactsRef.current, edgesRef.current, nextPositions);
      setStatusMessage(`Se ubicó a ${getContactFullName(contact)} en el mapa.`);
    },
    [persistGraphToCloud],
  );

  const handleDropTrayContactOnCard = useCallback(
    (draggedContactId: string, targetContactId: string) => {
      if (draggedContactId === targetContactId) {
        return;
      }
      if (layoutModeRef.current === 'tree') {
        setLayoutMode('graph');
      }
      const currentPositions = positionsRef.current;
      if (!currentPositions[draggedContactId]) {
        const targetPosition = visibleGraphPositionsRef.current[targetContactId];
        const adjacentSpot = findOpenSpotNear(targetPosition, visibleGraphPositionsRef.current);
        const nextPositions = { ...currentPositions, [draggedContactId]: adjacentSpot };
        setPositions(nextPositions);
        persistGraphToCloud(contactsRef.current, edgesRef.current, nextPositions);
      }
      setPinnedContactIds((current) => {
        const next = new Set(current);
        next.add(draggedContactId);
        return next;
      });
      setSelectedContactId(draggedContactId);
    },
    [persistGraphToCloud],
  );

  const handleMoveNode = useCallback((contactId: string, position: NodePosition) => {
    setPositions((current) => {
      const existing = current[contactId];
      if (existing && existing.x === position.x && existing.y === position.y) {
        return current;
      }
      return {
        ...current,
        [contactId]: position,
      };
    });
  }, []);

  const handleMoveNodeEnd = useCallback(
    (contactId: string, position: NodePosition) => {
      const nextPositions = {
        ...positionsRef.current,
        [contactId]: position,
      };
      setPositions(nextPositions);
      persistGraphToCloud(contactsRef.current, edgesRef.current, nextPositions);
    },
    [persistGraphToCloud],
  );

  const handleCreateEdge = useCallback(
    (fromId: string, toId: string, fromLabel: string, toLabel: string) => {
      if (fromId === toId) {
        return;
      }
      const fromContact = contactsByIdRef.current.get(fromId);
      const toContact = contactsByIdRef.current.get(toId);
      if (!fromContact || !toContact) {
        return;
      }

      const currentContacts = contactsRef.current;
      const previousEdges = edgesRef.current;
      const existingIndex = previousEdges.findIndex(
        (edge) =>
          (edge.fromId === fromId && edge.toId === toId) ||
          (edge.fromId === toId && edge.toId === fromId),
      );

      let nextEdges: RelationshipEdge[];
      if (existingIndex >= 0) {
        const existing = previousEdges[existingIndex];
        const updatedEdge: RelationshipEdge =
          existing.fromId === fromId
            ? { ...existing, fromLabel, toLabel }
            : { ...existing, fromLabel: toLabel, toLabel: fromLabel };
        nextEdges = previousEdges.map((edge, index) =>
          index === existingIndex ? updatedEdge : edge,
        );
      } else {
        const created = createBidirectionalEdge(fromId, toId, fromLabel, toLabel);
        nextEdges = [...previousEdges, created];
      }

      const nextContacts = syncRelationsFromEdges(currentContacts, nextEdges);
      const nextPositions = { ...positionsRef.current };
      if (!nextPositions[fromId]) {
        nextPositions[fromId] = findOpenSpotNear(nextPositions[toId], nextPositions);
      }
      if (!nextPositions[toId]) {
        nextPositions[toId] = findOpenSpotNear(nextPositions[fromId], nextPositions);
      }

      setEdges(nextEdges);
      setContacts(nextContacts);
      setPositions(nextPositions);
      persistGraphToCloud(nextContacts, nextEdges, nextPositions);

      showToast(
        `Vínculo creado entre ${getContactFullName(fromContact)} y ${getContactFullName(toContact)}.`,
        () => {
          const restoredContacts = syncRelationsFromEdges(currentContacts, previousEdges);
          setEdges(previousEdges);
          setContacts(restoredContacts);
          persistGraphToCloud(restoredContacts, previousEdges, nextPositions);
          setStatusMessage('Se deshizo el último vínculo.');
        },
      );
    },
    [persistGraphToCloud, showToast],
  );

  const handleUpdateEdge = useCallback(
    (edgeId: string, fromLabel: string, toLabel: string) => {
      const currentContacts = contactsRef.current;
      const previousEdges = edgesRef.current;
      const currentPositions = positionsRef.current;
      const targetEdge = previousEdges.find((edge) => edge.id === edgeId);
      if (!targetEdge) {
        return;
      }

      const nextEdges = previousEdges.map((edge) =>
        edge.id === edgeId ? { ...edge, fromLabel, toLabel } : edge,
      );
      const nextContacts = syncRelationsFromEdges(currentContacts, nextEdges);
      setEdges(nextEdges);
      setContacts(nextContacts);
      persistGraphToCloud(nextContacts, nextEdges, currentPositions);

      showToast('Vínculo actualizado.', () => {
        const restoredContacts = syncRelationsFromEdges(currentContacts, previousEdges);
        setEdges(previousEdges);
        setContacts(restoredContacts);
        persistGraphToCloud(restoredContacts, previousEdges, positionsRef.current);
        setStatusMessage('Se restauró el vínculo anterior.');
      });
    },
    [persistGraphToCloud, showToast],
  );

  const handleInvertEdge = useCallback(
    (edgeId: string) => {
      const currentContacts = contactsRef.current;
      const previousEdges = edgesRef.current;
      const currentPositions = positionsRef.current;
      const targetEdge = previousEdges.find((edge) => edge.id === edgeId);
      if (!targetEdge) {
        return;
      }

      const nextEdges = previousEdges.map((edge) =>
        edge.id === edgeId
          ? { ...edge, fromLabel: edge.toLabel, toLabel: edge.fromLabel }
          : edge,
      );
      const nextContacts = syncRelationsFromEdges(currentContacts, nextEdges);
      setEdges(nextEdges);
      setContacts(nextContacts);
      persistGraphToCloud(nextContacts, nextEdges, currentPositions);

      showToast('Se invirtió la dirección del vínculo.', () => {
        const restoredContacts = syncRelationsFromEdges(currentContacts, previousEdges);
        setEdges(previousEdges);
        setContacts(restoredContacts);
        persistGraphToCloud(restoredContacts, previousEdges, positionsRef.current);
        setStatusMessage('Se restauró la dirección anterior.');
      });
    },
    [persistGraphToCloud, showToast],
  );

  const handleDeleteEdge = useCallback(
    (edgeId: string) => {
      const currentContacts = contactsRef.current;
      const previousEdges = edgesRef.current;
      const currentPositions = positionsRef.current;
      const removedEdge = previousEdges.find((edge) => edge.id === edgeId);
      if (!removedEdge) {
        return;
      }
      const nextEdges = previousEdges.filter((edge) => edge.id !== edgeId);
      const nextContacts = syncRelationsFromEdges(currentContacts, nextEdges);
      const fromName = getContactFullName(contactsByIdRef.current.get(removedEdge.fromId));
      const toName = getContactFullName(contactsByIdRef.current.get(removedEdge.toId));

      setEdges(nextEdges);
      setContacts(nextContacts);
      if (activeEdgeEditIdRef.current === edgeId) {
        setActiveEdgeEditId(null);
      }
      persistGraphToCloud(nextContacts, nextEdges, currentPositions);

      showToast(`Se eliminó el vínculo entre ${fromName} y ${toName}.`, () => {
        const restoredContacts = syncRelationsFromEdges(currentContacts, previousEdges);
        setEdges(previousEdges);
        setContacts(restoredContacts);
        persistGraphToCloud(restoredContacts, previousEdges, positionsRef.current);
        setStatusMessage(`Se restauró el vínculo entre ${fromName} y ${toName}.`);
      });
    },
    [persistGraphToCloud, showToast],
  );

  const handleUpdateContact = useCallback(
    (contactId: string, updatedContact: Contact) => {
      const currentEdges = edgesRef.current;
      const replaced = contactsRef.current.map((contact) =>
        contact.id === contactId ? updatedContact : contact,
      );
      const nextContacts = syncRelationsFromEdges(replaced, currentEdges);
      setContacts(nextContacts);
      persistGraphToCloud(nextContacts, currentEdges, positionsRef.current);
      setStatusMessage(`Se guardaron los cambios de ${getContactFullName(updatedContact)}.`);
    },
    [persistGraphToCloud],
  );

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
    [persistGraphToCloud],
  );

  const handleProcessContactPhotoFile = useCallback(
    async (contactId: string, file: File) => {
      const target = contactsById.get(contactId);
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

        const nextContacts = contacts.map((contact) =>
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
          const nextContacts = contacts.map((contact) =>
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
      contacts,
      contactsById,
      googleClientId,
      persistGraphToCloud,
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

      const currentContacts = contactsRef.current;
      const nextContacts = currentContacts.map((contact) =>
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
    [persistGraphToCloud, showToast],
  );

  const handleReceiveCapturedProfile = useCallback((capture: CapturedProfilePayload) => {
    setErrorMessage('');
    setPendingCaptures((current) => [capture, ...current].slice(0, MAX_PENDING_EXTENSION_CAPTURES));
    setIsExtensionModalOpen(true);
    setStatusMessage(
      `Perfil de ${capture.displayName} (${formatExtensionPlatformLabel(capture.platform)}) recibido desde la extensión.`,
    );
  }, []);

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
  }, [handleReceiveCapturedProfile]);

  const handleSaveCapturedProfileAsCandidate = useCallback(
    async (capture: CapturedProfilePayload, contactId: string) => {
      const target = contactsById.get(contactId);
      if (!target) {
        return;
      }

      setErrorMessage('');
      setIsUploadingPhoto(true);
      try {
        const nextSocialLinks = mergeVerifiedSocialLink(socialLinks, contactId, capture);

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

        latestSocialLinksRef.current = nextSocialLinks;
        setSocialLinks(nextSocialLinks);
        persistGraphToCloud(contacts, edgesRef.current, positionsRef.current, nextSocialLinks);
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
      contacts,
      contactsById,
      persistGraphToCloud,
      showToast,
      socialLinks,
    ],
  );

  const handleLinkAndApplyCapturedProfile = useCallback(
    async (capture: CapturedProfilePayload, contactId: string) => {
      const target = contactsById.get(contactId);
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

        const nextSocialLinks = mergeVerifiedSocialLink(socialLinks, contactId, capture);
        const nextContacts = contacts.map((contact) =>
          contact.id === contactId ? result.updatedContact : contact,
        );

        latestSocialLinksRef.current = nextSocialLinks;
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
      contacts,
      contactsById,
      googleClientId,
      handleSaveCapturedProfileAsCandidate,
      persistGraphToCloud,
      showToast,
      socialLinks,
    ],
  );

  const handleApplyCandidatePhoto = useCallback(
    async (contactId: string, candidateId: string) => {
      const target = contactsById.get(contactId);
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

        const nextContacts = contacts.map((contact) =>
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
          error instanceof Error
            ? error.message
            : 'No se pudo aplicar la foto candidata.',
        );
      } finally {
        setIsUploadingPhoto(false);
      }
    },
    [
      activeSource,
      candidatePhotosByContact,
      contacts,
      contactsById,
      googleClientId,
      persistGraphToCloud,
      showToast,
    ],
  );

  const handleDismissCandidatePhoto = useCallback((contactId: string, candidateId: string) => {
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
  }, []);

  const handleDismissCapture = useCallback((captureId: string) => {
    setPendingCaptures((current) => {
      const remaining = current.filter((item) => item.id !== captureId);
      if (remaining.length === 0) {
        setIsExtensionModalOpen(false);
      }
      return remaining;
    });
    setStatusMessage('Captura de extensión descartada.');
  }, []);

  const handleOpenSocialImporter = useCallback((initialTab: SocialDialogTab = 'exports') => {
    setSocialDialogInitialTab(initialTab);
    setIsSocialDialogOpen(true);
  }, []);

  const handleOpenExtensionModal = useCallback(() => {
    setIsExtensionModalOpen(true);
  }, []);

  const handleCloseExtensionModal = useCallback(() => {
    setIsExtensionModalOpen(false);
  }, []);

  const handleCloseSocialDialog = useCallback(() => {
    setIsSocialDialogOpen(false);
  }, []);

  const handleToggleTrayCollapse = useCallback(() => {
    setIsTrayCollapsed((current) => !current);
  }, []);

  const handleTrayDragEnd = useCallback(() => {
    setDraggingTrayContactId(null);
  }, []);

  const handleOpenSelectedInspector = useCallback(() => {
    setMobileTab('inspector');
  }, []);

  const handleCloseMobileSheet = useCallback(() => {
    setMobileTab('map');
  }, []);

  const handleMobileSelectTrayContact = useCallback((contactId: string) => {
    setSelectedContactId(contactId);
    setMobileTab('inspector');
  }, []);

  const handleMobileEditEdge = useCallback((edgeId: string) => {
    setActiveEdgeEditId(edgeId);
    setMobileTab('map');
  }, []);

  const handleMobileOpenExtensionCapture = useCallback(() => {
    setMobileTab('map');
    setIsExtensionModalOpen(true);
  }, []);

  const handleMobileOpenSocialImporter = useCallback((tab: SocialDialogTab = 'exports') => {
    setMobileTab('map');
    setSocialDialogInitialTab(tab);
    setIsSocialDialogOpen(true);
  }, []);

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
    const targetContact = contactsById.get(contactId);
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

    const previousSocialLinks = socialLinks;
    const currentList = socialLinks[contactId] ?? [];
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
      ...socialLinks,
      [contactId]: [...filteredList, sanitizedLink],
    };

    latestSocialLinksRef.current = nextSocialLinks;
    setSocialLinks(nextSocialLinks);
    persistGraphToCloud(contacts, edges, positions, nextSocialLinks);

    const platformLabel = getSocialPlatformLabel(sanitizedLink.platform);
    const contactName = getContactFullName(targetContact);
    showToast(`Se vinculó ${platformLabel} a ${contactName}.`, () => {
      latestSocialLinksRef.current = previousSocialLinks;
      setSocialLinks(previousSocialLinks);
      persistGraphToCloud(contacts, edges, positions, previousSocialLinks);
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
      const previousSocialLinks = latestSocialLinksRef.current;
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

      latestSocialLinksRef.current = nextSocialLinks;
      setSocialLinks(nextSocialLinks);
      persistGraphToCloud(contactsRef.current, edgesRef.current, positionsRef.current, nextSocialLinks);

      const platformLabel = getSocialPlatformLabel(targetLink.platform);
      const contactName = getContactFullName(targetContact);
      showToast(`Se quitó ${platformLabel} de ${contactName}.`, () => {
        latestSocialLinksRef.current = previousSocialLinks;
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
    [persistGraphToCloud, showToast],
  );

  async function handleArchiveSocialAvatar(
    contactId: string,
    avatarUrl: string,
  ): Promise<ArchivedPhoto> {
    try {
      const { archiveSocialAvatar } = await import('./social/publicLookup');
      const archived = await archiveSocialAvatar({
        photoStore: activePhotoStore,
        userId: activePhotoUserId,
        contactId,
        avatarUrl,
      });
      if (archived.dataUrl) {
        handleUpdateContactPhoto(contactId, archived.dataUrl);
      }
      return archived;
    } catch (error) {
      if (isGoogleTokenExpiredError(error)) {
        setGoogleTokenExpired(true);
      }
      throw error;
    }
  }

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

  const useGooglePhotoPipeline =
    activeSource === 'google' || Boolean(injectedPhotoStore) || Boolean(cropPhoto);

  const sourceLabel =
    activeSource === 'google'
      ? 'Google Contacts'
      : activeSource === 'vcard'
        ? 'Apple vCard'
        : activeSource === 'cloud'
          ? 'Firebase Firestore'
          : null;

  const activeErrorMessage = errorMessage || cloud.cloudError;
  const mobileActionsBadgeCount =
    (activeSource === 'google' ? pendingDiffs.length : 0) +
    pendingSocialSuggestions.length +
    pendingCaptures.length;

  function handleToggleCoupleBranches() {
    const nextValue = !coupleBranchesEnabled;
    setCoupleBranchesEnabled(nextValue);
    setStatusMessage(
      nextValue
        ? 'Ramas de parejas activadas.'
        : 'Mostrando vínculos directos entre parejas e hijos.',
    );
  }

  return (
    <div className={`app-shell ${hasContacts && isMobileViewport ? 'is-mobile-workspace' : ''}`}>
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
            decoding="async"
            className="brand-mark"
          />
          <div>
            <h1 className="brand-title">Contacts Tree</h1>
            <div className="brand-meta">
              <span>{contacts.length} contactos</span>
              {sourceLabel ? <span className="source-label">{sourceLabel}</span> : null}
              {activeSource === 'google' && pendingDiffs.length > 0 ? (
                <span className="source-label pending-pill">
                  {pendingDiffs.length}{' '}
                  {pendingDiffs.length === 1 ? 'pendiente' : 'pendientes'}
                </span>
              ) : null}
              {cloud.user ? (
                <span className="source-label cloud-status-connected">
                  {cloud.syncState === 'saving'
                    ? 'Guardando…'
                    : cloud.user.displayName || cloud.user.email || 'Nube activa'}
                </span>
              ) : null}
            </div>
          </div>
        </div>

        {hasContacts ? (
          isMobileViewport ? (
            <div className="topbar-mobile-controls">
              <fieldset className="segmented segmented-compact" aria-label="Vista del mapa">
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

              {activeSource === 'google' && pendingDiffs.length > 0 ? (
                <button
                  type="button"
                  className="btn btn-primary topbar-mobile-save"
                  disabled={isPushingGoogle || isConnectingGoogle}
                  onClick={() => {
                    void handlePushGoogleDiffs();
                  }}
                >
                  {isPushingGoogle ? 'Guardando…' : `Guardar (${pendingDiffs.length})`}
                </button>
              ) : null}
            </div>
          ) : (
            <div className="topbar-controls">
              <div className="topbar-group">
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
                  className={`btn btn-quiet ${coupleBranchesEnabled ? 'btn-active' : ''}`}
                  aria-pressed={coupleBranchesEnabled}
                  onClick={handleToggleCoupleBranches}
                >
                  {coupleBranchesEnabled ? 'Parejas: ramas' : 'Parejas: directas'}
                </button>
              </div>

              <span className="topbar-divider" aria-hidden="true" />

              <div className="topbar-group">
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
                      className="btn btn-quiet"
                      disabled={isConnectingGoogle || isPushingGoogle}
                      onClick={() => {
                        void handleConnectGoogle();
                      }}
                    >
                      {isConnectingGoogle ? 'Sincronizando…' : 'Sincronizar'}
                    </button>
                  </>
                ) : null}

                <button
                  type="button"
                  className={`btn btn-quiet ${pendingSocialSuggestions.length > 0 ? 'btn-active' : ''}`}
                  onPointerEnter={() => {
                    void loadSocialImportDialog();
                  }}
                  onFocus={() => {
                    void loadSocialImportDialog();
                  }}
                  onClick={() => handleOpenSocialImporter('exports')}
                >
                  Redes sociales
                  {pendingSocialSuggestions.length > 0 ? (
                    <span className="topbar-count-pill">{pendingSocialSuggestions.length}</span>
                  ) : null}
                </button>

                <button
                  type="button"
                  className={`btn btn-quiet ${pendingCaptures.length > 0 ? 'btn-active' : ''}`}
                  onPointerEnter={() => {
                    void loadExtensionCapturePanel();
                  }}
                  onFocus={() => {
                    void loadExtensionCapturePanel();
                  }}
                  onClick={handleOpenExtensionModal}
                >
                  {pendingCaptures.length > 0 ? `Capturas (${pendingCaptures.length})` : 'Extensión'}
                </button>

                <button
                  type="button"
                  className="btn btn-quiet"
                  onClick={() => vcardInputRef.current?.click()}
                >
                  Importar .vcf
                </button>

                <button
                  type="button"
                  className={
                    activeSource === 'google' && pendingDiffs.length > 0
                      ? 'btn btn-quiet'
                      : 'btn btn-primary'
                  }
                  onClick={handleExportVCard}
                >
                  Exportar .vcf
                </button>

                <button type="button" className="btn btn-quiet" onClick={handleDisconnect}>
                  Desconectar
                </button>
              </div>
            </div>
          )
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

      {!hasContacts && pendingCaptures.length > 0 ? (
        <div role="status" className="capture-pending-banner">
          <span>
            Hay {pendingCaptures.length}{' '}
            {pendingCaptures.length === 1
              ? 'perfil capturado desde la extensión'
              : 'perfiles capturados desde la extensión'}{' '}
            esperando que conectes tu cuenta o importes un archivo .vcf.
          </span>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => setIsExtensionModalOpen(true)}
          >
            Revisar captura
          </button>
        </div>
      ) : null}

      {!hasContacts ? (
        <AccountConnectView
          cloud={cloud}
          googleClientId={googleClientId}
          isConnectingGoogle={isConnectingGoogle}
          onGoogleClientIdChange={setGoogleClientId}
          onConnectGoogle={(event) => {
            void handleConnectGoogle(event);
          }}
          onTriggerVCardImport={() => vcardInputRef.current?.click()}
        />
      ) : isMobileViewport ? (
        <div className="mobile-workspace">
          <TreeCanvas
            visibleContacts={visibleGraph.contacts}
            allContactsById={contactsById}
            edges={visibleGraph.edges}
            positions={visibleGraph.positions}
            layoutMode={layoutMode}
            coupleBranchesEnabled={coupleBranchesEnabled}
            selectedContactId={selectedContact?.id ?? ''}
            matchingIds={matchingIds}
            pendingContactIds={pendingContactIds}
            draggingTrayContactId={draggingTrayContactId}
            activeEdgeEditId={activeEdgeEditId}
            focusRequest={focusRequest}
            datasetNonce={datasetNonce}
            totalContactCount={contacts.length}
            isMobileLayout
            onOpenSelectedInspector={handleOpenSelectedInspector}
            onSelectContact={setSelectedContactId}
            onMoveNode={handleMoveNode}
            onMoveNodeEnd={handleMoveNodeEnd}
            onCreateEdge={handleCreateEdge}
            onUpdateEdge={handleUpdateEdge}
            onInvertEdge={handleInvertEdge}
            onDeleteEdge={handleDeleteEdge}
            onDropTrayContactOnCanvas={handleDropTrayContactOnCanvas}
            onDropTrayContactOnCard={handleDropTrayContactOnCard}
            onRequestEdgeEdit={setActiveEdgeEditId}
          />

          <MobileBottomSheet
            isOpen={mobileTab === 'agenda'}
            title="Agenda"
            subtitle={`${trayContacts.length} de ${contacts.length} contactos`}
            onClose={handleCloseMobileSheet}
          >
            <AgendaTray
              contacts={trayContacts}
              totalCount={contacts.length}
              unlinkedCount={unlinkedCount}
              noPhotoCount={noPhotoCount}
              trayFilter={trayFilter}
              searchQuery={searchQuery}
              selectedContactId={selectedContact?.id ?? ''}
              visibleOnCanvasIds={visibleOnCanvasIds}
              pendingContactIds={pendingContactIds}
              isCollapsed={false}
              embeddedInSheet
              onToggleCollapse={handleCloseMobileSheet}
              onTrayFilterChange={setTrayFilter}
              onSearchQueryChange={setSearchQuery}
              onSelectContact={handleMobileSelectTrayContact}
              onBringToCanvas={handleBringToCanvas}
              onTrayDragStart={setDraggingTrayContactId}
              onTrayDragEnd={handleTrayDragEnd}
            />
          </MobileBottomSheet>

          <MobileBottomSheet
            isOpen={mobileTab === 'inspector'}
            title="Ficha"
            onClose={handleCloseMobileSheet}
          >
            <ContactInspector
              selectedContact={selectedContact}
              allContacts={contacts}
              allContactsById={contactsById}
              edges={edges}
              socialLinks={selectedContactSocialLinks}
              pendingDiff={selectedContactPendingDiff}
              candidatePhotos={
                selectedContact
                  ? (candidatePhotosByContact[selectedContact.id] ?? EMPTY_CANDIDATE_PHOTOS)
                  : EMPTY_CANDIDATE_PHOTOS
              }
              isGoogleConnected={activeSource === 'google'}
              isUploadingPhoto={isUploadingPhoto}
              embeddedInSheet
              onSelectContact={setSelectedContactId}
              onCreateEdge={handleCreateEdge}
              onDeleteEdge={handleDeleteEdge}
              onEditEdge={handleMobileEditEdge}
              onUpdateContact={handleUpdateContact}
              onUpdateContactPhoto={handleUpdateContactPhoto}
              onProcessContactPhotoFile={
                useGooglePhotoPipeline ? handleProcessContactPhotoFile : undefined
              }
              onRemoveContactPhoto={handleRemoveContactPhoto}
              onApplyCandidatePhoto={handleApplyCandidatePhoto}
              onDismissCandidatePhoto={handleDismissCandidatePhoto}
              onOpenExtensionCapture={handleMobileOpenExtensionCapture}
              onRemoveSocialLink={handleRemoveSocialLink}
              onOpenSocialImporter={handleMobileOpenSocialImporter}
              onReportError={setErrorMessage}
            />
          </MobileBottomSheet>

          <MobileBottomSheet
            isOpen={mobileTab === 'actions'}
            title={activeSource === 'google' ? 'Sincronizar y acciones' : 'Acciones'}
            subtitle={sourceLabel ?? undefined}
            onClose={handleCloseMobileSheet}
          >
            <MobileActionsSheetContent
              activeSource={activeSource}
              coupleBranchesEnabled={coupleBranchesEnabled}
              pendingDiffsCount={pendingDiffs.length}
              pendingSocialSuggestionsCount={pendingSocialSuggestions.length}
              pendingCapturesCount={pendingCaptures.length}
              isConnectingGoogle={isConnectingGoogle}
              isPushingGoogle={isPushingGoogle}
              onToggleCoupleBranches={handleToggleCoupleBranches}
              onPushGoogleDiffs={() => {
                setMobileTab('map');
                void handlePushGoogleDiffs();
              }}
              onSyncGoogle={() => {
                setMobileTab('map');
                void handleConnectGoogle();
              }}
              onOpenSocialImporter={() => {
                setMobileTab('map');
                handleOpenSocialImporter('exports');
              }}
              onOpenExtensionModal={() => {
                setMobileTab('map');
                setIsExtensionModalOpen(true);
              }}
              onImportVCard={() => {
                setMobileTab('map');
                vcardInputRef.current?.click();
              }}
              onExportVCard={() => {
                setMobileTab('map');
                handleExportVCard();
              }}
              onDisconnect={() => {
                setMobileTab('map');
                handleDisconnect();
              }}
            />
          </MobileBottomSheet>

          <MobileTabBar
            activeTab={mobileTab}
            agendaBadgeCount={unlinkedCount}
            selectedContactHasPending={Boolean(selectedContactPendingDiff)}
            actionsBadgeCount={mobileActionsBadgeCount}
            actionsLabel={activeSource === 'google' ? 'Sincronizar' : 'Acciones'}
            onSelectTab={setMobileTab}
          />
        </div>
      ) : (
        <div className={`workspace ${isTrayCollapsed ? 'is-tray-collapsed' : ''}`}>
          <AgendaTray
            contacts={trayContacts}
            totalCount={contacts.length}
            unlinkedCount={unlinkedCount}
            noPhotoCount={noPhotoCount}
            trayFilter={trayFilter}
            searchQuery={searchQuery}
            selectedContactId={selectedContact?.id ?? ''}
            visibleOnCanvasIds={visibleOnCanvasIds}
            pendingContactIds={pendingContactIds}
            isCollapsed={isTrayCollapsed}
            onToggleCollapse={handleToggleTrayCollapse}
            onTrayFilterChange={setTrayFilter}
            onSearchQueryChange={setSearchQuery}
            onSelectContact={setSelectedContactId}
            onBringToCanvas={handleBringToCanvas}
            onTrayDragStart={setDraggingTrayContactId}
            onTrayDragEnd={handleTrayDragEnd}
          />

          <TreeCanvas
            visibleContacts={visibleGraph.contacts}
            allContactsById={contactsById}
            edges={visibleGraph.edges}
            positions={visibleGraph.positions}
            layoutMode={layoutMode}
            coupleBranchesEnabled={coupleBranchesEnabled}
            selectedContactId={selectedContact?.id ?? ''}
            matchingIds={matchingIds}
            pendingContactIds={pendingContactIds}
            draggingTrayContactId={draggingTrayContactId}
            activeEdgeEditId={activeEdgeEditId}
            focusRequest={focusRequest}
            datasetNonce={datasetNonce}
            totalContactCount={contacts.length}
            onSelectContact={setSelectedContactId}
            onMoveNode={handleMoveNode}
            onMoveNodeEnd={handleMoveNodeEnd}
            onCreateEdge={handleCreateEdge}
            onUpdateEdge={handleUpdateEdge}
            onInvertEdge={handleInvertEdge}
            onDeleteEdge={handleDeleteEdge}
            onDropTrayContactOnCanvas={handleDropTrayContactOnCanvas}
            onDropTrayContactOnCard={handleDropTrayContactOnCard}
            onRequestEdgeEdit={setActiveEdgeEditId}
          />

          <ContactInspector
            selectedContact={selectedContact}
            allContacts={contacts}
            allContactsById={contactsById}
            edges={edges}
            socialLinks={selectedContactSocialLinks}
            pendingDiff={selectedContactPendingDiff}
            candidatePhotos={
              selectedContact
                ? (candidatePhotosByContact[selectedContact.id] ?? EMPTY_CANDIDATE_PHOTOS)
                : EMPTY_CANDIDATE_PHOTOS
            }
            isGoogleConnected={activeSource === 'google'}
            isUploadingPhoto={isUploadingPhoto}
            onSelectContact={setSelectedContactId}
            onCreateEdge={handleCreateEdge}
            onDeleteEdge={handleDeleteEdge}
            onEditEdge={setActiveEdgeEditId}
            onUpdateContact={handleUpdateContact}
            onUpdateContactPhoto={handleUpdateContactPhoto}
            onProcessContactPhotoFile={
              useGooglePhotoPipeline ? handleProcessContactPhotoFile : undefined
            }
            onRemoveContactPhoto={handleRemoveContactPhoto}
            onApplyCandidatePhoto={handleApplyCandidatePhoto}
            onDismissCandidatePhoto={handleDismissCandidatePhoto}
            onOpenExtensionCapture={handleOpenExtensionModal}
            onRemoveSocialLink={handleRemoveSocialLink}
            onOpenSocialImporter={handleOpenSocialImporter}
            onReportError={setErrorMessage}
          />
        </div>
      )}

      {isExtensionModalOpen ? (
        <Suspense fallback={null}>
          <LazyExtensionCapturePanel
            isOpen={isExtensionModalOpen}
            captures={pendingCaptures}
            contacts={contacts}
            selectedContactId={selectedContact?.id ?? ''}
            isGoogleConnected={activeSource === 'google'}
            isBusy={isUploadingPhoto}
            onClose={handleCloseExtensionModal}
            onReceiveManualCapture={handleReceiveCapturedProfile}
            onSaveAsCandidate={handleSaveCapturedProfileAsCandidate}
            onLinkAndApply={handleLinkAndApplyCapturedProfile}
            onDismissCapture={handleDismissCapture}
          />
        </Suspense>
      ) : null}

      {hasContacts && isSocialDialogOpen ? (
        <Suspense fallback={null}>
          <LazySocialImportDialog
            isOpen={isSocialDialogOpen}
            initialTab={socialDialogInitialTab}
            contacts={contacts}
            contactsById={contactsById}
            selectedContactId={selectedContact?.id ?? ''}
            parsedProfiles={parsedSocialProfiles}
            suggestions={pendingSocialSuggestions}
            onClose={handleCloseSocialDialog}
            onAddParsedProfiles={handleAddParsedSocialProfiles}
            onClearParsedProfiles={handleClearParsedSocialProfiles}
            onConfirmSuggestion={handleConfirmSocialSuggestion}
            onDismissSuggestion={handleDismissSocialSuggestion}
            onConfirmManualLink={handleConfirmSocialLink}
            onArchiveSocialAvatar={handleArchiveSocialAvatar}
          />
        </Suspense>
      ) : null}

      <UndoToast toast={toast} onDismiss={dismissToast} />

      <p className="visually-hidden" aria-live="polite" aria-atomic="true">
        {statusMessage}
      </p>
    </div>
  );
}
