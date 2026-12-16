import { useEffect, useId, useMemo, useState } from 'react';
import { getContactFullName } from '../core/graph';
import { getInverseRelationKey, getRelationInfo, RELATION_CATALOG } from '../core/relations';
import type { Contact } from '../core/types';

export interface BidirectionalLinkItem {
  edgeId: string;
  otherId: string;
  otherName: string;
  otherGivenName: string;
  forwardKey: string;
  inverseKey: string;
  forwardLabel: string;
  inverseLabel: string;
}

export interface SaveRelationshipPayload {
  edgeId?: string;
  targetId: string;
  fromLabel: string;
  toLabel: string;
}

export interface RelationshipEditorProps {
  selectedContact: Contact;
  contacts: readonly Contact[];
  links: readonly BidirectionalLinkItem[];
  onSelectContact: (contactId: string) => void;
  onSaveRelationship: (payload: SaveRelationshipPayload) => void;
  onDeleteRelationship: (edgeId: string) => void;
}

export function RelationshipEditor({
  selectedContact,
  contacts,
  links,
  onSelectContact,
  onSaveRelationship,
  onDeleteRelationship,
}: RelationshipEditorProps) {
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingEdgeId, setEditingEdgeId] = useState<string | undefined>(undefined);
  const [targetId, setTargetId] = useState('');
  const [fromLabel, setFromLabel] = useState('spouse');
  const [toLabel, setToLabel] = useState(() => getInverseRelationKey('spouse'));

  const formHeadingId = useId();
  const targetSelectId = useId();
  const forwardSelectId = useId();
  const inverseSelectId = useId();

  const candidateContacts = useMemo(
    () =>
      contacts
        .filter((contact) => contact.id !== selectedContact.id)
        .sort((left, right) =>
          getContactFullName(left).localeCompare(getContactFullName(right), 'es'),
        ),
    [contacts, selectedContact.id],
  );

  useEffect(() => {
    setIsFormOpen(false);
    setEditingEdgeId(undefined);
    setTargetId('');
    setFromLabel('spouse');
    setToLabel(getInverseRelationKey('spouse'));
  }, [selectedContact.id]);

  const targetContact = useMemo(
    () => contacts.find((contact) => contact.id === targetId) ?? null,
    [contacts, targetId],
  );

  const relationOptions = useMemo(() => {
    const knownKeys = new Set(RELATION_CATALOG.map((entry) => entry.key));
    const extras: Array<{ key: string; label: string }> = [];
    for (const candidateKey of [fromLabel, toLabel]) {
      if (candidateKey && !knownKeys.has(candidateKey)) {
        knownKeys.add(candidateKey);
        extras.push({ key: candidateKey, label: getRelationInfo(candidateKey).label });
      }
    }
    return [
      ...RELATION_CATALOG.map((entry) => ({ key: entry.key, label: entry.label })),
      ...extras,
    ];
  }, [fromLabel, toLabel]);

  function openCreateForm() {
    const linkedIds = new Set(links.map((link) => link.otherId));
    const defaultCandidate =
      candidateContacts.find((contact) => !linkedIds.has(contact.id)) ?? candidateContacts[0];
    setEditingEdgeId(undefined);
    setTargetId(defaultCandidate?.id ?? '');
    setFromLabel('spouse');
    setToLabel(getInverseRelationKey('spouse'));
    setIsFormOpen(true);
  }

  function openEditForm(link: BidirectionalLinkItem) {
    setEditingEdgeId(link.edgeId);
    setTargetId(link.otherId);
    setFromLabel(link.forwardKey);
    setToLabel(link.inverseKey);
    setIsFormOpen(true);
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!targetId) {
      return;
    }
    onSaveRelationship({
      edgeId: editingEdgeId,
      targetId,
      fromLabel,
      toLabel,
    });
    setIsFormOpen(false);
    setEditingEdgeId(undefined);
  }

  return (
    <section className="inspector-section" aria-labelledby="vinculos-heading">
      <div className="section-header-row">
        <h3 id="vinculos-heading" className="subsection-heading">
          Vínculos bidireccionales ({links.length})
        </h3>
        {candidateContacts.length > 0 && !isFormOpen ? (
          <button type="button" className="btn btn-sm" onClick={openCreateForm}>
            Agregar vínculo
          </button>
        ) : null}
      </div>

      {isFormOpen ? (
        <form
          className="relation-form"
          aria-labelledby={formHeadingId}
          onSubmit={handleSubmit}
        >
          <p id={formHeadingId} className="relation-form-title">
            {editingEdgeId ? 'Editar vínculo bidireccional' : 'Nuevo vínculo bidireccional'}
          </p>

          <div className="form-field">
            <label htmlFor={targetSelectId} className="field-label">
              Contacto vinculado
            </label>
            <select
              id={targetSelectId}
              name="targetId"
              className="field-input"
              value={targetId}
              disabled={Boolean(editingEdgeId)}
              onChange={(event) => setTargetId(event.target.value)}
              required
            >
              {candidateContacts.map((contact) => (
                <option key={contact.id} value={contact.id}>
                  {getContactFullName(contact)}
                </option>
              ))}
            </select>
          </div>

          <div className="form-field">
            <label htmlFor={forwardSelectId} className="field-label">
              En {selectedContact.givenName || getContactFullName(selectedContact)}
            </label>
            <select
              id={forwardSelectId}
              name="fromLabel"
              className="field-input"
              value={fromLabel}
              onChange={(event) => {
                const nextForward = event.target.value;
                setFromLabel(nextForward);
                setToLabel(getInverseRelationKey(nextForward));
              }}
            >
              {relationOptions.map((option) => (
                <option key={option.key} value={option.key}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <div className="form-field">
            <label htmlFor={inverseSelectId} className="field-label">
              En {targetContact ? targetContact.givenName || getContactFullName(targetContact) : 'contraparte'} (inversa automática)
            </label>
            <select
              id={inverseSelectId}
              name="toLabel"
              className="field-input"
              value={toLabel}
              onChange={(event) => setToLabel(event.target.value)}
            >
              {relationOptions.map((option) => (
                <option key={option.key} value={option.key}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <div className="relation-form-actions">
            <button type="submit" className="btn btn-primary btn-sm">
              {editingEdgeId ? 'Actualizar vínculo' : 'Guardar vínculo'}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setIsFormOpen(false);
                setEditingEdgeId(undefined);
              }}
            >
              Cancelar
            </button>
          </div>
        </form>
      ) : null}

      {links.length > 0 ? (
        <ul className="relations-list" role="list">
          {links.map((link) => (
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
                  className="btn-inline-action"
                  aria-label={`Editar vínculo con ${link.otherName}`}
                  onClick={() => openEditForm(link)}
                >
                  Editar
                </button>
                <button
                  type="button"
                  className="btn-inline-action btn-inline-danger"
                  aria-label={`Quitar vínculo con ${link.otherName}`}
                  onClick={() => onDeleteRelationship(link.edgeId)}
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
  );
}
