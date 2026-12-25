import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  formatContactDisplayName,
  getContactFullName,
  getInverseRelationKey,
  getRelationInfo,
  RELATION_CATALOG,
  resolveGenderedEdgeLabels,
  type Contact,
} from '../core';

interface RelationshipPopoverProps {
  fromContact: Contact;
  toContact: Contact;
  homonymLabelsById?: ReadonlyMap<string, string>;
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
  homonymLabelsById,
  anchorX,
  anchorY,
  onCreateRelation,
  onClose,
}: RelationshipPopoverProps) {
  const [isInverted, setIsInverted] = useState(false);
  const [hoveredPresetKey, setHoveredPresetKey] = useState<string | null>(null);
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

  const fromName = formatContactDisplayName(fromContact, homonymLabelsById);
  const toName = formatContactDisplayName(toContact, homonymLabelsById);
  const subjectContact = isInverted ? toContact : fromContact;
  const objectContact = isInverted ? fromContact : toContact;
  const subjectName = formatContactDisplayName(subjectContact, homonymLabelsById);
  const objectName = formatContactDisplayName(objectContact, homonymLabelsById);
  const subjectShortName = subjectContact.givenName || getContactFullName(subjectContact);
  const objectShortName = objectContact.givenName || getContactFullName(objectContact);

  const previewPreset = hoveredPresetKey
    ? QUICK_PRESETS.find((entry) => entry.key === hoveredPresetKey) ?? null
    : null;

  const previewSummary = (() => {
    if (!previewPreset) {
      return {
        sentence: `Elegí un rol para definir cómo se vincula ${subjectShortName} con ${objectShortName}.`,
        storageDetail: `Ej.: con Padre, ${subjectShortName} queda como Padre de ${objectShortName}.`,
      };
    }
    const rawFromLabel = isInverted ? previewPreset.key : previewPreset.defaultInverse;
    const rawToLabel = isInverted ? previewPreset.defaultInverse : previewPreset.key;
    const resolved = resolveGenderedEdgeLabels(
      rawFromLabel,
      rawToLabel,
      fromContact.gender,
      toContact.gender,
    );
    const labelOnObject = getRelationInfo(
      isInverted ? resolved.fromLabel : resolved.toLabel,
    ).label;
    const labelOnSubject = getRelationInfo(
      isInverted ? resolved.toLabel : resolved.fromLabel,
    ).label;
    return {
      sentence: `${subjectName} es ${labelOnObject} de ${objectName}`,
      storageDetail: `En ${objectShortName}: ${labelOnObject} · En ${subjectShortName}: ${labelOnSubject}`,
    };
  })();

  function handleSelectPreset(entryKey: string, defaultInverse: string) {
    // fromLabel is stored on fromContact (describing toContact); toLabel is stored on toContact (describing fromContact).
    if (isInverted) {
      onCreateRelation(entryKey, defaultInverse);
    } else {
      onCreateRelation(defaultInverse, entryKey);
    }
  }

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
        <div className="popover-header-copy">
          <h3 id={headingId} className="popover-title">
            Nuevo vínculo
          </h3>
          <div className="popover-direction-row">
            <p className="popover-subtitle popover-direction-statement">
              {subjectName} es … de {objectName}
            </p>
            <button
              type="button"
              className="btn btn-compact"
              aria-pressed={isInverted}
              onClick={() => setIsInverted((current) => !current)}
            >
              Invertir
            </button>
          </div>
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

      <div className="popover-direction-preview" aria-live="polite">
        <span className="popover-direction-preview-main">{previewSummary.sentence}</span>
        <span className="popover-direction-preview-meta">{previewSummary.storageDetail}</span>
      </div>

      <div className="preset-grid" onMouseLeave={() => setHoveredPresetKey(null)}>
        {QUICK_PRESETS.map((entry) => (
          <button
            key={entry.key}
            type="button"
            className="preset-btn"
            onMouseEnter={() => setHoveredPresetKey(entry.key)}
            onFocus={() => setHoveredPresetKey(entry.key)}
            onClick={() => handleSelectPreset(entry.key, entry.defaultInverse)}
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
