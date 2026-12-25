import {
  isValidContactGender,
  sanitizeContactPhotoBase64,
  sanitizeContactPhotoUrl,
  type VerifiedSocialLinksMap,
} from '../adapters';
import { computeInitialGraphPositions } from '../components/layoutHelpers';
import {
  inferEdgesFromRelationsWithAmbiguities,
  reconcileInferredFamilyEdges,
  syncRelationsFromEdges,
  type AmbiguousRelationItem,
  type Contact,
  type ContactFieldValue,
  type ContactGender,
  type NodePositionMap,
  type RelationshipEdge,
} from '../core';

export interface HydratedGraphDataset {
  sanitizedRawContacts: Contact[];
  contacts: Contact[];
  edges: RelationshipEdge[];
  ambiguousRelations: AmbiguousRelationItem[];
  positions: NodePositionMap;
  initialSelectedContactId: string;
}

export interface MergePulledGoogleContactsInput {
  pulledContacts: readonly Contact[];
  existingContacts: readonly Contact[];
  existingEdges: readonly RelationshipEdge[];
  existingPositions: NodePositionMap;
  existingSocialLinks: VerifiedSocialLinksMap;
  storedGenders?: Readonly<Record<string, ContactGender>>;
  selectedContactId?: string;
}

export interface GoogleResyncSummary {
  addedCount: number;
  updatedCount: number;
  removedCount: number;
}

export interface MergedGoogleGraphResult {
  baselineContacts: Contact[];
  contacts: Contact[];
  edges: RelationshipEdge[];
  ambiguousRelations: AmbiguousRelationItem[];
  positions: NodePositionMap;
  socialLinks: VerifiedSocialLinksMap;
  selectedContactId: string;
  summary: GoogleResyncSummary;
}

function areFieldValuesEqual(
  left: readonly ContactFieldValue[] | undefined,
  right: readonly ContactFieldValue[] | undefined,
): boolean {
  const leftList = left ?? [];
  const rightList = right ?? [];
  if (leftList.length !== rightList.length) {
    return false;
  }
  for (let index = 0; index < leftList.length; index += 1) {
    if (
      (leftList[index]?.label ?? '') !== (rightList[index]?.label ?? '') ||
      (leftList[index]?.value ?? '') !== (rightList[index]?.value ?? '')
    ) {
      return false;
    }
  }
  return true;
}

function hasGoogleProfileChanged(
  existing: Contact,
  pulled: Contact,
  existingPhotoUrl: string | null,
  pulledPhotoUrl: string | null,
): boolean {
  return (
    (existing.givenName || '') !== (pulled.givenName || '') ||
    (existing.familyName || '') !== (pulled.familyName || '') ||
    (existing.nickname || '') !== (pulled.nickname || '') ||
    (existing.organizationName || '') !== (pulled.organizationName || '') ||
    (existing.jobTitle || '') !== (pulled.jobTitle || '') ||
    (existing.birthday || '') !== (pulled.birthday || '') ||
    (existing.notes || '') !== (pulled.notes || '') ||
    !areFieldValuesEqual(existing.phones, pulled.phones) ||
    !areFieldValuesEqual(existing.emails, pulled.emails) ||
    existingPhotoUrl !== pulledPhotoUrl
  );
}

