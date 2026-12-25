import { useMemo, useRef, useState, type FormEvent } from 'react';
import type { VerifiedSocialLink } from '../../adapters';
import {
  findEligibleCoParentPartners,
  formatContactDisplayName,
  getContactFullName,
  getInverseRelationKey,
  getRelationInfo,
  RELATION_CATALOG,
  resolveGenderedEdgeLabels,
  type Contact,
  type CreateEdgeOptions,
  type RelationshipEdge,
} from '../../core';
import { ContactAvatar } from '../ContactAvatar';
import { CoParentCheckboxList } from '../CoParentCheckboxList';
import { SwipeActionCard } from '../mobile/SwipeActionCard';
import { SwipeActionGroup } from '../mobile/SwipeActionGroup';
import { useIsMobileViewport } from '../useIsMobileViewport';
import { SocialLinksSection } from './SocialLinksSection';

interface ConnectionsTabProps {
  fieldIdPrefix: string;
  selectedContact: Contact;
  fullName: string;
  allContacts: readonly Contact[];
  allContactsById: ReadonlyMap<string, Contact>;
  homonymLabelsById?: ReadonlyMap<string, string>;
  edges: readonly RelationshipEdge[];
  socialLinks: readonly VerifiedSocialLink[];
  isMobileLayout?: boolean;
  onSelectContact: (contactId: string) => void;
  onCreateEdge: (
    fromId: string,
    toId: string,
    fromLabel: string,
    toLabel: string,
    options?: CreateEdgeOptions,
  ) => void;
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
  homonymLabelsById,
  edges,
  socialLinks,
  isMobileLayout,
  onSelectContact,
  onCreateEdge,
  onDeleteEdge,
  onEditEdge,
  onRemoveSocialLink,
  onOpenSocialImporter,
}: ConnectionsTabProps) {
  const isMobileViewport = useIsMobileViewport();
  const useMobileCards = isMobileLayout ?? isMobileViewport;

  const [trackedContactId, setTrackedContactId] = useState(selectedContact.id);
  const [isAddLinkOpen, setIsAddLinkOpen] = useState(false);
  const [newTargetId, setNewTargetId] = useState('');
  const [newRelationKey, setNewRelationKey] = useState('friend');
  const [isInverted, setIsInverted] = useState(false);
  const [customFromLabel, setCustomFromLabel] = useState('');
  const [customToLabel, setCustomToLabel] = useState('');
  const [uncheckedPartnerIds, setUncheckedPartnerIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const relationTypeSelectRef = useRef<HTMLSelectElement | null>(null);

  if (trackedContactId !== selectedContact.id) {
    setTrackedContactId(selectedContact.id);
    setNewTargetId('');
    setIsInverted(false);
    setIsAddLinkOpen(false);
    setUncheckedPartnerIds(new Set());
  }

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
        const forwardInfo = getRelationInfo(isOrigin ? edge.fromLabel : edge.toLabel);
        const inverseInfo = getRelationInfo(isOrigin ? edge.toLabel : edge.fromLabel);
        return {
          edgeId: edge.id,
          otherId,
          otherContact,
          otherName: getContactFullName(otherContact),
          otherHomonymLabel: homonymLabelsById?.get(otherId),
          otherGivenName: otherContact.givenName || getContactFullName(otherContact),
          forwardLabel: forwardInfo.label,
          forwardCategory: forwardInfo.category,
          inverseLabel: inverseInfo.label,
          isInferred: edge.origin === 'inferred',
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
  }, [allContactsById, edges, homonymLabelsById, selectedContact.id]);

  const availableTargets = useMemo(
    () => allContacts.filter((candidate) => candidate.id !== selectedContact.id),
    [allContacts, selectedContact.id],
  );

  const selectedTargetContact = newTargetId ? (allContactsById.get(newTargetId) ?? null) : null;

  const effectiveFromLabel =
    newRelationKey === '__custom__'
      ? customFromLabel.trim()
      : isInverted
        ? getInverseRelationKey(newRelationKey)
        : newRelationKey;
  const effectiveToLabel =
    newRelationKey === '__custom__'
      ? customToLabel.trim() ||
        (customFromLabel.trim() ? getInverseRelationKey(customFromLabel.trim()) : '')
      : isInverted
        ? newRelationKey
        : getInverseRelationKey(newRelationKey);

  const directionPreview = useMemo(() => {
    if (!selectedTargetContact) {
      return null;
    }
    const subjectContact = isInverted ? selectedContact : selectedTargetContact;
    const objectContact = isInverted ? selectedTargetContact : selectedContact;
    const subjectName = formatContactDisplayName(subjectContact, homonymLabelsById);
    const objectName = formatContactDisplayName(objectContact, homonymLabelsById);
    const subjectShortName = subjectContact.givenName || getContactFullName(subjectContact);
    const objectShortName = objectContact.givenName || getContactFullName(objectContact);

    if (!effectiveFromLabel) {
      return {
        statement: `${subjectName} es … de ${objectName}`,
        sentence: `Escribí una etiqueta para definir el vínculo entre ${subjectShortName} y ${objectShortName}.`,
        storageDetail: '',
      };
    }

    const resolved = resolveGenderedEdgeLabels(
      effectiveFromLabel,
      effectiveToLabel,
      selectedContact.gender,
      selectedTargetContact.gender,
    );
    const labelOnObject = getRelationInfo(
      isInverted ? resolved.toLabel : resolved.fromLabel,
    ).label;
    const labelOnSubject = getRelationInfo(
      isInverted ? resolved.fromLabel : resolved.toLabel,
    ).label;
    return {
      statement: `${subjectName} es … de ${objectName}`,
      sentence: `${subjectName} es ${labelOnObject} de ${objectName}`,
      storageDetail: `En ${objectShortName}: ${labelOnObject} · En ${subjectShortName}: ${labelOnSubject}`,
    };
  }, [
    effectiveFromLabel,
    effectiveToLabel,
    homonymLabelsById,
    isInverted,
    selectedContact,
    selectedTargetContact,
  ]);

  const coParentCandidates = useMemo(() => {
    if (!newTargetId || !effectiveFromLabel) {
      return [];
    }
    return findEligibleCoParentPartners(
      selectedContact.id,
      newTargetId,
      effectiveFromLabel,
      allContactsById,
      edges,
    );
  }, [allContactsById, edges, effectiveFromLabel, newTargetId, selectedContact.id]);

  function handleToggleCoParent(partnerId: string) {
    setUncheckedPartnerIds((current) => {
      const next = new Set(current);
      if (next.has(partnerId)) {
        next.delete(partnerId);
      } else {
        next.add(partnerId);
      }
      return next;
    });
  }

  function handleAddRelationSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!newTargetId) {
      return;
    }
    const additionalEdges = coParentCandidates
      .filter((candidate) => !uncheckedPartnerIds.has(candidate.partnerId))
      .map((candidate) => ({
        fromId: candidate.fromId,
        toId: candidate.toId,
        fromLabel: candidate.fromLabel,
        toLabel: candidate.toLabel,
      }));
    if (newRelationKey === '__custom__') {
      const cleanedFrom = customFromLabel.trim();
      if (!cleanedFrom) {
        return;
      }
      const cleanedTo = customToLabel.trim() || getInverseRelationKey(cleanedFrom);
      if (additionalEdges.length > 0) {
        onCreateEdge(selectedContact.id, newTargetId, cleanedFrom, cleanedTo, { additionalEdges });
      } else {
        onCreateEdge(selectedContact.id, newTargetId, cleanedFrom, cleanedTo);
      }
      setCustomFromLabel('');
      setCustomToLabel('');
    } else if (additionalEdges.length > 0) {
      onCreateEdge(selectedContact.id, newTargetId, effectiveFromLabel, effectiveToLabel, {
        additionalEdges,
      });
    } else {
      onCreateEdge(selectedContact.id, newTargetId, effectiveFromLabel, effectiveToLabel);
    }
    setNewTargetId('');
    setIsInverted(false);
    setUncheckedPartnerIds(new Set());
    setIsAddLinkOpen(false);
  }

  return (
    <div className="inspector-panel-body">
      {availableTargets.length > 0 ? (
        <section
          className="inspector-section"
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
                  onChange={(event) => {
                    const nextTargetId = event.target.value;
                    setNewTargetId(nextTargetId);
                    setUncheckedPartnerIds(new Set());
                    if (nextTargetId) {
                      relationTypeSelectRef.current?.focus();
                    }
                  }}
                  required
                >
                  <option value="">Elegí un contacto</option>
                  {availableTargets.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {formatContactDisplayName(candidate, homonymLabelsById)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-field">
                <label htmlFor={`${fieldIdPrefix}-relation-type`} className="field-label">
                  Tipo de vínculo
                </label>
                <select
                  ref={relationTypeSelectRef}
                  id={`${fieldIdPrefix}-relation-type`}
                  className="field-input"
                  value={newRelationKey}
                  onChange={(event) => {
                    setNewRelationKey(event.target.value);
                    setUncheckedPartnerIds(new Set());
                  }}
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

              {directionPreview ? (
                <>
                  {newRelationKey !== '__custom__' ? (
                    <div className="popover-direction-row">
                      <p className="popover-subtitle popover-direction-statement">
                        {directionPreview.statement}
                      </p>
                      <button
                        type="button"
                        className="btn btn-compact"
                        aria-pressed={isInverted}
                        onClick={() => {
                          setIsInverted((current) => !current);
                          setUncheckedPartnerIds(new Set());
                        }}
                      >
                        Invertir
                      </button>
                    </div>
                  ) : null}
                  <div className="popover-direction-preview" aria-live="polite">
                    <span className="popover-direction-preview-main">
                      {directionPreview.sentence}
                    </span>
                    {directionPreview.storageDetail ? (
                      <span className="popover-direction-preview-meta">
                        {directionPreview.storageDetail}
                      </span>
                    ) : null}
                  </div>
                </>
              ) : null}

              <CoParentCheckboxList
                candidates={coParentCandidates}
                uncheckedPartnerIds={uncheckedPartnerIds}
                homonymLabelsById={homonymLabelsById}
                onTogglePartner={handleToggleCoParent}
              />

              <button type="submit" className="btn btn-primary btn-full">
                Crear vínculo
              </button>
            </form>
          ) : null}
        </section>
      ) : null}

      <section
        className={
          availableTargets.length > 0 ? 'inspector-section inspector-divider' : 'inspector-section'
        }
        aria-labelledby={`${fieldIdPrefix}-links-heading`}
      >
        <div className="inspector-section-head">
          <h3 id={`${fieldIdPrefix}-links-heading`} className="subsection-heading">
            Vínculos bidireccionales ({selectedBidirectionalLinks.length})
          </h3>
          {useMobileCards && selectedBidirectionalLinks.length > 0 ? (
            <p className="swipe-hint-caption">Deslizá una fila para editar o quitar</p>
          ) : null}
        </div>

        {selectedBidirectionalLinks.length > 0 ? (
          useMobileCards ? (
            <SwipeActionGroup>
              <ul className="relations-list relations-list-mobile" role="list">
                {selectedBidirectionalLinks.map((link) => (
                  <li key={link.edgeId} className="relation-row-mobile-item">
                    <SwipeActionCard
                      cardId={`edge-${link.edgeId}`}
                      itemLabel={`vínculo con ${link.otherName}`}
                      trailingActions={[
                        {
                          id: 'edit',
                          label: 'Editar',
                          ariaLabel: `Editar vínculo con ${link.otherName}`,
                          tone: 'secondary',
                          onAction: () => onEditEdge(link.edgeId),
                        },
                        {
                          id: 'delete',
                          label: 'Quitar',
                          ariaLabel: `Quitar vínculo con ${link.otherName}`,
                          tone: 'danger',
                          onAction: () => onDeleteEdge(link.edgeId),
                        },
                      ]}
                    >
                      <button
                        type="button"
                        className="relation-item-mobile"
                        onClick={() => onSelectContact(link.otherId)}
                      >
                        <ContactAvatar contact={link.otherContact} size="sm" />
                        <span className="relation-item-mobile-copy">
                          <span className="relation-item-mobile-top">
                            <span className="relation-main">{link.otherName}</span>
                            {link.otherHomonymLabel ? (
                              <span className="homonym-tag">{link.otherHomonymLabel}</span>
                            ) : null}
                            <span className={`relation-pill relation-pill-${link.forwardCategory}`}>
                              {link.forwardLabel}
                            </span>
                            {link.isInferred ? (
                              <span className="relation-origin-pill">Automático</span>
                            ) : null}
                          </span>
                          <span className="relation-inverse">
                            En {link.otherGivenName}: {link.inverseLabel}
                          </span>
                        </span>
                      </button>
                    </SwipeActionCard>
                  </li>
                ))}
              </ul>
            </SwipeActionGroup>
          ) : (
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
                      {link.otherHomonymLabel ? (
                        <span className="homonym-tag">{link.otherHomonymLabel}</span>
                      ) : null}
                      {link.isInferred ? (
                        <span className="relation-origin-pill">Automático</span>
                      ) : null}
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
          )
        ) : (
          <p className="muted-text">Todavía no tiene vínculos registrados.</p>
        )}
      </section>

      <SocialLinksSection
        headingId={`${fieldIdPrefix}-social-heading`}
        contactId={selectedContact.id}
        socialLinks={socialLinks}
        isMobileLayout={useMobileCards}
        onRemoveSocialLink={onRemoveSocialLink}
        onOpenSocialImporter={onOpenSocialImporter}
      />
    </div>
  );
}
