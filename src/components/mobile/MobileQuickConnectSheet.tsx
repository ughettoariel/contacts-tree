import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import {
  getContactFullName,
  getInverseRelationKey,
  RELATION_CATALOG,
  type Contact,
  type RelationshipEdge,
} from '../../core';
import { ContactAvatar } from '../ContactAvatar';
import { MobileBottomSheet } from '../MobileBottomSheet';

const QUICK_CONNECT_PRESETS = RELATION_CATALOG.filter(
  (entry) => entry.key !== 'referredBy' && entry.key !== 'Presentó a',
);

interface MobileQuickConnectSheetProps {
  isOpen: boolean;
  sourceContact: Contact | null;
  allContacts: readonly Contact[];
  edges: readonly RelationshipEdge[];
  homonymLabelsById?: ReadonlyMap<string, string>;
  onCreateEdge: (fromId: string, toId: string, fromLabel: string, toLabel: string) => void;
  onClose: () => void;
}

export function MobileQuickConnectSheet({
  isOpen,
  sourceContact,
  allContacts,
  edges,
  homonymLabelsById,
  onCreateEdge,
  onClose,
}: MobileQuickConnectSheetProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTargetId, setSelectedTargetId] = useState<string | null>(null);
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customFromLabel, setCustomFromLabel] = useState('');
  const [customToLabel, setCustomToLabel] = useState('');

  const searchId = useId();
  const customFromId = useId();
  const customToId = useId();

  useEffect(() => {
    if (!isOpen) {
      setSearchQuery('');
      setSelectedTargetId(null);
      setShowCustomForm(false);
      setCustomFromLabel('');
      setCustomToLabel('');
    }
  }, [isOpen, sourceContact?.id]);

  const connectedTargetIds = useMemo(() => {
    const ids = new Set<string>();
    if (!sourceContact) {
      return ids;
    }
    for (const edge of edges) {
      if (edge.fromId === sourceContact.id) {
        ids.add(edge.toId);
      } else if (edge.toId === sourceContact.id) {
        ids.add(edge.fromId);
      }
    }
    return ids;
  }, [edges, sourceContact]);

  const candidates = useMemo(() => {
    if (!sourceContact) {
      return [];
    }
    const normalizedQuery = searchQuery.trim().toLowerCase();
    return allContacts
      .filter((contact) => contact.id !== sourceContact.id)
      .filter((contact) => {
        if (!normalizedQuery) {
          return true;
        }
        return [
          getContactFullName(contact),
          contact.nickname,
          contact.organizationName,
          contact.jobTitle,
          ...contact.phones.map((phone) => phone.value),
        ].some((field) => field.toLowerCase().includes(normalizedQuery));
      })
      .sort((left, right) => {
        const leftConnected = connectedTargetIds.has(left.id) ? 1 : 0;
        const rightConnected = connectedTargetIds.has(right.id) ? 1 : 0;
        if (leftConnected !== rightConnected) {
          return leftConnected - rightConnected;
        }
        return getContactFullName(left).localeCompare(getContactFullName(right), 'es');
      });
  }, [allContacts, connectedTargetIds, searchQuery, sourceContact]);

  const selectedTarget = useMemo(
    () => allContacts.find((contact) => contact.id === selectedTargetId) ?? null,
    [allContacts, selectedTargetId],
  );

  if (!sourceContact) {
    return null;
  }

  const sourceFullName = getContactFullName(sourceContact);
  const sourceGivenName = sourceContact.givenName || sourceFullName;

  function handleSelectPreset(fromLabel: string, toLabel: string) {
    if (!sourceContact || !selectedTarget) {
      return;
    }
    onCreateEdge(sourceContact.id, selectedTarget.id, fromLabel, toLabel);
    onClose();
  }

  function handleCustomSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!sourceContact || !selectedTarget) {
      return;
    }
    const cleanedFrom = customFromLabel.trim();
    if (!cleanedFrom) {
      return;
    }
    const cleanedTo = customToLabel.trim() || getInverseRelationKey(cleanedFrom);
    onCreateEdge(sourceContact.id, selectedTarget.id, cleanedFrom, cleanedTo);
    onClose();
  }

  return (
    <MobileBottomSheet
      isOpen={isOpen}
      title="Conectar contacto"
      subtitle={`Desde ${sourceFullName}`}
      closeLabel="Cancelar"
      onClose={onClose}
    >
      <div className="quick-connect-sheet">
        {!selectedTarget ? (
          <>
            <div role="search" className="quick-connect-search">
              <label htmlFor={searchId} className="visually-hidden">
                Buscar contacto para conectar
              </label>
              <input
                id={searchId}
                type="search"
                enterKeyHint="search"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                className="field-input"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Buscar contacto para conectar"
              />
            </div>

            {candidates.length > 0 ? (
              <ul className="quick-connect-list" role="list">
                {candidates.map((candidate) => {
                  const candidateName = getContactFullName(candidate);
                  const homonymLabel = homonymLabelsById?.get(candidate.id);
                  const alreadyConnected = connectedTargetIds.has(candidate.id);
                  return (
                    <li key={candidate.id} className="quick-connect-item">
                      <button
                        type="button"
                        className="quick-connect-row"
                        onClick={() => setSelectedTargetId(candidate.id)}
                      >
                        <ContactAvatar contact={candidate} size="sm" />
                        <span className="quick-connect-row-copy">
                          <span className="quick-connect-row-name">
                            {candidateName}
                            {homonymLabel ? (
                              <span className="homonym-tag">{homonymLabel}</span>
                            ) : null}
                          </span>
                          <span className="quick-connect-row-sub">
                            {candidate.jobTitle || candidate.organizationName || 'Sin organización'}
                          </span>
                        </span>
                        {alreadyConnected ? (
                          <span className="quick-connect-badge">Ya vinculado</span>
                        ) : (
                          <span className="quick-connect-chevron" aria-hidden="true">
                            ›
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="empty-state">No encontramos contactos con ese nombre.</p>
            )}
          </>
        ) : (
          <div className="quick-connect-step-two">
            <div className="quick-connect-pair-card">
              <div className="quick-connect-pair-info">
                <ContactAvatar contact={selectedTarget} size="sm" />
                <div className="quick-connect-row-copy">
                  <span className="quick-connect-row-name">
                    {getContactFullName(selectedTarget)}
                    {homonymLabelsById?.get(selectedTarget.id) ? (
                      <span className="homonym-tag">
                        {homonymLabelsById.get(selectedTarget.id)}
                      </span>
                    ) : null}
                  </span>
                  <span className="quick-connect-row-sub">
                    Elegí cómo se vincula con {sourceGivenName}
                  </span>
                </div>
              </div>
              <button
                type="button"
                className="btn btn-compact"
                onClick={() => {
                  setSelectedTargetId(null);
                  setShowCustomForm(false);
                }}
              >
                Cambiar
              </button>
            </div>

            <div className="quick-connect-presets" role="group" aria-label="Tipo de vínculo">
              {QUICK_CONNECT_PRESETS.map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  className="preset-btn quick-connect-preset-btn"
                  onClick={() => handleSelectPreset(preset.key, preset.defaultInverse)}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              className="btn btn-quiet btn-full quick-connect-custom-toggle"
              aria-expanded={showCustomForm}
              onClick={() => setShowCustomForm((open) => !open)}
            >
              {showCustomForm ? 'Ocultar etiqueta personalizada' : '+ Etiqueta personalizada'}
            </button>

            {showCustomForm ? (
              <form className="inspector-form" onSubmit={handleCustomSubmit}>
                <div className="form-field">
                  <label htmlFor={customFromId} className="field-label">
                    En {sourceGivenName}
                  </label>
                  <input
                    id={customFromId}
                    type="text"
                    className="field-input"
                    value={customFromLabel}
                    onChange={(event) => setCustomFromLabel(event.target.value)}
                    placeholder="Ej. Socio, Vecino, Padrino"
                    required
                  />
                </div>
                <div className="form-field">
                  <label htmlFor={customToId} className="field-label">
                    En {selectedTarget.givenName || getContactFullName(selectedTarget)} (opcional)
                  </label>
                  <input
                    id={customToId}
                    type="text"
                    className="field-input"
                    value={customToLabel}
                    onChange={(event) => setCustomToLabel(event.target.value)}
                    placeholder="Ej. Socio, Vecino, Ahijado"
                  />
                </div>
                <button type="submit" className="btn btn-primary btn-full">
                  Crear vínculo
                </button>
              </form>
            ) : null}
          </div>
        )}
      </div>
    </MobileBottomSheet>
  );
}
