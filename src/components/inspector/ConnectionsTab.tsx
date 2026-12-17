import { useEffect, useMemo, useState, type FormEvent } from 'react';
import type { VerifiedSocialLink } from '../../adapters';
import {
  getContactFullName,
  getInverseRelationKey,
  getRelationInfo,
  RELATION_CATALOG,
  type Contact,
  type RelationshipEdge,
} from '../../core';
import { SocialLinksSection } from './SocialLinksSection';

interface ConnectionsTabProps {
  fieldIdPrefix: string;
  selectedContact: Contact;
  fullName: string;
  allContacts: readonly Contact[];
  allContactsById: ReadonlyMap<string, Contact>;
  edges: readonly RelationshipEdge[];
  socialLinks: readonly VerifiedSocialLink[];
  onSelectContact: (contactId: string) => void;
  onCreateEdge: (fromId: string, toId: string, fromLabel: string, toLabel: string) => void;
  onDeleteEdge: (edgeId: string) => void;
  onEditEdge: (edgeId: string) => void;
  onRemoveSocialLink: (contactId: string, link: VerifiedSocialLink) => void;
  onOpenSocialImporter: (initialTab?: 'exports' | 'lookup') => void;
}

export function ConnectionsTab({
  fieldIdPrefix,
  selectedContact,
  fullName,
  allContacts,
  allContactsById,
  edges,
  socialLinks,
  onSelectContact,
  onCreateEdge,
  onDeleteEdge,
  onEditEdge,
  onRemoveSocialLink,
  onOpenSocialImporter,
}: ConnectionsTabProps) {
  const [isAddLinkOpen, setIsAddLinkOpen] = useState(false);
  const [newTargetId, setNewTargetId] = useState('');
  const [newRelationKey, setNewRelationKey] = useState('friend');
  const [customFromLabel, setCustomFromLabel] = useState('');
  const [customToLabel, setCustomToLabel] = useState('');

  useEffect(() => {
    setNewTargetId('');
    setIsAddLinkOpen(false);
  }, [selectedContact.id]);

  const selectedBidirectionalLinks = useMemo(() => {
    return edges
      .filter((edge) => edge.fromId === selectedContact.id || edge.toId === selectedContact.id)
      .map((edge) => {
        const isOrigin = edge.fromId === selectedContact.id;
        const otherId = isOrigin ? edge.toId : edge.fromId;
        const otherContact = allContactsById.get(otherId);
        if (!otherContact) {
          return null;
        }
        return {
          edgeId: edge.id,
          otherId,
          otherName: getContactFullName(otherContact),
          otherGivenName: otherContact.givenName || getContactFullName(otherContact),
          forwardLabel: getRelationInfo(isOrigin ? edge.fromLabel : edge.toLabel).label,
          inverseLabel: getRelationInfo(isOrigin ? edge.toLabel : edge.fromLabel).label,
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
  }, [allContactsById, edges, selectedContact.id]);

  const availableTargets = useMemo(
    () => allContacts.filter((candidate) => candidate.id !== selectedContact.id),
    [allContacts, selectedContact.id],
  );

  function handleAddRelationSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!newTargetId) {
      return;
    }
    if (newRelationKey === '__custom__') {
      const cleanedFrom = customFromLabel.trim();
      if (!cleanedFrom) {
        return;
      }
      const cleanedTo = customToLabel.trim() || getInverseRelationKey(cleanedFrom);
      onCreateEdge(selectedContact.id, newTargetId, cleanedFrom, cleanedTo);
      setCustomFromLabel('');
      setCustomToLabel('');
    } else {
      onCreateEdge(
        selectedContact.id,
        newTargetId,
        newRelationKey,
        getInverseRelationKey(newRelationKey),
      );
    }
    setNewTargetId('');
    setIsAddLinkOpen(false);
  }

  return (
    <div className="inspector-panel-body">
      <section className="inspector-section" aria-labelledby={`${fieldIdPrefix}-links-heading`}>
        <h3 id={`${fieldIdPrefix}-links-heading`} className="subsection-heading">
          Vínculos bidireccionales ({selectedBidirectionalLinks.length})
        </h3>

        {selectedBidirectionalLinks.length > 0 ? (
          <ul className="relations-list" role="list">
            {selectedBidirectionalLinks.map((link) => (
              <li key={link.edgeId} className="relation-row">
                <button
                  type="button"
                  className="relation-item"
                  onClick={() => onSelectContact(link.otherId)}
                >
                  <span className="relation-main">
                    {link.forwardLabel}: {link.otherName}
                  </span>
                  <span className="relation-inverse">
                    En {link.otherGivenName}: {link.inverseLabel}
                  </span>
                </button>
                <div className="relation-row-actions">
                  <button
                    type="button"
                    className="btn btn-compact"
                    aria-label={`Editar vínculo con ${link.otherName}`}
                    onClick={() => onEditEdge(link.edgeId)}
                  >
                    Editar
                  </button>
                  <button
                    type="button"
                    className="btn btn-compact btn-danger-subtle"
                    aria-label={`Quitar vínculo con ${link.otherName}`}
                    onClick={() => onDeleteEdge(link.edgeId)}
                  >
                    Quitar
                  </button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted-text">Todavía no tiene vínculos registrados.</p>
        )}
      </section>

      <SocialLinksSection
        headingId={`${fieldIdPrefix}-social-heading`}
        contactId={selectedContact.id}
        socialLinks={socialLinks}
        onRemoveSocialLink={onRemoveSocialLink}
        onOpenSocialImporter={onOpenSocialImporter}
      />

      {availableTargets.length > 0 ? (
        <section
          className="inspector-section inspector-divider"
          aria-labelledby={`${fieldIdPrefix}-add-link-heading`}
        >
          <div className="tray-header">
            <h3 id={`${fieldIdPrefix}-add-link-heading`} className="subsection-heading">
              Agregar vínculo
            </h3>
            <button
              type="button"
              className="btn btn-compact"
              aria-expanded={isAddLinkOpen}
              onClick={() => setIsAddLinkOpen((open) => !open)}
            >
              {isAddLinkOpen ? 'Ocultar' : '+ Nuevo'}
            </button>
          </div>

          {isAddLinkOpen ? (
            <form className="inspector-form" onSubmit={handleAddRelationSubmit}>
              <div className="form-field">
                <label htmlFor={`${fieldIdPrefix}-target`} className="field-label">
                  Contacto
                </label>
                <select
                  id={`${fieldIdPrefix}-target`}
                  className="field-input"
                  value={newTargetId}
                  onChange={(event) => setNewTargetId(event.target.value)}
                  required
                >
                  <option value="">Elegí un contacto</option>
                  {availableTargets.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {getContactFullName(candidate)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-field">
                <label htmlFor={`${fieldIdPrefix}-relation-type`} className="field-label">
                  Tipo de vínculo
                </label>
                <select
                  id={`${fieldIdPrefix}-relation-type`}
                  className="field-input"
                  value={newRelationKey}
                  onChange={(event) => setNewRelationKey(event.target.value)}
                >
                  {RELATION_CATALOG.map((entry) => (
                    <option key={entry.key} value={entry.key}>
                      {entry.label}
                    </option>
                  ))}
                  <option value="__custom__">Etiqueta personalizada</option>
                </select>
              </div>

              {newRelationKey === '__custom__' ? (
                <>
                  <div className="form-field">
                    <label htmlFor={`${fieldIdPrefix}-custom-from`} className="field-label">
                      Etiqueta en {selectedContact.givenName || fullName}
                    </label>
                    <input
                      id={`${fieldIdPrefix}-custom-from`}
                      type="text"
                      className="field-input"
                      value={customFromLabel}
                      onChange={(event) => setCustomFromLabel(event.target.value)}
                      placeholder="Ej. Socio, Vecino, Padrino"
                      required
                    />
                  </div>
                  <div className="form-field">
                    <label htmlFor={`${fieldIdPrefix}-custom-to`} className="field-label">
                      Etiqueta inversa (opcional)
                    </label>
                    <input
                      id={`${fieldIdPrefix}-custom-to`}
                      type="text"
                      className="field-input"
                      value={customToLabel}
                      onChange={(event) => setCustomToLabel(event.target.value)}
                      placeholder="Ej. Socio, Vecino, Ahijado"
                    />
                  </div>
                </>
              ) : null}

              <button type="submit" className="btn btn-primary btn-full">
                Crear vínculo
              </button>
            </form>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
