import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import {
  findEligibleCoParentPartners,
  getContactFullName,
  getInverseRelationKey,
  RELATION_CATALOG,
  type Contact,
  type CreateEdgeOptions,
  type RelationshipEdge,
} from '../../core';
import { ContactAvatar } from '../ContactAvatar';
import { CoParentCheckboxList } from '../CoParentCheckboxList';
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
  onCreateEdge: (
    fromId: string,
    toId: string,
    fromLabel: string,
    toLabel: string,
    options?: CreateEdgeOptions,
  ) => void;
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
  const [selectedPreset, setSelectedPreset] = useState<{
    key: string;
    defaultInverse: string;
  } | null>(null);
  const [uncheckedPartnerIds, setUncheckedPartnerIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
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
      setSelectedPreset(null);
      setUncheckedPartnerIds(new Set());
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

  const selectedPresetCandidates = useMemo(() => {
    if (!sourceContact || !selectedTarget || !selectedPreset) {
      return [];
    }
    return findEligibleCoParentPartners(
      sourceContact.id,
      selectedTarget.id,
      selectedPreset.key,
      allContacts,
      edges,
    );
  }, [allContacts, edges, selectedPreset, selectedTarget, sourceContact]);

  const customCandidates = useMemo(() => {
    const cleanedFrom = customFromLabel.trim();
    if (!sourceContact || !selectedTarget || !showCustomForm || !cleanedFrom) {
      return [];
    }
    return findEligibleCoParentPartners(
      sourceContact.id,
      selectedTarget.id,
      cleanedFrom,
      allContacts,
      edges,
    );
  }, [allContacts, customFromLabel, edges, selectedTarget, showCustomForm, sourceContact]);

  if (!sourceContact) {
    return null;
  }

  const sourceFullName = getContactFullName(sourceContact);
  const sourceGivenName = sourceContact.givenName || sourceFullName;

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

  function handleSelectPreset(fromLabel: string, toLabel: string) {
    if (!sourceContact || !selectedTarget) {
      return;
    }
    const candidates = findEligibleCoParentPartners(
      sourceContact.id,
      selectedTarget.id,
      fromLabel,
      allContacts,
      edges,
    );
    if (candidates.length > 0) {
      setSelectedPreset({ key: fromLabel, defaultInverse: toLabel });
      setUncheckedPartnerIds(new Set());
      setShowCustomForm(false);
      return;
    }
    onCreateEdge(sourceContact.id, selectedTarget.id, fromLabel, toLabel);
    onClose();
  }

  function handleConfirmSelectedPreset() {
    if (!sourceContact || !selectedTarget || !selectedPreset) {
      return;
    }
    const additionalEdges = selectedPresetCandidates
      .filter((candidate) => !uncheckedPartnerIds.has(candidate.partnerId))
      .map((candidate) => ({
        fromId: candidate.fromId,
        toId: candidate.toId,
        fromLabel: candidate.fromLabel,
        toLabel: candidate.toLabel,
      }));
    if (additionalEdges.length > 0) {
      onCreateEdge(
        sourceContact.id,
        selectedTarget.id,
        selectedPreset.key,
        selectedPreset.defaultInverse,
        { additionalEdges },
      );
    } else {
      onCreateEdge(
        sourceContact.id,
        selectedTarget.id,
        selectedPreset.key,
        selectedPreset.defaultInverse,
      );
    }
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
    const additionalEdges = customCandidates
      .filter((candidate) => !uncheckedPartnerIds.has(candidate.partnerId))
      .map((candidate) => ({
        fromId: candidate.fromId,
        toId: candidate.toId,
        fromLabel: candidate.fromLabel,
        toLabel: candidate.toLabel,
      }));
    if (additionalEdges.length > 0) {
      onCreateEdge(sourceContact.id, selectedTarget.id, cleanedFrom, cleanedTo, {
        additionalEdges,
      });
    } else {
      onCreateEdge(sourceContact.id, selectedTarget.id, cleanedFrom, cleanedTo);
    }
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
                  setSelectedPreset(null);
                  setUncheckedPartnerIds(new Set());
                  setShowCustomForm(false);
                }}
              >
                Cambiar
              </button>
            </div>

            <div className="quick-connect-presets" role="group" aria-label="Tipo de vínculo">
              {QUICK_CONNECT_PRESETS.map((preset) => {
                const isSelected = selectedPreset?.key === preset.key;
                return (
                  <button
                    key={preset.key}
                    type="button"
                    className={
                      isSelected
                        ? 'preset-btn quick-connect-preset-btn is-selected'
                        : 'preset-btn quick-connect-preset-btn'
                    }
                    aria-pressed={selectedPreset ? isSelected : undefined}
                    onClick={() => handleSelectPreset(preset.key, preset.defaultInverse)}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            {selectedPreset ? (
              <div className="coparent-confirm-box">
                <CoParentCheckboxList
                  candidates={selectedPresetCandidates}
                  uncheckedPartnerIds={uncheckedPartnerIds}
                  homonymLabelsById={homonymLabelsById}
                  onTogglePartner={handleToggleCoParent}
                />
                <button
                  type="button"
                  className="btn btn-primary btn-full"
                  onClick={handleConfirmSelectedPreset}
                >
                  Crear vínculo
                </button>
              </div>
            ) : null}

            <button
              type="button"
              className="btn btn-quiet btn-full quick-connect-custom-toggle"
              aria-expanded={showCustomForm}
              onClick={() => {
                setShowCustomForm((open) => !open);
                setSelectedPreset(null);
                setUncheckedPartnerIds(new Set());
              }}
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
                <CoParentCheckboxList
                  candidates={customCandidates}
                  uncheckedPartnerIds={uncheckedPartnerIds}
                  homonymLabelsById={homonymLabelsById}
                  onTogglePartner={handleToggleCoParent}
                />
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
