import { getContactFullName } from './graph';
import {
  getRelationInfo,
  isChildFromParentLabel,
  isContradictoryFamilyEdge,
  isParentFromChildLabel,
  isPartnerLabel,
  isSiblingLabel,
  resolveGenderedFamilyLabel,
} from './relations';
import type { Contact, RelationshipEdge } from './types';

export type FamilySuggestionRule =
  | 'co-parent-from-partner'
  | 'shared-parent-from-sibling'
  | 'partner-from-shared-child';

export interface FamilyLinkSuggestion {
  id: string;
  pairKey: string;
  rule: FamilySuggestionRule;
  fromId: string;
  toId: string;
  fromLabel: string;
  toLabel: string;
  description: string;
  reason: string;
}

export interface CoParentPartnerCandidate {
  partnerId: string;
  partner: Contact;
  parentId: string;
  childId: string;
  fromId: string;
  toId: string;
  fromLabel: string;
  toLabel: string;
}

export function findEligibleCoParentPartners(
  fromId: string,
  toId: string,
  relationKey: string,
  contacts: readonly Contact[] | ReadonlyMap<string, Contact>,
  edges: readonly RelationshipEdge[],
): CoParentPartnerCandidate[] {
  if (!fromId || !toId || fromId === toId) {
    return [];
  }

  let parentId: string;
  let childId: string;
  if (isChildFromParentLabel(relationKey)) {
    parentId = fromId;
    childId = toId;
  } else if (isParentFromChildLabel(relationKey)) {
    parentId = toId;
    childId = fromId;
  } else {
    return [];
  }

  const contactsById: ReadonlyMap<string, Contact> =
    'get' in contacts ? contacts : new Map(contacts.map((contact) => [contact.id, contact]));
  const parent = contactsById.get(parentId);
  const child = contactsById.get(childId);
  if (!parent || !child) {
    return [];
  }

  const existingPairKeys = new Set<string>();
  for (const edge of edges) {
    if (edge.fromId !== edge.toId) {
      existingPairKeys.add(makeFamilySuggestionPairKey(edge.fromId, edge.toId));
    }
  }

  const seenPartnerIds = new Set<string>();
  const candidates: CoParentPartnerCandidate[] = [];

  for (const edge of edges) {
    if (edge.fromId === edge.toId || isContradictoryFamilyEdge(edge)) {
      continue;
    }
    if (!isPartnerLabel(edge.fromLabel) && !isPartnerLabel(edge.toLabel)) {
      continue;
    }

    let partnerId: string | null = null;
    if (edge.fromId === parentId) {
      partnerId = edge.toId;
    } else if (edge.toId === parentId) {
      partnerId = edge.fromId;
    }
    if (!partnerId || partnerId === parentId || partnerId === childId) {
      continue;
    }
    if (seenPartnerIds.has(partnerId)) {
      continue;
    }
    if (existingPairKeys.has(makeFamilySuggestionPairKey(partnerId, childId))) {
      continue;
    }

    const partner = contactsById.get(partnerId);
    if (!partner) {
      continue;
    }

    seenPartnerIds.add(partnerId);
    candidates.push({
      partnerId,
      partner,
      parentId,
      childId,
      fromId: partnerId,
      toId: childId,
      fromLabel: resolveGenderedFamilyLabel('child', child.gender),
      toLabel: resolveGenderedFamilyLabel('parent', partner.gender),
    });
  }

  return candidates;
}

interface PartnerLinkInfo {
  partnerId: string;
  isInformalPartner: boolean;
}

export function makeFamilySuggestionPairKey(firstId: string, secondId: string): string {
  return firstId < secondId ? `${firstId}::${secondId}` : `${secondId}::${firstId}`;
}

function extractParentChild(edge: RelationshipEdge): { parentId: string; childId: string } | null {
  const fromPointsToChild =
    isChildFromParentLabel(edge.fromLabel) || isParentFromChildLabel(edge.toLabel);
  const toPointsToChild =
    isChildFromParentLabel(edge.toLabel) || isParentFromChildLabel(edge.fromLabel);

  if (fromPointsToChild && !toPointsToChild) {
    return { parentId: edge.fromId, childId: edge.toId };
  }
  if (toPointsToChild && !fromPointsToChild) {
    return { parentId: edge.toId, childId: edge.fromId };
  }
  return null;
}

function isInformalPartnerEdge(edge: RelationshipEdge): boolean {
  const fromInfo = getRelationInfo(edge.fromLabel);
  const toInfo = getRelationInfo(edge.toLabel);
  return fromInfo.key === 'partner' || toInfo.key === 'partner';
}

function addToAdjacencyList<T>(map: Map<string, T[]>, key: string, value: T): void {
  let list = map.get(key);
  if (!list) {
    list = [];
    map.set(key, list);
  }
  list.push(value);
}

function addUniqueId(map: Map<string, string[]>, key: string, value: string): void {
  let list = map.get(key);
  if (!list) {
    list = [];
    map.set(key, list);
  }
  if (!list.includes(value)) {
    list.push(value);
  }
}

