import { useState } from 'react';
import {
  getAmbiguousCandidateDetails,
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
  onResolveAmbiguousRelation?: (item: AmbiguousRelationItem, candidateContactId: string) => void;
  onDismissAmbiguousRelation?: (itemId: string) => void;
}

export function InspectorHeader({
  contact,
  fullName,
  homonymLabel,
  pendingDiff,
  ambiguousRelations = [],
  allContactsById,
  onResolveAmbiguousRelation,
  onDismissAmbiguousRelation,
}: InspectorHeaderProps) {
  const [isResolvingAmbiguous, setIsResolvingAmbiguous] = useState(false);
  const canResolveInline = Boolean(
    allContactsById && onResolveAmbiguousRelation && onDismissAmbiguousRelation,
  );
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
          <div className="inspector-ambiguity-head">
            <p className="inspector-ambiguity-title">
              {ambiguousRelations.length === 1
                ? 'Vínculo ambiguo pendiente'
                : `${ambiguousRelations.length} vínculos ambiguos pendientes`}
            </p>
            {canResolveInline ? (
              <button
                type="button"
                className="btn btn-compact"
                aria-expanded={isResolvingAmbiguous}
                onClick={() => setIsResolvingAmbiguous((open) => !open)}
              >
                {isResolvingAmbiguous ? 'Ocultar' : 'Resolver ahora'}
              </button>
            ) : null}
          </div>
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
          {canResolveInline && isResolvingAmbiguous && allContactsById ? (
            <ul className="inspector-ambiguity-resolve-list" role="list">
              {ambiguousRelations.map((item) => {
                const sourceContact = allContactsById.get(item.sourceContactId);
                if (!sourceContact) {
                  return null;
                }
                const sourceName = getContactFullName(sourceContact);
                const relationLabel = getRelationInfo(item.relationLabel).label;
                return (
                  <li key={item.id} className="ambiguous-item">
                    <div className="ambiguous-item-head">
                      <span className="ambiguous-item-title">
                        {sourceName}: {relationLabel} → {item.targetName}
                      </span>
                      <button
                        type="button"
                        className="btn btn-compact btn-quiet"
                        onClick={() => onDismissAmbiguousRelation?.(item.id)}
                      >
                        Descartar
                      </button>
                    </div>
                    <ul className="ambiguous-candidates-list" role="list">
                      {item.candidateContactIds.map((candidateId) => {
                        const candidate = allContactsById.get(candidateId);
                        if (!candidate) {
                          return null;
                        }
                        const candidateName = getContactFullName(candidate);
                        const details = getAmbiguousCandidateDetails(candidate);
                        const detailsText =
                          details.length > 0 ? details.join(' · ') : 'Sin datos extra';
                        return (
                          <li key={candidate.id} className="ambiguous-candidate-row">
                            <div className="ambiguous-candidate-info">
                              <ContactAvatar contact={candidate} size="sm" />
                              <div className="ambiguous-candidate-copy">
                                <span className="ambiguous-candidate-name">{candidateName}</span>
                                <span className="ambiguous-candidate-meta">{detailsText}</span>
                              </div>
                            </div>
                            <button
                              type="button"
                              className="btn btn-compact btn-primary"
                              aria-label={`Elegir a ${candidateName} (${detailsText}) para ${sourceName}`}
                              onClick={() => onResolveAmbiguousRelation?.(item, candidate.id)}
                            >
                              Elegir
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="inspector-ambiguity-hint">
              {canResolveInline
                ? 'Tocá Resolver ahora o confirmalo desde el aviso en el mapa.'
                : 'Confirmalo desde el aviso de vínculos ambiguos en el mapa.'}
            </p>
          )}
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
