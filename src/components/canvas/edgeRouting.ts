import {
  getContactFullName,
  getRelationInfo,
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

interface CurveCandidate {
  pathData: string;
  sample: (t: number) => NodePosition;
  detourCost: number;
}

interface EvaluatedCandidate {
  pathData: string;
  labelPoint: NodePosition;
  pillHalfWidth: number;
  curveObstacleHits: number;
  pillCardOverlaps: number;
  pillPillOverlaps: number;
  detourCost: number;
}

const CURVE_SAMPLE_STEPS = 32;
const CURVE_OBSTACLE_PAD_X = 12;
const CURVE_OBSTACLE_PAD_Y = 12;
const PILL_HALF_HEIGHT = 13;
const PILL_CARD_MARGIN = 6;
const PILL_PILL_MARGIN = 4;
const SAME_ROW_THRESHOLD_Y = CARD_HALF_HEIGHT * 2.2;
const BRIDGE_ARCH_HEIGHTS = [74, 102, 134, 170, 212, 260, 314] as const;
const QUADRATIC_OFFSETS = [56, 88, 124, 164, 208, 256, 312, 376] as const;
const PILL_T_CANDIDATES = [0.5, 0.44, 0.56, 0.38, 0.62, 0.32, 0.68, 0.26, 0.74] as const;

function estimatePillHalfWidth(label: string): number {
  return Math.max(28, Math.round(label.length * 4.2 + 14));
}

function pointInsideRect(point: NodePosition, rect: RectBox, padX = 0, padY = 0): boolean {
  return (
    Math.abs(point.x - rect.centerX) <= rect.halfWidth + padX &&
    Math.abs(point.y - rect.centerY) <= rect.halfHeight + padY
  );
}

function rectsOverlap(a: RectBox, b: RectBox, margin = 0): boolean {
  return (
    Math.abs(a.centerX - b.centerX) < a.halfWidth + b.halfWidth + margin &&
    Math.abs(a.centerY - b.centerY) < a.halfHeight + b.halfHeight + margin
  );
}

function makeQuadraticCandidate(
  start: NodePosition,
  end: NodePosition,
  normalX: number,
  normalY: number,
  offset: number,
): CurveCandidate {
  const midX = (start.x + end.x) / 2;
  const midY = (start.y + end.y) / 2;
  const controlX = Math.round((midX + normalX * offset) * 10) / 10;
  const controlY = Math.round((midY + normalY * offset) * 10) / 10;

  return {
    pathData: `M ${start.x} ${start.y} Q ${controlX} ${controlY} ${end.x} ${end.y}`,
    sample: (t: number) => {
      const u = 1 - t;
      return {
        x: u * u * start.x + 2 * u * t * controlX + t * t * end.x,
        y: u * u * start.y + 2 * u * t * controlY + t * t * end.y,
      };
    },
    detourCost: Math.abs(offset),
  };
}

function makeHorizontalBridgeCandidate(
  start: NodePosition,
  end: NodePosition,
  archHeight: number,
  direction: -1 | 1,
): CurveCandidate {
  const baseRowY = direction < 0 ? Math.min(start.y, end.y) : Math.max(start.y, end.y);
  // Cubic midpoint reaches 0.25 * startY + 0.75 * controlY, so scale controlY by 4/3 to hit archHeight cleanly.
  const controlY = Math.round((baseRowY + direction * (archHeight / 0.75)) * 10) / 10;

  return {
    pathData: `M ${start.x} ${start.y} C ${start.x} ${controlY} ${end.x} ${controlY} ${end.x} ${end.y}`,
    sample: (t: number) => {
      const u = 1 - t;
      return {
        x:
          u * u * u * start.x +
          3 * u * u * t * start.x +
          3 * u * t * t * end.x +
          t * t * t * end.x,
        y:
          u * u * u * start.y +
          3 * u * u * t * controlY +
          3 * u * t * t * controlY +
          t * t * t * end.y,
      };
    },
    detourCost: archHeight,
  };
}

function countCurveObstacleHits(
  sample: (t: number) => NodePosition,
  obstacleRects: readonly RectBox[],
): number {
  if (obstacleRects.length === 0) {
    return 0;
  }
  let hits = 0;
  for (let step = 1; step < CURVE_SAMPLE_STEPS; step += 1) {
    const t = 0.04 + (step / CURVE_SAMPLE_STEPS) * 0.92;
    const point = sample(t);
    for (const rect of obstacleRects) {
      if (pointInsideRect(point, rect, CURVE_OBSTACLE_PAD_X, CURVE_OBSTACLE_PAD_Y)) {
        hits += 1;
        break;
      }
    }
  }
  return hits;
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

function findBestPillOnCurve(
  sample: (t: number) => NodePosition,
  pillHalfWidth: number,
  allCardRects: readonly RectBox[],
  placedPillRects: readonly RectBox[],
): { labelPoint: NodePosition; pillCardOverlaps: number; pillPillOverlaps: number } {
  let bestPoint: NodePosition | null = null;
  let bestCardOverlaps = Number.POSITIVE_INFINITY;
  let bestPillOverlaps = Number.POSITIVE_INFINITY;

  for (const t of PILL_T_CANDIDATES) {
    const rawPoint = sample(t);
    const point = { x: Math.round(rawPoint.x), y: Math.round(rawPoint.y) };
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

  return {
    labelPoint: bestPoint ?? { x: Math.round(sample(0.5).x), y: Math.round(sample(0.5).y) },
    pillCardOverlaps: bestCardOverlaps,
    pillPillOverlaps: bestPillOverlaps,
  };
}

function nudgePillClearOfCards(
  initialPoint: NodePosition,
  pillHalfWidth: number,
  normalX: number,
  normalY: number,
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
    [normalX, normalY],
    [-normalX, -normalY],
    [0, -1],
    [0, 1],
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
  if (candidate.curveObstacleHits !== best.curveObstacleHits) {
    return candidate.curveObstacleHits < best.curveObstacleHits;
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

    const activeLabel = selectedContactId === edge.toId ? edge.toLabel : edge.fromLabel;
    const relationInfo = getRelationInfo(activeLabel);
    const pillHalfWidth = estimatePillHalfWidth(relationInfo.label);

    const obstacleRects = allCardRects.filter(
      (rect) => rect !== cardRectsById.get(edge.fromId) && rect !== cardRectsById.get(edge.toId),
    );

    const deltaX = end.x - start.x;
    const deltaY = end.y - start.y;
    const distance = Math.hypot(deltaX, deltaY) || 1;
    const normalX = -deltaY / distance;
    const normalY = deltaX / distance;
    const defaultCurveOffset = Math.min(34, distance * 0.12);

    const candidates: CurveCandidate[] = [
      makeQuadraticCandidate(start, end, normalX, normalY, defaultCurveOffset),
      makeQuadraticCandidate(start, end, normalX, normalY, -defaultCurveOffset),
    ];

    const isSameRow = Math.abs(deltaY) <= SAME_ROW_THRESHOLD_Y && Math.abs(deltaX) > CARD_HALF_WIDTH;
    if (isSameRow) {
      for (const archHeight of BRIDGE_ARCH_HEIGHTS) {
        candidates.push(makeHorizontalBridgeCandidate(start, end, archHeight, -1));
        candidates.push(makeHorizontalBridgeCandidate(start, end, archHeight, 1));
      }
    }

    for (const offset of QUADRATIC_OFFSETS) {
      candidates.push(makeQuadraticCandidate(start, end, normalX, normalY, -offset));
      candidates.push(makeQuadraticCandidate(start, end, normalX, normalY, offset));
    }

    let best: EvaluatedCandidate | null = null;
    for (const candidate of candidates) {
      const curveObstacleHits = countCurveObstacleHits(candidate.sample, obstacleRects);
      const pill = findBestPillOnCurve(
        candidate.sample,
        pillHalfWidth,
        allCardRects,
        placedPillRects,
      );
      const evaluated: EvaluatedCandidate = {
        pathData: candidate.pathData,
        labelPoint: pill.labelPoint,
        pillHalfWidth,
        curveObstacleHits,
        pillCardOverlaps: pill.pillCardOverlaps,
        pillPillOverlaps: pill.pillPillOverlaps,
        detourCost: candidate.detourCost,
      };
      if (isBetterCandidate(evaluated, best)) {
        best = evaluated;
        if (
          evaluated.curveObstacleHits === 0 &&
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
            normalX,
            normalY,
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
      relationLabel: relationInfo.label,
      relationCategory: relationInfo.category,
      strokeColor: EDGE_COLORS[relationInfo.category],
      fromName: getContactFullName(allContactsById.get(edge.fromId)),
      toName: getContactFullName(allContactsById.get(edge.toId)),
      touchesSelected,
    });
  }

  return items;
}
