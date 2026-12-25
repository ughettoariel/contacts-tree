import {
  memo,
  useId,
  type CSSProperties,
  type DragEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { getContactFullName, type Contact, type NodePositionMap } from '../../core';
import { ContactAvatar } from '../ContactAvatar';
import type { WireDragState } from './types';

interface CanvasNodesLayerProps {
  visibleContacts: readonly Contact[];
  positions: NodePositionMap;
  selectedContactId: string;
  multiSelectedIds: ReadonlySet<string>;
  matchingIds: ReadonlySet<string> | null;
  pendingContactIds?: ReadonlySet<string>;
  homonymLabelsById?: ReadonlyMap<string, string>;
  trayDropTargetId: string | null;
  connectingFromId: string | null;
  draggingNodeIds: ReadonlySet<string>;
  wireDrag: WireDragState | null;
  onCardDragOver: (event: DragEvent<HTMLDivElement>, targetContactId: string) => void;
  onCardDragLeave: (targetContactId: string) => void;
  onCardDrop: (event: DragEvent<HTMLDivElement>, targetContactId: string) => void;
  onNodePointerDown: (event: ReactPointerEvent<HTMLButtonElement>, contactId: string) => void;
  onNodeClick: (event: MouseEvent<HTMLButtonElement>, contactId: string) => void;
  onPortPointerDown: (event: ReactPointerEvent<HTMLButtonElement>, contactId: string) => void;
  onPortClick: (event: MouseEvent<HTMLButtonElement>, contactId: string) => void;
}

export const CanvasNodesLayer = memo(function CanvasNodesLayer({
  visibleContacts,
  positions,
  selectedContactId,
  multiSelectedIds,
  matchingIds,
  pendingContactIds,
  homonymLabelsById,
  trayDropTargetId,
  connectingFromId,
  draggingNodeIds,
  wireDrag,
  onCardDragOver,
  onCardDragLeave,
  onCardDrop,
  onNodePointerDown,
  onNodeClick,
  onPortPointerDown,
  onPortClick,
}: CanvasNodesLayerProps) {
  const tooltipPrefix = useId();

  return (
    <div className="nodes-layer">
      {visibleContacts.map((contact) => {
        const position = positions[contact.id];
        if (!position) {
          return null;
        }
        const isMultiSelected = multiSelectedIds.has(contact.id);
        const isSelected = contact.id === selectedContactId || isMultiSelected;
        const isDimmed = Boolean(matchingIds && !matchingIds.has(contact.id));
        const hasPending = Boolean(pendingContactIds?.has(contact.id));
        const isDropTarget =
          trayDropTargetId === contact.id || wireDrag?.hoverTargetId === contact.id;
        const isConnectingSource =
          connectingFromId === contact.id || wireDrag?.fromId === contact.id;
        const isDragging = draggingNodeIds.has(contact.id);
        const contactName = getContactFullName(contact);
        const homonymLabel = homonymLabelsById?.get(contact.id);
        const portTooltipId = `${tooltipPrefix}-port-tip-${contact.id}`;

        return (
          <div
            key={contact.id}
            data-contact-id={contact.id}
            className={`contact-node-shell ${isSelected ? 'is-selected' : ''} ${
              isMultiSelected ? 'is-multi-selected' : ''
            } ${isDimmed ? 'is-dimmed' : ''} ${hasPending ? 'is-pending' : ''} ${
              isDropTarget ? 'is-drop-target' : ''
            } ${isConnectingSource ? 'is-connecting-source' : ''} ${
              isDragging ? 'is-dragging' : ''
            }`}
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
              onClick={(event) => onNodeClick(event, contact.id)}
            >
              <ContactAvatar contact={contact} size="sm" />
              <span className="contact-node-text">
                <span className="contact-node-name">{contactName}</span>
                {homonymLabel ? (
                  <span className="contact-node-homonym" title={homonymLabel}>
                    {homonymLabel}
                  </span>
                ) : null}
                <span className="contact-node-role">
                  {hasPending
                    ? 'Sin sincronizar'
                    : contact.jobTitle || contact.organizationName || 'Contacto'}
                </span>
              </span>
            </button>

            <button
              type="button"
              className="node-connect-port"
              title="Vincular con otro contacto"
              aria-label={`Conectar a ${contactName} con otro contacto`}
              aria-describedby={portTooltipId}
              aria-pressed={connectingFromId === contact.id}
              onPointerDown={(event) => onPortPointerDown(event, contact.id)}
              onClick={(event) => onPortClick(event, contact.id)}
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 12 12"
                fill="none"
                aria-hidden="true"
                focusable="false"
              >
                <path
                  d="M6 2.25v7.5M2.25 6h7.5"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
            </button>
            <span id={portTooltipId} role="tooltip" className="node-connect-port-tooltip">
              Vincular con otro contacto
            </span>
          </div>
        );
      })}
    </div>
  );
});
