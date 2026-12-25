import { reconcileInferredFamilyEdges } from './familyInference';
import {
  areInverseRelationsCompatible,
  createBidirectionalEdge,
  createRandomId,
  getRelationInfo,
  resolveGenderedEdgeLabels,
} from './relations';
import type {
  AmbiguousRelationItem,
  Contact,
  ContactRelation,
  PendingContactDiff,
  RelationshipEdge,
} from './types';

type ContactNameFields = Pick<
  Contact,
  'givenName' | 'familyName' | 'organizationName' | 'nickname'
>;

export function getContactFullName(contact: ContactNameFields | null | undefined): string {
  if (!contact) {
    return 'Sin nombre';
  }
  const combinedName = [contact.givenName, contact.familyName].filter(Boolean).join(' ').trim();
  return combinedName || contact.organizationName || contact.nickname || 'Sin nombre';
}

export function getContactInitials(contact: ContactNameFields | null | undefined): string {
  const displayName = getContactFullName(contact);
  const words = displayName.split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return '?';
  }
  if (words.length === 1) {
    return words[0].slice(0, 2).toUpperCase();
  }
  return `${words[0][0] ?? ''}${words[words.length - 1][0] ?? ''}`.toUpperCase();
}

export function syncRelationsFromEdges(
  contacts: readonly Contact[],
  edges: readonly RelationshipEdge[],
): Contact[] {
  const contactsById = new Map(contacts.map((contact) => [contact.id, contact]));
  const computedRelationsById = new Map<string, ContactRelation[]>(
    contacts.map((contact) => [contact.id, []]),
  );

  for (const edge of edges) {
    const sourceContact = contactsById.get(edge.fromId);
    const targetContact = contactsById.get(edge.toId);
    if (!sourceContact || !targetContact) {
      continue;
    }

    computedRelationsById.get(sourceContact.id)?.push({
      label: edge.fromLabel,
      value: getContactFullName(targetContact),
      linkedId: targetContact.id,
      edgeId: edge.id,
    });
    computedRelationsById.get(targetContact.id)?.push({
      label: edge.toLabel,
      value: getContactFullName(sourceContact),
      linkedId: sourceContact.id,
      edgeId: edge.id,
    });
  }

  return contacts.map((contact) => {
    const preservedUnlinked = (contact.relations ?? []).filter(
      (relation) => !relation.linkedId && !relation.edgeId,
    );
    const computedRelations = computedRelationsById.get(contact.id) ?? [];
    const computedNames = new Set(
      computedRelations.map((relation) => relation.value.toLowerCase()),
    );
    const filteredUnlinked = preservedUnlinked.filter(
      (relation) => !computedNames.has(String(relation.value ?? '').toLowerCase()),
    );

    return {
      ...contact,
      relations: [...computedRelations, ...filteredUnlinked],
    };
  });
}

export interface InferEdgesResult {
  edges: RelationshipEdge[];
  ambiguousRelations: AmbiguousRelationItem[];
}

