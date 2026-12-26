import {
  buildRoundedOrthogonalPath,
  getContactFullName,
  getRelationInfo,
  isContradictoryFamilyEdge,
  samplePolylineAtFraction,
  simplifyOrthogonalPolyline,
  type Contact,
  type CoupleBranchGeometry,
  type NodePosition,
  type NodePositionMap,
  type RelationshipEdge,
} from '../../core';
import { EDGE_COLORS } from '../avatarUtils';
import {
  CARD_HALF_HEIGHT,
  CARD_HALF_WIDTH,
  type DirectEdgeGeometry,
} from './types';

interface RectBox {
  centerX: number;
  centerY: number;
  halfWidth: number;
  halfHeight: number;
}

interface RouteCandidate {
  waypoints: NodePosition[];
  pathData: string;
  detourCost: number;
}

interface EvaluatedCandidate {
  pathData: string;
  labelPoint: NodePosition;
  pillHalfWidth: number;
  obstacleHits: number;
  pillCardOverlaps: number;
  pillPillOverlaps: number;
  detourCost: number;
}

const OBSTACLE_PAD_X = 12;
const OBSTACLE_PAD_Y = 12;
const PILL_HALF_HEIGHT = 13;
const PILL_CARD_MARGIN = 6;
const PILL_PILL_MARGIN = 4;
const ALIGNMENT_TOLERANCE = 0.01;
const HORIZONTAL_BRIDGE_OFFSETS = [74, 102, 134, 170, 212, 260, 314, 380] as const;
const VERTICAL_BRIDGE_OFFSETS = [130, 175, 225, 285, 355, 430] as const;
const STEP_SPLIT_FRACTIONS = [0.35, 0.65, 0.25, 0.75] as const;
const PILL_T_CANDIDATES = [0.5, 0.44, 0.56, 0.38, 0.62, 0.32, 0.68, 0.26, 0.74] as const;

function estimatePillHalfWidth(label: string): number {
  return Math.max(28, Math.round(label.length * 4.2 + 14));
}

function rectsOverlap(a: RectBox, b: RectBox, margin = 0): boolean {
  return (
    Math.abs(a.centerX - b.centerX) < a.halfWidth + b.halfWidth + margin &&
    Math.abs(a.centerY - b.centerY) < a.halfHeight + b.halfHeight + margin
  );
}

function orthogonalSegmentIntersectsRect(
  start: NodePosition,
  end: NodePosition,
  rect: RectBox,
  padX: number,
  padY: number,
): boolean {
  const minX = Math.min(start.x, end.x);
  const maxX = Math.max(start.x, end.x);
  const minY = Math.min(start.y, end.y);
  const maxY = Math.max(start.y, end.y);

  return (
    maxX >= rect.centerX - rect.halfWidth - padX &&
    minX <= rect.centerX + rect.halfWidth + padX &&
    maxY >= rect.centerY - rect.halfHeight - padY &&
    minY <= rect.centerY + rect.halfHeight + padY
  );
}

function countPolylineObstacleHits(
  waypoints: readonly NodePosition[],
  obstacleRects: readonly RectBox[],
): number {
  if (obstacleRects.length === 0 || waypoints.length < 2) {
    return 0;
  }

  let hits = 0;
  for (const rect of obstacleRects) {
    for (let index = 1; index < waypoints.length; index += 1) {
      if (
        orthogonalSegmentIntersectsRect(
          waypoints[index - 1],
          waypoints[index],
          rect,
          OBSTACLE_PAD_X,
          OBSTACLE_PAD_Y,
        )
      ) {
        hits += 1;
        break;
      }
    }
  }
  return hits;
}

function makeOrthogonalCandidate(
  rawWaypoints: readonly NodePosition[],
  detourCost: number,
): RouteCandidate {
  const waypoints = simplifyOrthogonalPolyline(rawWaypoints);
  return {
    waypoints,
    pathData: buildRoundedOrthogonalPath(waypoints),
    detourCost,
  };
}

