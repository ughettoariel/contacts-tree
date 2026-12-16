import {
  computeTreeLayout,
  findCoupleBranches,
  type Contact,
  type NodePosition,
  type NodePositionMap,
  type RelationshipEdge,
} from '../core';

const MIN_CARD_GAP_X = 210;
const MIN_CARD_GAP_Y = 92;

function isPositionClear(candidate: NodePosition, placed: readonly NodePosition[]): boolean {
  return placed.every(
    (point) =>
      Math.abs(point.x - candidate.x) >= MIN_CARD_GAP_X ||
      Math.abs(point.y - candidate.y) >= MIN_CARD_GAP_Y,
  );
}

/**
 * Seeds clean non-overlapping initial positions for connected contacts when a dataset
 * has no saved coordinates yet, prioritizing couple-branch readability.
 */
export function computeInitialGraphPositions(
  contacts: readonly Contact[],
  edges: readonly RelationshipEdge[],
  existingPositions: NodePositionMap = {},
): NodePositionMap {
  const positions: NodePositionMap = { ...existingPositions };
  if (contacts.length === 0) {
    return positions;
  }

  const unpositioned = contacts.filter((contact) => !positions[contact.id]);
  if (unpositioned.length === 0) {
    return positions;
  }

  const degreeById = new Map<string, number>(contacts.map((contact) => [contact.id, 0]));
  for (const edge of edges) {
    if (degreeById.has(edge.fromId)) {
      degreeById.set(edge.fromId, (degreeById.get(edge.fromId) ?? 0) + 1);
    }
    if (degreeById.has(edge.toId)) {
      degreeById.set(edge.toId, (degreeById.get(edge.toId) ?? 0) + 1);
    }
  }

  const hasSavedPositions = Object.keys(existingPositions).length > 0;
  if (!hasSavedPositions && edges.length > 0) {
    const coupleResult = findCoupleBranches(contacts, edges);
    const couplePartnerIds = new Set<string>();
    for (const branch of coupleResult.branches) {
      couplePartnerIds.add(branch.partnerA);
      couplePartnerIds.add(branch.partnerB);
    }

    const sortedCandidates = [...contacts].sort((left, right) => {
      const leftCoupleBonus = couplePartnerIds.has(left.id) ? 100 : 0;
      const rightCoupleBonus = couplePartnerIds.has(right.id) ? 100 : 0;
      const degreeDiff =
        (degreeById.get(right.id) ?? 0) +
        rightCoupleBonus -
        ((degreeById.get(left.id) ?? 0) + leftCoupleBonus);
      return degreeDiff;
    });

    const primaryRoot = sortedCandidates[0];
    if (primaryRoot) {
      const treeSeed = computeTreeLayout(contacts, edges, primaryRoot.id);
      const rootPoint = treeSeed[primaryRoot.id] ?? { x: 520, y: 340 };
      const placed: NodePosition[] = [];
      for (const [contactId, point] of Object.entries(treeSeed)) {
        // Compress wide horizontal wings slightly so large networks fit crisply on laptop & mobile screens.
        const deltaX = point.x - rootPoint.x;
        const compressedX =
          Math.abs(deltaX) > 360
            ? Math.round(rootPoint.x + Math.sign(deltaX) * (340 + (Math.abs(deltaX) - 340) * 0.45))
            : point.x;
        const adjusted = { x: compressedX, y: point.y };
        let attempts = 0;
        while (!isPositionClear(adjusted, placed) && attempts < 16) {
          attempts += 1;
          const direction = attempts % 2 === 1 ? 1 : -1;
          const step = Math.ceil(attempts / 2);
          adjusted.y = point.y + direction * step * 104;
          if (attempts > 4) {
            adjusted.x = compressedX + direction * (step - 2) * 110;
          }
        }
        positions[contactId] = adjusted;
        placed.push(adjusted);
      }
    }
  }

  const remaining = contacts.filter((contact) => !positions[contact.id]);
  if (remaining.length === 0) {
    return positions;
  }

  const placedValues = Object.values(positions);
  const centerX =
    placedValues.length > 0
      ? Math.round(placedValues.reduce((sum, point) => sum + point.x, 0) / placedValues.length)
      : 540;
  const centerY =
    placedValues.length > 0
      ? Math.round(placedValues.reduce((sum, point) => sum + point.y, 0) / placedValues.length)
      : 340;

  remaining.forEach((contact, index) => {
    let radius = placedValues.length > 0 ? 390 : Math.max(260, remaining.length * 36);
    let angle = (index / Math.max(remaining.length, 1)) * Math.PI * 2 - Math.PI / 2;
    let candidate: NodePosition = {
      x: Math.round(centerX + Math.cos(angle) * radius),
      y: Math.round(centerY + Math.sin(angle) * radius),
    };

    let guard = 0;
    while (!isPositionClear(candidate, placedValues) && guard < 24) {
      guard += 1;
      angle += 0.45;
      radius += 48;
      candidate = {
        x: Math.round(centerX + Math.cos(angle) * radius),
        y: Math.round(centerY + Math.sin(angle) * radius),
      };
    }

    positions[contact.id] = candidate;
    placedValues.push(candidate);
  });

  return positions;
}

export function findOpenSpotNear(
  anchor: NodePosition | undefined,
  existingPositions: NodePositionMap,
): NodePosition {
  const placed = Object.values(existingPositions);
  const origin = anchor ?? { x: 520, y: 340 };
  const offsets: NodePosition[] = [
    { x: 240, y: 0 },
    { x: -240, y: 0 },
    { x: 0, y: 150 },
    { x: 0, y: -150 },
    { x: 230, y: 140 },
    { x: -230, y: 140 },
    { x: 230, y: -140 },
    { x: -230, y: -140 },
  ];

  for (const offset of offsets) {
    const candidate = {
      x: Math.round(origin.x + offset.x),
      y: Math.round(origin.y + offset.y),
    };
    if (isPositionClear(candidate, placed)) {
      return candidate;
    }
  }

  for (let step = 1; step <= 18; step += 1) {
    const angle = step * 0.7;
    const radius = 260 + step * 44;
    const candidate = {
      x: Math.round(origin.x + Math.cos(angle) * radius),
      y: Math.round(origin.y + Math.sin(angle) * radius),
    };
    if (isPositionClear(candidate, placed)) {
      return candidate;
    }
  }

  return { x: Math.round(origin.x + 250), y: Math.round(origin.y + 120) };
}