export function inferEdgesFromRelationsWithAmbiguities(
  contacts: readonly Contact[],
  existingEdges: readonly RelationshipEdge[] = [],
): InferEdgesResult {
  const contactsById = new Map(contacts.map((contact) => [contact.id, contact]));
  const contactsByLowerName = new Map<string, Contact[]>();

  for (const contact of contacts) {
    const normalizedName = getContactFullName(contact).trim().toLowerCase();
    if (!normalizedName || normalizedName === 'sin nombre') {
      continue;
    }
    const existingGroup = contactsByLowerName.get(normalizedName);
    if (existingGroup) {
      existingGroup.push(contact);
    } else {
      contactsByLowerName.set(normalizedName, [contact]);
    }
  }

  const edges = existingEdges
    .filter((edge) => contactsById.has(edge.fromId) && contactsById.has(edge.toId))
    .map((edge) => ({ ...edge }));

  const seenPairs = new Set(edges.map((edge) => [edge.fromId, edge.toId].sort().join('::')));
  const ambiguousRelations: AmbiguousRelationItem[] = [];
  const seenAmbiguousIds = new Set<string>();

  for (const contact of contacts) {
    const sourceLowerName = getContactFullName(contact).trim().toLowerCase();
    const sourceHasHomonyms = (contactsByLowerName.get(sourceLowerName)?.length ?? 0) > 1;

    for (const relation of contact.relations ?? []) {
      const fromLabel = relation.label || 'Relación';
      const rawTargetName = String(relation.value ?? '').trim();
      const targetKey = rawTargetName.toLowerCase();

      if (relation.linkedId && relation.linkedId !== contact.id) {
        const linkedTarget = contactsById.get(relation.linkedId);
        if (linkedTarget) {
          const pairKey = [contact.id, linkedTarget.id].sort().join('::');
          if (!seenPairs.has(pairKey)) {
            seenPairs.add(pairKey);
            const reverseRelation = (linkedTarget.relations ?? []).find((candidate) => {
              if (candidate.linkedId) {
                return candidate.linkedId === contact.id;
              }
              if (String(candidate.value ?? '').trim().toLowerCase() !== sourceLowerName) {
                return false;
              }
              return !sourceHasHomonyms || areInverseRelationsCompatible(fromLabel, candidate.label);
            });
            edges.push({
              id: createRandomId('edge'),
              fromId: contact.id,
              toId: linkedTarget.id,
              fromLabel,
              toLabel: reverseRelation?.label || getRelationInfo(fromLabel).defaultInverse,
            });
          }
          continue;
        }
      }

      if (!targetKey || targetKey === 'sin nombre') {
        continue;
      }

      const candidates = (contactsByLowerName.get(targetKey) ?? []).filter(
        (candidate) => candidate.id !== contact.id,
      );
      if (candidates.length === 0) {
        continue;
      }

      if (candidates.length === 1) {
        const targetContact = candidates[0];
        const pairKey = [contact.id, targetContact.id].sort().join('::');
        if (seenPairs.has(pairKey)) {
          continue;
        }
        seenPairs.add(pairKey);

        const matchingReverseRelations = (targetContact.relations ?? []).filter(
          (candidate) => String(candidate.value ?? '').trim().toLowerCase() === sourceLowerName,
        );
        const reverseRelation = sourceHasHomonyms
          ? matchingReverseRelations.find((candidate) =>
              areInverseRelationsCompatible(fromLabel, candidate.label),
            )
          : matchingReverseRelations[0];

        edges.push({
          id: createRandomId('edge'),
          fromId: contact.id,
          toId: targetContact.id,
          fromLabel,
          toLabel: reverseRelation?.label || getRelationInfo(fromLabel).defaultInverse,
        });
        continue;
      }

      const compatibleMatches: Array<{ candidate: Contact; reverseRelation: ContactRelation }> = [];
      for (const candidate of candidates) {
        const matchingReverse = (candidate.relations ?? []).find((candidateRelation) => {
          if (String(candidateRelation.value ?? '').trim().toLowerCase() !== sourceLowerName) {
            return false;
          }
          return areInverseRelationsCompatible(fromLabel, candidateRelation.label);
        });
        if (matchingReverse) {
          compatibleMatches.push({ candidate, reverseRelation: matchingReverse });
        }
      }

      if (compatibleMatches.length === 1) {
        const { candidate: targetContact, reverseRelation } = compatibleMatches[0];
        const pairKey = [contact.id, targetContact.id].sort().join('::');
        if (!seenPairs.has(pairKey)) {
          seenPairs.add(pairKey);
          edges.push({
            id: createRandomId('edge'),
            fromId: contact.id,
            toId: targetContact.id,
            fromLabel,
            toLabel: reverseRelation.label || getRelationInfo(fromLabel).defaultInverse,
          });
        }
        continue;
      }

      const candidateIdSet = new Set(candidates.map((candidate) => candidate.id));
      const alreadyResolvedByExistingEdge = edges.some((edge) => {
        const isSourceFrom = edge.fromId === contact.id && candidateIdSet.has(edge.toId);
        const isSourceTo = edge.toId === contact.id && candidateIdSet.has(edge.fromId);
        if (!isSourceFrom && !isSourceTo) {
          return false;
        }
        const labelOnSource = isSourceFrom ? edge.fromLabel : edge.toLabel;
        const labelOnTarget = isSourceFrom ? edge.toLabel : edge.fromLabel;
        return (
          getRelationInfo(labelOnSource).key.toLowerCase() ===
            getRelationInfo(fromLabel).key.toLowerCase() ||
          areInverseRelationsCompatible(fromLabel, labelOnTarget)
        );
      });
      if (alreadyResolvedByExistingEdge) {
        continue;
      }

      const ambiguousId = `${contact.id}::${fromLabel.trim().toLowerCase()}::${targetKey}`;
      if (!seenAmbiguousIds.has(ambiguousId)) {
        seenAmbiguousIds.add(ambiguousId);
        ambiguousRelations.push({
          id: ambiguousId,
          sourceContactId: contact.id,
          relationLabel: fromLabel,
          targetName: rawTargetName,
          candidateContactIds: candidates.map((candidate) => candidate.id),
        });
      }
    }
  }

  return { edges, ambiguousRelations };
}

