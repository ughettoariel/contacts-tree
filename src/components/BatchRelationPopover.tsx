import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  findEligibleCoParentPartners,
  formatContactDisplayName,
  getInverseRelationKey,
  getRelationInfo,
  isChildFromParentLabel,
  makeFamilySuggestionPairKey,
  RELATION_CATALOG,
  resolveGenderedEdgeLabels,
  type AdditionalEdgeInput,
  type Contact,
  type CoParentPartnerCandidate,
  type RelationshipEdge,
} from '../core';
import { CoParentCheckboxList } from './CoParentCheckboxList';

interface BatchRelationPopoverProps {
  selectedIds: readonly string[];
  allContactsById: ReadonlyMap<string, Contact>;
  edges: readonly RelationshipEdge[];
  homonymLabelsById?: ReadonlyMap<string, string>;
  onCreateBatchEdges: (edges: readonly AdditionalEdgeInput[]) => void;
  onClose: () => void;
}

export function BatchRelationPopover({
  selectedIds,
  allContactsById,
  edges,
  homonymLabelsById,
  onCreateBatchEdges,
  onClose,
}: BatchRelationPopoverProps) {
  const [targetId, setTargetId] = useState('');
  const [relationKey, setRelationKey] = useState('friend');
  const [customFromLabel, setCustomFromLabel] = useState('');
  const [customToLabel, setCustomToLabel] = useState('');
  const [uncheckedPartnerIds, setUncheckedPartnerIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );

  const popoverRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const targetSelectRef = useRef<HTMLSelectElement | null>(null);
  const relationSelectRef = useRef<HTMLSelectElement | null>(null);

  const headingId = useId();
  const targetFieldId = useId();
  const relationFieldId = useId();
  const customFromFieldId = useId();
  const customToFieldId = useId();

  useEffect(() => {
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    targetSelectRef.current?.focus();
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

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const availableTargets = useMemo(() => {
    const candidates: Contact[] = [];
    for (const contact of allContactsById.values()) {
      if (!selectedIdSet.has(contact.id)) {
        candidates.push(contact);
      }
    }
    return candidates;
  }, [allContactsById, selectedIdSet]);

  const targetContact = targetId ? (allContactsById.get(targetId) ?? null) : null;
  const targetDisplayName = targetContact
    ? formatContactDisplayName(targetContact, homonymLabelsById)
    : '';

  const effectiveFromLabel =
    relationKey === '__custom__' ? customFromLabel.trim() : relationKey;
  const effectiveToLabel =
    relationKey === '__custom__'
      ? customToLabel.trim() || (effectiveFromLabel ? getInverseRelationKey(effectiveFromLabel) : '')
      : getInverseRelationKey(relationKey);

  const existingPairKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const edge of edges) {
      if (edge.fromId !== edge.toId) {
        keys.add(makeFamilySuggestionPairKey(edge.fromId, edge.toId));
      }
    }
    return keys;
  }, [edges]);

  const coParentAggregation = useMemo(() => {
    if (!targetContact || !effectiveFromLabel) {
      return {
        uniqueCandidates: [] as CoParentPartnerCandidate[],
        edgesByPartnerId: new Map<string, AdditionalEdgeInput[]>(),
      };
    }

    const isSelectedParentDirection = isChildFromParentLabel(effectiveFromLabel);
    const uniqueByPartnerId = new Map<string, CoParentPartnerCandidate>();
    const edgesByPartnerId = new Map<string, AdditionalEdgeInput[]>();
    const seenPartnerPairKeys = new Set<string>();

    for (const selectedId of selectedIds) {
      const candidates = findEligibleCoParentPartners(
        selectedId,
        targetContact.id,
        effectiveFromLabel,
        allContactsById,
        edges,
      );
      for (const candidate of candidates) {
        if (isSelectedParentDirection && selectedIdSet.has(candidate.partnerId)) {
          continue;
        }
        const pairKey = makeFamilySuggestionPairKey(candidate.fromId, candidate.toId);
        if (seenPartnerPairKeys.has(pairKey)) {
          continue;
        }
        seenPartnerPairKeys.add(pairKey);

        if (!uniqueByPartnerId.has(candidate.partnerId)) {
          uniqueByPartnerId.set(candidate.partnerId, candidate);
        }
        const partnerEdges = edgesByPartnerId.get(candidate.partnerId) ?? [];
        partnerEdges.push({
          fromId: candidate.fromId,
          toId: candidate.toId,
          fromLabel: candidate.fromLabel,
          toLabel: candidate.toLabel,
        });
        edgesByPartnerId.set(candidate.partnerId, partnerEdges);
      }
    }

    return {
      uniqueCandidates: Array.from(uniqueByPartnerId.values()),
      edgesByPartnerId,
    };
  }, [allContactsById, edges, effectiveFromLabel, selectedIds, selectedIdSet, targetContact]);

  const previewSummary = useMemo(() => {
    const selectedCount = selectedIds.length;
    if (!targetContact) {
      return {
        sentence: `Elegí un contacto destino para los ${selectedCount} seleccionados.`,
        meta: 'Se omiten los pares que ya tengan un vínculo.',
      };
    }

    if (!effectiveFromLabel) {
      return {
        sentence: `Para los ${selectedCount} seleccionados, ${targetDisplayName} es su: …`,
        meta: 'Escribí una etiqueta para ver cómo quedará el vínculo.',
      };
    }

    const resolvedForTarget = resolveGenderedEdgeLabels(
      effectiveFromLabel,
      effectiveToLabel,
      undefined,
      targetContact.gender,
    );
    const targetRoleDisplay = getRelationInfo(resolvedForTarget.fromLabel).label;

    let toCreateCount = 0;
    let toSkipCount = 0;
    const plannedPairKeys = new Set<string>();

    for (const selectedId of selectedIds) {
      const pairKey = makeFamilySuggestionPairKey(selectedId, targetContact.id);
      if (existingPairKeys.has(pairKey)) {
        toSkipCount += 1;
      } else if (!plannedPairKeys.has(pairKey)) {
        plannedPairKeys.add(pairKey);
        toCreateCount += 1;
      }
    }

    for (const [partnerId, partnerEdges] of coParentAggregation.edgesByPartnerId.entries()) {
      if (uncheckedPartnerIds.has(partnerId)) {
        continue;
      }
      for (const extraEdge of partnerEdges) {
        const pairKey = makeFamilySuggestionPairKey(extraEdge.fromId, extraEdge.toId);
        if (!existingPairKeys.has(pairKey) && !plannedPairKeys.has(pairKey)) {
          plannedPairKeys.add(pairKey);
          toCreateCount += 1;
        }
      }
    }

    let meta: string;
    if (toCreateCount === 0 && toSkipCount > 0) {
      meta = `Todos los seleccionados ya tienen vínculo con ${targetDisplayName}.`;
    } else if (toSkipCount > 0) {
      const createLabel =
        toCreateCount === 1 ? 'Se creará 1 vínculo' : `Se crearán ${toCreateCount} vínculos`;
      const skipLabel =
        toSkipCount === 1
          ? '1 ya vinculado se omite'
          : `${toSkipCount} ya vinculados se omiten`;
      meta = `${createLabel} · ${skipLabel}`;
    } else {
      meta = toCreateCount === 1 ? 'Se creará 1 vínculo' : `Se crearán ${toCreateCount} vínculos`;
    }

    return {
      sentence: `Para los ${selectedCount} seleccionados, ${targetDisplayName} es su: ${targetRoleDisplay}`,
      meta,
    };
  }, [
    coParentAggregation.edgesByPartnerId,
    effectiveFromLabel,
    effectiveToLabel,
    existingPairKeys,
    selectedIds,
    targetContact,
    targetDisplayName,
    uncheckedPartnerIds,
  ]);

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

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!targetContact || !effectiveFromLabel) {
      return;
    }

    const batchEdges: AdditionalEdgeInput[] = selectedIds.map((selectedId) => ({
      fromId: selectedId,
      toId: targetContact.id,
      fromLabel: effectiveFromLabel,
      toLabel: effectiveToLabel,
    }));

    for (const [partnerId, partnerEdges] of coParentAggregation.edgesByPartnerId.entries()) {
      if (uncheckedPartnerIds.has(partnerId)) {
        continue;
      }
      batchEdges.push(...partnerEdges);
    }

    onCreateBatchEdges(batchEdges);
    onClose();
  }

  return (
    <div
      ref={popoverRef}
      role="dialog"
      aria-labelledby={headingId}
      className="canvas-popover batch-relation-popover"
    >
      <div className="popover-header">
        <div className="popover-header-copy">
          <h3 id={headingId} className="popover-title">
            Asignar vínculo en lote
          </h3>
          <p className="popover-subtitle">
            {selectedIds.length} contactos seleccionados
          </p>
        </div>
        <button
          type="button"
          className="btn-icon-close"
          aria-label="Cerrar asignación en lote"
          onClick={onClose}
        >
          ×
        </button>
      </div>

      {availableTargets.length === 0 ? (
        <p className="muted-text">
          Todos los contactos ya están incluidos en la selección actual.
        </p>
      ) : (
        <form className="popover-custom-form" onSubmit={handleSubmit}>
          <div className="form-field">
            <label htmlFor={targetFieldId} className="field-label">
              Contacto destino
            </label>
            <select
              ref={targetSelectRef}
              id={targetFieldId}
              className="field-input"
              value={targetId}
              onChange={(event) => {
                const nextTargetId = event.target.value;
                setTargetId(nextTargetId);
                setUncheckedPartnerIds(new Set());
                if (nextTargetId) {
                  relationSelectRef.current?.focus();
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
            <label htmlFor={relationFieldId} className="field-label">
              Tipo de vínculo
            </label>
            <select
              ref={relationSelectRef}
              id={relationFieldId}
              className="field-input"
              value={relationKey}
              onChange={(event) => {
                setRelationKey(event.target.value);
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

          {relationKey === '__custom__' ? (
            <>
              <div className="form-field">
                <label htmlFor={customFromFieldId} className="field-label">
                  Etiqueta del vínculo
                </label>
                <input
                  id={customFromFieldId}
                  type="text"
                  className="field-input"
                  value={customFromLabel}
                  onChange={(event) => setCustomFromLabel(event.target.value)}
                  placeholder="Ej. Padrino, Socio, Vecino"
                  required
                />
              </div>
              <div className="form-field">
                <label htmlFor={customToFieldId} className="field-label">
                  Etiqueta inversa (opcional)
                </label>
                <input
                  id={customToFieldId}
                  type="text"
                  className="field-input"
                  value={customToLabel}
                  onChange={(event) => setCustomToLabel(event.target.value)}
                  placeholder="Ej. Ahijado, Socio, Vecino"
                />
              </div>
            </>
          ) : null}

          <div className="popover-direction-preview" aria-live="polite">
            <span className="popover-direction-preview-main">{previewSummary.sentence}</span>
            <span className="popover-direction-preview-meta">{previewSummary.meta}</span>
          </div>

          <CoParentCheckboxList
            candidates={coParentAggregation.uniqueCandidates}
            uncheckedPartnerIds={uncheckedPartnerIds}
            homonymLabelsById={homonymLabelsById}
            onTogglePartner={handleToggleCoParent}
          />

          <button
            type="submit"
            className="btn btn-primary btn-full"
            disabled={!targetContact || !effectiveFromLabel}
          >
            Asignar vínculos
          </button>
        </form>
      )}
    </div>
  );
}
