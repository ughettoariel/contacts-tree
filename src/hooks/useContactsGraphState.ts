import { useCallback, useMemo, useRef, useState } from 'react';
import {
  loadLocalContactGenders,
  type StoredContactGraph,
  type VerifiedSocialLinksMap,
} from '../adapters';
import { useCloudGraph, type UseCloudGraphOptions } from '../auth';
import type { TrayFilter } from '../components/AgendaTray';
import type { MobileSheetTab } from '../components/MobileTabBar';
import type { LayoutMode } from '../components/TreeCanvas';
import type { Contact, NodePositionMap, RelationshipEdge } from '../core';
import { hydrateGraphDataset } from './graphHydration';
import type { AccountSource, GraphStateRefs } from './types';

export interface WorkspaceResetHooks {
  setTrayFilter: (filter: TrayFilter) => void;
  setSearchQuery: (query: string) => void;
  setMobileTab: (tab: MobileSheetTab) => void;
  resetSyncAndToast: () => void;
}

export function useContactsGraphState(cloudOptions?: UseCloudGraphOptions) {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [baselineContacts, setBaselineContacts] = useState<Contact[]>([]);
  const [edges, setEdges] = useState<RelationshipEdge[]>([]);
  const [positions, setPositions] = useState<NodePositionMap>({});
  const [socialLinks, setSocialLinks] = useState<VerifiedSocialLinksMap>({});
  const [pinnedContactIds, setPinnedContactIds] = useState<Set<string>>(() => new Set());
  const [activeSource, setActiveSource] = useState<AccountSource>(null);
  const [selectedContactId, setSelectedContactId] = useState('');
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('graph');
  const [coupleBranchesEnabled, setCoupleBranchesEnabled] = useState(true);
  const [activeEdgeEditId, setActiveEdgeEditId] = useState<string | null>(null);
  const [datasetNonce, setDatasetNonce] = useState(0);
  const [errorMessage, setErrorMessage] = useState('');
  const [statusMessage, setStatusMessage] = useState('');

  const workspaceResetRef = useRef<WorkspaceResetHooks>({
    setTrayFilter: () => {},
    setSearchQuery: () => {},
    setMobileTab: () => {},
    resetSyncAndToast: () => {},
  });

  const contactsById = useMemo(
    () => new Map(contacts.map((contact) => [contact.id, contact])),
    [contacts],
  );

  const contactsRef = useRef(contacts);
  contactsRef.current = contacts;
  const contactsByIdRef = useRef(contactsById);
  contactsByIdRef.current = contactsById;
  const edgesRef = useRef(edges);
  edgesRef.current = edges;
  const positionsRef = useRef(positions);
  positionsRef.current = positions;
  const pinnedContactIdsRef = useRef(pinnedContactIds);
  pinnedContactIdsRef.current = pinnedContactIds;
  const socialLinksRef = useRef(socialLinks);
  socialLinksRef.current = socialLinks;
  const layoutModeRef = useRef(layoutMode);
  layoutModeRef.current = layoutMode;
  const selectedContactIdRef = useRef(selectedContactId);
  selectedContactIdRef.current = selectedContactId;
  const activeEdgeEditIdRef = useRef(activeEdgeEditId);
  activeEdgeEditIdRef.current = activeEdgeEditId;

  const refs = useMemo<GraphStateRefs>(
    () => ({
      contactsRef,
      contactsByIdRef,
      edgesRef,
      positionsRef,
      pinnedContactIdsRef,
      socialLinksRef,
      layoutModeRef,
      selectedContactIdRef,
      activeEdgeEditIdRef,
    }),
    [],
  );

  const applyHydratedDataset = useCallback(
    (
      rawContacts: Contact[],
      source: 'google' | 'vcard' | 'cloud',
      existingEdges?: RelationshipEdge[],
      existingPositions?: NodePositionMap,
    ) => {
      const storedGenders = loadLocalContactGenders();
      const hydrated = hydrateGraphDataset(
        rawContacts,
        existingEdges,
        existingPositions,
        storedGenders,
      );
      setContacts(hydrated.contacts);
      setBaselineContacts(source === 'google' ? hydrated.sanitizedRawContacts : hydrated.contacts);
      setEdges(hydrated.edges);
      setPositions(hydrated.positions);
      setPinnedContactIds(new Set());
      setActiveSource(source);
      setSelectedContactId(hydrated.initialSelectedContactId);
      setLayoutMode('graph');
      workspaceResetRef.current.setTrayFilter(hydrated.edges.length > 0 ? 'unlinked' : 'all');
      workspaceResetRef.current.setSearchQuery('');
      setActiveEdgeEditId(null);
      setErrorMessage('');
      workspaceResetRef.current.resetSyncAndToast();
      if (source !== 'cloud') {
        workspaceResetRef.current.setMobileTab('map');
      }
      setDatasetNonce((count) => count + 1);
      return hydrated;
    },
    [],
  );

  const handleRemoteGraphLoaded = useCallback(
    (storedGraph: StoredContactGraph, meta: { initialized: boolean }) => {
      setSocialLinks(storedGraph.socialLinks);
      if (storedGraph.contacts.length === 0) {
        if (meta.initialized) {
          setStatusMessage('Grafo inicializado en Firestore sin contactos.');
        }
        return;
      }
      const hydrated = applyHydratedDataset(
        storedGraph.contacts,
        'cloud',
        storedGraph.edges,
        storedGraph.positions,
      );
      setStatusMessage(`Se cargaron ${hydrated.contacts.length} contactos desde Firebase.`);
    },
    [applyHydratedDataset],
  );

  const cloud = useCloudGraph({
    ...cloudOptions,
    onRemoteGraphLoaded: handleRemoteGraphLoaded,
  });

  const persistGraphToCloud = useCallback(
    (
      nextContacts: Contact[],
      nextEdges: RelationshipEdge[],
      nextPositions: NodePositionMap,
      nextSocialLinks: VerifiedSocialLinksMap = socialLinksRef.current,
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

  const loadContactsIntoGraph = useCallback(
    (rawContacts: Contact[], source: 'google' | 'vcard') => {
      const hydrated = applyHydratedDataset(rawContacts, source);
      persistGraphToCloud(hydrated.contacts, hydrated.edges, hydrated.positions);
    },
    [applyHydratedDataset, persistGraphToCloud],
  );

  const clearGraphDataset = useCallback(() => {
    setContacts([]);
    setBaselineContacts([]);
    setEdges([]);
    setPositions({});
    setSocialLinks({});
    setPinnedContactIds(new Set());
    setActiveSource(null);
    setSelectedContactId('');
    setActiveEdgeEditId(null);
    setErrorMessage('');
  }, []);

  return {
    cloud,
    contacts,
    setContacts,
    baselineContacts,
    setBaselineContacts,
    edges,
    setEdges,
    positions,
    setPositions,
    socialLinks,
    setSocialLinks,
    pinnedContactIds,
    setPinnedContactIds,
    activeSource,
    selectedContactId,
    setSelectedContactId,
    layoutMode,
    setLayoutMode,
    coupleBranchesEnabled,
    setCoupleBranchesEnabled,
    activeEdgeEditId,
    setActiveEdgeEditId,
    datasetNonce,
    setDatasetNonce,
    errorMessage,
    setErrorMessage,
    statusMessage,
    setStatusMessage,
    contactsById,
    refs,
    workspaceResetRef,
    persistGraphToCloud,
    loadContactsIntoGraph,
    clearGraphDataset,
  };
}
