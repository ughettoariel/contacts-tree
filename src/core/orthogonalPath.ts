import type { NodePosition } from './types';

export const DEFAULT_CORNER_RADIUS = 14;

const EPSILON = 0.001;

function roundCoord(value: number): number {
  const rounded = Math.round(value * 10) / 10;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function pointsEqual(first: NodePosition, second: NodePosition): boolean {
  return Math.abs(first.x - second.x) < EPSILON && Math.abs(first.y - second.y) < EPSILON;
}

/**
 * Removes consecutive duplicate points and collapses collinear points along the
 * same axis direction so every interior vertex represents a real turn.
 */
export function simplifyOrthogonalPolyline(points: readonly NodePosition[]): NodePosition[] {
  const deduplicated: NodePosition[] = [];
  for (const point of points) {
    if (deduplicated.length === 0 || !pointsEqual(deduplicated[deduplicated.length - 1], point)) {
      deduplicated.push({ x: point.x, y: point.y });
    }
  }

  if (deduplicated.length <= 2) {
    return deduplicated;
  }

  const simplified: NodePosition[] = [deduplicated[0]];
  for (let index = 1; index < deduplicated.length - 1; index += 1) {
    const previous = simplified[simplified.length - 1];
    const current = deduplicated[index];
    const next = deduplicated[index + 1];

    const incomingDx = current.x - previous.x;
    const incomingDy = current.y - previous.y;
    const outgoingDx = next.x - current.x;
    const outgoingDy = next.y - current.y;

    const crossProduct = incomingDx * outgoingDy - incomingDy * outgoingDx;
    const dotProduct = incomingDx * outgoingDx + incomingDy * outgoingDy;
    if (Math.abs(crossProduct) < EPSILON && dotProduct > 0) {
      continue;
    }

    simplified.push(current);
  }
  simplified.push(deduplicated[deduplicated.length - 1]);

  return simplified;
}

/**
 * Converts an orthogonal polyline into an SVG path string where each turn is
 * joined by a quadratic Bezier corner arc (`Q`) whose radius is clamped to at
 * most half the shorter adjacent segment length.
 */
export function buildRoundedOrthogonalPath(
  points: readonly NodePosition[],
  cornerRadius = DEFAULT_CORNER_RADIUS,
): string {
  const simplified = simplifyOrthogonalPolyline(points);
  if (simplified.length < 2) {
    return '';
  }

  const start = simplified[0];
  const segments: string[] = [`M ${roundCoord(start.x)} ${roundCoord(start.y)}`];

  if (simplified.length === 2) {
    const end = simplified[1];
    segments.push(`L ${roundCoord(end.x)} ${roundCoord(end.y)}`);
    return segments.join(' ');
  }

  let penX = start.x;
  let penY = start.y;

  for (let index = 1; index < simplified.length - 1; index += 1) {
    const previous = simplified[index - 1];
    const current = simplified[index];
    const next = simplified[index + 1];

    const incomingDx = current.x - previous.x;
    const incomingDy = current.y - previous.y;
    const incomingLength = Math.hypot(incomingDx, incomingDy);

    const outgoingDx = next.x - current.x;
    const outgoingDy = next.y - current.y;
    const outgoingLength = Math.hypot(outgoingDx, outgoingDy);

    const radius = Math.max(0, Math.min(cornerRadius, incomingLength / 2, outgoingLength / 2));

    if (radius <= 0.01) {
      if (!pointsEqual({ x: penX, y: penY }, current)) {
        segments.push(`L ${roundCoord(current.x)} ${roundCoord(current.y)}`);
        penX = current.x;
        penY = current.y;
      }
      continue;
    }

    const beforeX = current.x - (incomingDx / incomingLength) * radius;
    const beforeY = current.y - (incomingDy / incomingLength) * radius;
    const afterX = current.x + (outgoingDx / outgoingLength) * radius;
    const afterY = current.y + (outgoingDy / outgoingLength) * radius;

    if (!pointsEqual({ x: penX, y: penY }, { x: beforeX, y: beforeY })) {
      segments.push(`L ${roundCoord(beforeX)} ${roundCoord(beforeY)}`);
    }

    segments.push(
      `Q ${roundCoord(current.x)} ${roundCoord(current.y)} ${roundCoord(afterX)} ${roundCoord(afterY)}`,
    );
    penX = afterX;
    penY = afterY;
  }

  const end = simplified[simplified.length - 1];
  if (!pointsEqual({ x: penX, y: penY }, end)) {
    segments.push(`L ${roundCoord(end.x)} ${roundCoord(end.y)}`);
  }

  return segments.join(' ');
}

/**
 * Samples a point at normalized arc-length fraction `t` in `[0, 1]` along a polyline.
 */
export function samplePolylineAtFraction(
  points: readonly NodePosition[],
  t: number,
): NodePosition {
  if (points.length === 0) {
    return { x: 0, y: 0 };
  }
  if (points.length === 1) {
    return { x: points[0].x, y: points[0].y };
  }

  const clampedT = Math.max(0, Math.min(1, t));
  const segmentLengths: number[] = [];
  let totalLength = 0;

  for (let index = 1; index < points.length; index += 1) {
    const length = Math.hypot(
      points[index].x - points[index - 1].x,
      points[index].y - points[index - 1].y,
    );
    segmentLengths.push(length);
    totalLength += length;
  }

  if (totalLength < EPSILON) {
    return { x: points[0].x, y: points[0].y };
  }

  const targetDistance = clampedT * totalLength;
  let accumulated = 0;

  for (let index = 0; index < segmentLengths.length; index += 1) {
    const length = segmentLengths[index];
    if (accumulated + length >= targetDistance || index === segmentLengths.length - 1) {
      const localT = length < EPSILON ? 0 : (targetDistance - accumulated) / length;
      const start = points[index];
      const end = points[index + 1];
      return {
        x: start.x + (end.x - start.x) * localT,
        y: start.y + (end.y - start.y) * localT,
      };
    }
    accumulated += length;
  }

  const last = points[points.length - 1];
  return { x: last.x, y: last.y };
}
