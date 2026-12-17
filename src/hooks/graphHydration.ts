import { sanitizeContactPhotoBase64, sanitizeContactPhotoUrl } from '../adapters';
import { computeInitialGraphPositions } from '../components/layoutHelpers';
import {
  inferEdgesFromRelations,
  syncRelationsFromEdges,
  type Contact,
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
): HydratedGraphDataset {
  const sanitizedRawContacts = rawContacts.map((contact) => ({
    ...contact,
    photoUrl: sanitizeContactPhotoUrl(contact.photoUrl),
    photoBase64: sanitizeContactPhotoBase64(contact.photoBase64),
  }));
  const edges =
    existingEdges && existingEdges.length > 0
      ? existingEdges
      : inferEdgesFromRelations(sanitizedRawContacts);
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
