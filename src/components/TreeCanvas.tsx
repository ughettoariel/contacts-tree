import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent,
} from 'react';
import {
  computeCoupleBranchGeometry,
  findCoupleBranches,
  getContactFullName,
  getRelationInfo,
  type Contact,
  type CoupleBranchGeometry,
  type NodePosition,
  type NodePositionMap,
  type RelationshipEdge,
} from '../core';
import { TRAY_CONTACT_DRAG_MIME } from './AgendaTray';
import { EDGE_COLORS } from './avatarUtils';
import {
  clampNumber,
  computePinchTransform,
  createPinchOrigin,
  type PinchOrigin,
  type ScreenPoint,
} from './canvasGestures';
import { ContactAvatar } from './ContactAvatar';
import { EdgeEditPopover } from './EdgeEditPopover';
import { RelationshipPopover } from './RelationshipPopover';

export type LayoutMode = 'graph' | 'tree';

interface PendingConnection {
  fromId: string;
  toId: string;
  anchorWorld: NodePosition;
}

interface ActiveEdgeEdit {
  edgeId: string;
  anchorWorld: NodePosition;
}

interface WireDragState {
  fromId: string;
  pointerWorld: NodePosition;
  hoverTargetId: string | null;
}

interface TreeCanvasProps {
  visibleContacts: readonly Contact[];
  allContactsById: ReadonlyMap<string, Contact>;
  edges: readonly RelationshipEdge[];
  positions: NodePositionMap;
  layoutMode: LayoutMode;
  coupleBranchesEnabled: boolean;
  selectedContactId: string;
  matchingIds: ReadonlySet<string> | null;
  pendingContactIds?: ReadonlySet<string>;
  draggingTrayContactId: string | null;
  activeEdgeEditId: string | null;
  focusRequest: { contactId: string; nonce: number } | null;
  datasetNonce: number;
  totalContactCount: number;
  isMobileLayout?: boolean;
  onOpenSelectedInspector?: () => void;
  onSelectContact: (contactId: string) => void;
  onMoveNode: (contactId: string, position: NodePosition) => void;
  onMoveNodeEnd?: (contactId: string, position: NodePosition) => void;
  onCreateEdge: (fromId: string, toId: string, fromLabel: string, toLabel: string) => void;
  onUpdateEdge: (edgeId: string, fromLabel: string, toLabel: string) => void;
  onInvertEdge: (edgeId: string) => void;
  onDeleteEdge: (edgeId: string) => void;
  onDropTrayContactOnCanvas: (contactId: string, worldPosition: NodePosition) => void;
  onDropTrayContactOnCard: (draggedContactId: string, targetContactId: string) => void;
  onRequestEdgeEdit: (edgeId: string | null) => void;
}

const MIN_SCALE = 0.32;
const MAX_SCALE = 2.2;
const DEFAULT_VIEWPORT_WIDTH = 760;
const DEFAULT_VIEWPORT_HEIGHT = 560;
const CARD_HALF_WIDTH = 92;
const CARD_HALF_HEIGHT = 32;
const EMPTY_COUPLE_TOPOLOGY = {
  branches: [] as ReturnType<typeof findCoupleBranches>['branches'],
  consumedEdgeIds: new Set<string>(),
};

interface DirectEdgeGeometry {
  edge: RelationshipEdge;
  pathData: string;
  labelPoint: NodePosition;
  relationLabel: string;
  relationCategory: ReturnType<typeof getRelationInfo>['category'];
  strokeColor: string;
  fromName: string;
  toName: string;
  touchesSelected: boolean;
}

interface CanvasWorldContentProps {
  visibleContacts: readonly Contact[];
  allContactsById: ReadonlyMap<string, Contact>;
  edgesCount: number;
  positions: NodePositionMap;
  selectedContactId: string;
  matchingIds: ReadonlySet<string> | null;
  pendingContactIds?: ReadonlySet<string>;
  activeEdgeEditId: string | null;
  trayDropTargetId: string | null;
  connectingFromId: string | null;
  draggingNodeId: string | null;
  wireDrag: WireDragState | null;
  coupleGeometries: readonly CoupleBranchGeometry[];
  directEdgeGeometries: readonly DirectEdgeGeometry[];
  onOpenEdgePopover: (edge: RelationshipEdge, customAnchor?: NodePosition) => void;
  onCardDragOver: (event: DragEvent<HTMLDivElement>, targetContactId: string) => void;
  onCardDragLeave: (targetContactId: string) => void;
  onCardDrop: (event: DragEvent<HTMLDivElement>, targetContactId: string) => void;
  onNodePointerDown: (event: ReactPointerEvent<HTMLButtonElement>, contactId: string) => void;
  onNodeClick: (contactId: string) => void;
  onPortPointerDown: (event: ReactPointerEvent<HTMLButtonElement>, contactId: string) => void;
  onPortClick: (event: React.MouseEvent<HTMLButtonElement>, contactId: string) => void;
}

