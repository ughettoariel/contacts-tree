import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import type { Contact, NodePosition, NodePositionMap, RelationshipEdge } from '../../core';
import {
  computePinchTransform,
  createPinchOrigin,
  type PinchOrigin,
  type ScreenPoint,
} from '../canvasGestures';
import {
  CARD_HALF_HEIGHT,
  CARD_HALF_WIDTH,
  MAX_SCALE,
  MIN_SCALE,
  type LayoutMode,
  type MarqueeRect,
  type WireDragState,
} from './types';
import { useCanvasTrayAndPopovers } from './useCanvasTrayAndPopovers';
import { useCanvasViewport } from './useCanvasViewport';

const EMPTY_ID_SET: ReadonlySet<string> = new Set();

interface UseCanvasInteractionOptions {
  stageRef: RefObject<HTMLDivElement | null>;
  viewportRef: RefObject<HTMLDivElement | null>;
  visibleContacts: readonly Contact[];
  allContactsById: ReadonlyMap<string, Contact>;
  edges: readonly RelationshipEdge[];
  positions: NodePositionMap;
  layoutMode: LayoutMode;
  selectedContactId: string;
  draggingTrayContactId: string | null;
  activeEdgeEditId: string | null;
  focusRequest: { contactId: string; nonce: number } | null;
  datasetNonce: number;
  isMobileLayout: boolean;
  suspendEscapeClear?: boolean;
  onSelectContact: (contactId: string) => void;
  onMoveNode: (contactId: string, position: NodePosition) => void;
  onMoveNodeEnd?: (contactId: string, position: NodePosition) => void;
  onMoveNodes?: (positions: NodePositionMap) => void;
  onMoveNodesEnd?: (positions: NodePositionMap, previousPositions: NodePositionMap) => void;
  onDropTrayContactOnCanvas: (contactId: string, worldPosition: NodePosition) => void;
  onDropTrayContactOnCard: (draggedContactId: string, targetContactId: string) => void;
  onRequestEdgeEdit: (edgeId: string | null) => void;
}

