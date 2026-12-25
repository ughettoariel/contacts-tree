import {
  computeAutoPositions,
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

export function computeInitialGraphPositions(
  contacts: readonly Contact[],
  edges: readonly RelationshipEdge[],
  existingPositions: NodePositionMap = {},
): NodePositionMap {
  if (contacts.length === 0) {
    return { ...existingPositions };
  }
  return computeAutoPositions(contacts, edges, existingPositions);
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
