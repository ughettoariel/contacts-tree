import {
  isValidContactGender,
  sanitizeContactPhotoBase64,
  sanitizeContactPhotoUrl,
} from '../adapters';
import { computeInitialGraphPositions } from '../components/layoutHelpers';
import {
  inferEdgesFromRelations,
  reconcileInferredFamilyEdges,
  syncRelationsFromEdges,
  type Contact,
  type ContactGender,
  type NodePositionMap,
  type RelationshipEdge,
} from '../core';

export interface HydratedGraphDataset {
  sanitizedRawContacts: Contact[];
  contacts: Contact[];
  edges: RelationshipEdge[];
  positions: NodePositionMap;
  initialSelectedContactId: string;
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
    const sanitized: Contact = {
      ...contact,
      photoUrl: sanitizeContactPhotoUrl(contact.photoUrl),
      photoBase64: sanitizeContactPhotoBase64(contact.photoBase64),
    };
    if (resolvedGender) {
      sanitized.gender = resolvedGender;
    } else {
      delete sanitized.gender;
    }
    return sanitized;
  });

  const baseEdges =
    existingEdges && existingEdges.length > 0
      ? existingEdges
      : inferEdgesFromRelations(sanitizedRawContacts);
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
    positions,
    initialSelectedContactId,
  };
}
