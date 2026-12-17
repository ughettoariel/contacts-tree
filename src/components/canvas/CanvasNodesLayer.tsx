import {
  memo,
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
  matchingIds: ReadonlySet<string> | null;
  pendingContactIds?: ReadonlySet<string>;
  trayDropTargetId: string | null;
  connectingFromId: string | null;
  draggingNodeId: string | null;
  wireDrag: WireDragState | null;
  onCardDragOver: (event: DragEvent<HTMLDivElement>, targetContactId: string) => void;
  onCardDragLeave: (targetContactId: string) => void;
  onCardDrop: (event: DragEvent<HTMLDivElement>, targetContactId: string) => void;
  onNodePointerDown: (event: ReactPointerEvent<HTMLButtonElement>, contactId: string) => void;
  onNodeClick: (contactId: string) => void;
  onPortPointerDown: (event: ReactPointerEvent<HTMLButtonElement>, contactId: string) => void;
  onPortClick: (event: MouseEvent<HTMLButtonElement>, contactId: string) => void;
}

export const CanvasNodesLayer = memo(function CanvasNodesLayer({
  visibleContacts,
  positions,
  selectedContactId,
  matchingIds,
  pendingContactIds,
  trayDropTargetId,
  connectingFromId,
  draggingNodeId,
  wireDrag,
  onCardDragOver,
  onCardDragLeave,
  onCardDrop,
  onNodePointerDown,
  onNodeClick,
  onPortPointerDown,
  onPortClick,
}: CanvasNodesLayerProps) {
  return (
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
  );
});