const CanvasWorldContent = memo(function CanvasWorldContent({
  visibleContacts,
  allContactsById,
  edgesCount,
  positions,
  selectedContactId,
  matchingIds,
  pendingContactIds,
  activeEdgeEditId,
  trayDropTargetId,
  connectingFromId,
  draggingNodeId,
  wireDrag,
  coupleGeometries,
  directEdgeGeometries,
  onOpenEdgePopover,
  onCardDragOver,
  onCardDragLeave,
  onCardDrop,
  onNodePointerDown,
  onNodeClick,
  onPortPointerDown,
  onPortClick,
}: CanvasWorldContentProps) {
  const hasSelectedContact = Boolean(selectedContactId && allContactsById.has(selectedContactId));
  const wireOriginPoint = wireDrag ? (positions[wireDrag.fromId] ?? null) : null;
  const wireTargetPoint =
    wireDrag?.hoverTargetId && positions[wireDrag.hoverTargetId]
      ? positions[wireDrag.hoverTargetId]
      : (wireDrag?.pointerWorld ?? null);

  return (
    <>
      <svg
        className="edges-svg"
        role="img"
        aria-label={`Red de ${visibleContacts.length} contactos y ${edgesCount} vínculos`}
        width={1}
        height={1}
      >
        {coupleGeometries.map((geometry) => {
          const isHighlighted = Boolean(
            hasSelectedContact &&
              (geometry.branch.partnerA === selectedContactId ||
                geometry.branch.partnerB === selectedContactId ||
                geometry.branch.childIds.includes(selectedContactId)),
          );
          const stateClass = isHighlighted
            ? 'is-highlighted'
            : hasSelectedContact
              ? 'is-dimmed'
              : '';

          return (
            <g key={geometry.branch.partnerEdge.id} className={`edge-group ${stateClass}`}>
              <path
                d={geometry.partnerPath}
                className="edge-hit-path"
                onClick={() =>
                  onOpenEdgePopover(geometry.branch.partnerEdge, geometry.partnerLabelPoint)
                }
              />
              <path
                d={geometry.partnerPath}
                stroke={EDGE_COLORS.partner}
                className="edge-path"
              />
              <path
                d={geometry.familyPath}
                className="edge-hit-path"
                onClick={() =>
                  onOpenEdgePopover(geometry.branch.sampleChildEdge, geometry.familyLabelPoint)
                }
              />
              <path
                d={geometry.familyPath}
                stroke={EDGE_COLORS.family}
                className="edge-path"
              />
              <circle
                cx={geometry.hubPoint.x}
                cy={geometry.hubPoint.y}
                r={5.5}
                className="couple-hub"
              />
            </g>
          );
        })}

        {directEdgeGeometries.map((item) => {
          const stateClass = item.touchesSelected
            ? 'is-highlighted'
            : hasSelectedContact
              ? 'is-dimmed'
              : '';

          return (
            <g key={item.edge.id} className={`edge-group ${stateClass}`}>
              <path
                d={item.pathData}
                className="edge-hit-path"
                onClick={() => onOpenEdgePopover(item.edge, item.labelPoint)}
              />
              <path d={item.pathData} stroke={item.strokeColor} className="edge-path" />
            </g>
          );
        })}

        {wireOriginPoint && wireTargetPoint ? (
          <path
            d={`M ${wireOriginPoint.x} ${wireOriginPoint.y} L ${wireTargetPoint.x} ${wireTargetPoint.y}`}
            className="wire-preview-path"
          />
        ) : null}
      </svg>

      <div className="edge-pills-layer">
        {coupleGeometries.map((geometry) => {
          const partnerAName = getContactFullName(allContactsById.get(geometry.branch.partnerA));
          const partnerBName = getContactFullName(allContactsById.get(geometry.branch.partnerB));
          const isHighlighted = Boolean(
            hasSelectedContact &&
              (geometry.branch.partnerA === selectedContactId ||
                geometry.branch.partnerB === selectedContactId ||
                geometry.branch.childIds.includes(selectedContactId)),
          );
          const isDimmed = Boolean(hasSelectedContact && !isHighlighted);

          return (
            <div key={geometry.branch.partnerEdge.id}>
              <button
                type="button"
                className={`edge-pill-btn edge-pill-partner ${isDimmed ? 'is-dimmed' : ''}`}
                aria-label={`Editar vínculo ${geometry.partnerLabel} entre ${partnerAName} y ${partnerBName}`}
                style={
                  {
                    '--pill-x': `${geometry.partnerLabelPoint.x}px`,
                    '--pill-y': `${geometry.partnerLabelPoint.y}px`,
                  } as CSSProperties
                }
                onClick={() =>
                  onOpenEdgePopover(geometry.branch.partnerEdge, geometry.partnerLabelPoint)
                }
              >
                {geometry.partnerLabel}
              </button>
              <button
                type="button"
                className={`edge-pill-btn edge-pill-family ${isDimmed ? 'is-dimmed' : ''}`}
                aria-label={`Editar vínculo familiar ${geometry.familyLabel} de ${partnerAName} y ${partnerBName}`}
                style={
                  {
                    '--pill-x': `${geometry.familyLabelPoint.x}px`,
                    '--pill-y': `${geometry.familyLabelPoint.y}px`,
                  } as CSSProperties
                }
                onClick={() =>
                  onOpenEdgePopover(geometry.branch.sampleChildEdge, geometry.familyLabelPoint)
                }
              >
                {geometry.familyLabel}
              </button>
            </div>
          );
        })}

        {directEdgeGeometries.map((item) => {
          const isDimmed = Boolean(hasSelectedContact && !item.touchesSelected);
          return (
            <button
              key={item.edge.id}
              type="button"
              className={`edge-pill-btn edge-pill-${item.relationCategory} ${
                isDimmed ? 'is-dimmed' : ''
              } ${activeEdgeEditId === item.edge.id ? 'is-active' : ''}`}
              aria-label={`Editar vínculo ${item.relationLabel} entre ${item.fromName} y ${item.toName}`}
              style={
                {
                  '--pill-x': `${item.labelPoint.x}px`,
                  '--pill-y': `${item.labelPoint.y}px`,
                } as CSSProperties
              }
              onClick={() => onOpenEdgePopover(item.edge, item.labelPoint)}
            >
              {item.relationLabel}
            </button>
          );
        })}
      </div>

      <div className="nodes-layer">
        {visibleContacts.map((contact) => {
          const position = positions[contact.id];
          if (!position) {
            return null;
          }
          const isSelected = contact.id === selectedContactId;
          const isDimmed = Boolean(matchingIds && !matchingIds.has(contact.id));
          const hasPending = Boolean(pendingContactIds?.has(contact.id));
          const isDropTarget =
            trayDropTargetId === contact.id || wireDrag?.hoverTargetId === contact.id;
          const isConnectingSource =
            connectingFromId === contact.id || wireDrag?.fromId === contact.id;
          const isDragging = draggingNodeId === contact.id;
          const contactName = getContactFullName(contact);

          return (
            <div
              key={contact.id}
              data-contact-id={contact.id}
              className={`contact-node-shell ${isSelected ? 'is-selected' : ''} ${
                isDimmed ? 'is-dimmed' : ''
              } ${hasPending ? 'is-pending' : ''} ${isDropTarget ? 'is-drop-target' : ''} ${
                isConnectingSource ? 'is-connecting-source' : ''
              } ${isDragging ? 'is-dragging' : ''}`}
              style={
                {
                  '--node-x': `${position.x}px`,
                  '--node-y': `${position.y}px`,
                } as CSSProperties
              }
              onDragOver={(event) => onCardDragOver(event, contact.id)}
              onDragLeave={() => onCardDragLeave(contact.id)}
              onDrop={(event) => onCardDrop(event, contact.id)}
            >
              <button
                type="button"
                className="contact-node"
                aria-pressed={isSelected}
                onPointerDown={(event) => onNodePointerDown(event, contact.id)}
                onClick={() => onNodeClick(contact.id)}
              >
                <ContactAvatar contact={contact} size="sm" />
                <span className="contact-node-text">
                  <span className="contact-node-name">{contactName}</span>
                  <span className="contact-node-role">
                    {hasPending
                      ? 'Pendiente de sincronizar'
                      : contact.jobTitle || contact.organizationName || 'Contacto'}
                  </span>
                </span>
              </button>

              <button
                type="button"
                className="node-connect-port"
                aria-label={`Conectar a ${contactName} con otro contacto`}
                aria-pressed={connectingFromId === contact.id}
                onPointerDown={(event) => onPortPointerDown(event, contact.id)}
                onClick={(event) => onPortClick(event, contact.id)}
              >
                +
              </button>
            </div>
          );
        })}
      </div>
    </>
  );
});

