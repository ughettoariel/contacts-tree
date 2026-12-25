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
import type {
  AmbiguousRelationItem,
  Contact,
  NodePositionMap,
  RelationshipEdge,
} from '../core';
import { isValidGoogleResourceName } from '../integrations';
import {
  hydrateGraphDataset,
  mergePulledGoogleContacts,
  type MergedGoogleGraphResult,
} from './graphHydration';
import type { AccountSource, GraphStateRefs } from './types';

export interface WorkspaceResetHooks {
  setTrayFilter: (filter: TrayFilter) => void;
  setSearchQuery: (query: string) => void;
  setMobileTab: (tab: MobileSheetTab) => void;
  resetSyncAndToast: () => void;
  resetForAccountSwitch: () => void;
}

export function useContactsGraphState(cloudOptions?: UseCloudGraphOptions) {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [baselineContacts, setBaselineContacts] = useState<Contact[]>([]);
  const [edges, setEdges] = useState<RelationshipEdge[]>([]);
  const [ambiguousRelations, setAmbiguousRelations] = useState<AmbiguousRelationItem[]>([]);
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
    resetForAccountSwitch: () => {},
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
      contactsRef.current = hydrated.contacts;
      edgesRef.current = hydrated.edges;
      positionsRef.current = hydrated.positions;
      setContacts(hydrated.contacts);
      setBaselineContacts(source === 'google' ? hydrated.sanitizedRawContacts : hydrated.contacts);
      setEdges(hydrated.edges);
      setAmbiguousRelations(hydrated.ambiguousRelations);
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

  const clearGraphDataset = useCallback(() => {
    contactsRef.current = [];
    edgesRef.current = [];
    positionsRef.current = {};
    socialLinksRef.current = {};
    setContacts([]);
    setBaselineContacts([]);
    setEdges([]);
    setAmbiguousRelations([]);
    setPositions({});
    setSocialLinks({});
    setPinnedContactIds(new Set());
    setActiveSource(null);
    setSelectedContactId('');
    setActiveEdgeEditId(null);
    setErrorMessage('');
  }, []);

  const handleAccountChanged = useCallback(() => {
    clearGraphDataset();
    workspaceResetRef.current.resetForAccountSwitch();
  }, [clearGraphDataset]);

  const handleRemoteGraphLoaded = useCallback(
    (storedGraph: StoredContactGraph, meta: { initialized: boolean }) => {
      socialLinksRef.current = storedGraph.socialLinks;
      setSocialLinks(storedGraph.socialLinks);
      if (storedGraph.contacts.length === 0) {
        if (meta.initialized) {
          setStatusMessage('Cuenta lista. Sincronizá tus contactos para empezar.');
        }
        return;
      }
      const hasGoogleContacts = storedGraph.contacts.some((contact) =>
        isValidGoogleResourceName(contact.resourceName || contact.id),
      );
      const hydrated = applyHydratedDataset(
        storedGraph.contacts,
        hasGoogleContacts ? 'google' : 'cloud',
        storedGraph.edges,
        storedGraph.positions,
      );
      setStatusMessage(`Se cargaron ${hydrated.contacts.length} contactos guardados en tu cuenta.`);
    },
    [applyHydratedDataset],
  );

  const cloud = useCloudGraph({
    ...cloudOptions,
    onRemoteGraphLoaded: handleRemoteGraphLoaded,
    onAccountChanged: handleAccountChanged,
  });

  const cloudRef = useRef(cloud);
  cloudRef.current = cloud;

  const persistGraphToCloud = useCallback(
    (
      nextContacts: Contact[],
      nextEdges: RelationshipEdge[],
      nextPositions: NodePositionMap,
      nextSocialLinks: VerifiedSocialLinksMap = socialLinksRef.current,
    ) => {
      void cloudRef.current.saveGraph(
        {
          contacts: nextContacts,
          edges: nextEdges,
          positions: nextPositions,
          socialLinks: nextSocialLinks,
        },
        { requireSignedIn: true },
      );
    },
    [],
  );

  const loadContactsIntoGraph = useCallback(
    (
      rawContacts: Contact[],
      source: 'google' | 'vcard',
      existingPositions?: NodePositionMap,
      existingSocialLinks?: VerifiedSocialLinksMap,
    ) => {
      if (existingSocialLinks) {
        socialLinksRef.current = existingSocialLinks;
        setSocialLinks(existingSocialLinks);
      }
      const hydrated = applyHydratedDataset(rawContacts, source, undefined, existingPositions);
      persistGraphToCloud(
        hydrated.contacts,
        hydrated.edges,
        hydrated.positions,
        existingSocialLinks ?? socialLinksRef.current,
      );
    },
    [applyHydratedDataset, persistGraphToCloud],
  );

  const mergeGoogleContactsIntoGraph = useCallback(
    (
      pulledContacts: Contact[],
      overrideExisting?: {
        contacts: Contact[];
        edges: RelationshipEdge[];
        positions: NodePositionMap;
        socialLinks: VerifiedSocialLinksMap;
      },
    ): MergedGoogleGraphResult => {
      const storedGenders = loadLocalContactGenders();
      const merged = mergePulledGoogleContacts({
        pulledContacts,
        existingContacts: overrideExisting?.contacts ?? contactsRef.current,
        existingEdges: overrideExisting?.edges ?? edgesRef.current,
        existingPositions: overrideExisting?.positions ?? positionsRef.current,
        existingSocialLinks: overrideExisting?.socialLinks ?? socialLinksRef.current,
        storedGenders,
        selectedContactId: selectedContactIdRef.current,
      });

      contactsRef.current = merged.contacts;
      edgesRef.current = merged.edges;
      positionsRef.current = merged.positions;
      socialLinksRef.current = merged.socialLinks;
      selectedContactIdRef.current = merged.selectedContactId;

      setContacts(merged.contacts);
      setBaselineContacts(merged.baselineContacts);
      setEdges(merged.edges);
      setAmbiguousRelations(merged.ambiguousRelations);
      setPositions(merged.positions);
      setSocialLinks(merged.socialLinks);
      setActiveSource('google');
      setSelectedContactId(merged.selectedContactId);
      setActiveEdgeEditId(null);
      setErrorMessage('');
      setDatasetNonce((count) => count + 1);

      persistGraphToCloud(merged.contacts, merged.edges, merged.positions, merged.socialLinks);
      return merged;
    },
    [persistGraphToCloud],
  );

  return {
    cloud,
    contacts,
    setContacts,
    baselineContacts,
    setBaselineContacts,
    edges,
    setEdges,
    ambiguousRelations,
    setAmbiguousRelations,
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
    mergeGoogleContactsIntoGraph,
    clearGraphDataset,
  };
}