export function inferEdgesFromRelations(
  contacts: readonly Contact[],
  existingEdges: readonly RelationshipEdge[] = [],
): RelationshipEdge[] {
  return inferEdgesFromRelationsWithAmbiguities(contacts, existingEdges).edges;
}

function normalizeRelationsSignature(relations: readonly ContactRelation[] | undefined): string {
  return (relations ?? [])
    .map((relation) => `${relation.label}:${relation.value}`)
    .sort()
    .join('|');
}

export interface UpsertBidirectionalEdgeInput {
  fromId: string;
  toId: string;
  fromLabel: string;
  toLabel?: string;
  edgeId?: string;
}

export interface BidirectionalEdgeMutationResult {
  contacts: Contact[];
  edges: RelationshipEdge[];
  edge: RelationshipEdge | null;
  affectedContactIds: string[];
}

export function upsertBidirectionalEdge(
  contacts: readonly Contact[],
  edges: readonly RelationshipEdge[],
  input: UpsertBidirectionalEdgeInput,
): BidirectionalEdgeMutationResult {
  if (!input.fromId || !input.toId || input.fromId === input.toId) {
    return {
      contacts: [...contacts],
      edges: [...edges],
      edge: null,
      affectedContactIds: [],
    };
  }

  const contactsById = new Map(contacts.map((contact) => [contact.id, contact]));
  const fromContact = contactsById.get(input.fromId);
  const toContact = contactsById.get(input.toId);
  if (!fromContact || !toContact) {
    return {
      contacts: [...contacts],
      edges: [...edges],
      edge: null,
      affectedContactIds: [],
    };
  }

  const existingIndex = edges.findIndex(
    (edge) =>
      (input.edgeId && edge.id === input.edgeId) ||
      (edge.fromId === input.fromId && edge.toId === input.toId) ||
      (edge.fromId === input.toId && edge.toId === input.fromId),
  );

  const existingEdge = existingIndex >= 0 ? edges[existingIndex] : null;
  const resolvedEdgeId = existingEdge ? existingEdge.id : input.edgeId;
  const baseEdge = createBidirectionalEdge(
    input.fromId,
    input.toId,
    input.fromLabel,
    input.toLabel,
    resolvedEdgeId,
    existingEdge?.origin === 'inferred' ? 'manual' : existingEdge?.origin,
  );
  const genderedLabels = resolveGenderedEdgeLabels(
    baseEdge.fromLabel,
    baseEdge.toLabel,
    fromContact.gender,
    toContact.gender,
  );
  const savedEdge: RelationshipEdge = {
    ...baseEdge,
    fromLabel: genderedLabels.fromLabel,
    toLabel: genderedLabels.toLabel,
  };

  const updatedEdges =
    existingIndex >= 0
      ? edges.map((edge, index) => (index === existingIndex ? savedEdge : edge))
      : [...edges, savedEdge];
  const nextEdges = reconcileInferredFamilyEdges(contacts, updatedEdges);
  const nextContacts = syncRelationsFromEdges(contacts, nextEdges);

  const affectedIds = new Set<string>([input.fromId, input.toId]);
  const previousRelationsById = new Map(
    contacts.map((contact) => [contact.id, normalizeRelationsSignature(contact.relations)]),
  );
  for (const contact of nextContacts) {
    if (previousRelationsById.get(contact.id) !== normalizeRelationsSignature(contact.relations)) {
      affectedIds.add(contact.id);
    }
  }

  return {
    contacts: nextContacts,
    edges: nextEdges,
    edge: savedEdge,
    affectedContactIds: Array.from(affectedIds),
  };
}