function buildOrthogonalCandidates(start: NodePosition, end: NodePosition): RouteCandidate[] {
  const deltaX = end.x - start.x;
  const deltaY = end.y - start.y;
  const absDeltaX = Math.abs(deltaX);
  const absDeltaY = Math.abs(deltaY);

  const candidates: RouteCandidate[] = [];
  const isHorizontallyAligned = absDeltaY <= ALIGNMENT_TOLERANCE;
  const isVerticallyAligned = absDeltaX <= ALIGNMENT_TOLERANCE;

  if (isHorizontallyAligned || isVerticallyAligned) {
    candidates.push(makeOrthogonalCandidate([start, end], 0));
  } else {
    const midX = Math.round((start.x + end.x) / 2);
    const midY = Math.round((start.y + end.y) / 2);
    const verticalFirst = makeOrthogonalCandidate(
      [start, { x: start.x, y: midY }, { x: end.x, y: midY }, end],
      absDeltaY >= absDeltaX ? 0 : 4,
    );
    const horizontalFirst = makeOrthogonalCandidate(
      [start, { x: midX, y: start.y }, { x: midX, y: end.y }, end],
      absDeltaX > absDeltaY ? 0 : 4,
    );

    if (absDeltaY >= absDeltaX) {
      candidates.push(verticalFirst, horizontalFirst);
    } else {
      candidates.push(horizontalFirst, verticalFirst);
    }

    // Single-bend L routes as low-cost alternatives when Z-steps hit a card.
    candidates.push(
      makeOrthogonalCandidate([start, { x: end.x, y: start.y }, end], 8),
      makeOrthogonalCandidate([start, { x: start.x, y: end.y }, end], 8),
    );

    for (const fraction of STEP_SPLIT_FRACTIONS) {
      const splitY = Math.round(start.y + deltaY * fraction);
      const splitX = Math.round(start.x + deltaX * fraction);
      const offsetCost = Math.round(Math.abs(fraction - 0.5) * 40) + 12;
      candidates.push(
        makeOrthogonalCandidate(
          [start, { x: start.x, y: splitY }, { x: end.x, y: splitY }, end],
          offsetCost,
        ),
        makeOrthogonalCandidate(
          [start, { x: splitX, y: start.y }, { x: splitX, y: end.y }, end],
          offsetCost,
        ),
      );
    }
  }

  // Horizontal U-bridges route cleanly above or below intermediate cards on the same row or nearby rows.
  const minY = Math.min(start.y, end.y);
  const maxY = Math.max(start.y, end.y);
  for (const clearance of HORIZONTAL_BRIDGE_OFFSETS) {
    const topY = Math.round(minY - clearance);
    const bottomY = Math.round(maxY + clearance);
    candidates.push(
      makeOrthogonalCandidate(
        [start, { x: start.x, y: topY }, { x: end.x, y: topY }, end],
        20 + clearance,
      ),
      makeOrthogonalCandidate(
        [start, { x: start.x, y: bottomY }, { x: end.x, y: bottomY }, end],
        20 + clearance,
      ),
    );
  }

  // Vertical C-bridges route cleanly left or right of intermediate cards in the same column.
  const minX = Math.min(start.x, end.x);
  const maxX = Math.max(start.x, end.x);
  for (const clearance of VERTICAL_BRIDGE_OFFSETS) {
    const leftX = Math.round(minX - clearance);
    const rightX = Math.round(maxX + clearance);
    candidates.push(
      makeOrthogonalCandidate(
        [start, { x: leftX, y: start.y }, { x: leftX, y: end.y }, end],
        24 + clearance,
      ),
      makeOrthogonalCandidate(
        [start, { x: rightX, y: start.y }, { x: rightX, y: end.y }, end],
        24 + clearance,
      ),
    );
  }

  return candidates;
}

function countRectOverlaps(
  candidate: RectBox,
  rects: readonly RectBox[],
  margin: number,
): number {
  let overlaps = 0;
  for (const rect of rects) {
    if (rectsOverlap(candidate, rect, margin)) {
      overlaps += 1;
    }
  }
  return overlaps;
}

function getLongestSegmentMidpoint(waypoints: readonly NodePosition[]): NodePosition | null {
  if (waypoints.length < 2) {
    return null;
  }
  let bestLength = -1;
  let bestMidpoint: NodePosition | null = null;
  for (let index = 1; index < waypoints.length; index += 1) {
    const start = waypoints[index - 1];
    const end = waypoints[index];
    const length = Math.hypot(end.x - start.x, end.y - start.y);
    if (length > bestLength) {
      bestLength = length;
      bestMidpoint = {
        x: Math.round((start.x + end.x) / 2),
        y: Math.round((start.y + end.y) / 2),
      };
    }
  }
  return bestMidpoint;
}

