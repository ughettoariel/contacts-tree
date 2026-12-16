import {
  getRelationInfo,
  isChildFromParentLabel,
  isParentFromChildLabel,
  isPartnerLabel,
} from './relations';
import type {
  Contact,
  CoupleBranch,
  CoupleBranchesResult,
  CoupleBranchGeometry,
  NodePosition,
  NodePositionMap,
  RelationshipEdge,
} from './types';

export function computeAutoPositions(
  contacts: readonly Contact[],
  edges: readonly RelationshipEdge[],
  existingPositions: NodePositionMap = {},
): NodePositionMap {
  const positions: NodePositionMap = { ...existingPositions };
  const unpositionedContacts = contacts.filter((contact) => !positions[contact.id]);
  if (unpositionedContacts.length === 0) {
    return positions;
  }

  const degreeById = new Map(contacts.map((contact) => [contact.id, 0]));
  for (const edge of edges) {
    degreeById.set(edge.fromId, (degreeById.get(edge.fromId) ?? 0) + 1);
    degreeById.set(edge.toId, (degreeById.get(edge.toId) ?? 0) + 1);
  }

  const sortedMissing = [...unpositionedContacts].sort(
    (left, right) => (degreeById.get(right.id) ?? 0) - (degreeById.get(left.id) ?? 0),
  );

  const centerX = 640;
  const centerY = 420;
  sortedMissing.forEach((contact, index) => {
    const ring = Math.floor(index / 12) + 1;
    const slot = index % 12;
    const totalInRing = Math.min(12, sortedMissing.length - (ring - 1) * 12);
    const angle = (slot / Math.max(totalInRing, 1)) * Math.PI * 2 - Math.PI / 2;
    const radius = ring === 1 && (degreeById.get(contact.id) ?? 0) > 0 ? 210 : 190 + ring * 155;
    positions[contact.id] = {
      x: Math.round(centerX + Math.cos(angle) * radius),
      y: Math.round(centerY + Math.sin(angle) * radius),
    };
  });

  return positions;
}

