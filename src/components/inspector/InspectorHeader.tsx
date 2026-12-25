import {
  getContactFullName,
  getRelationInfo,
  type AmbiguousRelationItem,
  type Contact,
  type PendingContactDiff,
} from '../../core';
import { ContactAvatar } from '../ContactAvatar';

interface InspectorHeaderProps {
  contact: Contact;
  fullName: string;
  homonymLabel?: string;
  pendingDiff?: PendingContactDiff | null;
  ambiguousRelations?: readonly AmbiguousRelationItem[];
  allContactsById?: ReadonlyMap<string, Contact>;
}

export function InspectorHeader({
  contact,
  fullName,
  homonymLabel,
  pendingDiff,
  ambiguousRelations = [],
  allContactsById,
}: InspectorHeaderProps) {
  const workSubtitle =
    [contact.jobTitle, contact.organizationName].filter(Boolean).join(', ') ||
    'Sin datos laborales';

  return (
    <>
      <div className="inspector-header">
        <ContactAvatar contact={contact} size="lg" />
        <div className="inspector-identity">
          <div className="inspector-name-row">
            <h2 className="inspector-name">{fullName}</h2>
            {homonymLabel ? <span className="homonym-tag">{homonymLabel}</span> : null}
          </div>
          <p className="muted-text">{workSubtitle}</p>
          <p className="inspector-origin">Origen: {contact.containerName}</p>
          {pendingDiff ? (
            <span className="pending-tag pending-tag-inline">Cambios sin sincronizar</span>
          ) : null}
        </div>
      </div>

      {ambiguousRelations.length > 0 ? (
        <div className="inspector-ambiguity-notice" role="note" aria-label="Vínculos ambiguos">
          <p className="inspector-ambiguity-title">
            {ambiguousRelations.length === 1
              ? 'Vínculo ambiguo pendiente'
              : `${ambiguousRelations.length} vínculos ambiguos pendientes`}
          </p>
          <ul className="inspector-ambiguity-list">
            {ambiguousRelations.map((item) => {
              const relationLabel = getRelationInfo(item.relationLabel).label;
              const isSource = item.sourceContactId === contact.id;
              const sourceName = allContactsById?.get(item.sourceContactId)
                ? getContactFullName(allContactsById.get(item.sourceContactId))
                : 'otro contacto';

              return (
                <li key={item.id}>
                  {isSource
                    ? `${relationLabel} de "${item.targetName}" coincide con ${item.candidateContactIds.length} contactos.`
                    : `Aparece como candidato en "${relationLabel}" desde ${sourceName}.`}
                </li>
              );
            })}
          </ul>
          <p className="inspector-ambiguity-hint">
            Confirmalo desde el aviso de vínculos ambiguos en el mapa.
          </p>
        </div>
      ) : null}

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