function findBestPillOnPolyline(
  waypoints: readonly NodePosition[],
  pillHalfWidth: number,
  allCardRects: readonly RectBox[],
  placedPillRects: readonly RectBox[],
): { labelPoint: NodePosition; pillCardOverlaps: number; pillPillOverlaps: number } {
  const candidatePoints: NodePosition[] = [];
  const longestMidpoint = getLongestSegmentMidpoint(waypoints);
  if (longestMidpoint) {
    candidatePoints.push(longestMidpoint);
  }
  for (const t of PILL_T_CANDIDATES) {
    const rawPoint = samplePolylineAtFraction(waypoints, t);
    candidatePoints.push({ x: Math.round(rawPoint.x), y: Math.round(rawPoint.y) });
  }

  let bestPoint: NodePosition | null = null;
  let bestCardOverlaps = Number.POSITIVE_INFINITY;
  let bestPillOverlaps = Number.POSITIVE_INFINITY;

  for (const point of candidatePoints) {
    const pillRect: RectBox = {
      centerX: point.x,
      centerY: point.y,
      halfWidth: pillHalfWidth,
      halfHeight: PILL_HALF_HEIGHT,
    };
    const cardOverlaps = countRectOverlaps(pillRect, allCardRects, PILL_CARD_MARGIN);
    const pillOverlaps = countRectOverlaps(pillRect, placedPillRects, PILL_PILL_MARGIN);

    if (cardOverlaps === 0 && pillOverlaps === 0) {
      return { labelPoint: point, pillCardOverlaps: 0, pillPillOverlaps: 0 };
    }
    if (
      cardOverlaps < bestCardOverlaps ||
      (cardOverlaps === bestCardOverlaps && pillOverlaps < bestPillOverlaps)
    ) {
      bestPoint = point;
      bestCardOverlaps = cardOverlaps;
      bestPillOverlaps = pillOverlaps;
    }
  }

  const fallback = samplePolylineAtFraction(waypoints, 0.5);
  return {
    labelPoint: bestPoint ?? { x: Math.round(fallback.x), y: Math.round(fallback.y) },
    pillCardOverlaps: bestCardOverlaps,
    pillPillOverlaps: bestPillOverlaps,
  };
}

function nudgePillClearOfCards(
  initialPoint: NodePosition,
  pillHalfWidth: number,
  allCardRects: readonly RectBox[],
  placedPillRects: readonly RectBox[],
): NodePosition {
  let bestPoint = initialPoint;
  let bestCardOverlaps = countRectOverlaps(
    {
      centerX: initialPoint.x,
      centerY: initialPoint.y,
      halfWidth: pillHalfWidth,
      halfHeight: PILL_HALF_HEIGHT,
    },
    allCardRects,
    PILL_CARD_MARGIN,
  );
  if (bestCardOverlaps === 0) {
    return initialPoint;
  }

  const directions: Array<[number, number]> = [
    [0, -1],
    [0, 1],
    [-1, 0],
    [1, 0],
  ];

  for (let step = 1; step <= 10; step += 1) {
    const distance = step * 18;
    for (const [dx, dy] of directions) {
      const candidatePoint = {
        x: Math.round(initialPoint.x + dx * distance),
        y: Math.round(initialPoint.y + dy * distance),
      };
      const pillRect: RectBox = {
        centerX: candidatePoint.x,
        centerY: candidatePoint.y,
        halfWidth: pillHalfWidth,
        halfHeight: PILL_HALF_HEIGHT,
      };
      const cardOverlaps = countRectOverlaps(pillRect, allCardRects, PILL_CARD_MARGIN);
      if (cardOverlaps === 0) {
        const pillOverlaps = countRectOverlaps(pillRect, placedPillRects, PILL_PILL_MARGIN);
        if (pillOverlaps === 0) {
          return candidatePoint;
        }
        if (bestCardOverlaps > 0) {
          bestPoint = candidatePoint;
          bestCardOverlaps = 0;
        }
      } else if (cardOverlaps < bestCardOverlaps) {
        bestPoint = candidatePoint;
        bestCardOverlaps = cardOverlaps;
      }
    }
    if (bestCardOverlaps === 0) {
      return bestPoint;
    }
  }

  return bestPoint;
}

function isBetterCandidate(
  candidate: EvaluatedCandidate,
  best: EvaluatedCandidate | null,
): boolean {
  if (!best) {
    return true;
  }
  if (candidate.obstacleHits !== best.obstacleHits) {
    return candidate.obstacleHits < best.obstacleHits;
  }
  if (candidate.pillCardOverlaps !== best.pillCardOverlaps) {
    return candidate.pillCardOverlaps < best.pillCardOverlaps;
  }
  if (candidate.pillPillOverlaps !== best.pillPillOverlaps) {
    return candidate.pillPillOverlaps < best.pillPillOverlaps;
  }
  return candidate.detourCost < best.detourCost;
}

export interface RouteDirectEdgesInput {
  directEdges: readonly RelationshipEdge[];
  visibleContacts: readonly Contact[];
  positions: NodePositionMap;
  allContactsById: ReadonlyMap<string, Contact>;
  selectedContactId: string;
  activeMultiSelectedIds: ReadonlySet<string>;
  coupleGeometries?: readonly CoupleBranchGeometry[];
}

