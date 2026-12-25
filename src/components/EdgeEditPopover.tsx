import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import {
  formatContactDisplayName,
  getContradictoryEdgeConflict,
  getInverseRelationKey,
  getRelationInfo,
  RELATION_CATALOG,
  type Contact,
  type RelationshipEdge,
} from '../core';

interface EdgeEditPopoverProps {
  edge: RelationshipEdge;
  fromContact: Contact;
  toContact: Contact;
  homonymLabelsById?: ReadonlyMap<string, string>;
  anchorX: number;
  anchorY: number;
  onUpdateEdge: (
    edgeId: string,
    fromLabel: string,
    toLabel: string,
    options?: { resolveGender?: boolean },
  ) => void;
  onInvertEdge: (edgeId: string) => void;
  onDeleteEdge: (edgeId: string) => void;
  onClose: () => void;
}

export function EdgeEditPopover({
  edge,
  fromContact,
  toContact,
  homonymLabelsById,
  anchorX,
  anchorY,
  onUpdateEdge,
  onInvertEdge,
  onDeleteEdge,
  onClose,
}: EdgeEditPopoverProps) {
  const [fromLabel, setFromLabel] = useState(edge.fromLabel);
  const [toLabel, setToLabel] = useState(edge.toLabel);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const headingId = useId();
  const presetSelectId = useId();
  const fromInputId = useId();
  const toInputId = useId();

  useEffect(() => {
    setFromLabel(edge.fromLabel);
    setToLabel(edge.toLabel);
  }, [edge.id, edge.fromLabel, edge.toLabel]);

  useEffect(() => {
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    return () => {
      if (previousFocusRef.current?.isConnected) {
        previousFocusRef.current.focus();
      }
    };
  }, []);

  useEffect(() => {
    const firstFocusable = popoverRef.current?.querySelector<HTMLElement>(
      'select, input, button',
    );
    firstFocusable?.focus();
  }, [edge.id]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
    }

    function handlePointerDown(event: PointerEvent) {
      const target = event.target as Node | null;
      if (target && popoverRef.current?.contains(target)) {
        return;
      }
      onClose();
    }

    document.addEventListener('keydown', handleKeyDown);
    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [onClose]);

  const fromName = formatContactDisplayName(fromContact, homonymLabelsById);
  const toName = formatContactDisplayName(toContact, homonymLabelsById);
  const fromRoleInTo = getRelationInfo(toLabel).label;
  const toRoleInFrom = getRelationInfo(fromLabel).label;
  const conflict = getContradictoryEdgeConflict({ fromLabel, toLabel });
  const resolvedToKey = getRelationInfo(toLabel).key;
  const matchedCatalogKey =
    RELATION_CATALOG.find(
      (entry) => entry.key.toLowerCase() === resolvedToKey.toLowerCase(),
    )?.key ?? '__custom__';

  function handleAdoptFromSide() {
    const keptFrom = fromLabel.trim() || edge.fromLabel;
    const recomputedTo = getInverseRelationKey(keptFrom);
    setFromLabel(keptFrom);
    setToLabel(recomputedTo);
    onUpdateEdge(edge.id, keptFrom, recomputedTo, { resolveGender: true });
  }

  function handleAdoptToSide() {
    const keptTo = toLabel.trim() || edge.toLabel;
    const recomputedFrom = getInverseRelationKey(keptTo);
    setFromLabel(recomputedFrom);
    setToLabel(keptTo);
    onUpdateEdge(edge.id, recomputedFrom, keptTo, { resolveGender: true });
  }

  function handlePresetChange(selectedKey: string) {
    if (selectedKey === '__custom__') {
      return;
    }
    // toLabel describes fromContact as seen from toContact ("fromContact es [selectedKey] de toContact").
    const nextInverse = getInverseRelationKey(selectedKey);
    setFromLabel(nextInverse);
    setToLabel(selectedKey);
    onUpdateEdge(edge.id, nextInverse, selectedKey, { resolveGender: true });
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const cleanedFrom = fromLabel.trim() || edge.fromLabel;
    const cleanedTo = toLabel.trim() || getInverseRelationKey(cleanedFrom);
    onUpdateEdge(edge.id, cleanedFrom, cleanedTo);
    onClose();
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
            Editar vínculo
          </h3>
          <p className="popover-subtitle popover-direction-statement">
            {fromName} es {fromRoleInTo} de {toName}
          </p>
        </div>
        <button
          type="button"
          className="btn-icon-close"
          aria-label="Cerrar editor de vínculo"
          onClick={onClose}
        >
          ×
        </button>
      </div>

      <div className="popover-direction-preview">
        <span className="popover-direction-preview-meta">
          Inverso: {toName} es {toRoleInFrom} de {fromName}
        </span>
      </div>

      {conflict ? (
        <div className="popover-conflict-banner" role="alert">
          <p className="popover-conflict-title">Vínculo contradictorio</p>
          <p className="popover-conflict-copy">
            Un lado indica que {toName} es {toRoleInFrom} de {fromName}, pero el otro indica que{' '}
            {fromName} es {fromRoleInTo} de {toName}. Elegí qué lado querés dejar o eliminá el
            vínculo.
          </p>
          <div className="popover-conflict-actions">
            <button
              type="button"
              className="btn btn-compact popover-conflict-btn"
              onClick={handleAdoptFromSide}
            >
              Dejar: {toName} es {toRoleInFrom} de {fromName}
            </button>
            <button
              type="button"
              className="btn btn-compact popover-conflict-btn"
              onClick={handleAdoptToSide}
            >
              Dejar: {fromName} es {fromRoleInTo} de {toName}
            </button>
            <button
              type="button"
              className="btn btn-compact btn-danger popover-conflict-btn"
              onClick={() => onDeleteEdge(edge.id)}
            >
              Eliminar vínculo
            </button>
          </div>
        </div>
      ) : null}

      {edge.origin === 'inferred' ? (
        <p className="popover-inferred-note">
          Vínculo inferido automáticamente. Si lo editás, pasa a ser manual.
        </p>
      ) : null}

      <form className="popover-custom-form" onSubmit={handleSubmit}>
        <div className="form-field">
          <label htmlFor={presetSelectId} className="field-label">
            Tipo de vínculo
          </label>
          <select
            id={presetSelectId}
            className="field-input"
            value={matchedCatalogKey}
            onChange={(event) => handlePresetChange(event.target.value)}
          >
            {RELATION_CATALOG.map((entry) => (
              <option key={entry.key} value={entry.key}>
                {entry.label}
              </option>
            ))}
            <option value="__custom__">Personalizado</option>
          </select>
        </div>

        <div className="form-field">
          <label htmlFor={fromInputId} className="field-label">
            En {fromContact.givenName || fromName} ({toRoleInFrom})
          </label>
          <input
            id={fromInputId}
            type="text"
            className="field-input"
            value={fromLabel}
            onChange={(event) => setFromLabel(event.target.value)}
            required
          />
        </div>

        <div className="form-field">
          <label htmlFor={toInputId} className="field-label">
            En {toContact.givenName || toName} ({fromRoleInTo})
          </label>
          <input
            id={toInputId}
            type="text"
            className="field-input"
            value={toLabel}
            onChange={(event) => setToLabel(event.target.value)}
            required
          />
        </div>

        <div className="popover-actions-row">
          <button type="submit" className="btn btn-primary">
            Guardar
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => onInvertEdge(edge.id)}
          >
            Invertir
          </button>
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => onDeleteEdge(edge.id)}
          >
            Eliminar
          </button>
        </div>
      </form>
    </div>
  );
}
