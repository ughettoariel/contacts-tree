import { memo, useId } from 'react';
import { getContactFullName, type Contact } from '../core';
import { ContactAvatar } from './ContactAvatar';

export type TrayFilter = 'unlinked' | 'no-photo' | 'all';

export const TRAY_CONTACT_DRAG_MIME = 'application/x-contacts-tree-contact';

interface AgendaTrayProps {
  contacts: readonly Contact[];
  totalCount: number;
  unlinkedCount: number;
  noPhotoCount: number;
  trayFilter: TrayFilter;
  searchQuery: string;
  selectedContactId: string;
  visibleOnCanvasIds: ReadonlySet<string>;
  pendingContactIds?: ReadonlySet<string>;
  isCollapsed: boolean;
  embeddedInSheet?: boolean;
  onToggleCollapse: () => void;
  onTrayFilterChange: (filter: TrayFilter) => void;
  onSearchQueryChange: (query: string) => void;
  onSelectContact: (contactId: string) => void;
  onBringToCanvas: (contactId: string) => void;
  onTrayDragStart: (contactId: string) => void;
  onTrayDragEnd: () => void;
}

const FILTER_DESCRIPTIONS: Record<TrayFilter, string> = {
  unlinked: 'Contactos sin vínculos todavía. Arrastrá al mapa o tocá + Traer.',
  'no-photo': 'Contactos sin foto guardada en su ficha.',
  all: 'Todos los contactos cargados desde tu cuenta.',
};

export const AgendaTray = memo(function AgendaTray({
  contacts,
  totalCount,
  unlinkedCount,
  noPhotoCount,
  trayFilter,
  searchQuery,
  selectedContactId,
  visibleOnCanvasIds,
  pendingContactIds,
  isCollapsed,
  embeddedInSheet = false,
  onToggleCollapse,
  onTrayFilterChange,
  onSearchQueryChange,
  onSelectContact,
  onBringToCanvas,
  onTrayDragStart,
  onTrayDragEnd,
}: AgendaTrayProps) {
  const searchInputId = useId();

  if (isCollapsed && !embeddedInSheet) {
    return (
      <aside className="tray tray-collapsed" aria-label="Bandeja de agenda">
        <button
          type="button"
          className="btn tray-expand-btn"
          aria-expanded="false"
          aria-label="Abrir bandeja Agenda"
          onClick={onToggleCollapse}
        >
          <span className="tray-expand-title">Agenda</span>
          <span className="count-badge">{totalCount}</span>
        </button>
      </aside>
    );
  }

  return (
    <aside
      className={`tray ${embeddedInSheet ? 'tray-in-sheet' : ''}`}
      aria-label="Bandeja de agenda"
    >
      {!embeddedInSheet ? (
        <div className="tray-header">
          <div className="tray-title-group">
            <h2 className="panel-heading">Agenda</h2>
            <span className="count-badge">{contacts.length}</span>
          </div>
          <button
            type="button"
            className="btn btn-compact btn-quiet"
            aria-expanded="true"
            aria-label="Ocultar bandeja Agenda"
            onClick={onToggleCollapse}
          >
            Ocultar
          </button>
        </div>
      ) : null}

      <div role="search" className="tray-search">
        <label htmlFor={searchInputId} className="visually-hidden">
          Buscar contacto por nombre o empresa
        </label>
        <input
          id={searchInputId}
          type="search"
          enterKeyHint="search"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          className="field-input tray-search-input"
          value={searchQuery}
          onChange={(event) => onSearchQueryChange(event.target.value)}
          placeholder="Buscar por nombre o empresa"
        />
      </div>

      <fieldset className="segmented segmented-three" aria-label="Filtro de agenda">
        <legend className="visually-hidden">Filtro de agenda</legend>
        <label className="segmented-option">
          <input
            type="radio"
            name="tray-filter"
            value="unlinked"
            checked={trayFilter === 'unlinked'}
            onChange={() => onTrayFilterChange('unlinked')}
          />
          <span>Libres ({unlinkedCount})</span>
        </label>
        <label className="segmented-option">
          <input
            type="radio"
            name="tray-filter"
            value="no-photo"
            checked={trayFilter === 'no-photo'}
            onChange={() => onTrayFilterChange('no-photo')}
          />
          <span>Sin foto ({noPhotoCount})</span>
        </label>
        <label className="segmented-option">
          <input
            type="radio"
            name="tray-filter"
            value="all"
            checked={trayFilter === 'all'}
            onChange={() => onTrayFilterChange('all')}
          />
          <span>Todos</span>
        </label>
      </fieldset>

      <p className="muted-text">{FILTER_DESCRIPTIONS[trayFilter]}</p>

      {contacts.length > 0 ? (
        <ul className="tray-list" role="list">
          {contacts.map((contact) => {
            const contactName = getContactFullName(contact);
            const isSelected = contact.id === selectedContactId;
            const isOnCanvas = visibleOnCanvasIds.has(contact.id);
            const hasPending = Boolean(pendingContactIds?.has(contact.id));

            return (
              <li
                key={contact.id}
                className={`tray-item ${isSelected ? 'is-selected' : ''} ${hasPending ? 'is-pending' : ''}`}
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = 'copyMove';
                  event.dataTransfer.setData(TRAY_CONTACT_DRAG_MIME, contact.id);
                  event.dataTransfer.setData('text/plain', contact.id);
                  onTrayDragStart(contact.id);
                }}
                onDragEnd={onTrayDragEnd}
              >
                <button
                  type="button"
                  className="tray-card-main"
                  aria-pressed={isSelected}
                  onClick={() => onSelectContact(contact.id)}
                >
                  <ContactAvatar contact={contact} size="sm" />
                  <span className="tray-card-body">
                    <span className="tray-card-name-row">
                      <span className="tray-card-name">{contactName}</span>
                      {hasPending ? <span className="pending-tag">Pendiente</span> : null}
                    </span>
                    <span className="tray-card-sub">
                      {contact.organizationName || contact.jobTitle || 'Sin organización'}
                    </span>
                  </span>
                </button>
                <button
                  type="button"
                  className={`btn btn-compact tray-bring-btn ${isOnCanvas ? 'is-on-canvas' : ''}`}
                  aria-label={
                    isOnCanvas
                      ? `Enfocar a ${contactName} en el mapa`
                      : `Traer a ${contactName} al mapa`
                  }
                  onClick={() => onBringToCanvas(contact.id)}
                >
                  {isOnCanvas ? 'Ver' : '+ Traer'}
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="empty-state">No hay contactos en este filtro.</p>
      )}
    </aside>
  );
});