export function computeTreeLayout(
  contacts: readonly Contact[],
  edges: readonly RelationshipEdge[],
  rootId?: string | null,
): NodePositionMap {
  const layout: NodePositionMap = {};
  const contactsById = new Map(contacts.map((contact) => [contact.id, contact]));
  const rootContact = (rootId ? contactsById.get(rootId) : undefined) ?? contacts[0];
  if (!rootContact) {
    return layout;
  }

  const visitedIds = new Set<string>([rootContact.id]);
  const centerX = 520;
  const centerY = 340;
  layout[rootContact.id] = { x: centerX, y: centerY };

  const directEdges = edges.filter(
    (edge) => edge.fromId === rootContact.id || edge.toId === rootContact.id,
  );
  const partners: string[] = [];
  const above: string[] = [];
  const beside: string[] = [];
  const below: string[] = [];

  for (const edge of directEdges) {
    const otherId = edge.fromId === rootContact.id ? edge.toId : edge.fromId;
    const labelFromRoot = (
      edge.fromId === rootContact.id ? edge.fromLabel : edge.toLabel
    ).toLowerCase();

    if (visitedIds.has(otherId) || !contactsById.has(otherId)) {
      continue;
    }
    visitedIds.add(otherId);

    if (isPartnerLabel(labelFromRoot)) {
      partners.push(otherId);
    } else if (['father', 'mother', 'parent', 'manager'].includes(labelFromRoot)) {
      above.push(otherId);
    } else if (['son', 'daughter', 'child', 'hijo', 'hija', 'assistant'].includes(labelFromRoot)) {
      below.push(otherId);
    } else {
      beside.push(otherId);
    }
  }

  // Place primary partner to the right of root so the couple hub centers cleanly above children.
  const hubX = partners.length > 0 ? centerX + 145 : centerX;
  if (partners.length > 0) {
    layout[partners[0]] = { x: centerX + 290, y: centerY };
    for (let index = 1; index < partners.length; index += 1) {
      beside.push(partners[index]);
    }
  }

  const spreadRow = (ids: string[], rowCenterX: number, rowY: number, gap = 235) => {
    const startX = rowCenterX - ((ids.length - 1) * gap) / 2;
    ids.forEach((contactId, index) => {
      layout[contactId] = { x: Math.round(startX + index * gap), y: rowY };
    });
  };

  if (above.length > 0) {
    spreadRow(above, centerX, centerY - 185, 250);
  }
  if (below.length > 0) {
    spreadRow(below, hubX, centerY + 185, 225);
  }

  beside.forEach((contactId, index) => {
    const isLeftSide = index % 2 === 0;
    const step = Math.floor(index / 2) + 1;
    const rightOriginX = partners.length > 0 ? centerX + 290 : centerX;
    layout[contactId] = {
      x: isLeftSide ? centerX - 245 * step : rightOriginX + 245 * step,
      y: centerY + (step > 1 ? (index % 2 === 0 ? -50 : 50) : 0),
    };
  });

  const levelOneIds = [...partners, ...above, ...beside, ...below];
  const levelTwoEntries: Array<{ id: string; anchorId: string }> = [];

  for (const parentId of levelOneIds) {
    for (const edge of edges) {
      const otherId =
        edge.fromId === parentId ? edge.toId : edge.toId === parentId ? edge.fromId : null;
      if (!otherId || visitedIds.has(otherId) || !contactsById.has(otherId)) {
        continue;
      }
      visitedIds.add(otherId);
      levelTwoEntries.push({ id: otherId, anchorId: parentId });
    }
  }

  levelTwoEntries.forEach((entry, index) => {
    const anchorPosition = layout[entry.anchorId];
    if (!anchorPosition) {
      return;
    }
    const directionX = anchorPosition.x >= hubX ? 1 : -1;
    const directionY = anchorPosition.y < centerY ? -1 : anchorPosition.y > centerY ? 1 : 0;
    layout[entry.id] = {
      x: Math.round(
        anchorPosition.x + (directionY === 0 ? directionX * 235 : index % 2 === 0 ? -110 : 110),
      ),
      y: Math.round(
        anchorPosition.y +
          (directionY === 0 ? (index % 2 === 0 ? -95 : 95) : directionY * 145),
      ),
    };
  });

  return layout;
}

export function findCoupleBranches(
  visibleContacts: readonly Contact[],
  visibleEdges: readonly RelationshipEdge[],
): CoupleBranchesResult {
  const visibleIds = new Set(visibleContacts.map((contact) => contact.id));
  const partnerEdges = visibleEdges.filter(
    (edge) =>
      visibleIds.has(edge.fromId) &&
      visibleIds.has(edge.toId) &&
      (isPartnerLabel(edge.fromLabel) || isPartnerLabel(edge.toLabel)),
  );

  const childrenByParentId = new Map<string, Map<string, RelationshipEdge>>();
  const addChildLink = (parentId: string, childId: string, edge: RelationshipEdge) => {
    let childMap = childrenByParentId.get(parentId);
    if (!childMap) {
      childMap = new Map<string, RelationshipEdge>();
      childrenByParentId.set(parentId, childMap);
    }
    childMap.set(childId, edge);
  };

  for (const edge of visibleEdges) {
    if (!visibleIds.has(edge.fromId) || !visibleIds.has(edge.toId)) {
      continue;
    }
    if (isChildFromParentLabel(edge.fromLabel) || isParentFromChildLabel(edge.toLabel)) {
      addChildLink(edge.fromId, edge.toId, edge);
    } else if (isChildFromParentLabel(edge.toLabel) || isParentFromChildLabel(edge.fromLabel)) {
      addChildLink(edge.toId, edge.fromId, edge);
    }
  }

  const branches: CoupleBranch[] = [];
  const consumedEdgeIds = new Set<string>();

  for (const partnerEdge of partnerEdges) {
    if (consumedEdgeIds.has(partnerEdge.id)) {
      continue;
    }
    const firstParentChildren = childrenByParentId.get(partnerEdge.fromId);
    const secondParentChildren = childrenByParentId.get(partnerEdge.toId);
    if (!firstParentChildren || !secondParentChildren) {
      continue;
    }

    const sharedChildIds: string[] = [];
    const childEdgeIds: string[] = [];
    for (const [childId, edgeFromFirst] of firstParentChildren.entries()) {
      const edgeFromSecond = secondParentChildren.get(childId);
      if (!edgeFromSecond) {
        continue;
      }
      if (consumedEdgeIds.has(edgeFromFirst.id) || consumedEdgeIds.has(edgeFromSecond.id)) {
        continue;
      }
      sharedChildIds.push(childId);
      childEdgeIds.push(edgeFromFirst.id, edgeFromSecond.id);
    }

    if (sharedChildIds.length > 0) {
      const sampleChildEdge = visibleEdges.find((edge) => edge.id === childEdgeIds[0]);
      if (!sampleChildEdge) {
        continue;
      }
      consumedEdgeIds.add(partnerEdge.id);
      for (const edgeId of childEdgeIds) {
        consumedEdgeIds.add(edgeId);
      }
      branches.push({
        partnerEdge,
        partnerA: partnerEdge.fromId,
        partnerB: partnerEdge.toId,
        childIds: sharedChildIds,
        sampleChildEdge,
      });
    }
  }

  return { branches, consumedEdgeIds };
}