export function computeFamilyLinkSuggestions(
  contacts: readonly Contact[],
  edges: readonly RelationshipEdge[],
  dismissedPairKeys: ReadonlySet<string> | readonly string[] = [],
): FamilyLinkSuggestion[] {
  const contactsById = new Map(contacts.map((contact) => [contact.id, contact]));
  const contactOrder = new Map(contacts.map((contact, index) => [contact.id, index]));
  const validEdges = edges.filter(
    (edge) =>
      edge.fromId !== edge.toId &&
      contactsById.has(edge.fromId) &&
      contactsById.has(edge.toId),
  );

  const blockedPairKeys = new Set<string>(dismissedPairKeys);
  const childrenByParent = new Map<string, string[]>();
  const parentsByChild = new Map<string, string[]>();
  const partnersByContact = new Map<string, PartnerLinkInfo[]>();
  const siblingsByContact = new Map<string, string[]>();

  for (const edge of validEdges) {
    blockedPairKeys.add(makeFamilySuggestionPairKey(edge.fromId, edge.toId));
    if (isContradictoryFamilyEdge(edge)) {
      continue;
    }

    const parentChild = extractParentChild(edge);
    if (parentChild) {
      addUniqueId(childrenByParent, parentChild.parentId, parentChild.childId);
      addUniqueId(parentsByChild, parentChild.childId, parentChild.parentId);
    }

    if (isPartnerLabel(edge.fromLabel) || isPartnerLabel(edge.toLabel)) {
      const informal = isInformalPartnerEdge(edge);
      addToAdjacencyList(partnersByContact, edge.fromId, {
        partnerId: edge.toId,
        isInformalPartner: informal,
      });
      addToAdjacencyList(partnersByContact, edge.toId, {
        partnerId: edge.fromId,
        isInformalPartner: informal,
      });
    }

    if (isSiblingLabel(edge.fromLabel) || isSiblingLabel(edge.toLabel)) {
      addUniqueId(siblingsByContact, edge.fromId, edge.toId);
      addUniqueId(siblingsByContact, edge.toId, edge.fromId);
    }
  }

  const suggestions: FamilyLinkSuggestion[] = [];

  const tryAddParentSuggestion = (
    rule: 'co-parent-from-partner' | 'shared-parent-from-sibling',
    parentId: string,
    childId: string,
    reason: string,
  ) => {
    if (parentId === childId) {
      return;
    }
    const pairKey = makeFamilySuggestionPairKey(parentId, childId);
    if (blockedPairKeys.has(pairKey)) {
      return;
    }
    const parent = contactsById.get(parentId);
    const child = contactsById.get(childId);
    if (!parent || !child) {
      return;
    }

    blockedPairKeys.add(pairKey);
    const fromLabel = resolveGenderedFamilyLabel('child', child.gender);
    const toLabel = resolveGenderedFamilyLabel('parent', parent.gender);
    const parentRoleDisplay = getRelationInfo(toLabel).label;

    suggestions.push({
      id: `${rule}:${parentId}:${childId}`,
      pairKey,
      rule,
      fromId: parentId,
      toId: childId,
      fromLabel,
      toLabel,
      description: `${getContactFullName(parent)} como ${parentRoleDisplay} de ${getContactFullName(child)}`,
      reason,
    });
  };

  // Rule 1: Co-parent from partner
  for (const contact of contacts) {
    const partners = partnersByContact.get(contact.id);
    const children = childrenByParent.get(contact.id);
    if (!partners || !children) {
      continue;
    }
    const anchorName = getContactFullName(contact);
    for (const { partnerId, isInformalPartner } of partners) {
      const reason = isInformalPartner ? `Pareja de ${anchorName}` : `Cónyuge de ${anchorName}`;
      for (const childId of children) {
        tryAddParentSuggestion('co-parent-from-partner', partnerId, childId, reason);
      }
    }
  }

  // Rule 2: Shared parent from sibling
  for (const contact of contacts) {
    const siblings = siblingsByContact.get(contact.id);
    const parents = parentsByChild.get(contact.id);
    if (!siblings || !parents) {
      continue;
    }
    const anchorName = getContactFullName(contact);
    const reason = `Progenitor de ${anchorName}`;
    for (const siblingId of siblings) {
      for (const parentId of parents) {
        tryAddParentSuggestion('shared-parent-from-sibling', parentId, siblingId, reason);
      }
    }
  }

  // Rule 3: Partner from shared child
  for (const contact of contacts) {
    const parents = parentsByChild.get(contact.id);
    if (!parents || parents.length < 2) {
      continue;
    }
    const childName = getContactFullName(contact);
    for (let leftIndex = 0; leftIndex < parents.length; leftIndex += 1) {
      for (let rightIndex = leftIndex + 1; rightIndex < parents.length; rightIndex += 1) {
        const parentAId = parents[leftIndex];
        const parentBId = parents[rightIndex];
        if (parentAId === parentBId) {
          continue;
        }
        const pairKey = makeFamilySuggestionPairKey(parentAId, parentBId);
        if (blockedPairKeys.has(pairKey)) {
          continue;
        }
        const orderA = contactOrder.get(parentAId) ?? 0;
        const orderB = contactOrder.get(parentBId) ?? 0;
        const [firstId, secondId] =
          orderA <= orderB ? [parentAId, parentBId] : [parentBId, parentAId];
        const firstParent = contactsById.get(firstId);
        const secondParent = contactsById.get(secondId);
        if (!firstParent || !secondParent) {
          continue;
        }

        blockedPairKeys.add(pairKey);
        suggestions.push({
          id: `partner-from-shared-child:${firstId}:${secondId}`,
          pairKey,
          rule: 'partner-from-shared-child',
          fromId: firstId,
          toId: secondId,
          fromLabel: 'spouse',
          toLabel: 'spouse',
          description: `${getContactFullName(firstParent)} como Cónyuge de ${getContactFullName(secondParent)}`,
          reason: `Padres de ${childName}`,
        });
      }
    }
  }

  return suggestions;
}
