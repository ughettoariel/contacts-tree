import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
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
} from '../core';
import { CoParentCheckboxList } from './CoParentCheckboxList';

interface RelationshipPopoverProps {
  fromContact: Contact;
  toContact: Contact;
  allContactsById?: ReadonlyMap<string, Contact>;
  edges?: readonly RelationshipEdge[];
  homonymLabelsById?: ReadonlyMap<string, string>;
  anchorX: number;
  anchorY: number;
  onCreateRelation: (fromLabel: string, toLabel: string, options?: CreateEdgeOptions) => void;
  onClose: () => void;
}

const QUICK_PRESETS = RELATION_CATALOG.filter(
  (entry) => entry.key !== 'referredBy' && entry.key !== 'Presentó a',
);

export function RelationshipPopover({
  fromContact,
  toContact,
  allContactsById,
  edges,
  homonymLabelsById,
  anchorX,
  anchorY,
  onCreateRelation,
  onClose,
}: RelationshipPopoverProps) {
  const [isInverted, setIsInverted] = useState(false);
  const [hoveredPresetKey, setHoveredPresetKey] = useState<string | null>(null);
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
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const customFromId = useId();
  const customToId = useId();
  const headingId = useId();

  useEffect(() => {
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const firstFocusable = popoverRef.current?.querySelector<HTMLElement>(
      'button, input, select',
    );
    firstFocusable?.focus();
    return () => {
      if (previousFocusRef.current?.isConnected) {
        previousFocusRef.current.focus();
      }
    };
  }, []);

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
  const subjectContact = isInverted ? toContact : fromContact;
  const objectContact = isInverted ? fromContact : toContact;
  const subjectName = formatContactDisplayName(subjectContact, homonymLabelsById);
  const objectName = formatContactDisplayName(objectContact, homonymLabelsById);
  const subjectShortName = subjectContact.givenName || getContactFullName(subjectContact);
  const objectShortName = objectContact.givenName || getContactFullName(objectContact);

  const activePreviewKey = hoveredPresetKey ?? selectedPreset?.key ?? null;
  const previewPreset = activePreviewKey
    ? QUICK_PRESETS.find((entry) => entry.key === activePreviewKey) ?? null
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

  const selectedPresetCandidates = useMemo(() => {
    if (!selectedPreset || !allContactsById || !edges) {
      return [];
    }
    const rawFromLabel = isInverted ? selectedPreset.key : selectedPreset.defaultInverse;
    return findEligibleCoParentPartners(
      fromContact.id,
      toContact.id,
      rawFromLabel,
      allContactsById,
      edges,
    );
  }, [allContactsById, edges, fromContact.id, isInverted, selectedPreset, toContact.id]);

  const customCandidates = useMemo(() => {
    const trimmedFrom = customFromLabel.trim();
    if (!showCustomForm || !trimmedFrom || !allContactsById || !edges) {
      return [];
    }
    return findEligibleCoParentPartners(
      fromContact.id,
      toContact.id,
      trimmedFrom,
      allContactsById,
      edges,
    );
  }, [allContactsById, customFromLabel, edges, fromContact.id, showCustomForm, toContact.id]);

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

  function handleSelectPreset(entryKey: string, defaultInverse: string) {
    // fromLabel is stored on fromContact (describing toContact); toLabel is stored on toContact (describing fromContact).
    const rawFromLabel = isInverted ? entryKey : defaultInverse;
    const rawToLabel = isInverted ? defaultInverse : entryKey;
    const candidates =
      allContactsById && edges
        ? findEligibleCoParentPartners(
            fromContact.id,
            toContact.id,
            rawFromLabel,
            allContactsById,
            edges,
          )
        : [];

    if (candidates.length > 0) {
      setSelectedPreset({ key: entryKey, defaultInverse });
      setUncheckedPartnerIds(new Set());
      setShowCustomForm(false);
      return;
    }

    onCreateRelation(rawFromLabel, rawToLabel);
  }

  function handleConfirmSelectedPreset() {
    if (!selectedPreset) {
      return;
    }
    const rawFromLabel = isInverted ? selectedPreset.key : selectedPreset.defaultInverse;
    const rawToLabel = isInverted ? selectedPreset.defaultInverse : selectedPreset.key;
    const additionalEdges = selectedPresetCandidates
      .filter((candidate) => !uncheckedPartnerIds.has(candidate.partnerId))
      .map((candidate) => ({
        fromId: candidate.fromId,
        toId: candidate.toId,
        fromLabel: candidate.fromLabel,
        toLabel: candidate.toLabel,
      }));
    if (additionalEdges.length > 0) {
      onCreateRelation(rawFromLabel, rawToLabel, { additionalEdges });
    } else {
      onCreateRelation(rawFromLabel, rawToLabel);
    }
  }

  function handleCustomSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedFrom = customFromLabel.trim();
    if (!trimmedFrom) {
      return;
    }
    const trimmedTo = customToLabel.trim() || getInverseRelationKey(trimmedFrom);
    const additionalEdges = customCandidates
      .filter((candidate) => !uncheckedPartnerIds.has(candidate.partnerId))
      .map((candidate) => ({
        fromId: candidate.fromId,
        toId: candidate.toId,
        fromLabel: candidate.fromLabel,
        toLabel: candidate.toLabel,
      }));
    if (additionalEdges.length > 0) {
      onCreateRelation(trimmedFrom, trimmedTo, { additionalEdges });
    } else {
      onCreateRelation(trimmedFrom, trimmedTo);
    }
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
              onClick={() => {
                setIsInverted((current) => !current);
                setUncheckedPartnerIds(new Set());
              }}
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
        {QUICK_PRESETS.map((entry) => {
          const isSelected = selectedPreset?.key === entry.key;
          return (
            <button
              key={entry.key}
              type="button"
              className={isSelected ? 'preset-btn is-selected' : 'preset-btn'}
              aria-pressed={selectedPreset ? isSelected : undefined}
              onMouseEnter={() => setHoveredPresetKey(entry.key)}
              onFocus={() => setHoveredPresetKey(entry.key)}
              onClick={() => handleSelectPreset(entry.key, entry.defaultInverse)}
            >
              {entry.label}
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

      <div className="popover-footer-toggle">
        <button
          type="button"
          className="btn btn-compact btn-full"
          aria-expanded={showCustomForm}
          onClick={() => {
            setShowCustomForm((previous) => !previous);
            setSelectedPreset(null);
            setUncheckedPartnerIds(new Set());
          }}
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
  );
}