export function routeDirectEdges({
  directEdges,
  visibleContacts,
  positions,
  allContactsById,
  selectedContactId,
  activeMultiSelectedIds,
  coupleGeometries = [],
}: RouteDirectEdgesInput): DirectEdgeGeometry[] {
  const cardRectsById = new Map<string, RectBox>();
  const allCardRects: RectBox[] = [];

  for (const contact of visibleContacts) {
    const position = positions[contact.id];
    if (!position) {
      continue;
    }
    const rect: RectBox = {
      centerX: position.x,
      centerY: position.y,
      halfWidth: CARD_HALF_WIDTH,
      halfHeight: CARD_HALF_HEIGHT,
    };
    cardRectsById.set(contact.id, rect);
    allCardRects.push(rect);
  }

  const placedPillRects: RectBox[] = [];
  for (const couple of coupleGeometries) {
    placedPillRects.push(
      {
        centerX: couple.partnerLabelPoint.x,
        centerY: couple.partnerLabelPoint.y,
        halfWidth: estimatePillHalfWidth(couple.partnerLabel),
        halfHeight: PILL_HALF_HEIGHT,
      },
      {
        centerX: couple.familyLabelPoint.x,
        centerY: couple.familyLabelPoint.y,
        halfWidth: estimatePillHalfWidth(couple.familyLabel),
        halfHeight: PILL_HALF_HEIGHT,
      },
    );
  }

  const items: DirectEdgeGeometry[] = [];

  for (const edge of directEdges) {
    const start = positions[edge.fromId];
    const end = positions[edge.toId];
    if (!start || !end) {
      continue;
    }

    const isContradictory = isContradictoryFamilyEdge(edge);
    const activeLabel = selectedContactId === edge.toId ? edge.toLabel : edge.fromLabel;
    const relationInfo = getRelationInfo(activeLabel);
    const relationLabel = isContradictory
      ? `${getRelationInfo(edge.fromLabel).label} / ${getRelationInfo(edge.toLabel).label}`
      : relationInfo.label;
    const pillHalfWidth = estimatePillHalfWidth(relationLabel) + (isContradictory ? 10 : 0);

    const obstacleRects = allCardRects.filter(
      (rect) => rect !== cardRectsById.get(edge.fromId) && rect !== cardRectsById.get(edge.toId),
    );

    const candidates = buildOrthogonalCandidates(start, end);

    let best: EvaluatedCandidate | null = null;
    for (const candidate of candidates) {
      const obstacleHits = countPolylineObstacleHits(candidate.waypoints, obstacleRects);
      const pill = findBestPillOnPolyline(
        candidate.waypoints,
        pillHalfWidth,
        allCardRects,
        placedPillRects,
      );
      const evaluated: EvaluatedCandidate = {
        pathData: candidate.pathData,
        labelPoint: pill.labelPoint,
        pillHalfWidth,
        obstacleHits,
        pillCardOverlaps: pill.pillCardOverlaps,
        pillPillOverlaps: pill.pillPillOverlaps,
        detourCost: candidate.detourCost,
      };
      if (isBetterCandidate(evaluated, best)) {
        best = evaluated;
        if (
          evaluated.obstacleHits === 0 &&
          evaluated.pillCardOverlaps === 0 &&
          evaluated.pillPillOverlaps === 0
        ) {
          break;
        }
      }
    }

    const chosen = best!;
    const finalLabelPoint =
      chosen.pillCardOverlaps > 0
        ? nudgePillClearOfCards(
            chosen.labelPoint,
            pillHalfWidth,
            allCardRects,
            placedPillRects,
          )
        : chosen.labelPoint;

    placedPillRects.push({
      centerX: finalLabelPoint.x,
      centerY: finalLabelPoint.y,
      halfWidth: pillHalfWidth,
      halfHeight: PILL_HALF_HEIGHT,
    });

    const touchesSelected = Boolean(
      (selectedContactId &&
        (edge.fromId === selectedContactId || edge.toId === selectedContactId)) ||
        activeMultiSelectedIds.has(edge.fromId) ||
        activeMultiSelectedIds.has(edge.toId),
    );

    items.push({
      edge,
      pathData: chosen.pathData,
      labelPoint: finalLabelPoint,
      relationLabel,
      relationCategory: relationInfo.category,
      strokeColor: isContradictory ? 'var(--danger)' : EDGE_COLORS[relationInfo.category],
      fromName: getContactFullName(allContactsById.get(edge.fromId)),
      toName: getContactFullName(allContactsById.get(edge.toId)),
      touchesSelected,
      isContradictory,
    });
  }

  return items;
}
