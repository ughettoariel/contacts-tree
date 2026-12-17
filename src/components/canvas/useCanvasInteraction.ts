import {
  useCallback,
  useEffect,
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
  type WireDragState,
} from './types';
import { useCanvasTrayAndPopovers } from './useCanvasTrayAndPopovers';
import { useCanvasViewport } from './useCanvasViewport';

interface UseCanvasInteractionOptions {
  stageRef: RefObject<HTMLDivElement | null>;
  viewportRef: RefObject<HTMLDivElement | null>;
  visibleContacts: readonly Contact[];
  allContactsById: ReadonlyMap<string, Contact>;
  edges: readonly RelationshipEdge[];
  positions: NodePositionMap;
  layoutMode: LayoutMode;
  draggingTrayContactId: string | null;
  activeEdgeEditId: string | null;
  focusRequest: { contactId: string; nonce: number } | null;
  datasetNonce: number;
  isMobileLayout: boolean;
  onSelectContact: (contactId: string) => void;
  onMoveNode: (contactId: string, position: NodePosition) => void;
  onMoveNodeEnd?: (contactId: string, position: NodePosition) => void;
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
  draggingTrayContactId,
  activeEdgeEditId,
  focusRequest,
  datasetNonce,
  isMobileLayout,
  onSelectContact,
  onMoveNode,
  onMoveNodeEnd,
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
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [wireDrag, setWireDrag] = useState<WireDragState | null>(null);

  const panGestureRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const nodeDragRef = useRef<{
    contactId: string;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    originWorld: NodePosition;
    lastWorld: NodePosition;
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
      if (nodeDragRef.current && nodeDragRef.current.pointerId === event.pointerId) {
        nodeDragRef.current = null;
        setDraggingNodeId(null);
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
      nodeDragRef.current = null;
      wireGestureRef.current = null;
      setIsPanning(false);
      setDraggingNodeId(null);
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

  function handleCanvasPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) {
      return;
    }
    const targetElement = event.target as HTMLElement | null;
    if (
      targetElement?.closest('.canvas-popover') ||
      targetElement?.closest('.canvas-zoom-controls') ||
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
      nodeDragRef.current = null;
      wireGestureRef.current = null;
      setIsPanning(false);
      setDraggingNodeId(null);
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
    setIsPanning(true);
    panGestureRef.current = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      originX: transformRef.current.x,
      originY: transformRef.current.y,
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
        setDraggingNodeId(drag.contactId);
        viewportRef.current?.setPointerCapture?.(event.pointerId);
      }
      if (drag.hasMoved) {
        const currentScale = transformRef.current.scale;
        const nextPosition = {
          x: Math.round(drag.originWorld.x + dx / currentScale),
          y: Math.round(drag.originWorld.y + dy / currentScale),
        };
        drag.lastWorld = nextPosition;
        onMoveNode(drag.contactId, nextPosition);
      }
      return;
    }

    if (panGestureRef.current && panGestureRef.current.pointerId === event.pointerId) {
      const pan = panGestureRef.current;
      setTransform((current) => ({
        ...current,
        x: Math.round(pan.originX + (event.clientX - pan.startClientX)),
        y: Math.round(pan.originY + (event.clientY - pan.startClientY)),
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
        };
      } else {
        setIsPanning(false);
        panGestureRef.current = null;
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
      setDraggingNodeId(null);
      if (drag.hasMoved) {
        if (!isCancelled) {
          onMoveNodeEnd?.(drag.contactId, drag.lastWorld);
        }
        suppressNextNodeClickRef.current = true;
        window.setTimeout(() => {
          suppressNextNodeClickRef.current = false;
        }, 0);
      }
      return;
    }

    if (panGestureRef.current && panGestureRef.current.pointerId === event.pointerId) {
      panGestureRef.current = null;
      setIsPanning(false);
    }
  }

  const handleNodePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLButtonElement>, contactId: string) => {
      if (event.button !== 0 || layoutModeRef.current === 'tree') {
        return;
      }
      const originWorld = positionsRef.current[contactId];
      if (!originWorld) {
        return;
      }
      nodeDragRef.current = {
        contactId,
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        originWorld,
        lastWorld: originWorld,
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
    (contactId: string) => {
      if (suppressNextNodeClickRef.current) {
        return;
      }
      const currentConnectingFromId = connectingFromIdRef.current;
      if (currentConnectingFromId && currentConnectingFromId !== contactId) {
        openRelationPopover(currentConnectingFromId, contactId);
        return;
      }
      onSelectContact(contactId);
    },
    [connectingFromIdRef, onSelectContact, openRelationPopover],
  );

  return {
    transform,
    isPanning,
    draggingNodeId,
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
