import { useEffect, useId, useRef, useState } from 'react';
import {
  getAmbiguousCandidateDetails,
  getContactFullName,
  getRelationInfo,
  type AmbiguousRelationItem,
  type Contact,
  type FamilyLinkSuggestion,
} from '../../core';
import { ContactAvatar } from '../ContactAvatar';

interface FamilySuggestionsControlProps {
  suggestions: readonly FamilyLinkSuggestion[];
  ambiguousRelations?: readonly AmbiguousRelationItem[];
  contactsById?: ReadonlyMap<string, Contact>;
  isMobileLayout: boolean;
  onAcceptSuggestion?: (suggestion: FamilyLinkSuggestion) => void;
  onAcceptAllSuggestions?: () => void;
  onDismissSuggestion?: (pairKey: string) => void;
  onResolveAmbiguousRelation?: (item: AmbiguousRelationItem, candidateContactId: string) => void;
  onDismissAmbiguousRelation?: (itemId: string) => void;
  onOpenChange?: (isOpen: boolean) => void;
}

const EMPTY_AMBIGUOUS: readonly AmbiguousRelationItem[] = [];

export function FamilySuggestionsControl({
  suggestions,
  ambiguousRelations = EMPTY_AMBIGUOUS,
  contactsById,
  isMobileLayout,
  onAcceptSuggestion,
  onAcceptAllSuggestions,
  onDismissSuggestion,
  onResolveAmbiguousRelation,
  onDismissAmbiguousRelation,
  onOpenChange,
}: FamilySuggestionsControlProps) {
  const [isOpen, setIsOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const headingId = useId();
  const panelId = useId();

  const suggestionCount = suggestions.length;
  const ambiguousCount = ambiguousRelations.length;
  const totalCount = suggestionCount + ambiguousCount;
  const effectiveOpen = isOpen && totalCount > 0;

  useEffect(() => {
    if (totalCount === 0 && isOpen) {
      setIsOpen(false);
    }
  }, [isOpen, totalCount]);

  useEffect(() => {
    onOpenChange?.(effectiveOpen);
    return () => {
      onOpenChange?.(false);
    };
  }, [effectiveOpen, onOpenChange]);

  useEffect(() => {
    if (!effectiveOpen) {
      return;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    }

    function handlePointerDown(event: PointerEvent) {
      const target = event.target as Node | null;
      if (!target) {
        return;
      }
      if (anchorRef.current?.contains(target)) {
        return;
      }
      setIsOpen(false);
    }

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [effectiveOpen]);

  if (totalCount === 0) {
    return null;
  }

  let badgeLabel: string;
  let triggerAriaLabel: string;
  if (ambiguousCount > 0 && suggestionCount === 0) {
    badgeLabel =
      ambiguousCount === 1 ? '1 vínculo ambiguo' : `${ambiguousCount} vínculos ambiguos`;
    triggerAriaLabel =
      ambiguousCount === 1
        ? '1 vínculo ambiguo por confirmar'
        : `${ambiguousCount} vínculos ambiguos por confirmar`;
  } else if (ambiguousCount > 0 && suggestionCount > 0) {
    badgeLabel = `${ambiguousCount} por confirmar · ${suggestionCount} ${
      suggestionCount === 1 ? 'sugerencia' : 'sugerencias'
    }`;
    triggerAriaLabel = `${ambiguousCount} ${
      ambiguousCount === 1 ? 'vínculo ambiguo por confirmar' : 'vínculos ambiguos por confirmar'
    } y ${suggestionCount} ${
      suggestionCount === 1 ? 'sugerencia de vínculo familiar' : 'sugerencias de vínculos familiares'
    }`;
  } else {
    badgeLabel = suggestionCount === 1 ? '1 sugerencia' : `${suggestionCount} sugerencias`;
    triggerAriaLabel =
      suggestionCount === 1
        ? '1 sugerencia de vínculo familiar'
        : `${suggestionCount} sugerencias de vínculos familiares`;
  }

  return (
    <div
      ref={anchorRef}
      className={
        isMobileLayout
          ? 'canvas-suggestions-anchor canvas-suggestions-pill-mobile'
          : 'canvas-suggestions-anchor'
      }
    >
      <button
        ref={triggerRef}
        type="button"
        className={[
          'btn btn-compact canvas-suggestions-trigger',
          isMobileLayout ? 'is-mobile' : '',
          ambiguousCount > 0 ? 'has-ambiguous' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        aria-label={triggerAriaLabel}
        aria-expanded={effectiveOpen}
        aria-controls={panelId}
        aria-haspopup="dialog"
        onClick={() => setIsOpen((current) => !current)}
      >
        <span
          className={`canvas-suggestions-dot ${ambiguousCount > 0 ? 'is-warning' : ''}`}
          aria-hidden="true"
        />
        <span className="canvas-suggestions-trigger-label">{badgeLabel}</span>
      </button>

      {effectiveOpen ? (
        <div
          ref={panelRef}
          id={panelId}
          role="dialog"
          aria-labelledby={headingId}
          className={`canvas-suggestions-panel ${isMobileLayout ? 'is-mobile' : ''}`}
        >
          <div className="popover-header">
            <div className="popover-header-copy">
              <h3 id={headingId} className="popover-title">
                {ambiguousCount > 0 ? 'Confirmaciones y sugerencias' : 'Vínculos sugeridos'}
              </h3>
              <p className="popover-subtitle">
                {ambiguousCount > 0
                  ? 'Revisá primero los contactos con el mismo nombre antes de vincular.'
                  : 'Basados en tu árbol actual. Confirmá antes de agregarlos.'}
              </p>
            </div>
            <button
              type="button"
              className="btn-icon-close"
              aria-label="Cerrar sugerencias"
              onClick={() => {
                setIsOpen(false);
                triggerRef.current?.focus();
              }}
            >
              ×
            </button>
          </div>

          {ambiguousCount > 0 &&
          contactsById &&
          onResolveAmbiguousRelation &&
          onDismissAmbiguousRelation ? (
            <section
              className="ambiguous-priority-section"
              aria-label="Vínculos ambiguos por confirmar"
            >
              <div className="ambiguous-section-head">
                <h4 className="ambiguous-section-title">Vínculos ambiguos por confirmar</h4>
                <span className="ambiguous-count-pill">{ambiguousCount}</span>
              </div>
              <ul className="ambiguous-list">
                {ambiguousRelations.map((item) => {
                  const sourceContact = contactsById.get(item.sourceContactId);
                  if (!sourceContact) {
                    return null;
                  }
                  const sourceName = getContactFullName(sourceContact);
                  const relationLabel = getRelationInfo(item.relationLabel).label;

                  return (
                    <li key={item.id} className="ambiguous-item">
                      <div className="ambiguous-item-head">
                        <div className="ambiguous-item-copy">
                          <span className="ambiguous-item-title">
                            {sourceName}: {relationLabel} → {item.targetName}
                          </span>
                          <span className="ambiguous-item-subtitle">
                            Elegí a qué contacto corresponde este vínculo:
                          </span>
                        </div>
                        <button
                          type="button"
                          className="btn btn-compact btn-quiet"
                          onClick={() => onDismissAmbiguousRelation(item.id)}
                        >
                          Descartar
                        </button>
                      </div>

                      <ul className="ambiguous-candidates-list" role="list">
                        {item.candidateContactIds.map((candidateId) => {
                          const candidate = contactsById.get(candidateId);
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
                                onClick={() => onResolveAmbiguousRelation(item, candidate.id)}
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
            </section>
          ) : null}

          {suggestionCount > 0 &&
          onAcceptSuggestion &&
          onAcceptAllSuggestions &&
          onDismissSuggestion ? (
            <section className="suggestions-section" aria-label="Vínculos familiares sugeridos">
              {ambiguousCount > 0 ? (
                <h4 className="suggestions-section-title">Vínculos sugeridos</h4>
              ) : null}
              <ul className="suggestions-list">
                {suggestions.map((suggestion) => (
                  <li key={suggestion.id} className="suggestion-item">
                    <div className="suggestion-copy">
                      <span className="suggestion-description">{suggestion.description}</span>
                      <span className="suggestion-reason">{suggestion.reason}</span>
                    </div>
                    <div className="suggestion-actions">
                      <button
                        type="button"
                        className="btn btn-compact btn-primary"
                        onClick={() => onAcceptSuggestion(suggestion)}
                      >
                        Aceptar
                      </button>
                      <button
                        type="button"
                        className="btn btn-compact btn-quiet"
                        onClick={() => onDismissSuggestion(suggestion.pairKey)}
                      >
                        Descartar
                      </button>
                    </div>
                  </li>
                ))}
              </ul>

              <div className="suggestions-footer">
                <button
                  type="button"
                  className="btn btn-compact btn-primary btn-full"
                  onClick={() => {
                    onAcceptAllSuggestions();
                    if (ambiguousCount === 0) {
                      setIsOpen(false);
                    }
                  }}
                >
                  Aceptar todas ({suggestionCount})
                </button>
              </div>
            </section>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
