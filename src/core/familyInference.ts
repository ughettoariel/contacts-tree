import {
  getGenderedFamilyRole,
  isChildFromParentLabel,
  isContradictoryFamilyEdge,
  isParentFromChildLabel,
  isPartnerLabel,
  isSiblingLabel,
  resolveGenderedFamilyLabel,
} from './relations';
import type { Contact, RelationshipEdge } from './types';

function makePairKey(firstId: string, secondId: string): string {
  return firstId < secondId ? `${firstId}::${secondId}` : `${secondId}::${firstId}`;
}

function sortPairIds(firstId: string, secondId: string): [string, string] {
  return firstId < secondId ? [firstId, secondId] : [secondId, firstId];
}

function createInferredEdgeId(
  role: 'sibling' | 'inLaw',
  fromId: string,
  toId: string,
  usedEdgeIds: Set<string>,
): string {
  const safeFrom = fromId.replace(/[^A-Za-z0-9_-]/g, '_');
  const safeTo = toId.replace(/[^A-Za-z0-9_-]/g, '_');
  const baseId = `edge-inferred-${role}-${safeFrom}-${safeTo}`;
  if (!usedEdgeIds.has(baseId)) {
    usedEdgeIds.add(baseId);
    return baseId;
  }
  let suffix = 2;
  while (usedEdgeIds.has(`${baseId}-${suffix}`)) {
    suffix += 1;
  }
  const uniqueId = `${baseId}-${suffix}`;
  usedEdgeIds.add(uniqueId);
  return uniqueId;
}

