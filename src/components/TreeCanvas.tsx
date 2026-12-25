import { memo, useId, useMemo, useRef } from 'react';
import {
  computeCoupleBranchGeometry,
  findCoupleBranches,
  getContactFullName,
  getHiddenRedundantInferredEdgeIds,
  getRelationInfo,
  type Contact,
  type NodePosition,
  type NodePositionMap,
  type RelationshipEdge,
} from '../core';
import { EDGE_COLORS } from './avatarUtils';
import { CanvasControls } from './canvas/CanvasControls';
import { CanvasEdgesLayer } from './canvas/CanvasEdgesLayer';
import { CanvasNodesLayer } from './canvas/CanvasNodesLayer';
import type { DirectEdgeGeometry, LayoutMode } from './canvas/types';
import { useCanvasInteraction } from './canvas/useCanvasInteraction';
import { EdgeEditPopover } from './EdgeEditPopover';
import { RelationshipPopover } from './RelationshipPopover';

export type { LayoutMode } from './canvas/types';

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
  onOpenQuickConnect?: () => void;
  onAutoArrange?: () => void;
  onSelectContact: (contactId: string) => void;
  onMoveNode: (contactId: string, position: NodePosition) => void;
  onMoveNodeEnd?: (contactId: string, position: NodePosition) => void;
  onMoveNodes?: (positions: NodePositionMap) => void;
  onMoveNodesEnd?: (positions: NodePositionMap, previousPositions: NodePositionMap) => void;
  onCreateEdge: (fromId: string, toId: string, fromLabel: string, toLabel: string) => void;
  onUpdateEdge: (
    edgeId: string,
    fromLabel: string,
    toLabel: string,
    options?: { resolveGender?: boolean },
  ) => void;
  onInvertEdge: (edgeId: string) => void;
  onDeleteEdge: (edgeId: string) => void;
  onDropTrayContactOnCanvas: (contactId: string, worldPosition: NodePosition) => void;
  onDropTrayContactOnCard: (draggedContactId: string, targetContactId: string) => void;
  onRequestEdgeEdit: (edgeId: string | null) => void;
}