export function removeBidirectionalEdge(
  contacts: readonly Contact[],
  edges: readonly RelationshipEdge[],
  edgeId: string,
): BidirectionalEdgeMutationResult {
  const removedEdge = edges.find((edge) => edge.id === edgeId) ?? null;
  if (!removedEdge) {
    return {
      contacts: [...contacts],
      edges: [...edges],
      edge: null,
      affectedContactIds: [],
    };
  }

  const remainingEdges = edges.filter((edge) => edge.id !== edgeId);
  const nextEdges =
    removedEdge.origin === 'inferred'
      ? remainingEdges
      : reconcileInferredFamilyEdges(contacts, remainingEdges);
  const nextContacts = syncRelationsFromEdges(contacts, nextEdges);

  const affectedIds = new Set<string>([removedEdge.fromId, removedEdge.toId]);
  const previousRelationsById = new Map(
    contacts.map((contact) => [contact.id, normalizeRelationsSignature(contact.relations)]),
  );
  for (const contact of nextContacts) {
    if (previousRelationsById.get(contact.id) !== normalizeRelationsSignature(contact.relations)) {
      affectedIds.add(contact.id);
    }
  }

  return {
    contacts: nextContacts,
    edges: nextEdges,
    edge: removedEdge,
    affectedContactIds: Array.from(affectedIds),
  };
}

export function computePendingDiffs(
  contacts: readonly Contact[],
  baselineContacts: readonly Contact[],
): PendingContactDiff[] {
  const baselineById = new Map(baselineContacts.map((contact) => [contact.id, contact]));
  const diffs: PendingContactDiff[] = [];

  for (const current of contacts) {
    const baseline = baselineById.get(current.id);
    if (!baseline) {
      diffs.push({
        id: current.id,
        name: getContactFullName(current),
        containerName: current.containerName,
        action: 'create',
        changes: ['Crear nueva tarjeta en Google Contacts'],
      });
      continue;
    }

    const changes: string[] = [];
    if (
      (current.givenName || '') !== (baseline.givenName || '') ||
      (current.familyName || '') !== (baseline.familyName || '')
    ) {
      changes.push(`Nombre: "${getContactFullName(baseline)}" pasa a "${getContactFullName(current)}"`);
    }
    if ((current.nickname || '') !== (baseline.nickname || '')) {
      changes.push(`Apodo: "${current.nickname || 'vacío'}"`);
    }
    if ((current.organizationName || '') !== (baseline.organizationName || '')) {
      changes.push(`Empresa: "${current.organizationName || 'vacía'}"`);
    }
    if ((current.jobTitle || '') !== (baseline.jobTitle || '')) {
      changes.push(`Cargo: "${current.jobTitle || 'vacío'}"`);
    }
    if ((current.birthday || '') !== (baseline.birthday || '')) {
      changes.push(`Cumpleaños: ${current.birthday || 'sin fecha'}`);
    }

    const currentPhone = current.phones[0]?.value ?? '';
    const baselinePhone = baseline.phones[0]?.value ?? '';
    if (currentPhone !== baselinePhone) {
      changes.push(`Teléfono: "${currentPhone || 'vacío'}"`);
    }

    const currentEmail = current.emails[0]?.value ?? '';
    const baselineEmail = baseline.emails[0]?.value ?? '';
    if (currentEmail !== baselineEmail) {
      changes.push(`Correo: "${currentEmail || 'vacío'}"`);
    }

    if ((current.notes || '') !== (baseline.notes || '')) {
      changes.push('Notas actualizadas');
    }

    if (current.photoBase64 && current.photoBase64 !== baseline.photoBase64) {
      changes.push('Foto actualizada');
    } else if (current.photoRemoved && !baseline.photoRemoved) {
      changes.push('Foto eliminada');
    }

    if (
      normalizeRelationsSignature(current.relations) !==
      normalizeRelationsSignature(baseline.relations)
    ) {
      const description = current.relations
        .map((relation) => `${getRelationInfo(relation.label).label}: ${relation.value}`)
        .join(', ');
      changes.push(`Relaciones: ${description || 'ninguna'}`);
    }

    if (changes.length > 0) {
      diffs.push({
        id: current.id,
        name: getContactFullName(current),
        containerName: current.containerName,
        action: 'update',
        changes,
      });
    }
  }

  return diffs;
}