function extractParentChildRelation(
  edge: RelationshipEdge,
): { parentId: string; childId: string } | null {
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

export function reconcileInferredFamilyEdges(
  contacts: readonly Contact[],
  edges: readonly RelationshipEdge[],
): RelationshipEdge[] {
  const contactsById = new Map(contacts.map((contact) => [contact.id, contact]));
  const validEdges = edges.filter(
    (edge) => edge.fromId !== edge.toId && contactsById.has(edge.fromId) && contactsById.has(edge.toId),
  );

  const manualEdges: RelationshipEdge[] = [];
  const existingInferredByPair = new Map<string, RelationshipEdge>();
  const manualPairKeys = new Set<string>();
  const usedEdgeIds = new Set<string>();

  for (const edge of validEdges) {
    const pairKey = makePairKey(edge.fromId, edge.toId);
    if (edge.origin === 'inferred') {
      if (!existingInferredByPair.has(pairKey)) {
        existingInferredByPair.set(pairKey, edge);
      }
      continue;
    }
    manualEdges.push(edge);
    manualPairKeys.add(pairKey);
    usedEdgeIds.add(edge.id);
  }

  // Build structural parent -> children, partner adjacency, and explicit sibling pairs from manual edges only.
  const childrenByParent = new Map<string, string[]>();
  const partnersByContact = new Map<string, Set<string>>();
  const manualSiblingPairs = new Map<string, [string, string]>();

  const addPartner = (firstId: string, secondId: string) => {
    let firstPartners = partnersByContact.get(firstId);
    if (!firstPartners) {
      firstPartners = new Set();
      partnersByContact.set(firstId, firstPartners);
    }
    firstPartners.add(secondId);

    let secondPartners = partnersByContact.get(secondId);
    if (!secondPartners) {
      secondPartners = new Set();
      partnersByContact.set(secondId, secondPartners);
    }
    secondPartners.add(firstId);
  };

  for (const edge of manualEdges) {
    if (isContradictoryFamilyEdge(edge)) {
      continue;
    }
    const parentChild = extractParentChildRelation(edge);
    if (parentChild) {
      let children = childrenByParent.get(parentChild.parentId);
      if (!children) {
        children = [];
        childrenByParent.set(parentChild.parentId, children);
      }
      if (!children.includes(parentChild.childId)) {
        children.push(parentChild.childId);
      }
    }

    if (isPartnerLabel(edge.fromLabel) || isPartnerLabel(edge.toLabel)) {
      addPartner(edge.fromId, edge.toId);
    }

    if (isSiblingLabel(edge.fromLabel) || isSiblingLabel(edge.toLabel)) {
      const pairKey = makePairKey(edge.fromId, edge.toId);
      manualSiblingPairs.set(pairKey, sortPairIds(edge.fromId, edge.toId));
    }
  }

  // Derive sibling pairs from contacts sharing at least one parent.
  const derivedSiblingPairs = new Map<string, [string, string]>();
  for (const children of childrenByParent.values()) {
    if (children.length < 2) {
      continue;
    }
    for (let leftIndex = 0; leftIndex < children.length; leftIndex += 1) {
      for (let rightIndex = leftIndex + 1; rightIndex < children.length; rightIndex += 1) {
        const pair = sortPairIds(children[leftIndex], children[rightIndex]);
        const pairKey = makePairKey(pair[0], pair[1]);
        if (!derivedSiblingPairs.has(pairKey)) {
          derivedSiblingPairs.set(pairKey, pair);
        }
      }
    }
  }

  // Both shared-parent siblings and manually linked siblings participate in in-law derivation.
  const allSiblingPairs = new Map<string, [string, string]>(manualSiblingPairs);
  for (const [pairKey, pair] of derivedSiblingPairs.entries()) {
    if (!allSiblingPairs.has(pairKey)) {
      allSiblingPairs.set(pairKey, pair);
    }
  }

  const desiredRoleByPair = new Map<
    string,
    { role: 'sibling' | 'inLaw'; pair: [string, string] }
  >();

  for (const [pairKey, pair] of derivedSiblingPairs.entries()) {
    if (!manualPairKeys.has(pairKey)) {
      desiredRoleByPair.set(pairKey, { role: 'sibling', pair });
    }
  }

  for (const [siblingA, siblingB] of allSiblingPairs.values()) {
    const partnersOfA = partnersByContact.get(siblingA);
    if (partnersOfA) {
      for (const partnerId of partnersOfA) {
        if (partnerId === siblingB) {
          continue;
        }
        const pair = sortPairIds(siblingB, partnerId);
        const pairKey = makePairKey(pair[0], pair[1]);
        if (!manualPairKeys.has(pairKey) && !desiredRoleByPair.has(pairKey)) {
          desiredRoleByPair.set(pairKey, { role: 'inLaw', pair });
        }
      }
    }

    const partnersOfB = partnersByContact.get(siblingB);
    if (partnersOfB) {
      for (const partnerId of partnersOfB) {
        if (partnerId === siblingA) {
          continue;
        }
        const pair = sortPairIds(siblingA, partnerId);
        const pairKey = makePairKey(pair[0], pair[1]);
        if (!manualPairKeys.has(pairKey) && !desiredRoleByPair.has(pairKey)) {
          desiredRoleByPair.set(pairKey, { role: 'inLaw', pair });
        }
      }
    }
  }

  const resolvedInferredEdges: RelationshipEdge[] = [];
  for (const [pairKey, { role, pair }] of desiredRoleByPair.entries()) {
    const existing = existingInferredByPair.get(pairKey);
    const fromId = existing ? existing.fromId : pair[0];
    const toId = existing ? existing.toId : pair[1];
    const edgeId =
      existing && !usedEdgeIds.has(existing.id)
        ? (usedEdgeIds.add(existing.id), existing.id)
        : createInferredEdgeId(role, fromId, toId, usedEdgeIds);

    const fromContact = contactsById.get(fromId);
    const toContact = contactsById.get(toId);
    resolvedInferredEdges.push({
      id: edgeId,
      fromId,
      toId,
      fromLabel: resolveGenderedFamilyLabel(role, toContact?.gender),
      toLabel: resolveGenderedFamilyLabel(role, fromContact?.gender),
      origin: 'inferred',
    });
  }

  return [...manualEdges, ...resolvedInferredEdges];
}

export function findContactsNeedingGenderPrompt(
  contacts: readonly Contact[],
  previousEdges: readonly RelationshipEdge[],
  nextEdges: readonly RelationshipEdge[],
  mutatedEdge: RelationshipEdge | null,
): Contact[] {
  if (!mutatedEdge) {
    return [];
  }

  const contactsById = new Map(contacts.map((contact) => [contact.id, contact]));
  const previousInferredPairs = new Set(
    previousEdges
      .filter((edge) => edge.origin === 'inferred')
      .map((edge) => makePairKey(edge.fromId, edge.toId)),
  );

  const newlyInferredEdges = nextEdges.filter(
    (edge) =>
      edge.origin === 'inferred' &&
      !previousInferredPairs.has(makePairKey(edge.fromId, edge.toId)),
  );

  const mutatedHasGenderedFamilyRole =
    getGenderedFamilyRole(mutatedEdge.fromLabel) !== null ||
    getGenderedFamilyRole(mutatedEdge.toLabel) !== null;

  if (!mutatedHasGenderedFamilyRole && newlyInferredEdges.length === 0) {
    return [];
  }

  const candidateIds: string[] = [];
  const pushUniqueId = (contactId: string) => {
    if (!candidateIds.includes(contactId)) {
      candidateIds.push(contactId);
    }
  };

  if (mutatedHasGenderedFamilyRole) {
    pushUniqueId(mutatedEdge.fromId);
    pushUniqueId(mutatedEdge.toId);
  }
  for (const inferredEdge of newlyInferredEdges) {
    pushUniqueId(inferredEdge.fromId);
    pushUniqueId(inferredEdge.toId);
  }

  const needingPrompt: Contact[] = [];
  for (const contactId of candidateIds) {
    const contact = contactsById.get(contactId);
    if (contact && contact.gender === undefined) {
      needingPrompt.push(contact);
    }
  }
  return needingPrompt;
}
