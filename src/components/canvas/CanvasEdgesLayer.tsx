import { memo, type CSSProperties } from 'react';
import {
  getContactFullName,
  type Contact,
  type CoupleBranchGeometry,
  type NodePosition,
  type NodePositionMap,
  type RelationshipEdge,
} from '../../core';
import { EDGE_COLORS } from '../avatarUtils';
import type { DirectEdgeGeometry, WireDragState } from './types';

interface CanvasEdgesLayerProps {
  visibleContactsCount: number;
  edgesCount: number;
  allContactsById: ReadonlyMap<string, Contact>;
  positions: NodePositionMap;
  selectedContactId: string;
  multiSelectedIds?: ReadonlySet<string>;
  activeEdgeEditId: string | null;
  wireDrag: WireDragState | null;
  coupleGeometries: readonly CoupleBranchGeometry[];
  directEdgeGeometries: readonly DirectEdgeGeometry[];
  onOpenEdgePopover: (edge: RelationshipEdge, customAnchor?: NodePosition) => void;
}

export const CanvasEdgesLayer = memo(function CanvasEdgesLayer({
  visibleContactsCount,
  edgesCount,
  allContactsById,
  positions,
  selectedContactId,
  multiSelectedIds,
  activeEdgeEditId,
  wireDrag,
  coupleGeometries,
  directEdgeGeometries,
  onOpenEdgePopover,
}: CanvasEdgesLayerProps) {
  const hasSelectedContact = Boolean(
    (selectedContactId && allContactsById.has(selectedContactId)) ||
      (multiSelectedIds && multiSelectedIds.size > 0),
  );
  const isContactHighlighted = (contactId: string) =>
    contactId === selectedContactId || Boolean(multiSelectedIds?.has(contactId));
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
        aria-label={`Red de ${visibleContactsCount} contactos y ${edgesCount} vínculos`}
        width={1}
        height={1}
      >
        {coupleGeometries.map((geometry) => {
          const isHighlighted = Boolean(
            hasSelectedContact &&
              (isContactHighlighted(geometry.branch.partnerA) ||
                isContactHighlighted(geometry.branch.partnerB) ||
                geometry.branch.childIds.some(isContactHighlighted)),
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
            <g
              key={item.edge.id}
              className={`edge-group ${stateClass} ${item.isContradictory ? 'is-contradictory' : ''}`}
              data-conflict={item.isContradictory ? 'true' : undefined}
            >
              <path
                d={item.pathData}
                className="edge-hit-path"
                onClick={() => onOpenEdgePopover(item.edge, item.labelPoint)}
              />
              <path
                d={item.pathData}
                stroke={item.strokeColor}
                className={`edge-path ${item.isContradictory ? 'edge-path-conflict' : ''}`}
              />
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
              (isContactHighlighted(geometry.branch.partnerA) ||
                isContactHighlighted(geometry.branch.partnerB) ||
                geometry.branch.childIds.some(isContactHighlighted)),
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
              className={`edge-pill-btn ${
                item.isContradictory ? 'edge-pill-conflict' : `edge-pill-${item.relationCategory}`
              } ${isDimmed ? 'is-dimmed' : ''} ${activeEdgeEditId === item.edge.id ? 'is-active' : ''}`}
              data-conflict={item.isContradictory ? 'true' : undefined}
              aria-label={
                item.isContradictory
                  ? `Conflicto en vínculo entre ${item.fromName} y ${item.toName}: ${item.relationLabel}. Abrí para corregirlo`
                  : `Editar vínculo ${item.relationLabel} entre ${item.fromName} y ${item.toName}`
              }
              style={
                {
                  '--pill-x': `${item.labelPoint.x}px`,
                  '--pill-y': `${item.labelPoint.y}px`,
                } as CSSProperties
              }
              onClick={() => onOpenEdgePopover(item.edge, item.labelPoint)}
            >
              {item.isContradictory ? (
                <svg
                  className="edge-pill-conflict-icon"
                  viewBox="0 0 16 16"
                  width={12}
                  height={12}
                  aria-hidden="true"
                >
                  <path
                    d="M8 2.2 14.2 13H1.8L8 2.2Z"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M8 6.2v3.3M8 11.4h.01"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                  />
                </svg>
              ) : null}
              <span>{item.relationLabel}</span>
            </button>
          );
        })}
      </div>
    </>
  );
});
