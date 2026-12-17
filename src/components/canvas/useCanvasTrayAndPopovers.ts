import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from 'react';
import type { Contact, NodePosition, NodePositionMap, RelationshipEdge } from '../../core';
import { TRAY_CONTACT_DRAG_MIME } from '../AgendaTray';
import type { ActiveEdgeEdit, PendingConnection } from './types';

interface UseCanvasTrayAndPopoversOptions {
  allContactsById: ReadonlyMap<string, Contact>;
  edges: readonly RelationshipEdge[];
  positions: NodePositionMap;
  draggingTrayContactId: string | null;
  activeEdgeEditId: string | null;
  clientToWorld: (clientX: number, clientY: number) => NodePosition;
  onDropTrayContactOnCanvas: (contactId: string, worldPosition: NodePosition) => void;
  onDropTrayContactOnCard: (draggedContactId: string, targetContactId: string) => void;
  onRequestEdgeEdit: (edgeId: string | null) => void;
}

export function useCanvasTrayAndPopovers({
  allContactsById,
  edges,
  positions,
  draggingTrayContactId,
  activeEdgeEditId,
  clientToWorld,
  onDropTrayContactOnCanvas,
  onDropTrayContactOnCard,
  onRequestEdgeEdit,
}: UseCanvasTrayAndPopoversOptions) {
  const [trayDropTargetId, setTrayDropTargetId] = useState<string | null>(null);
  const [isTrayOverCanvas, setIsTrayOverCanvas] = useState(false);
  const [connectingFromId, setConnectingFromId] = useState<string | null>(null);
  const [pendingConnection, setPendingConnection] = useState<PendingConnection | null>(null);
  const [edgeEditAnchor, setEdgeEditAnchor] = useState<{
    edgeId: string;
    point: NodePosition;
  } | null>(null);

  const positionsRef = useRef(positions);
  positionsRef.current = positions;
  const allContactsByIdRef = useRef(allContactsById);
  allContactsByIdRef.current = allContactsById;
  const draggingTrayContactIdRef = useRef(draggingTrayContactId);
  draggingTrayContactIdRef.current = draggingTrayContactId;
  const connectingFromIdRef = useRef(connectingFromId);
  connectingFromIdRef.current = connectingFromId;

  useEffect(() => {
    if (!connectingFromId) {
      return;
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setConnectingFromId(null);
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [connectingFromId]);

  const openRelationPopover = useCallback(
    (fromId: string, toId: string) => {
      if (fromId === toId) {
        return;
      }
      const currentPositions = positionsRef.current;
      const fromPoint = currentPositions[fromId] ?? { x: 480, y: 320 };
      const toPoint = currentPositions[toId] ?? { x: 640, y: 320 };
      onRequestEdgeEdit(null);
      setConnectingFromId(null);
      setPendingConnection({
        fromId,
        toId,
        anchorWorld: {
          x: Math.round((fromPoint.x + toPoint.x) / 2),
          y: Math.round((fromPoint.y + toPoint.y) / 2),
        },
      });
    },
    [onRequestEdgeEdit],
  );

  const openEdgePopover = useCallback(
    (edge: RelationshipEdge, customAnchor?: NodePosition) => {
      const currentPositions = positionsRef.current;
      const start = currentPositions[edge.fromId];
      const end = currentPositions[edge.toId];
      const anchorWorld =
        customAnchor ??
        (start && end
          ? { x: Math.round((start.x + end.x) / 2), y: Math.round((start.y + end.y) / 2) }
          : { x: 480, y: 320 });

      setPendingConnection(null);
      setEdgeEditAnchor({ edgeId: edge.id, point: anchorWorld });
      onRequestEdgeEdit(edge.id);
    },
    [onRequestEdgeEdit],
  );

  const closeEdgePopover = useCallback(() => {
    setEdgeEditAnchor(null);
    onRequestEdgeEdit(null);
  }, [onRequestEdgeEdit]);

  const readDraggedTrayId = useCallback((event: DragEvent<HTMLElement>): string => {
    return (
      event.dataTransfer.getData(TRAY_CONTACT_DRAG_MIME) ||
      event.dataTransfer.getData('text/plain') ||
      draggingTrayContactIdRef.current ||
      ''
    ).trim();
  }, []);

  function handleCanvasDragOver(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    if (!isTrayOverCanvas) {
      setIsTrayOverCanvas(true);
    }
  }

  function handleCanvasDragLeave(event: DragEvent<HTMLDivElement>) {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsTrayOverCanvas(false);
      setTrayDropTargetId(null);
    }
  }

  function handleCanvasDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsTrayOverCanvas(false);
    setTrayDropTargetId(null);
    const contactId = readDraggedTrayId(event);
    if (!contactId || !allContactsById.has(contactId)) {
      return;
    }
    onDropTrayContactOnCanvas(contactId, clientToWorld(event.clientX, event.clientY));
  }

  const handleCardDragOver = useCallback(
    (event: DragEvent<HTMLDivElement>, targetContactId: string) => {
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = 'link';
      setTrayDropTargetId((current) => (current === targetContactId ? current : targetContactId));
    },
    [],
  );

  const handleCardDragLeave = useCallback((targetContactId: string) => {
    setTrayDropTargetId((current) => (current === targetContactId ? null : current));
  }, []);

  const handleCardDrop = useCallback(
    (event: DragEvent<HTMLDivElement>, targetContactId: string) => {
      event.preventDefault();
      event.stopPropagation();
      setIsTrayOverCanvas(false);
      setTrayDropTargetId(null);
      const draggedId = readDraggedTrayId(event);
      if (
        !draggedId ||
        draggedId === targetContactId ||
        !allContactsByIdRef.current.has(draggedId)
      ) {
        return;
      }
      onDropTrayContactOnCard(draggedId, targetContactId);
      openRelationPopover(draggedId, targetContactId);
    },
    [onDropTrayContactOnCard, openRelationPopover, readDraggedTrayId],
  );

  const activeEdgeEdit: ActiveEdgeEdit | null = useMemo(() => {
    if (!activeEdgeEditId) {
      return null;
    }
    const edge = edges.find((candidate) => candidate.id === activeEdgeEditId);
    if (!edge) {
      return null;
    }
    const start = positions[edge.fromId];
    const end = positions[edge.toId];
    const fallbackAnchor =
      start && end
        ? { x: Math.round((start.x + end.x) / 2), y: Math.round((start.y + end.y) / 2) }
        : { x: 480, y: 320 };
    const matchedAnchor =
      edgeEditAnchor && edgeEditAnchor.edgeId === edge.id
        ? edgeEditAnchor.point
        : fallbackAnchor;
    return {
      edgeId: edge.id,
      anchorWorld: matchedAnchor,
    };
  }, [activeEdgeEditId, edgeEditAnchor, edges, positions]);

  return {
    trayDropTargetId,
    isTrayOverCanvas,
    connectingFromId,
    connectingFromIdRef,
    setConnectingFromId,
    pendingConnection,
    setPendingConnection,
    activeEdgeEdit,
    openRelationPopover,
    openEdgePopover,
    closeEdgePopover,
    handleCanvasDragOver,
    handleCanvasDragLeave,
    handleCanvasDrop,
    handleCardDragOver,
    handleCardDragLeave,
    handleCardDrop,
  };
}