const EMPTY_COUPLE_TOPOLOGY = {
  branches: [] as ReturnType<typeof findCoupleBranches>['branches'],
  consumedEdgeIds: new Set<string>(),
};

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
  onOpenQuickConnect,
  onAutoArrange,
  onSelectContact,
  onMoveNode,
  onMoveNodeEnd,
  onMoveNodes,
  onMoveNodesEnd,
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

  const interaction = useCanvasInteraction({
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
    onSelectContact,
    onMoveNode,
    onMoveNodeEnd,
    onMoveNodes,
    onMoveNodesEnd,
    onDropTrayContactOnCanvas,
    onDropTrayContactOnCard,
    onRequestEdgeEdit,
  });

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

  const hiddenInferredEdgeIds = useMemo(
    () => getHiddenRedundantInferredEdgeIds(visibleContacts, edges),
    [edges, visibleContacts],
  );

  const directEdges = useMemo(
    () =>
      edges.filter(
        (edge) =>
          !coupleTopology.consumedEdgeIds.has(edge.id) && !hiddenInferredEdgeIds.has(edge.id),
      ),
    [coupleTopology.consumedEdgeIds, edges, hiddenInferredEdgeIds],
  );

  const activeMultiSelectedIds = interaction.marqueeRect
    ? interaction.marqueePreviewIds
    : interaction.multiSelectedIds;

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
        (selectedContactId &&
          (edge.fromId === selectedContactId || edge.toId === selectedContactId)) ||
          activeMultiSelectedIds.has(edge.fromId) ||
          activeMultiSelectedIds.has(edge.toId),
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
  }, [activeMultiSelectedIds, allContactsById, directEdges, positions, selectedContactId]);

  const selectedContact = allContactsById.get(selectedContactId) ?? null;
  const activeEditEdge = interaction.activeEdgeEdit
    ? (edges.find((edge) => edge.id === interaction.activeEdgeEdit?.edgeId) ?? null)
    : null;
  const activeEditFrom = activeEditEdge ? (allContactsById.get(activeEditEdge.fromId) ?? null) : null;
  const activeEditTo = activeEditEdge ? (allContactsById.get(activeEditEdge.toId) ?? null) : null;

  const pendingFromContact = interaction.pendingConnection
    ? (allContactsById.get(interaction.pendingConnection.fromId) ?? null)
    : null;
  const pendingToContact = interaction.pendingConnection
    ? (allContactsById.get(interaction.pendingConnection.toId) ?? null)
    : null;
  const connectingFromContact = interaction.connectingFromId
    ? (allContactsById.get(interaction.connectingFromId) ?? null)
    : null;

  const zoomPercent = Math.round(interaction.transform.scale * 100);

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
            onClick={() => interaction.setConnectingFromId(null)}
          >
            Cancelar
          </button>
        </div>
      ) : interaction.multiSelectedIds.size >= 2 ? (
        <div className="canvas-selection-bar" role="status" aria-live="polite">
          <span className="canvas-selection-dot" aria-hidden="true" />
          <span className="canvas-selection-count">
            {interaction.multiSelectedIds.size} seleccionadas
          </span>
          <button
            type="button"
            className="btn btn-compact btn-quiet"
            onClick={interaction.clearMultiSelection}
          >
            Limpiar
          </button>
        </div>
      ) : null}

      <div
        ref={viewportRef}
        data-zoom-percent={zoomPercent}
        className={`canvas-viewport ${interaction.isPanning ? 'is-panning' : ''} ${
          interaction.marqueeRect ? 'is-marquee-selecting' : ''
        } ${interaction.isTrayOverCanvas ? 'is-tray-drop-active' : ''}`}
        onPointerDown={interaction.handleCanvasPointerDown}
        onPointerMove={interaction.handleCanvasPointerMove}
        onPointerUp={interaction.handleCanvasPointerUp}
        onPointerCancel={interaction.handleCanvasPointerUp}
        onWheel={interaction.handleWheel}
        onDragOver={interaction.handleCanvasDragOver}
        onDragLeave={interaction.handleCanvasDragLeave}
        onDrop={interaction.handleCanvasDrop}
      >
        {visibleContacts.length === 0 ? (
          <div className="stage-empty">
            <p className="stage-empty-title">Todavía no hay contactos en el mapa</p>
            <p className="muted-text">
              {isMobileLayout
                ? `Tus ${totalContactCount} contactos están listos en Agenda. Tocá Agenda abajo para traerlos al mapa.`
                : `Tus ${totalContactCount} contactos están listos en la Agenda. Arrastrá una tarjeta acá o tocá + Traer para empezar a conectar vínculos.`}
            </p>
          </div>
        ) : (
          <div
            className="canvas-world"
            style={{
              transform: `translate3d(${interaction.transform.x}px, ${interaction.transform.y}px, 0) scale(${interaction.transform.scale})`,
            }}
          >
            <CanvasEdgesLayer
              visibleContactsCount={visibleContacts.length}
              edgesCount={edges.length}
              allContactsById={allContactsById}
              positions={positions}
              selectedContactId={selectedContactId}
              multiSelectedIds={activeMultiSelectedIds}
              activeEdgeEditId={activeEdgeEditId}
              wireDrag={interaction.wireDrag}
              coupleGeometries={coupleGeometries}
              directEdgeGeometries={directEdgeGeometries}
              onOpenEdgePopover={interaction.openEdgePopover}
            />
            <CanvasNodesLayer
              visibleContacts={visibleContacts}
              positions={positions}
              selectedContactId={selectedContactId}
              multiSelectedIds={activeMultiSelectedIds}
              matchingIds={matchingIds}
              pendingContactIds={pendingContactIds}
              trayDropTargetId={interaction.trayDropTargetId}
              connectingFromId={interaction.connectingFromId}
              draggingNodeIds={interaction.draggingNodeIds}
              wireDrag={interaction.wireDrag}
              onCardDragOver={interaction.handleCardDragOver}
              onCardDragLeave={interaction.handleCardDragLeave}
              onCardDrop={interaction.handleCardDrop}
              onNodePointerDown={interaction.handleNodePointerDown}
              onNodeClick={interaction.handleNodeClick}
              onPortPointerDown={interaction.handlePortPointerDown}
              onPortClick={interaction.handlePortClick}
            />
          </div>
        )}

        {interaction.marqueeRect ? (
          <div
            className="canvas-marquee-box"
            data-testid="canvas-marquee-box"
            aria-hidden="true"
            style={{
              left: `${interaction.marqueeRect.left}px`,
              top: `${interaction.marqueeRect.top}px`,
              width: `${interaction.marqueeRect.width}px`,
              height: `${interaction.marqueeRect.height}px`,
            }}
          />
        ) : null}
      </div>

      {pendingFromContact && pendingToContact && interaction.pendingConnection ? (
        <RelationshipPopover
          fromContact={pendingFromContact}
          toContact={pendingToContact}
          anchorX={interaction.worldToStageClamped(interaction.pendingConnection.anchorWorld).x}
          anchorY={interaction.worldToStageClamped(interaction.pendingConnection.anchorWorld).y}
          onCreateRelation={(fromLabel, toLabel) => {
            onCreateEdge(pendingFromContact.id, pendingToContact.id, fromLabel, toLabel);
            interaction.setPendingConnection(null);
          }}
          onClose={() => interaction.setPendingConnection(null)}
        />
      ) : null}

      {activeEditEdge && activeEditFrom && activeEditTo && interaction.activeEdgeEdit ? (
        <EdgeEditPopover
          edge={activeEditEdge}
          fromContact={activeEditFrom}
          toContact={activeEditTo}
          anchorX={interaction.worldToStageClamped(interaction.activeEdgeEdit.anchorWorld, 296, 330).x}
          anchorY={interaction.worldToStageClamped(interaction.activeEdgeEdit.anchorWorld, 296, 330).y}
          onUpdateEdge={onUpdateEdge}
          onInvertEdge={onInvertEdge}
          onDeleteEdge={(edgeId) => {
            onDeleteEdge(edgeId);
            interaction.closeEdgePopover();
          }}
          onClose={interaction.closeEdgePopover}
        />
      ) : null}

      <CanvasControls
        isMobileLayout={isMobileLayout}
        zoomPercent={zoomPercent}
        visibleContactsCount={visibleContacts.length}
        edgesCount={edges.length}
        coupleBranchesCount={coupleGeometries.length}
        selectedContact={selectedContact}
        onZoomOut={() => interaction.zoomBy(0.84)}
        onZoomIn={() => interaction.zoomBy(1.18)}
        onFitToScreen={interaction.fitToScreen}
        onAutoArrange={onAutoArrange}
        onOpenSelectedInspector={onOpenSelectedInspector}
        onOpenQuickConnect={onOpenQuickConnect}
      />
    </main>
  );
});
