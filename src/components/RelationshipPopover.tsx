import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  getContactFullName,
  getInverseRelationKey,
  RELATION_CATALOG,
  type Contact,
} from '../core';

interface RelationshipPopoverProps {
  fromContact: Contact;
  toContact: Contact;
  anchorX: number;
  anchorY: number;
  onCreateRelation: (fromLabel: string, toLabel: string) => void;
  onClose: () => void;
}

const QUICK_PRESETS = RELATION_CATALOG.filter(
  (entry) => entry.key !== 'referredBy' && entry.key !== 'Presentó a',
);

export function RelationshipPopover({
  fromContact,
  toContact,
  anchorX,
  anchorY,
  onCreateRelation,
  onClose,
}: RelationshipPopoverProps) {
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customFromLabel, setCustomFromLabel] = useState('');
  const [customToLabel, setCustomToLabel] = useState('');
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const customFromId = useId();
  const customToId = useId();
  const headingId = useId();

  useEffect(() => {
    const firstFocusable = popoverRef.current?.querySelector<HTMLElement>(
      'button, input, select',
    );
    firstFocusable?.focus();
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const fromName = getContactFullName(fromContact);
  const toName = getContactFullName(toContact);

  function handleCustomSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedFrom = customFromLabel.trim();
    if (!trimmedFrom) {
      return;
    }
    const trimmedTo = customToLabel.trim() || getInverseRelationKey(trimmedFrom);
    onCreateRelation(trimmedFrom, trimmedTo);
  }

  return (
    <div
      ref={popoverRef}
      role="dialog"
      aria-labelledby={headingId}
      className="canvas-popover"
      style={{
        left: `${anchorX}px`,
        top: `${anchorY}px`,
      }}
    >
      <div className="popover-header">
        <div>
          <h3 id={headingId} className="popover-title">
            Nuevo vínculo
          </h3>
          <p className="popover-subtitle">
            {fromName} con {toName}
          </p>
        </div>
        <button
          type="button"
          className="btn-icon-close"
          aria-label="Cerrar selector de vínculo"
          onClick={onClose}
        >
          ×
        </button>
      </div>

      <div className="preset-grid">
        {QUICK_PRESETS.map((entry) => (
          <button
            key={entry.key}
            type="button"
            className="preset-btn"
            onClick={() => onCreateRelation(entry.key, entry.defaultInverse)}
          >
            {entry.label}
          </button>
        ))}
      </div>

      <div className="popover-footer-toggle">
        <button
          type="button"
          className="btn btn-compact btn-full"
          aria-expanded={showCustomForm}
          onClick={() => setShowCustomForm((previous) => !previous)}
        >
          {showCustomForm ? 'Ocultar etiqueta personalizada' : 'Etiqueta personalizada'}
        </button>
      </div>

      {showCustomForm ? (
        <form className="popover-custom-form" onSubmit={handleCustomSubmit}>
          <div className="form-field">
            <label htmlFor={customFromId} className="field-label">
              En {fromContact.givenName || fromName}
            </label>
            <input
              id={customFromId}
              type="text"
              className="field-input"
              value={customFromLabel}
              onChange={(event) => setCustomFromLabel(event.target.value)}
              placeholder="Ej. Padrino, Socio, Vecino"
              required
            />
          </div>
          <div className="form-field">
            <label htmlFor={customToId} className="field-label">
              En {toContact.givenName || toName} (opcional)
            </label>
            <input
              id={customToId}
              type="text"
              className="field-input"
              value={customToLabel}
              onChange={(event) => setCustomToLabel(event.target.value)}
              placeholder="Ej. Ahijado, Socio, Vecino"
            />
          </div>
          <button type="submit" className="btn btn-primary btn-full">
            Crear vínculo
          </button>
        </form>
      ) : null}
    </div>
  );
}
