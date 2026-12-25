import { getContactFullName, type Contact } from '../../core';
import { ContactAvatar } from '../ContactAvatar';

interface MobileSelectedContactBarProps {
  selectedContact: Contact;
  homonymLabel?: string;
  visibleContactsCount: number;
  edgesCount: number;
  onOpenQuickConnect?: () => void;
  onOpenSelectedInspector: () => void;
}

export function MobileSelectedContactBar({
  selectedContact,
  homonymLabel,
  visibleContactsCount,
  edgesCount,
  onOpenQuickConnect,
  onOpenSelectedInspector,
}: MobileSelectedContactBarProps) {
  const fullName = getContactFullName(selectedContact);
  const subtitle =
    homonymLabel ||
    selectedContact.jobTitle ||
    selectedContact.organizationName ||
    `${visibleContactsCount} en mapa · ${edgesCount} vínculos`;

  return (
    <div className="mobile-selection-pill" role="region" aria-label="Contacto seleccionado">
      <div className="mobile-selection-bar">
        <div className="mobile-selection-identity">
          <ContactAvatar contact={selectedContact} size="sm" />
          <div className="mobile-selection-text">
            <span className="mobile-selection-name">{fullName}</span>
            <span className="mobile-selection-sub">{subtitle}</span>
          </div>
        </div>

        <div className="mobile-selection-actions">
          {onOpenQuickConnect ? (
            <button
              type="button"
              className="mobile-selection-btn is-connect"
              aria-label={`Conectar a ${fullName}`}
              onClick={onOpenQuickConnect}
            >
              Conectar
            </button>
          ) : null}
          <button
            type="button"
            className="mobile-selection-btn is-inspector"
            aria-label={`Ver ficha de ${fullName}`}
            onClick={onOpenSelectedInspector}
          >
            Ver ficha
          </button>
        </div>
      </div>
    </div>
  );
}