export const TreeCanvas = memo(function TreeCanvas({
  visibleContacts,
  allContactsById,
  edges,
  positions,
  layoutMode,
  coupleBranchesEnabled,
  selectedContactId,
  matchingIds,
  pendingContactIds,
  draggingTrayContactId,
  activeEdgeEditId,
  focusRequest,
  datasetNonce,
  totalContactCount,
  isMobileLayout = false,
  onOpenSelectedInspector,
  onSelectContact,
  onMoveNode,
  onMoveNodeEnd,
  onCreateEdge,
  onUpdateEdge,
  onInvertEdge,
  onDeleteEdge,
  onDropTrayContactOnCanvas,
  onDropTrayContactOnCard,
  onRequestEdgeEdit,
}: TreeCanvasProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasHeadingId = useId();

  const [transform, setTransform] = useState({ x: 40, y: 30, scale: 1 });
  const transformRef = useRef(transform);
  transformRef.current = transform;
  const [isPanning, setIsPanning] = useState(false);
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [trayDropTargetId, setTrayDropTargetId] = useState<string | null>(null);
  const [isTrayOverCanvas, setIsTrayOverCanvas] = useState(false);
  const [connectingFromId, setConnectingFromId] = useState<string | null>(null);
  const [wireDrag, setWireDrag] = useState<WireDragState | null>(null);
  const [pendingConnection, setPendingConnection] = useState<PendingConnection | null>(null);
  const [edgeEditAnchor, setEdgeEditAnchor] = useState<{
    edgeId: string;
    point: NodePosition;
  } | null>(null);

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

  const selectedContact = allContactsById.get(selectedContactId) ?? null;

  const positionsRef = useRef(positions);
  positionsRef.current = positions;
  const allContactsByIdRef = useRef(allContactsById);
  allContactsByIdRef.current = allContactsById;
  const draggingTrayContactIdRef = useRef(draggingTrayContactId);
  draggingTrayContactIdRef.current = draggingTrayContactId;
  const connectingFromIdRef = useRef(connectingFromId);
  connectingFromIdRef.current = connectingFromId;
  const layoutModeRef = useRef(layoutMode);
  layoutModeRef.current = layoutMode;

  // Separate topology detection from coordinate geometry so dragging nodes or selecting contacts never re-runs findCoupleBranches.
  const coupleTopology = useMemo(() => {
    if (!coupleBranchesEnabled) {
      return EMPTY_COUPLE_TOPOLOGY;
    }
    return findCoupleBranches(visibleContacts, edges);
  }, [coupleBranchesEnabled, edges, visibleContacts]);

  const coupleGeometries = useMemo(
    () =>
      coupleTopology.branches
        .map((branch) => computeCoupleBranchGeometry(branch, positions, selectedContactId))
        .filter((geometry): geometry is NonNullable<typeof geometry> => Boolean(geometry)),
    [coupleTopology.branches, positions, selectedContactId],
  );

  const directEdges = useMemo(
    () => edges.filter((edge) => !coupleTopology.consumedEdgeIds.has(edge.id)),
    [coupleTopology.consumedEdgeIds, edges],
  );

  const directEdgeGeometries = useMemo<DirectEdgeGeometry[]>(() => {
    const items: DirectEdgeGeometry[] = [];
    for (const edge of directEdges) {
      const start = positions[edge.fromId];
      const end = positions[edge.toId];
      if (!start || !end) {
        continue;
      }
      const deltaX = end.x - start.x;
      const deltaY = end.y - start.y;
      const distance = Math.hypot(deltaX, deltaY) || 1;
      const midX = (start.x + end.x) / 2;
      const midY = (start.y + end.y) / 2;
      const curveOffset = Math.min(34, distance * 0.12);
      const controlX = Math.round((midX + (-deltaY / distance) * curveOffset) * 10) / 10;
      const controlY = Math.round((midY + (deltaX / distance) * curveOffset) * 10) / 10;
      const labelX = Math.round(0.25 * start.x + 0.5 * controlX + 0.25 * end.x);
      const labelY = Math.round(0.25 * start.y + 0.5 * controlY + 0.25 * end.y);

      const activeLabel = selectedContactId === edge.toId ? edge.toLabel : edge.fromLabel;
      const relationInfo = getRelationInfo(activeLabel);
      const touchesSelected = Boolean(
        selectedContactId && (edge.fromId === selectedContactId || edge.toId === selectedContactId),
      );

      items.push({
        edge,
        pathData: `M ${start.x} ${start.y} Q ${controlX} ${controlY} ${end.x} ${end.y}`,
        labelPoint: { x: labelX, y: labelY },
        relationLabel: relationInfo.label,
        relationCategory: relationInfo.category,
        strokeColor: EDGE_COLORS[relationInfo.category],
        fromName: getContactFullName(allContactsById.get(edge.fromId)),
        toName: getContactFullName(allContactsById.get(edge.toId)),
        touchesSelected,
      });
    }
    return items;
  }, [allContactsById, directEdges, positions, selectedContactId]);

  const getViewportDimensions = useCallback(() => {
    const viewport = viewportRef.current;
    const width = viewport?.clientWidth || DEFAULT_VIEWPORT_WIDTH;
    const height = viewport?.clientHeight || DEFAULT_VIEWPORT_HEIGHT;
    return { width, height };
  }, []);

  const clientToWorld = useCallback((clientX: number, clientY: number): NodePosition => {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) {
      return { x: 480, y: 320 };
    }
    const currentTransform = transformRef.current;
    return {
      x: Math.round((clientX - rect.left - currentTransform.x) / currentTransform.scale),
      y: Math.round((clientY - rect.top - currentTransform.y) / currentTransform.scale),
    };
  }, []);

  const worldToStageClamped = useCallback(
    (worldPoint: NodePosition, popoverWidth = 288, popoverHeight = 320): NodePosition => {
      const stageRect = stageRef.current?.getBoundingClientRect();
      const viewportRect = viewportRef.current?.getBoundingClientRect();
      const stageWidth = stageRect?.width || DEFAULT_VIEWPORT_WIDTH;
      const stageHeight = stageRect?.height || DEFAULT_VIEWPORT_HEIGHT;
      const offsetX = viewportRect && stageRect ? viewportRect.left - stageRect.left : 0;
      const offsetY = viewportRect && stageRect ? viewportRect.top - stageRect.top : 0;

      const screenX = offsetX + worldPoint.x * transform.scale + transform.x;
      const screenY = offsetY + worldPoint.y * transform.scale + transform.y;

      return {
        x: Math.round(
          clampNumber(screenX - popoverWidth / 2, 12, Math.max(12, stageWidth - popoverWidth - 12)),
        ),
        y: Math.round(
          clampNumber(screenY + 18, 12, Math.max(12, stageHeight - popoverHeight - 12)),
        ),
      };
    },
    [transform.scale, transform.x, transform.y],
  );

  const fitToScreen = useCallback(() => {
    const coords = visibleContacts
      .map((contact) => positions[contact.id])
      .filter((point): point is NodePosition => Boolean(point));

    if (coords.length === 0) {
      setTransform({ x: 40, y: 30, scale: 1 });
      return;
    }

    const { width, height } = getViewportDimensions();
    const minX = Math.min(...coords.map((point) => point.x)) - CARD_HALF_WIDTH - 40;
    const maxX = Math.max(...coords.map((point) => point.x)) + CARD_HALF_WIDTH + 40;
    const minY = Math.min(...coords.map((point) => point.y)) - CARD_HALF_HEIGHT - 44;
    const maxY = Math.max(...coords.map((point) => point.y)) + CARD_HALF_HEIGHT + 44;

    const boundsWidth = Math.max(260, maxX - minX);
    const boundsHeight = Math.max(200, maxY - minY);
    const horizontalPadding = width < 520 ? 20 : 34;
    const topPadding = isMobileLayout ? 64 : 32;
    const bottomPadding = isMobileLayout ? 86 : 68;
    const availableWidth = Math.max(180, width - horizontalPadding * 2);
    const availableHeight = Math.max(160, height - topPadding - bottomPadding);
    const fitScale = clampNumber(
      Math.min(availableWidth / boundsWidth, availableHeight / boundsHeight),
      width < 520 ? 0.34 : 0.45,
      1.15,
    );

    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    const targetCenterY = topPadding + availableHeight / 2;

    setTransform({
      x: Math.round(width / 2 - centerX * fitScale),
      y: Math.round(targetCenterY - centerY * fitScale),
      scale: Number(fitScale.toFixed(2)),
    });
  }, [getViewportDimensions, isMobileLayout, positions, visibleContacts]);

  // Refit whenever the dataset or layout mode changes.
  useEffect(() => {
    fitToScreen();
    // Intentionally scoped to dataset load and layout mode switch so node drags don't jump the camera.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasetNonce, layoutMode]);

  // Refit cleanly when the canvas viewport resizes (e.g. mobile orientation or tray collapse).
  const fitToScreenRef = useRef(fitToScreen);
  fitToScreenRef.current = fitToScreen;

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || typeof ResizeObserver === 'undefined') {
      return;
    }
    let lastWidth = viewport.clientWidth;
    let lastHeight = viewport.clientHeight;
    let frameId = 0;

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) {
        return;
      }
      const nextWidth = Math.round(entry.contentRect.width);
      const nextHeight = Math.round(entry.contentRect.height);
      if (Math.abs(nextWidth - lastWidth) < 24 && Math.abs(nextHeight - lastHeight) < 24) {
        return;
      }
      lastWidth = nextWidth;
      lastHeight = nextHeight;
      window.cancelAnimationFrame(frameId);
      frameId = window.requestAnimationFrame(() => {
        fitToScreenRef.current();
      });
    });

    observer.observe(viewport);
    return () => {
      window.cancelAnimationFrame(frameId);
      observer.disconnect();
    };
  }, []);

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

  // Center the camera when the user clicks "Ver" / "+ Traer" for a contact.
  useEffect(() => {
    if (!focusRequest) {
      return;
    }
    const targetPoint = positions[focusRequest.contactId];
    if (!targetPoint) {
      return;
    }
    const { width, height } = getViewportDimensions();
    setTransform((current) => ({
      ...current,
      x: Math.round(width / 2 - targetPoint.x * current.scale),
      y: Math.round(height / 2 - targetPoint.y * current.scale),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest]);

  function zoomBy(factor: number, focalClient?: { x: number; y: number }) {
    const rect = viewportRef.current?.getBoundingClientRect();
    const { width, height } = getViewportDimensions();
    const pivotX = focalClient && rect ? focalClient.x - rect.left : width / 2;
    const pivotY = focalClient && rect ? focalClient.y - rect.top : height / 2;

    setTransform((current) => {
      const nextScale = Number(clampNumber(current.scale * factor, MIN_SCALE, MAX_SCALE).toFixed(2));
      if (nextScale === current.scale) {
        return current;
      }
      const worldX = (pivotX - current.x) / current.scale;
      const worldY = (pivotY - current.y) / current.scale;
      return {
        scale: nextScale,
        x: Math.round(pivotX - worldX * nextScale),
        y: Math.round(pivotY - worldY * nextScale),
      };
    });
  }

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

  function handleCanvasPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) {
      return;
    }

    const targetElement = event.target as HTMLElement | null;
    const isInteractiveOverlay = Boolean(
      targetElement?.closest('.canvas-popover') ||
        targetElement?.closest('.canvas-zoom-controls') ||
        targetElement?.closest('.mobile-selection-pill'),
    );
    if (isInteractiveOverlay) {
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
        const pointerWorld = clientToWorld(event.clientX, event.clientY);
        const hoverTargetId = findCardIdUnderClientPoint(
          event.clientX,
          event.clientY,
          gesture.fromId,
        );
        setWireDrag({
          fromId: gesture.fromId,
          pointerWorld,
          hoverTargetId,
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
        const [[remainingPointerId, remainingPoint]] = Array.from(activePointersRef.current.entries());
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
        return;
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

  function handleWheel(event: WheelEvent<HTMLDivElement>) {
    if (visibleContacts.length === 0) {
      return;
    }
    const factor = event.deltaY < 0 ? 1.12 : 0.89;
    zoomBy(factor, { x: event.clientX, y: event.clientY });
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
    (event: React.MouseEvent<HTMLButtonElement>, contactId: string) => {
      event.stopPropagation();
      if (suppressNextPortClickRef.current) {
        return;
      }
      setConnectingFromId((current) => (current === contactId ? null : contactId));
    },
    [],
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
    [onSelectContact, openRelationPopover],
  );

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

  function handleCanvasDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setIsTrayOverCanvas(false);
    setTrayDropTargetId(null);
    const contactId = readDraggedTrayId(event);
    if (!contactId || !allContactsById.has(contactId)) {
      return;
    }
    const dropWorld = clientToWorld(event.clientX, event.clientY);
    onDropTrayContactOnCanvas(contactId, dropWorld);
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

  const activeEditEdgeObj = activeEdgeEdit
    ? edges.find((edge) => edge.id === activeEdgeEdit.edgeId) ?? null
    : null;
  const activeEditFrom = activeEditEdgeObj
    ? allContactsById.get(activeEditEdgeObj.fromId) ?? null
    : null;
  const activeEditTo = activeEditEdgeObj
    ? allContactsById.get(activeEditEdgeObj.toId) ?? null
    : null;

  const pendingFromContact = pendingConnection
    ? allContactsById.get(pendingConnection.fromId) ?? null
    : null;
  const pendingToContact = pendingConnection
    ? allContactsById.get(pendingConnection.toId) ?? null
    : null;

  const connectingFromContact = connectingFromId
    ? allContactsById.get(connectingFromId) ?? null
    : null;

  const zoomPercent = Math.round(transform.scale * 100);

  return (
    <main
      id="contenido-principal"
      tabIndex={-1}
      ref={stageRef}
      className="canvas-stage"
      aria-labelledby={canvasHeadingId}
    >
      <h2 id={canvasHeadingId} className="visually-hidden">
        Mapa visual de contactos
      </h2>

      {connectingFromContact ? (
        <div className="connect-mode-banner" role="status">
          <span>
            Elegí otro contacto para conectar con {getContactFullName(connectingFromContact)}
          </span>
          <button
            type="button"
            className="btn btn-compact"
            onClick={() => setConnectingFromId(null)}
          >
            Cancelar
          </button>
        </div>
      ) : null}

      <div
        ref={viewportRef}
        className={`canvas-viewport ${isPanning ? 'is-panning' : ''} ${
          isTrayOverCanvas ? 'is-tray-drop-active' : ''
        }`}
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onPointerCancel={handleCanvasPointerUp}
        onWheel={handleWheel}
        onDragOver={handleCanvasDragOver}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setIsTrayOverCanvas(false);
            setTrayDropTargetId(null);
          }
        }}
        onDrop={handleCanvasDrop}
      >
        {visibleContacts.length === 0 ? (
          <div className="stage-empty">
            <p className="stage-empty-title">Todavía no hay contactos en el mapa</p>
            <p className="muted-text">
              Tus {totalContactCount} contactos están listos en la Agenda. Arrastrá una tarjeta acá
              o tocá + Traer para empezar a conectar vínculos.
            </p>
          </div>
        ) : (
          <div
            className="canvas-world"
            style={{
              transform: `translate3d(${transform.x}px, ${transform.y}px, 0) scale(${transform.scale})`,
            }}
          >
            <CanvasWorldContent
              visibleContacts={visibleContacts}
              allContactsById={allContactsById}
              edgesCount={edges.length}
              positions={positions}
              selectedContactId={selectedContactId}
              matchingIds={matchingIds}
              pendingContactIds={pendingContactIds}
              activeEdgeEditId={activeEdgeEditId}
              trayDropTargetId={trayDropTargetId}
              connectingFromId={connectingFromId}
              draggingNodeId={draggingNodeId}
              wireDrag={wireDrag}
              coupleGeometries={coupleGeometries}
              directEdgeGeometries={directEdgeGeometries}
              onOpenEdgePopover={openEdgePopover}
              onCardDragOver={handleCardDragOver}
              onCardDragLeave={handleCardDragLeave}
              onCardDrop={handleCardDrop}
              onNodePointerDown={handleNodePointerDown}
              onNodeClick={handleNodeClick}
              onPortPointerDown={handlePortPointerDown}
              onPortClick={handlePortClick}
            />
          </div>
        )}
      </div>

      {pendingFromContact && pendingToContact && pendingConnection ? (
        <RelationshipPopover
          fromContact={pendingFromContact}
          toContact={pendingToContact}
          anchorX={worldToStageClamped(pendingConnection.anchorWorld).x}
          anchorY={worldToStageClamped(pendingConnection.anchorWorld).y}
          onCreateRelation={(fromLabel, toLabel) => {
            onCreateEdge(pendingFromContact.id, pendingToContact.id, fromLabel, toLabel);
            setPendingConnection(null);
          }}
          onClose={() => setPendingConnection(null)}
        />
      ) : null}

      {activeEditEdgeObj && activeEditFrom && activeEditTo && activeEdgeEdit ? (
        <EdgeEditPopover
          edge={activeEditEdgeObj}
          fromContact={activeEditFrom}
          toContact={activeEditTo}
          anchorX={worldToStageClamped(activeEdgeEdit.anchorWorld, 296, 330).x}
          anchorY={worldToStageClamped(activeEdgeEdit.anchorWorld, 296, 330).y}
          onUpdateEdge={onUpdateEdge}
          onInvertEdge={onInvertEdge}
          onDeleteEdge={(edgeId) => {
            onDeleteEdge(edgeId);
            closeEdgePopover();
          }}
          onClose={closeEdgePopover}
        />
      ) : null}

      {isMobileLayout ? (
        <>
          <div
            className="canvas-zoom-controls canvas-zoom-mobile"
            role="group"
            aria-label="Controles de zoom"
          >
            <button
              type="button"
              className="btn btn-compact canvas-zoom-btn"
              aria-label="Alejar mapa"
              onClick={() => zoomBy(0.84)}
            >
              −
            </button>
            <span className="zoom-readout" aria-live="off">
              {zoomPercent}%
            </span>
            <button
              type="button"
              className="btn btn-compact canvas-zoom-btn"
              aria-label="Acercar mapa"
              onClick={() => zoomBy(1.18)}
            >
              +
            </button>
            <button
              type="button"
              className="btn btn-compact canvas-zoom-fit"
              onClick={fitToScreen}
            >
              Ajustar
            </button>
          </div>

          {selectedContact && visibleContacts.length > 0 && onOpenSelectedInspector ? (
            <div className="mobile-selection-pill">
              <button
                type="button"
                className="mobile-selection-main"
                onClick={onOpenSelectedInspector}
                aria-label={`Abrir ficha de ${getContactFullName(selectedContact)}`}
              >
                <ContactAvatar contact={selectedContact} size="sm" />
                <span className="mobile-selection-text">
                  <span className="mobile-selection-name">
                    {getContactFullName(selectedContact)}
                  </span>
                  <span className="mobile-selection-sub">
                    {selectedContact.jobTitle ||
                      selectedContact.organizationName ||
                      `${visibleContacts.length} en mapa · ${edges.length} vínculos`}
                  </span>
                </span>
                <span className="mobile-selection-cta" aria-hidden="true">
                  Ver ficha
                </span>
              </button>
            </div>
          ) : null}
        </>
      ) : (
        <>
          <div className="canvas-legend-floating">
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
          </div>

          <div className="canvas-hud">
            <div className="canvas-hud-cluster">
              <div className="canvas-summary">
                {visibleContacts.length} en mapa · {edges.length} vínculos ·{' '}
                {coupleGeometries.length} ramas de pareja
              </div>
            </div>

            <div className="canvas-zoom-controls" role="group" aria-label="Controles de zoom">
              <button
                type="button"
                className="btn btn-compact btn-quiet"
                aria-label="Alejar mapa"
                onClick={() => zoomBy(0.84)}
              >
                −
              </button>
              <span className="zoom-readout" aria-live="off">
                {zoomPercent}%
              </span>
              <button
                type="button"
                className="btn btn-compact btn-quiet"
                aria-label="Acercar mapa"
                onClick={() => zoomBy(1.18)}
              >
                +
              </button>
              <span className="canvas-hud-sep" aria-hidden="true" />
              <button type="button" className="btn btn-compact btn-quiet" onClick={fitToScreen}>
                Ajustar
              </button>
            </div>
          </div>
        </>
      )}
    </main>
  );
});
