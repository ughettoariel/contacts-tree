import { useCallback, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { findOpenSpotNear } from '../components/layoutHelpers';
import type { MobileSheetTab } from '../components/MobileTabBar';
import type { LayoutMode } from '../components/TreeCanvas';
import type { ToastNotice } from '../components/UndoToast';
import {
  createBidirectionalEdge,
  getContactFullName,
  syncRelationsFromEdges,
  type Contact,
  type NodePosition,
  type NodePositionMap,
  type RelationshipEdge,
} from '../core';
import type { GraphStateRefs, PersistGraphToCloudFn } from './types';

interface UseGraphUndoHistoryOptions {
  refs: GraphStateRefs;
  linkedContactIdsRef: RefObject<Set<string>>;
  visibleGraphPositionsRef: RefObject<NodePositionMap>;
  isMobileViewportRef: RefObject<boolean>;
  setContacts: Dispatch<SetStateAction<Contact[]>>;
  setEdges: Dispatch<SetStateAction<RelationshipEdge[]>>;
  setPositions: Dispatch<SetStateAction<NodePositionMap>>;
  setPinnedContactIds: Dispatch<SetStateAction<Set<string>>>;
  setSelectedContactId: Dispatch<SetStateAction<string>>;
  setLayoutMode: Dispatch<SetStateAction<LayoutMode>>;
  setActiveEdgeEditId: Dispatch<SetStateAction<string | null>>;
  setMobileTab: Dispatch<SetStateAction<MobileSheetTab>>;
  setStatusMessage: Dispatch<SetStateAction<string>>;
  requestFocusOnContact: (contactId: string) => void;
  persistGraphToCloud: PersistGraphToCloudFn;
}

export function useGraphUndoHistory({
  refs,
  linkedContactIdsRef,
  visibleGraphPositionsRef,
  isMobileViewportRef,
  setContacts,
  setEdges,
  setPositions,
  setPinnedContactIds,
  setSelectedContactId,
  setLayoutMode,
  setActiveEdgeEditId,
  setMobileTab,
  setStatusMessage,
  requestFocusOnContact,
  persistGraphToCloud,
}: UseGraphUndoHistoryOptions) {
  const [toast, setToast] = useState<ToastNotice | null>(null);
  const toastCounterRef = useRef(0);

  const {
    contactsRef,
    contactsByIdRef,
    edgesRef,
    positionsRef,
    pinnedContactIdsRef,
    layoutModeRef,
    selectedContactIdRef,
    activeEdgeEditIdRef,
  } = refs;

  const showToast = useCallback(
    (message: string, onUndo?: () => void) => {
      toastCounterRef.current += 1;
      setToast({
        id: toastCounterRef.current,
        message,
        undoLabel: onUndo ? 'Deshacer' : undefined,
        onUndo,
      });
      setStatusMessage(message);
    },
    [setStatusMessage],
  );

  const dismissToast = useCallback(() => {
    setToast(null);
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
    [
      contactsByIdRef,
      contactsRef,
      edgesRef,
      isMobileViewportRef,
      layoutModeRef,
      linkedContactIdsRef,
      persistGraphToCloud,
      pinnedContactIdsRef,
      positionsRef,
      requestFocusOnContact,
      selectedContactIdRef,
      setMobileTab,
      setPinnedContactIds,
      setPositions,
      setSelectedContactId,
      setStatusMessage,
      visibleGraphPositionsRef,
    ],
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
    [
      contactsByIdRef,
      contactsRef,
      edgesRef,
      layoutModeRef,
      persistGraphToCloud,
      positionsRef,
      setLayoutMode,
      setPinnedContactIds,
      setPositions,
      setSelectedContactId,
      setStatusMessage,
    ],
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
    [
      contactsRef,
      edgesRef,
      layoutModeRef,
      persistGraphToCloud,
      positionsRef,
      setLayoutMode,
      setPinnedContactIds,
      setPositions,
      setSelectedContactId,
      visibleGraphPositionsRef,
    ],
  );

  const handleMoveNode = useCallback(
    (contactId: string, position: NodePosition) => {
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
    },
    [setPositions],
  );

  const handleMoveNodeEnd = useCallback(
    (contactId: string, position: NodePosition) => {
      const nextPositions = {
        ...positionsRef.current,
        [contactId]: position,
      };
      setPositions(nextPositions);
      persistGraphToCloud(contactsRef.current, edgesRef.current, nextPositions);
    },
    [contactsRef, edgesRef, persistGraphToCloud, positionsRef, setPositions],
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
    [
      contactsByIdRef,
      contactsRef,
      edgesRef,
      persistGraphToCloud,
      positionsRef,
      setContacts,
      setEdges,
      setPositions,
      setStatusMessage,
      showToast,
    ],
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
    [contactsRef, edgesRef, persistGraphToCloud, positionsRef, setContacts, setEdges, setStatusMessage, showToast],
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
    [contactsRef, edgesRef, persistGraphToCloud, positionsRef, setContacts, setEdges, setStatusMessage, showToast],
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
    [
      activeEdgeEditIdRef,
      contactsByIdRef,
      contactsRef,
      edgesRef,
      persistGraphToCloud,
      positionsRef,
      setActiveEdgeEditId,
      setContacts,
      setEdges,
      setStatusMessage,
      showToast,
    ],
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
    [contactsRef, edgesRef, persistGraphToCloud, positionsRef, setContacts, setStatusMessage],
  );

  return {
    toast,
    showToast,
    dismissToast,
    handleBringToCanvas,
    handleDropTrayContactOnCanvas,
    handleDropTrayContactOnCard,
    handleMoveNode,
    handleMoveNodeEnd,
    handleCreateEdge,
    handleUpdateEdge,
    handleInvertEdge,
    handleDeleteEdge,
    handleUpdateContact,
  };
}
