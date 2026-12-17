import type { Contact, PendingContactDiff } from '../../core';
import { ContactAvatar } from '../ContactAvatar';

interface InspectorHeaderProps {
  contact: Contact;
  fullName: string;
  pendingDiff?: PendingContactDiff | null;
}

export function InspectorHeader({ contact, fullName, pendingDiff }: InspectorHeaderProps) {
  const workSubtitle =
    [contact.jobTitle, contact.organizationName].filter(Boolean).join(', ') ||
    'Sin datos laborales';

  return (
    <>
      <div className="inspector-header">
        <ContactAvatar contact={contact} size="lg" />
        <div className="inspector-identity">
          <h2 className="inspector-name">{fullName}</h2>
          <p className="muted-text">{workSubtitle}</p>
          <p className="inspector-origin">Origen: {contact.containerName}</p>
          {pendingDiff ? (
            <span className="pending-tag pending-tag-inline">Cambios sin sincronizar</span>
          ) : null}
        </div>
      </div>

      {pendingDiff ? (
        <div className="pending-card" aria-label="Cambios pendientes de sincronizar">
          <p className="pending-card-title">Pendiente de guardar en Google</p>
          <ul className="pending-card-list">
            {pendingDiff.changes.map((change) => (
              <li key={change}>{change}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
}