function sanitizePhotoRef(rawPhotoRef: string | undefined): string | undefined {
  if (typeof rawPhotoRef !== 'string') {
    return undefined;
  }
  const trimmed = rawPhotoRef.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function hydrateGraphDataset(
  rawContacts: Contact[],
  existingEdges?: RelationshipEdge[],
  existingPositions?: NodePositionMap,
  storedGenders?: Readonly<Record<string, ContactGender>>,
): HydratedGraphDataset {
  const sanitizedRawContacts = rawContacts.map((contact) => {
    const storedGender =
      storedGenders && Object.prototype.hasOwnProperty.call(storedGenders, contact.id)
        ? storedGenders[contact.id]
        : undefined;
    const resolvedGender = isValidContactGender(contact.gender)
      ? contact.gender
      : isValidContactGender(storedGender)
        ? storedGender
        : undefined;
    const sanitizedPhotoRef = sanitizePhotoRef(contact.photoRef);
    const sanitized: Contact = {
      ...contact,
      photoUrl: sanitizeContactPhotoUrl(contact.photoUrl),
      photoBase64: sanitizeContactPhotoBase64(contact.photoBase64),
    };
    if (sanitizedPhotoRef) {
      sanitized.photoRef = sanitizedPhotoRef;
    } else {
      delete sanitized.photoRef;
    }
    if (resolvedGender) {
      sanitized.gender = resolvedGender;
    } else {
      delete sanitized.gender;
    }
    return sanitized;
  });

  const hasExistingEdges = Boolean(existingEdges && existingEdges.length > 0);
  const inferred = inferEdgesFromRelationsWithAmbiguities(
    sanitizedRawContacts,
    hasExistingEdges ? existingEdges : [],
  );
  const baseEdges = hasExistingEdges ? (existingEdges as RelationshipEdge[]) : inferred.edges;
  const edges = reconcileInferredFamilyEdges(sanitizedRawContacts, baseEdges);
  const contacts = syncRelationsFromEdges(sanitizedRawContacts, edges);

  const linkedIds = new Set<string>();
  for (const edge of edges) {
    linkedIds.add(edge.fromId);
    linkedIds.add(edge.toId);
  }
  const connectedContacts = contacts.filter((contact) => linkedIds.has(contact.id));
  const positions = computeInitialGraphPositions(connectedContacts, edges, existingPositions);
  const initialSelectedContactId = connectedContacts[0]?.id ?? contacts[0]?.id ?? '';

  return {
    sanitizedRawContacts,
    contacts,
    edges,
    ambiguousRelations: inferred.ambiguousRelations,
    positions,
    initialSelectedContactId,
  };
}

export function mergePulledGoogleContacts({
  pulledContacts,
  existingContacts,
  existingEdges,
  existingPositions,
  existingSocialLinks,
  storedGenders,
  selectedContactId,
}: MergePulledGoogleContactsInput): MergedGoogleGraphResult {
  const existingById = new Map(existingContacts.map((contact) => [contact.id, contact]));
  const pulledIds = new Set<string>();
  const updatedContactIds = new Set<string>();
  let addedCount = 0;

  const mergedRawContacts: Contact[] = [];
  for (const pulled of pulledContacts) {
    if (!pulled.id || pulledIds.has(pulled.id)) {
      continue;
    }
    pulledIds.add(pulled.id);

    const existing = existingById.get(pulled.id);
    const pulledPhotoUrl = sanitizeContactPhotoUrl(pulled.photoUrl);
    const storedGender =
      storedGenders && Object.prototype.hasOwnProperty.call(storedGenders, pulled.id)
        ? storedGenders[pulled.id]
        : undefined;
    const resolvedGender =
      existing && isValidContactGender(existing.gender)
        ? existing.gender
        : isValidContactGender(pulled.gender)
          ? pulled.gender
          : isValidContactGender(storedGender)
            ? storedGender
            : undefined;

    let photoBase64: string | null;
    let photoRef: string | undefined;
    if (existing) {
      const existingPhotoUrl = sanitizeContactPhotoUrl(existing.photoUrl);
      const existingPhotoBase64 = sanitizeContactPhotoBase64(existing.photoBase64);
      const hasNewerGooglePhoto = Boolean(pulledPhotoUrl && pulledPhotoUrl !== existingPhotoUrl);
      photoBase64 = hasNewerGooglePhoto ? null : existingPhotoBase64;
      photoRef = sanitizePhotoRef(existing.photoRef) ?? sanitizePhotoRef(pulled.photoRef);
      if (hasGoogleProfileChanged(existing, pulled, existingPhotoUrl, pulledPhotoUrl)) {
        updatedContactIds.add(pulled.id);
      }
    } else {
      addedCount += 1;
      photoBase64 = sanitizeContactPhotoBase64(pulled.photoBase64);
      photoRef = sanitizePhotoRef(pulled.photoRef);
    }

    const mergedContact: Contact = {
      ...pulled,
      photoUrl: pulledPhotoUrl,
      photoBase64,
      photoRemoved: false,
    };
    if (photoRef) {
      mergedContact.photoRef = photoRef;
    } else {
      delete mergedContact.photoRef;
    }
    if (resolvedGender) {
      mergedContact.gender = resolvedGender;
    } else {
      delete mergedContact.gender;
    }

    mergedRawContacts.push(mergedContact);
  }

  let removedCount = 0;
  for (const existing of existingContacts) {
    if (!pulledIds.has(existing.id)) {
      removedCount += 1;
    }
  }

  const preservedExistingEdges = existingEdges.filter(
    (edge) => pulledIds.has(edge.fromId) && pulledIds.has(edge.toId),
  );
  const inferred = inferEdgesFromRelationsWithAmbiguities(
    mergedRawContacts,
    preservedExistingEdges,
  );
  for (let index = preservedExistingEdges.length; index < inferred.edges.length; index += 1) {
    const newEdge = inferred.edges[index];
    if (!newEdge) {
      continue;
    }
    if (existingById.has(newEdge.fromId)) {
      updatedContactIds.add(newEdge.fromId);
    }
    if (existingById.has(newEdge.toId)) {
      updatedContactIds.add(newEdge.toId);
    }
  }

  const edges = reconcileInferredFamilyEdges(mergedRawContacts, inferred.edges);
  const contacts = syncRelationsFromEdges(mergedRawContacts, edges);

  const linkedIds = new Set<string>();
  for (const edge of edges) {
    linkedIds.add(edge.fromId);
    linkedIds.add(edge.toId);
  }
  const connectedContacts = contacts.filter((contact) => linkedIds.has(contact.id));

  const preservedPositions: NodePositionMap = {};
  for (const [contactId, point] of Object.entries(existingPositions)) {
    if (pulledIds.has(contactId)) {
      preservedPositions[contactId] = point;
    }
  }
  const positions = computeInitialGraphPositions(connectedContacts, edges, preservedPositions);

  const socialLinks: VerifiedSocialLinksMap = {};
  for (const [contactId, links] of Object.entries(existingSocialLinks)) {
    if (pulledIds.has(contactId) && links.length > 0) {
      socialLinks[contactId] = links;
    }
  }

  const resolvedSelectedContactId =
    selectedContactId && pulledIds.has(selectedContactId)
      ? selectedContactId
      : (connectedContacts[0]?.id ?? contacts[0]?.id ?? '');

  return {
    baselineContacts: mergedRawContacts,
    contacts,
    edges,
    ambiguousRelations: inferred.ambiguousRelations,
    positions,
    socialLinks,
    selectedContactId: resolvedSelectedContactId,
    summary: {
      addedCount,
      updatedCount: updatedContactIds.size,
      removedCount,
    },
  };
}

export function formatGoogleResyncSummary({
  addedCount,
  updatedCount,
  removedCount,
}: GoogleResyncSummary): string {
  if (addedCount === 0 && updatedCount === 0 && removedCount === 0) {
    return 'Tus contactos ya estaban al día con Google.';
  }

  const nonZeroBuckets = [addedCount > 0, updatedCount > 0, removedCount > 0].filter(Boolean).length;
  if (nonZeroBuckets === 1) {
    if (addedCount > 0) {
      return addedCount === 1
        ? 'Se agregó 1 contacto desde Google.'
        : `Se agregaron ${addedCount} contactos desde Google.`;
    }
    if (updatedCount > 0) {
      return updatedCount === 1
        ? 'Se actualizó 1 contacto desde Google.'
        : `Se actualizaron ${updatedCount} contactos desde Google.`;
    }
    return removedCount === 1
      ? 'Se eliminó 1 contacto que ya no estaba en Google.'
      : `Se eliminaron ${removedCount} contactos que ya no estaban en Google.`;
  }

  const parts: string[] = [];
  if (addedCount > 0) {
    parts.push(`${addedCount} ${addedCount === 1 ? 'agregado' : 'agregados'}`);
  }
  if (updatedCount > 0) {
    parts.push(`${updatedCount} ${updatedCount === 1 ? 'actualizado' : 'actualizados'}`);
  }
  if (removedCount > 0) {
    parts.push(`${removedCount} ${removedCount === 1 ? 'eliminado' : 'eliminados'}`);
  }
  return `Actualizado desde Google: ${parts.join(', ')}.`;
}