export function computeCoupleBranchGeometry(
  branch: CoupleBranch,
  positions: NodePositionMap,
  selectedContactId?: string | null,
): CoupleBranchGeometry | null {
  const positionA = positions[branch.partnerA];
  const positionB = positions[branch.partnerB];
  const childPositions = branch.childIds
    .map((childId) => positions[childId])
    .filter((position): position is NodePosition => Boolean(position));

  if (!positionA || !positionB || childPositions.length === 0) {
    return null;
  }

  const hubX = Math.round((positionA.x + positionB.x) / 2);
  const hubY = Math.round((positionA.y + positionB.y) / 2);
  const averageChildY =
    childPositions.reduce((sum, position) => sum + position.y, 0) / childPositions.length;
  const goingDown = averageChildY >= hubY;
  const childYValues = childPositions.map((position) => position.y);
  const branchY = Math.round(
    goingDown
      ? hubY + Math.max(58, (Math.min(...childYValues) - hubY) * 0.54)
      : hubY - Math.max(58, (hubY - Math.max(...childYValues)) * 0.54),
  );

  const childXValues = childPositions.map((position) => position.x);
  const leftX = Math.min(...childXValues, hubX);
  const rightX = Math.max(...childXValues, hubX);
  const railCenterX = Math.round((Math.min(...childXValues) + Math.max(...childXValues)) / 2);

  let familyPath = `M ${hubX} ${hubY} L ${hubX} ${branchY} M ${leftX} ${branchY} L ${rightX} ${branchY}`;
  for (const childPosition of childPositions) {
    familyPath += ` M ${childPosition.x} ${branchY} L ${childPosition.x} ${childPosition.y}`;
  }

  const isSelectedChild = Boolean(selectedContactId && branch.childIds.includes(selectedContactId));
  const familyLabel =
    childPositions.length > 1 ? 'Hijos' : isSelectedChild ? 'Padres' : 'Hijo/a';

  return {
    branch,
    hubPoint: { x: hubX, y: hubY },
    partnerPath: `M ${positionA.x} ${positionA.y} L ${positionB.x} ${positionB.y}`,
    partnerLabel: getRelationInfo(branch.partnerEdge.fromLabel).label,
    partnerLabelPoint: { x: hubX, y: hubY - 22 },
    familyPath,
    familyLabel,
    familyLabelPoint: { x: railCenterX, y: branchY },
    branchY,
  };
}