export function useCanvasInteraction({
  stageRef,
  viewportRef,
  visibleContacts,
  allContactsById,
  edges,
  positions,
  layoutMode,
  selectedContactId,
  draggingTrayContactId,
  activeEdgeEditId,
  focusRequest,
  datasetNonce,
  isMobileLayout,
  suspendEscapeClear = false,
  onSelectContact,
  onMoveNode,
  onMoveNodeEnd,
  onMoveNodes,
  onMoveNodesEnd,
  onDropTrayContactOnCanvas,
  onDropTrayContactOnCard,
  onRequestEdgeEdit,
}: UseCanvasInteractionOptions) {
  const viewport = useCanvasViewport({
    stageRef,
    viewportRef,
    visibleContacts,
    positions,
    layoutMode,
    focusRequest,
    datasetNonce,
    isMobileLayout,
  });
  const { transform, transformRef, setTransform, clientToWorld } = viewport;

  const trayAndPopovers = useCanvasTrayAndPopovers({
    allContactsById,
    edges,
    positions,
    draggingTrayContactId,
    activeEdgeEditId,
    clientToWorld,
    onDropTrayContactOnCanvas,
    onDropTrayContactOnCard,
    onRequestEdgeEdit,
  });
  const {
    connectingFromIdRef,
    setConnectingFromId,
    setPendingConnection,
    openRelationPopover,
    closeEdgePopover,
  } = trayAndPopovers;

  const [isPanning, setIsPanning] = useState(false);
  const [draggingNodeIds, setDraggingNodeIds] = useState<ReadonlySet<string>>(EMPTY_ID_SET);
  const [wireDrag, setWireDrag] = useState<WireDragState | null>(null);
  const [rawMultiSelectedIds, setRawMultiSelectedIds] = useState<ReadonlySet<string>>(EMPTY_ID_SET);
  const [marqueePreviewIds, setMarqueePreviewIds] = useState<ReadonlySet<string>>(EMPTY_ID_SET);
  const [marqueeRect, setMarqueeRect] = useState<MarqueeRect | null>(null);

  const visibleContactIdSet = useMemo(
    () => new Set(visibleContacts.map((contact) => contact.id)),
    [visibleContacts],
  );

  const multiSelectedIds = useMemo<ReadonlySet<string>>(() => {
    if (rawMultiSelectedIds.size < 2) {
      return EMPTY_ID_SET;
    }
    const pruned = new Set<string>();
    for (const id of rawMultiSelectedIds) {
      if (visibleContactIdSet.has(id)) {
        pruned.add(id);
      }
    }
    return pruned.size >= 2 ? pruned : EMPTY_ID_SET;
  }, [rawMultiSelectedIds, visibleContactIdSet]);

  const panGestureRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
    hasMoved: boolean;
  } | null>(null);

  const marqueeGestureRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    currentClientX: number;
    currentClientY: number;
    hasMoved: boolean;
  } | null>(null);

  const nodeDragRef = useRef<{
    contactId: string;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    draggedIds: string[];
    isGroupDrag: boolean;
    originPositions: NodePositionMap;
    lastPositions: NodePositionMap;
    hasMoved: boolean;
  } | null>(null);

  const wireGestureRef = useRef<{
    fromId: string;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    hasDragged: boolean;
  } | null>(null);

  const activePointersRef = useRef<Map<number, ScreenPoint>>(new Map());
  const pinchOriginRef = useRef<PinchOrigin | null>(null);
  const suppressNextNodeClickRef = useRef(false);
  const suppressNextPortClickRef = useRef(false);

  const positionsRef = useRef(positions);
  positionsRef.current = positions;
  const layoutModeRef = useRef(layoutMode);
  layoutModeRef.current = layoutMode;
  const selectedContactIdRef = useRef(selectedContactId);
  selectedContactIdRef.current = selectedContactId;
  const visibleContactIdSetRef = useRef(visibleContactIdSet);
  visibleContactIdSetRef.current = visibleContactIdSet;
  const multiSelectedIdsRef = useRef(multiSelectedIds);
  multiSelectedIdsRef.current = multiSelectedIds;

  const clearMultiSelection = useCallback(() => {
    setRawMultiSelectedIds((current) => (current.size === 0 ? current : EMPTY_ID_SET));
  }, []);

  useEffect(() => {
    setRawMultiSelectedIds(EMPTY_ID_SET);
    setMarqueePreviewIds(EMPTY_ID_SET);
    setMarqueeRect(null);
  }, [datasetNonce, layoutMode]);

  useEffect(() => {
    if (multiSelectedIds.size === 0 || suspendEscapeClear) {
      return;
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setRawMultiSelectedIds(EMPTY_ID_SET);
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [multiSelectedIds.size, suspendEscapeClear]);

  // Reclaim pointers released outside the canvas viewport so ghost pointers never trigger pinch zoom or stale drags.
  useEffect(() => {
    function handleWindowPointerRelease(event: PointerEvent) {
      if (activePointersRef.current.has(event.pointerId)) {
        activePointersRef.current.delete(event.pointerId);
        if (pinchOriginRef.current && activePointersRef.current.size < 2) {
          pinchOriginRef.current = null;
          setIsPanning(false);
          panGestureRef.current = null;
        }
      }
      if (panGestureRef.current && panGestureRef.current.pointerId === event.pointerId) {
        panGestureRef.current = null;
        setIsPanning(false);
      }
      if (marqueeGestureRef.current && marqueeGestureRef.current.pointerId === event.pointerId) {
        marqueeGestureRef.current = null;
        setMarqueePreviewIds(EMPTY_ID_SET);
        setMarqueeRect(null);
      }
      if (nodeDragRef.current && nodeDragRef.current.pointerId === event.pointerId) {
        nodeDragRef.current = null;
        setDraggingNodeIds(EMPTY_ID_SET);
      }
      if (wireGestureRef.current && wireGestureRef.current.pointerId === event.pointerId) {
        wireGestureRef.current = null;
        setWireDrag(null);
      }
    }

    function handleWindowBlur() {
      activePointersRef.current.clear();
      pinchOriginRef.current = null;
      panGestureRef.current = null;
      marqueeGestureRef.current = null;
      nodeDragRef.current = null;
      wireGestureRef.current = null;
      setIsPanning(false);
      setMarqueePreviewIds(EMPTY_ID_SET);
      setMarqueeRect(null);
      setDraggingNodeIds(EMPTY_ID_SET);
      setWireDrag(null);
    }

    window.addEventListener('pointerup', handleWindowPointerRelease);
    window.addEventListener('pointercancel', handleWindowPointerRelease);
    window.addEventListener('blur', handleWindowBlur);
    return () => {
      window.removeEventListener('pointerup', handleWindowPointerRelease);
      window.removeEventListener('pointercancel', handleWindowPointerRelease);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, []);

  function findCardIdUnderClientPoint(
    clientX: number,
    clientY: number,
    excludeId: string,
  ): string | null {
    const worldPoint = clientToWorld(clientX, clientY);
    let closestId: string | null = null;
    let closestDistance = 108;

    for (const contact of visibleContacts) {
      if (contact.id === excludeId) {
        continue;
      }
      const point = positions[contact.id];
      if (!point) {
        continue;
      }
      const dx = Math.abs(point.x - worldPoint.x);
      const dy = Math.abs(point.y - worldPoint.y);
      if (dx <= CARD_HALF_WIDTH + 22 && dy <= CARD_HALF_HEIGHT + 22) {
        const distance = Math.hypot(dx, dy);
        if (distance < closestDistance) {
          closestDistance = distance;
          closestId = contact.id;
        }
      }
    }

    return closestId;
  }

  function findCardIdsInClientMarquee(
    startClientX: number,
    startClientY: number,
    endClientX: number,
    endClientY: number,
  ): string[] {
    const startWorld = clientToWorld(startClientX, startClientY);
    const endWorld = clientToWorld(endClientX, endClientY);
    const minX = Math.min(startWorld.x, endWorld.x);
    const maxX = Math.max(startWorld.x, endWorld.x);
    const minY = Math.min(startWorld.y, endWorld.y);
    const maxY = Math.max(startWorld.y, endWorld.y);

    const matchedIds: string[] = [];
    for (const contact of visibleContacts) {
      const point = positions[contact.id];
      if (!point) {
        continue;
      }
      const cardMinX = point.x - CARD_HALF_WIDTH;
      const cardMaxX = point.x + CARD_HALF_WIDTH;
      const cardMinY = point.y - CARD_HALF_HEIGHT;
      const cardMaxY = point.y + CARD_HALF_HEIGHT;
      if (cardMaxX >= minX && cardMinX <= maxX && cardMaxY >= minY && cardMinY <= maxY) {
        matchedIds.push(contact.id);
      }
    }

    return matchedIds;
  }

  function computeMarqueeRect(
    startClientX: number,
    startClientY: number,
    currentClientX: number,
    currentClientY: number,
  ): MarqueeRect {
    const rect = viewportRef.current?.getBoundingClientRect() ?? { left: 0, top: 0 };
    return {
      left: Math.min(startClientX, currentClientX) - rect.left,
      top: Math.min(startClientY, currentClientY) - rect.top,
      width: Math.abs(currentClientX - startClientX),
      height: Math.abs(currentClientY - startClientY),
    };
  }

  function handleCanvasPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) {
      return;
    }
    const targetElement = event.target as HTMLElement | null;
    if (
      targetElement?.closest('.canvas-popover') ||
      targetElement?.closest('.canvas-zoom-controls') ||
      targetElement?.closest('.canvas-selection-bar') ||
      targetElement?.closest('.mobile-selection-pill')
    ) {
      return;
    }

    activePointersRef.current.set(event.pointerId, {
      clientX: event.clientX,
      clientY: event.clientY,
    });

    if (activePointersRef.current.size === 2) {
      const [first, second] = Array.from(activePointersRef.current.values());
      const rect = viewportRef.current?.getBoundingClientRect() ?? { left: 0, top: 0 };
      panGestureRef.current = null;
      marqueeGestureRef.current = null;
      nodeDragRef.current = null;
      wireGestureRef.current = null;
      setIsPanning(false);
      setMarqueePreviewIds(EMPTY_ID_SET);
      setMarqueeRect(null);
      setDraggingNodeIds(EMPTY_ID_SET);
      setWireDrag(null);
      pinchOriginRef.current = createPinchOrigin(first, second, rect, transformRef.current);
      event.currentTarget.setPointerCapture?.(event.pointerId);
      return;
    }

    if (
      targetElement?.closest('.contact-node-shell') ||
      targetElement?.closest('.edge-pill-btn')
    ) {
      return;
    }

    setPendingConnection(null);
    closeEdgePopover();

    if (event.shiftKey) {
      marqueeGestureRef.current = {
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        currentClientX: event.clientX,
        currentClientY: event.clientY,
        hasMoved: false,
      };
      event.currentTarget.setPointerCapture?.(event.pointerId);
      return;
    }

    setIsPanning(true);
    panGestureRef.current = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      originX: transformRef.current.x,
      originY: transformRef.current.y,
      hasMoved: false,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }

  function handleCanvasPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (activePointersRef.current.has(event.pointerId)) {
      activePointersRef.current.set(event.pointerId, {
        clientX: event.clientX,
        clientY: event.clientY,
      });
    }

    if (pinchOriginRef.current && activePointersRef.current.size >= 2) {
      const [first, second] = Array.from(activePointersRef.current.values());
      const rect = viewportRef.current?.getBoundingClientRect() ?? { left: 0, top: 0 };
      setTransform(
        computePinchTransform(pinchOriginRef.current, first, second, rect, MIN_SCALE, MAX_SCALE),
      );
      return;
    }

    if (marqueeGestureRef.current && marqueeGestureRef.current.pointerId === event.pointerId) {
      const marquee = marqueeGestureRef.current;
      marquee.currentClientX = event.clientX;
      marquee.currentClientY = event.clientY;
      const movedDistance = Math.hypot(
        event.clientX - marquee.startClientX,
        event.clientY - marquee.startClientY,
      );
      if (!marquee.hasMoved && movedDistance > 4) {
        marquee.hasMoved = true;
      }
      if (marquee.hasMoved) {
        setMarqueeRect(
          computeMarqueeRect(
            marquee.startClientX,
            marquee.startClientY,
            event.clientX,
            event.clientY,
          ),
        );
        const matchedIds = findCardIdsInClientMarquee(
          marquee.startClientX,
          marquee.startClientY,
          event.clientX,
          event.clientY,
        );
        setMarqueePreviewIds(matchedIds.length > 0 ? new Set(matchedIds) : EMPTY_ID_SET);
      }
      return;
    }

    if (wireGestureRef.current && wireGestureRef.current.pointerId === event.pointerId) {
      const gesture = wireGestureRef.current;
      const movedDistance = Math.hypot(
        event.clientX - gesture.startClientX,
        event.clientY - gesture.startClientY,
      );
      if (!gesture.hasDragged && movedDistance > 6) {
        gesture.hasDragged = true;
        viewportRef.current?.setPointerCapture?.(event.pointerId);
      }
      if (gesture.hasDragged) {
        setWireDrag({
          fromId: gesture.fromId,
          pointerWorld: clientToWorld(event.clientX, event.clientY),
          hoverTargetId: findCardIdUnderClientPoint(event.clientX, event.clientY, gesture.fromId),
        });
      }
      return;
    }

    if (nodeDragRef.current && nodeDragRef.current.pointerId === event.pointerId) {
      const drag = nodeDragRef.current;
      const dx = event.clientX - drag.startClientX;
      const dy = event.clientY - drag.startClientY;
      if (!drag.hasMoved && Math.hypot(dx, dy) > 5) {
        drag.hasMoved = true;
        if (!drag.isGroupDrag && multiSelectedIdsRef.current.size > 0) {
          setRawMultiSelectedIds(EMPTY_ID_SET);
        }
        setDraggingNodeIds(new Set(drag.draggedIds));
        viewportRef.current?.setPointerCapture?.(event.pointerId);
      }
      if (drag.hasMoved) {
        const currentScale = transformRef.current.scale;
        const deltaWorldX = Math.round(dx / currentScale);
        const deltaWorldY = Math.round(dy / currentScale);
        const nextPositions: NodePositionMap = {};
        for (const id of drag.draggedIds) {
          const origin = drag.originPositions[id];
          if (!origin) {
            continue;
          }
          nextPositions[id] = {
            x: origin.x + deltaWorldX,
            y: origin.y + deltaWorldY,
          };
        }
        drag.lastPositions = nextPositions;
        if (drag.isGroupDrag) {
          if (onMoveNodes) {
            onMoveNodes(nextPositions);
          } else {
            for (const [id, position] of Object.entries(nextPositions)) {
              onMoveNode(id, position);
            }
          }
        } else {
          const singlePosition = nextPositions[drag.contactId];
          if (singlePosition) {
            onMoveNode(drag.contactId, singlePosition);
          }
        }
      }
      return;
    }

    if (panGestureRef.current && panGestureRef.current.pointerId === event.pointerId) {
      const pan = panGestureRef.current;
      const dx = event.clientX - pan.startClientX;
      const dy = event.clientY - pan.startClientY;
      if (!pan.hasMoved && Math.hypot(dx, dy) > 4) {
        pan.hasMoved = true;
      }
      setTransform((current) => ({
        ...current,
        x: Math.round(pan.originX + dx),
        y: Math.round(pan.originY + dy),
      }));
    }
  }

  function handleCanvasPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const isCancelled = event.type === 'pointercancel';
    activePointersRef.current.delete(event.pointerId);

    if (pinchOriginRef.current && activePointersRef.current.size < 2) {
      pinchOriginRef.current = null;
      if (activePointersRef.current.size === 1 && !isCancelled) {
        const [[remainingPointerId, remainingPoint]] = Array.from(
          activePointersRef.current.entries(),
        );
        setIsPanning(true);
        panGestureRef.current = {
          pointerId: remainingPointerId,
          startClientX: remainingPoint.clientX,
          startClientY: remainingPoint.clientY,
          originX: transformRef.current.x,
          originY: transformRef.current.y,
          hasMoved: true,
        };
      } else {
        setIsPanning(false);
        panGestureRef.current = null;
      }
      return;
    }

    if (marqueeGestureRef.current && marqueeGestureRef.current.pointerId === event.pointerId) {
      const marquee = marqueeGestureRef.current;
      marqueeGestureRef.current = null;
      setMarqueePreviewIds(EMPTY_ID_SET);
      setMarqueeRect(null);
      if (!isCancelled && marquee.hasMoved) {
        const matchedIds = findCardIdsInClientMarquee(
          marquee.startClientX,
          marquee.startClientY,
          event.clientX,
          event.clientY,
        );
        if (matchedIds.length >= 2) {
          setRawMultiSelectedIds(new Set(matchedIds));
          if (!matchedIds.includes(selectedContactIdRef.current)) {
            onSelectContact(matchedIds[0]);
          }
        } else if (matchedIds.length === 1) {
          setRawMultiSelectedIds(EMPTY_ID_SET);
          onSelectContact(matchedIds[0]);
        } else {
          setRawMultiSelectedIds(EMPTY_ID_SET);
        }
      } else if (!isCancelled) {
        setRawMultiSelectedIds(EMPTY_ID_SET);
      }
      return;
    }

    if (wireGestureRef.current && wireGestureRef.current.pointerId === event.pointerId) {
      const gesture = wireGestureRef.current;
      wireGestureRef.current = null;
      const targetId =
        gesture.hasDragged && !isCancelled
          ? findCardIdUnderClientPoint(event.clientX, event.clientY, gesture.fromId)
          : null;
      setWireDrag(null);
      if (gesture.hasDragged) {
        suppressNextPortClickRef.current = true;
        window.setTimeout(() => {
          suppressNextPortClickRef.current = false;
        }, 0);
        if (targetId) {
          openRelationPopover(gesture.fromId, targetId);
        }
      }
      return;
    }

    if (nodeDragRef.current && nodeDragRef.current.pointerId === event.pointerId) {
      const drag = nodeDragRef.current;
      nodeDragRef.current = null;
      setDraggingNodeIds(EMPTY_ID_SET);
      if (drag.hasMoved) {
        if (!isCancelled) {
          if (drag.isGroupDrag) {
            if (onMoveNodesEnd) {
              onMoveNodesEnd(drag.lastPositions, drag.originPositions);
            } else if (onMoveNodeEnd) {
              for (const [id, position] of Object.entries(drag.lastPositions)) {
                onMoveNodeEnd(id, position);
              }
            }
          } else {
            const singlePosition = drag.lastPositions[drag.contactId];
            if (singlePosition) {
              onMoveNodeEnd?.(drag.contactId, singlePosition);
            }
          }
        }
        suppressNextNodeClickRef.current = true;
        window.setTimeout(() => {
          suppressNextNodeClickRef.current = false;
        }, 0);
      }
      return;
    }

    if (panGestureRef.current && panGestureRef.current.pointerId === event.pointerId) {
      const pan = panGestureRef.current;
      panGestureRef.current = null;
      setIsPanning(false);
      if (!isCancelled && !pan.hasMoved && multiSelectedIdsRef.current.size > 0) {
        setRawMultiSelectedIds(EMPTY_ID_SET);
      }
    }
  }

  const handleNodePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>, contactId: string) => {
      if (event.button !== 0 || layoutModeRef.current === 'tree') {
        return;
      }
      if (event.metaKey || event.ctrlKey) {
        return;
      }
      const currentPositions = positionsRef.current;
      const originWorld = currentPositions[contactId];
      if (!originWorld) {
        return;
      }

      const activeMultiSelection = multiSelectedIdsRef.current;
      const isGroupDrag = activeMultiSelection.size >= 2 && activeMultiSelection.has(contactId);
      const draggedIds = isGroupDrag
        ? Array.from(activeMultiSelection).filter((id) => Boolean(currentPositions[id]))
        : [contactId];
      const originPositions: NodePositionMap = {};
      for (const id of draggedIds) {
        const position = currentPositions[id];
        if (position) {
          originPositions[id] = position;
        }
      }

      nodeDragRef.current = {
        contactId,
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        draggedIds,
        isGroupDrag: draggedIds.length >= 2,
        originPositions,
        lastPositions: originPositions,
        hasMoved: false,
      };
    },
    [],
  );

  const handlePortPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>, contactId: string) => {
      event.stopPropagation();
      if (event.button !== 0) {
        return;
      }
      wireGestureRef.current = {
        fromId: contactId,
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        hasDragged: false,
      };
    },
    [],
  );

  const handlePortClick = useCallback(
    (event: MouseEvent<HTMLButtonElement>, contactId: string) => {
      event.stopPropagation();
      if (suppressNextPortClickRef.current) {
        return;
      }
      setConnectingFromId((current) => (current === contactId ? null : contactId));
    },
    [setConnectingFromId],
  );

  const handleNodeClick = useCallback(
    (event: MouseEvent<HTMLButtonElement>, contactId: string) => {
      if (suppressNextNodeClickRef.current) {
        return;
      }
      const currentConnectingFromId = connectingFromIdRef.current;
      if (currentConnectingFromId && currentConnectingFromId !== contactId) {
        openRelationPopover(currentConnectingFromId, contactId);
        return;
      }

      if (event.metaKey || event.ctrlKey) {
        const next = new Set(multiSelectedIdsRef.current);
        const currentSingleSelectedId = selectedContactIdRef.current;
        if (
          next.size === 0 &&
          currentSingleSelectedId &&
          currentSingleSelectedId !== contactId &&
          visibleContactIdSetRef.current.has(currentSingleSelectedId)
        ) {
          next.add(currentSingleSelectedId);
        }
        if (next.has(contactId)) {
          next.delete(contactId);
        } else {
          next.add(contactId);
        }

        if (next.size >= 2) {
          setRawMultiSelectedIds(next);
          if (next.has(contactId)) {
            onSelectContact(contactId);
          } else {
            const remainingFirst = next.values().next().value;
            if (remainingFirst && selectedContactIdRef.current === contactId) {
              onSelectContact(remainingFirst);
            }
          }
        } else if (next.size === 1) {
          const remainingId = next.values().next().value;
          setRawMultiSelectedIds(EMPTY_ID_SET);
          if (remainingId) {
            onSelectContact(remainingId);
          }
        } else {
          setRawMultiSelectedIds(EMPTY_ID_SET);
        }
        return;
      }

      if (multiSelectedIdsRef.current.size > 0) {
        setRawMultiSelectedIds(EMPTY_ID_SET);
      }
      onSelectContact(contactId);
    },
    [connectingFromIdRef, onSelectContact, openRelationPopover],
  );

  return {
    transform,
    isPanning,
    draggingNodeIds,
    multiSelectedIds,
    marqueePreviewIds,
    marqueeRect,
    clearMultiSelection,
    trayDropTargetId: trayAndPopovers.trayDropTargetId,
    isTrayOverCanvas: trayAndPopovers.isTrayOverCanvas,
    connectingFromId: trayAndPopovers.connectingFromId,
    setConnectingFromId,
    wireDrag,
    pendingConnection: trayAndPopovers.pendingConnection,
    setPendingConnection,
    activeEdgeEdit: trayAndPopovers.activeEdgeEdit,
    fitToScreen: viewport.fitToScreen,
    zoomBy: viewport.zoomBy,
    worldToStageClamped: viewport.worldToStageClamped,
    openEdgePopover: trayAndPopovers.openEdgePopover,
    closeEdgePopover,
    handleCanvasPointerDown,
    handleCanvasPointerMove,
    handleCanvasPointerUp,
    handleWheel: viewport.handleWheel,
    handleCanvasDragOver: trayAndPopovers.handleCanvasDragOver,
    handleCanvasDragLeave: trayAndPopovers.handleCanvasDragLeave,
    handleCanvasDrop: trayAndPopovers.handleCanvasDrop,
    handleNodePointerDown,
    handleNodeClick,
    handlePortPointerDown,
    handlePortClick,
    handleCardDragOver: trayAndPopovers.handleCardDragOver,
    handleCardDragLeave: trayAndPopovers.handleCardDragLeave,
    handleCardDrop: trayAndPopovers.handleCardDrop,
  };
}
