import {
  useCallback,
  useDeferredValue,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import type { TrayFilter } from '../components/AgendaTray';
import { hasContactPhoto } from '../components/avatarUtils';
import type { MobileSheetTab } from '../components/MobileTabBar';
import type { LayoutMode } from '../components/TreeCanvas';
import { useIsMobileViewport } from '../components/useIsMobileViewport';
import {
  computeAutoPositions,
  computeTreeLayout,
  getContactFullName,
  type Contact,
  type NodePositionMap,
  type RelationshipEdge,
} from '../core';

interface UseResponsiveWorkspaceOptions {
  contacts: Contact[];
  edges: RelationshipEdge[];
  positions: NodePositionMap;
  pinnedContactIds: Set<string>;
  selectedContactId: string;
  layoutMode: LayoutMode;
  setSelectedContactId: Dispatch<SetStateAction<string>>;
  setActiveEdgeEditId: Dispatch<SetStateAction<string | null>>;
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
    ...contact.phones.map((phone) => phone.value),
  ];
  return searchableFields.some((field) => field.toLowerCase().includes(normalizedQuery));
}

export function useResponsiveWorkspace({
  contacts,
  edges,
  positions,
  pinnedContactIds,
  selectedContactId,
  layoutMode,
  setSelectedContactId,
  setActiveEdgeEditId,
}: UseResponsiveWorkspaceOptions) {
  const [trayFilter, setTrayFilter] = useState<TrayFilter>('unlinked');
  const [isTrayCollapsed, setIsTrayCollapsed] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [draggingTrayContactId, setDraggingTrayContactId] = useState<string | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ contactId: string; nonce: number } | null>(
    null,
  );
  const [mobileTab, setMobileTab] = useState<MobileSheetTab>('map');

  const isMobileViewport = useIsMobileViewport();
  const isMobileViewportRef = useRef(isMobileViewport);
  isMobileViewportRef.current = isMobileViewport;
  const focusCounterRef = useRef(0);

  const hasContacts = contacts.length > 0;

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

  const requestFocusOnContact = useCallback((contactId: string) => {
    focusCounterRef.current += 1;
    setFocusRequest({ contactId, nonce: focusCounterRef.current });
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

  const handleMobileSelectTrayContact = useCallback(
    (contactId: string) => {
      setSelectedContactId(contactId);
      setMobileTab('inspector');
    },
    [setSelectedContactId],
  );

  const handleMobileEditEdge = useCallback(
    (edgeId: string) => {
      setActiveEdgeEditId(edgeId);
      setMobileTab('map');
    },
    [setActiveEdgeEditId],
  );

  return {
    trayFilter,
    setTrayFilter,
    isTrayCollapsed,
    searchQuery,
    setSearchQuery,
    draggingTrayContactId,
    setDraggingTrayContactId,
    focusRequest,
    mobileTab,
    setMobileTab,
    isMobileViewport,
    isMobileViewportRef,
    linkedContactIdsRef,
    matchingIds,
    visibleGraph,
    visibleGraphPositionsRef,
    visibleOnCanvasIds,
    unlinkedCount,
    noPhotoCount,
    trayContacts,
    requestFocusOnContact,
    handleToggleTrayCollapse,
    handleTrayDragEnd,
    handleOpenSelectedInspector,
    handleCloseMobileSheet,
    handleMobileSelectTrayContact,
    handleMobileEditEdge,
  };
}
