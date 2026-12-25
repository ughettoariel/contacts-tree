import { useEffect, useId, useRef, useState } from 'react';
import type { FamilyLinkSuggestion } from '../../core';

interface FamilySuggestionsControlProps {
  suggestions: readonly FamilyLinkSuggestion[];
  isMobileLayout: boolean;
  onAcceptSuggestion: (suggestion: FamilyLinkSuggestion) => void;
  onAcceptAllSuggestions: () => void;
  onDismissSuggestion: (pairKey: string) => void;
  onOpenChange?: (isOpen: boolean) => void;
}

export function FamilySuggestionsControl({
  suggestions,
  isMobileLayout,
  onAcceptSuggestion,
  onAcceptAllSuggestions,
  onDismissSuggestion,
  onOpenChange,
}: FamilySuggestionsControlProps) {
  const [isOpen, setIsOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const headingId = useId();
  const panelId = useId();

  const suggestionCount = suggestions.length;
  const effectiveOpen = isOpen && suggestionCount > 0;

  useEffect(() => {
    if (suggestionCount === 0 && isOpen) {
      setIsOpen(false);
    }
  }, [isOpen, suggestionCount]);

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

  if (suggestionCount === 0) {
    return null;
  }

  const badgeLabel =
    suggestionCount === 1 ? '1 sugerencia' : `${suggestionCount} sugerencias`;
  const triggerAriaLabel =
    suggestionCount === 1
      ? '1 sugerencia de vínculo familiar'
      : `${suggestionCount} sugerencias de vínculos familiares`;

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
        className={
          isMobileLayout
            ? 'btn btn-compact canvas-suggestions-trigger is-mobile'
            : 'btn btn-compact canvas-suggestions-trigger'
        }
        aria-label={triggerAriaLabel}
        aria-expanded={effectiveOpen}
        aria-controls={panelId}
        aria-haspopup="dialog"
        onClick={() => setIsOpen((current) => !current)}
      >
        <span className="canvas-suggestions-dot" aria-hidden="true" />
        <span>{badgeLabel}</span>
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
                Vínculos sugeridos
              </h3>
              <p className="popover-subtitle">
                Basados en tu árbol actual. Confirmá antes de agregarlos.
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
                setIsOpen(false);
              }}
            >
              Aceptar todas ({suggestionCount})
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
