import { useCallback, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { saveLocalContactGender, saveLocalContactGenders } from '../adapters';
import { findOpenSpotNear } from '../components/layoutHelpers';
import type { MobileSheetTab } from '../components/MobileTabBar';
import type { LayoutMode } from '../components/TreeCanvas';
import type { ToastNotice } from '../components/UndoToast';
import {
  computeAutoPositions,
  createBidirectionalEdge,
  findContactsNeedingGenderPrompt,
  getContactFullName,
  makeFamilySuggestionPairKey,
  reconcileInferredFamilyEdges,
  resolveGenderedEdgeLabels,
  syncRelationsFromEdges,
  type AdditionalEdgeInput,
  type Contact,
  type ContactGender,
  type CreateEdgeOptions,
  type FamilyLinkSuggestion,
  type NodePosition,
  type NodePositionMap,
  type RelationshipEdge,
} from '../core';
import type { GraphStateRefs, PersistGraphToCloudFn } from './types';

export interface PendingGenderPrompt {
  edgeId: string;
  edgeIds?: string[];
  contacts: Contact[];
}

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
  setDatasetNonce?: Dispatch<SetStateAction<number>>;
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
  setDatasetNonce,
  setMobileTab,
  setStatusMessage,
  requestFocusOnContact,
  persistGraphToCloud,
}: UseGraphUndoHistoryOptions) {
  const [toast, setToast] = useState<ToastNotice | null>(null);
  const [pendingGenderPrompt, setPendingGenderPrompt] = useState<PendingGenderPrompt | null>(null);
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

  const dismissGenderPrompt = useCallback(() => {
    setPendingGenderPrompt(null);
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

  const handleMoveNodes = useCallback(
    (updates: NodePositionMap) => {
      const entries = Object.entries(updates);
      if (entries.length === 0) {
        return;
      }
      setPositions((current) => {
        let changed = false;
        for (const [contactId, position] of entries) {
          const existing = current[contactId];
          if (!existing || existing.x !== position.x || existing.y !== position.y) {
            changed = true;
            break;
          }
        }
        if (!changed) {
          return current;
        }
        return {
          ...current,
          ...updates,
        };
      });
    },
    [setPositions],
  );

  const handleMoveNodesEnd = useCallback(
    (updates: NodePositionMap, previousNodePositions: NodePositionMap) => {
      const movedEntries = Object.entries(updates);
      if (movedEntries.length === 0) {
        return;
      }
      const hasAnyChange = movedEntries.some(([contactId, position]) => {
        const previous = previousNodePositions[contactId];
        return !previous || previous.x !== position.x || previous.y !== position.y;
      });
      if (!hasAnyChange) {
        return;
      }

      const nextPositions: NodePositionMap = {
        ...positionsRef.current,
        ...updates,
      };
      const snapshotToRestore: NodePositionMap = { ...previousNodePositions };
      setPositions(nextPositions);
      persistGraphToCloud(contactsRef.current, edgesRef.current, nextPositions);

      const movedCount = movedEntries.length;
      const message =
        movedCount === 1
          ? 'Se movió 1 tarjeta.'
          : `Se movieron ${movedCount} tarjetas.`;

      showToast(message, () => {
        const restoredPositions: NodePositionMap = {
          ...positionsRef.current,
          ...snapshotToRestore,
        };
        setPositions(restoredPositions);
        persistGraphToCloud(contactsRef.current, edgesRef.current, restoredPositions);
        setStatusMessage('Se restauraron las posiciones anteriores.');
      });
    },
    [contactsRef, edgesRef, persistGraphToCloud, positionsRef, setPositions, setStatusMessage, showToast],
  );

  const handleCreateEdge = useCallback(
    (
      fromId: string,
      toId: string,
      fromLabel: string,
      toLabel: string,
      options?: CreateEdgeOptions,
    ) => {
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
      const previousPositions = positionsRef.current;
      const resolvedLabels = resolveGenderedEdgeLabels(
        fromLabel,
        toLabel,
        fromContact.gender,
        toContact.gender,
      );
      const existingIndex = previousEdges.findIndex(
        (edge) =>
          (edge.fromId === fromId && edge.toId === toId) ||
          (edge.fromId === toId && edge.toId === fromId),
      );

      let savedEdge: RelationshipEdge;
      let updatedEdges: RelationshipEdge[];
      if (existingIndex >= 0) {
        const existing = previousEdges[existingIndex];
        savedEdge =
          existing.fromId === fromId
            ? {
                ...existing,
                fromLabel: resolvedLabels.fromLabel,
                toLabel: resolvedLabels.toLabel,
                ...(existing.origin === 'inferred' ? { origin: 'manual' as const } : {}),
              }
            : {
                ...existing,
                fromLabel: resolvedLabels.toLabel,
                toLabel: resolvedLabels.fromLabel,
                ...(existing.origin === 'inferred' ? { origin: 'manual' as const } : {}),
              };
        updatedEdges = previousEdges.map((edge, index) =>
          index === existingIndex ? savedEdge : edge,
        );
      } else {
        savedEdge = createBidirectionalEdge(
          fromId,
          toId,
          resolvedLabels.fromLabel,
          resolvedLabels.toLabel,
        );
        updatedEdges = [...previousEdges, savedEdge];
      }

      const createdEdges: RelationshipEdge[] = [savedEdge];
      const nextPositions = { ...previousPositions };
      if (!nextPositions[fromId]) {
        nextPositions[fromId] = findOpenSpotNear(nextPositions[toId], nextPositions);
      }
      if (!nextPositions[toId]) {
        nextPositions[toId] = findOpenSpotNear(nextPositions[fromId], nextPositions);
      }

      const additionalPartnerNames: string[] = [];
      for (const extra of options?.additionalEdges ?? []) {
        if (extra.fromId === extra.toId) {
          continue;
        }
        const extraFrom = contactsByIdRef.current.get(extra.fromId);
        const extraTo = contactsByIdRef.current.get(extra.toId);
        if (!extraFrom || !extraTo) {
          continue;
        }
        const alreadyLinked = updatedEdges.some(
          (edge) =>
            (edge.fromId === extra.fromId && edge.toId === extra.toId) ||
            (edge.fromId === extra.toId && edge.toId === extra.fromId),
        );
        if (alreadyLinked) {
          continue;
        }
        const extraResolved = resolveGenderedEdgeLabels(
          extra.fromLabel,
          extra.toLabel,
          extraFrom.gender,
          extraTo.gender,
        );
        const extraEdge = createBidirectionalEdge(
          extra.fromId,
          extra.toId,
          extraResolved.fromLabel,
          extraResolved.toLabel,
        );
        updatedEdges = [...updatedEdges, extraEdge];
        createdEdges.push(extraEdge);
        if (extra.fromId !== fromId && extra.fromId !== toId) {
          additionalPartnerNames.push(getContactFullName(extraFrom));
        } else if (extra.toId !== fromId && extra.toId !== toId) {
          additionalPartnerNames.push(getContactFullName(extraTo));
        }
        if (!nextPositions[extra.fromId]) {
          nextPositions[extra.fromId] = findOpenSpotNear(
            nextPositions[extra.toId],
            nextPositions,
          );
        }
        if (!nextPositions[extra.toId]) {
          nextPositions[extra.toId] = findOpenSpotNear(
            nextPositions[extra.fromId],
            nextPositions,
          );
        }
      }

      const nextEdges = reconcileInferredFamilyEdges(currentContacts, updatedEdges);
      const nextContacts = syncRelationsFromEdges(currentContacts, nextEdges);

      setEdges(nextEdges);
      setContacts(nextContacts);
      setPositions(nextPositions);
      persistGraphToCloud(nextContacts, nextEdges, nextPositions);

      const promptContactsById = new Map<string, Contact>();
      for (const createdEdge of createdEdges) {
        const promptContacts = findContactsNeedingGenderPrompt(
          nextContacts,
          previousEdges,
          nextEdges,
          createdEdge,
        );
        for (const contact of promptContacts) {
          promptContactsById.set(contact.id, contact);
        }
      }
      if (promptContactsById.size > 0) {
        setPendingGenderPrompt({
          edgeId: createdEdges[0].id,
          ...(createdEdges.length > 1
            ? { edgeIds: createdEdges.map((edge) => edge.id) }
            : {}),
          contacts: Array.from(promptContactsById.values()),
        });
      }

      const toastMessage =
        createdEdges.length === 1
          ? `Vínculo creado entre ${getContactFullName(fromContact)} y ${getContactFullName(toContact)}.`
          : createdEdges.length === 2 && additionalPartnerNames.length === 1
            ? `Vínculos creados entre ${getContactFullName(fromContact)}, ${getContactFullName(toContact)} y ${additionalPartnerNames[0]}.`
            : `Se crearon ${createdEdges.length} vínculos familiares.`;

      showToast(toastMessage, () => {
        const restoredContacts = syncRelationsFromEdges(contactsRef.current, previousEdges);
        setEdges(previousEdges);
        setContacts(restoredContacts);
        setPositions(previousPositions);
        setPendingGenderPrompt(null);
        persistGraphToCloud(restoredContacts, previousEdges, previousPositions);
        setStatusMessage(
          createdEdges.length === 1
            ? 'Se deshizo el último vínculo.'
            : 'Se deshicieron los últimos vínculos.',
        );
      });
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

  const handleCreateBatchEdges = useCallback(
    (inputs: readonly AdditionalEdgeInput[]) => {
      if (inputs.length === 0) {
        return;
      }

      const currentContacts = contactsRef.current;
      const previousEdges = edgesRef.current;
      const previousPositions = positionsRef.current;
      const existingPairKeys = new Set(
        previousEdges.map((edge) => makeFamilySuggestionPairKey(edge.fromId, edge.toId)),
      );
      const seenBatchPairKeys = new Set<string>();
      const skippedPairKeys = new Set<string>();

      const updatedEdges = [...previousEdges];
      const createdEdges: RelationshipEdge[] = [];
      const nextPositions = { ...previousPositions };

      for (const input of inputs) {
        if (input.fromId === input.toId) {
          continue;
        }
        const fromContact = contactsByIdRef.current.get(input.fromId);
        const toContact = contactsByIdRef.current.get(input.toId);
        if (!fromContact || !toContact) {
          continue;
        }

        const pairKey = makeFamilySuggestionPairKey(input.fromId, input.toId);
        if (existingPairKeys.has(pairKey)) {
          skippedPairKeys.add(pairKey);
          continue;
        }
        if (seenBatchPairKeys.has(pairKey)) {
          continue;
        }
        seenBatchPairKeys.add(pairKey);

        const resolvedLabels = resolveGenderedEdgeLabels(
          input.fromLabel,
          input.toLabel,
          fromContact.gender,
          toContact.gender,
        );
        const createdEdge = createBidirectionalEdge(
          input.fromId,
          input.toId,
          resolvedLabels.fromLabel,
          resolvedLabels.toLabel,
        );
        updatedEdges.push(createdEdge);
        createdEdges.push(createdEdge);

        if (!nextPositions[input.fromId]) {
          nextPositions[input.fromId] = findOpenSpotNear(nextPositions[input.toId], nextPositions);
        }
        if (!nextPositions[input.toId]) {
          nextPositions[input.toId] = findOpenSpotNear(nextPositions[input.fromId], nextPositions);
        }
      }

      const skippedCount = skippedPairKeys.size;
      if (createdEdges.length === 0) {
        if (skippedCount > 0) {
          const message =
            skippedCount === 1
              ? 'No se crearon vínculos: 1 par ya estaba vinculado.'
              : `No se crearon vínculos: los ${skippedCount} pares ya estaban vinculados.`;
          showToast(message);
        }
        return;
      }

      const nextEdges = reconcileInferredFamilyEdges(currentContacts, updatedEdges);
      const nextContacts = syncRelationsFromEdges(currentContacts, nextEdges);

      setEdges(nextEdges);
      setContacts(nextContacts);
      setPositions(nextPositions);
      persistGraphToCloud(nextContacts, nextEdges, nextPositions);

      const promptContactsById = new Map<string, Contact>();
      for (const createdEdge of createdEdges) {
        const promptContacts = findContactsNeedingGenderPrompt(
          nextContacts,
          previousEdges,
          nextEdges,
          createdEdge,
        );
        for (const contact of promptContacts) {
          promptContactsById.set(contact.id, contact);
        }
      }
      if (promptContactsById.size > 0) {
        setPendingGenderPrompt({
          edgeId: createdEdges[0].id,
          ...(createdEdges.length > 1
            ? { edgeIds: createdEdges.map((edge) => edge.id) }
            : {}),
          contacts: Array.from(promptContactsById.values()),
        });
      }

      const createdPart =
        createdEdges.length === 1
          ? 'Se creó 1 vínculo'
          : `Se crearon ${createdEdges.length} vínculos`;
      const skippedPart =
        skippedCount === 0
          ? ''
          : skippedCount === 1
            ? ' (1 omitido por ya existir)'
            : ` (${skippedCount} omitidos por ya existir)`;
      const toastMessage = `${createdPart}${skippedPart}.`;

      showToast(toastMessage, () => {
        const restoredContacts = syncRelationsFromEdges(contactsRef.current, previousEdges);
        setEdges(previousEdges);
        setContacts(restoredContacts);
        setPositions(previousPositions);
        setPendingGenderPrompt(null);
        persistGraphToCloud(restoredContacts, previousEdges, previousPositions);
        setStatusMessage(
          createdEdges.length === 1
            ? 'Se deshizo el último vínculo.'
            : 'Se deshicieron los últimos vínculos.',
        );
      });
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
    (
      edgeId: string,
      fromLabel: string,
      toLabel: string,
      options?: { resolveGender?: boolean },
    ) => {
      const currentContacts = contactsRef.current;
      const previousEdges = edgesRef.current;
      const currentPositions = positionsRef.current;
      const targetEdge = previousEdges.find((edge) => edge.id === edgeId);
      if (!targetEdge) {
        return;
      }

      const fromContact = contactsByIdRef.current.get(targetEdge.fromId);
      const toContact = contactsByIdRef.current.get(targetEdge.toId);
      const nextLabels = options?.resolveGender
        ? resolveGenderedEdgeLabels(fromLabel, toLabel, fromContact?.gender, toContact?.gender)
        : { fromLabel, toLabel };

      const savedEdge: RelationshipEdge = {
        ...targetEdge,
        fromLabel: nextLabels.fromLabel,
        toLabel: nextLabels.toLabel,
        ...(targetEdge.origin === 'inferred' ? { origin: 'manual' as const } : {}),
      };
      const updatedEdges = previousEdges.map((edge) => (edge.id === edgeId ? savedEdge : edge));
      const nextEdges = reconcileInferredFamilyEdges(currentContacts, updatedEdges);
      const nextContacts = syncRelationsFromEdges(currentContacts, nextEdges);
      setEdges(nextEdges);
      setContacts(nextContacts);
      persistGraphToCloud(nextContacts, nextEdges, currentPositions);

      const promptContacts = findContactsNeedingGenderPrompt(
        nextContacts,
        previousEdges,
        nextEdges,
        savedEdge,
      );
      if (promptContacts.length > 0) {
        setPendingGenderPrompt({ edgeId: savedEdge.id, contacts: promptContacts });
      }

      showToast('Vínculo actualizado.', () => {
        const restoredContacts = syncRelationsFromEdges(contactsRef.current, previousEdges);
        setEdges(previousEdges);
        setContacts(restoredContacts);
        setPendingGenderPrompt(null);
        persistGraphToCloud(restoredContacts, previousEdges, positionsRef.current);
        setStatusMessage('Se restauró el vínculo anterior.');
      });
    },
    [
      contactsByIdRef,
      contactsRef,
      edgesRef,
      persistGraphToCloud,
      positionsRef,
      setContacts,
      setEdges,
      setStatusMessage,
      showToast,
    ],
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

      const invertedEdge: RelationshipEdge = {
        ...targetEdge,
        fromLabel: targetEdge.toLabel,
        toLabel: targetEdge.fromLabel,
        ...(targetEdge.origin === 'inferred' ? { origin: 'manual' as const } : {}),
      };
      const updatedEdges = previousEdges.map((edge) =>
        edge.id === edgeId ? invertedEdge : edge,
      );
      const nextEdges = reconcileInferredFamilyEdges(currentContacts, updatedEdges);
      const nextContacts = syncRelationsFromEdges(currentContacts, nextEdges);
      setEdges(nextEdges);
      setContacts(nextContacts);
      persistGraphToCloud(nextContacts, nextEdges, currentPositions);

      showToast('Se invirtió la dirección del vínculo.', () => {
        const restoredContacts = syncRelationsFromEdges(contactsRef.current, previousEdges);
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
      const remainingEdges = previousEdges.filter((edge) => edge.id !== edgeId);
      const nextEdges =
        removedEdge.origin === 'inferred'
          ? remainingEdges
          : reconcileInferredFamilyEdges(currentContacts, remainingEdges);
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
        const restoredContacts = syncRelationsFromEdges(contactsRef.current, previousEdges);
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
      saveLocalContactGender(contactId, updatedContact.gender);
      const replaced = contactsRef.current.map((contact) =>
        contact.id === contactId ? updatedContact : contact,
      );
      const nextEdges = reconcileInferredFamilyEdges(replaced, currentEdges);
      const nextContacts = syncRelationsFromEdges(replaced, nextEdges);
      setEdges(nextEdges);
      setContacts(nextContacts);
      persistGraphToCloud(nextContacts, nextEdges, positionsRef.current);
      setStatusMessage(`Se guardaron los cambios de ${getContactFullName(updatedContact)}.`);
    },
    [contactsRef, edgesRef, persistGraphToCloud, positionsRef, setContacts, setEdges, setStatusMessage],
  );

  const handleApplyGenderSelections = useCallback(
    (
      selections: Readonly<Record<string, ContactGender>>,
      targetEdgeIds?: string | readonly string[] | null,
    ) => {
      const entries = Object.entries(selections);
      setPendingGenderPrompt(null);
      if (entries.length === 0) {
        return;
      }

      saveLocalContactGenders(selections);
      const updatedContacts = contactsRef.current.map((contact) => {
        const chosenGender = selections[contact.id];
        return chosenGender ? { ...contact, gender: chosenGender } : contact;
      });
      const updatedContactsById = new Map(updatedContacts.map((contact) => [contact.id, contact]));

      const targetEdgeIdSet = new Set<string>(
        Array.isArray(targetEdgeIds)
          ? targetEdgeIds
          : typeof targetEdgeIds === 'string' && targetEdgeIds
            ? [targetEdgeIds]
            : [],
      );

      let nextEdges = edgesRef.current;
      if (targetEdgeIdSet.size > 0) {
        nextEdges = nextEdges.map((edge) => {
          if (!targetEdgeIdSet.has(edge.id)) {
            return edge;
          }
          const fromContact = updatedContactsById.get(edge.fromId);
          const toContact = updatedContactsById.get(edge.toId);
          const resolved = resolveGenderedEdgeLabels(
            edge.fromLabel,
            edge.toLabel,
            fromContact?.gender,
            toContact?.gender,
          );
          return {
            ...edge,
            fromLabel: resolved.fromLabel,
            toLabel: resolved.toLabel,
          };
        });
      }

      const reconciledEdges = reconcileInferredFamilyEdges(updatedContacts, nextEdges);
      const syncedContacts = syncRelationsFromEdges(updatedContacts, reconciledEdges);

      setEdges(reconciledEdges);
      setContacts(syncedContacts);
      persistGraphToCloud(syncedContacts, reconciledEdges, positionsRef.current);
      setStatusMessage('Se guardó el género y se actualizaron los vínculos familiares.');
    },
    [contactsRef, edgesRef, persistGraphToCloud, positionsRef, setContacts, setEdges, setStatusMessage],
  );

  const handleAutoArrange = useCallback(() => {
    const currentContacts = contactsRef.current;
    const currentEdges = edgesRef.current;
    const previousPositions = positionsRef.current;
    const graphContacts = currentContacts.filter(
      (contact) =>
        linkedContactIdsRef.current.has(contact.id) || pinnedContactIdsRef.current.has(contact.id),
    );
    if (graphContacts.length === 0) {
      return;
    }

    const arrangedGraphPositions = computeAutoPositions(graphContacts, currentEdges, {});
    const nextPositions: NodePositionMap = {
      ...previousPositions,
      ...arrangedGraphPositions,
    };

    if (layoutModeRef.current === 'tree') {
      setLayoutMode('graph');
    }
    setPositions(nextPositions);
    setDatasetNonce?.((count) => count + 1);
    persistGraphToCloud(currentContacts, currentEdges, nextPositions);

    showToast('Se organizó el mapa por generaciones.', () => {
      setPositions(previousPositions);
      setDatasetNonce?.((count) => count + 1);
      persistGraphToCloud(contactsRef.current, edgesRef.current, previousPositions);
      setStatusMessage('Se restauraron las posiciones anteriores.');
    });
  }, [
    contactsRef,
    edgesRef,
    layoutModeRef,
    linkedContactIdsRef,
    persistGraphToCloud,
    pinnedContactIdsRef,
    positionsRef,
    setDatasetNonce,
    setLayoutMode,
    setPositions,
    setStatusMessage,
    showToast,
  ]);

  const handleAcceptFamilySuggestions = useCallback(
    (suggestions: readonly FamilyLinkSuggestion[]) => {
      if (suggestions.length === 0) {
        return;
      }
      const currentContacts = contactsRef.current;
      const previousEdges = edgesRef.current;
      const previousPositions = positionsRef.current;
      const existingPairKeys = new Set(
        previousEdges.map((edge) => makeFamilySuggestionPairKey(edge.fromId, edge.toId)),
      );

      const updatedEdges = [...previousEdges];
      const createdEdges: RelationshipEdge[] = [];
      const nextPositions = { ...previousPositions };
      let firstAccepted: FamilyLinkSuggestion | null = null;

      for (const suggestion of suggestions) {
        if (suggestion.fromId === suggestion.toId) {
          continue;
        }
        const fromContact = contactsByIdRef.current.get(suggestion.fromId);
        const toContact = contactsByIdRef.current.get(suggestion.toId);
        if (!fromContact || !toContact) {
          continue;
        }
        const pairKey = makeFamilySuggestionPairKey(suggestion.fromId, suggestion.toId);
        if (existingPairKeys.has(pairKey)) {
          continue;
        }
        existingPairKeys.add(pairKey);

        const resolvedLabels = resolveGenderedEdgeLabels(
          suggestion.fromLabel,
          suggestion.toLabel,
          fromContact.gender,
          toContact.gender,
        );
        const createdEdge = createBidirectionalEdge(
          suggestion.fromId,
          suggestion.toId,
          resolvedLabels.fromLabel,
          resolvedLabels.toLabel,
        );
        updatedEdges.push(createdEdge);
        createdEdges.push(createdEdge);
        if (!firstAccepted) {
          firstAccepted = suggestion;
        }
        if (!nextPositions[suggestion.fromId]) {
          nextPositions[suggestion.fromId] = findOpenSpotNear(
            nextPositions[suggestion.toId],
            nextPositions,
          );
        }
        if (!nextPositions[suggestion.toId]) {
          nextPositions[suggestion.toId] = findOpenSpotNear(
            nextPositions[suggestion.fromId],
            nextPositions,
          );
        }
      }

      if (createdEdges.length === 0) {
        return;
      }

      const nextEdges = reconcileInferredFamilyEdges(currentContacts, updatedEdges);
      const nextContacts = syncRelationsFromEdges(currentContacts, nextEdges);

      setEdges(nextEdges);
      setContacts(nextContacts);
      setPositions(nextPositions);
      persistGraphToCloud(nextContacts, nextEdges, nextPositions);

      const promptContactsById = new Map<string, Contact>();
      for (const createdEdge of createdEdges) {
        const promptContacts = findContactsNeedingGenderPrompt(
          nextContacts,
          previousEdges,
          nextEdges,
          createdEdge,
        );
        for (const contact of promptContacts) {
          promptContactsById.set(contact.id, contact);
        }
      }
      if (promptContactsById.size > 0) {
        setPendingGenderPrompt({
          edgeId: createdEdges[0].id,
          edgeIds: createdEdges.map((edge) => edge.id),
          contacts: Array.from(promptContactsById.values()),
        });
      }

      const toastMessage =
        createdEdges.length === 1 && firstAccepted
          ? `Vínculo sugerido agregado: ${firstAccepted.description}.`
          : `Se agregaron ${createdEdges.length} vínculos sugeridos.`;

      showToast(toastMessage, () => {
        const restoredContacts = syncRelationsFromEdges(contactsRef.current, previousEdges);
        setEdges(previousEdges);
        setContacts(restoredContacts);
        setPositions(previousPositions);
        setPendingGenderPrompt(null);
        persistGraphToCloud(restoredContacts, previousEdges, previousPositions);
        setStatusMessage(
          createdEdges.length === 1
            ? 'Se deshizo el último vínculo sugerido.'
            : 'Se deshicieron los vínculos sugeridos.',
        );
      });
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

  const handleAcceptFamilySuggestion = useCallback(
    (suggestion: FamilyLinkSuggestion) => {
      handleAcceptFamilySuggestions([suggestion]);
    },
    [handleAcceptFamilySuggestions],
  );

  return {
    toast,
    pendingGenderPrompt,
    showToast,
    dismissToast,
    dismissGenderPrompt,
    handleBringToCanvas,
    handleDropTrayContactOnCanvas,
    handleDropTrayContactOnCard,
    handleMoveNode,
    handleMoveNodeEnd,
    handleMoveNodes,
    handleMoveNodesEnd,
    handleAutoArrange,
    handleCreateEdge,
    handleCreateBatchEdges,
    handleAcceptFamilySuggestion,
    handleAcceptFamilySuggestions,
    handleUpdateEdge,
    handleInvertEdge,
    handleDeleteEdge,
    handleUpdateContact,
    handleApplyGenderSelections,
  };
}
