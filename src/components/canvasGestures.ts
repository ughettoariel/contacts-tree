export interface CanvasTransform {
  x: number;
  y: number;
  scale: number;
}

export interface ScreenPoint {
  clientX: number;
  clientY: number;
}

export interface PinchOrigin {
  initialDistance: number;
  initialMidpointX: number;
  initialMidpointY: number;
  originTransform: CanvasTransform;
}

export function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function getPointerDistance(first: ScreenPoint, second: ScreenPoint): number {
  return Math.hypot(second.clientX - first.clientX, second.clientY - first.clientY);
}

export function getPointerMidpoint(
  first: ScreenPoint,
  second: ScreenPoint,
): { x: number; y: number } {
  return {
    x: (first.clientX + second.clientX) / 2,
    y: (first.clientY + second.clientY) / 2,
  };
}

export function createPinchOrigin(
  first: ScreenPoint,
  second: ScreenPoint,
  viewportRect: { left: number; top: number },
  currentTransform: CanvasTransform,
): PinchOrigin {
  const midpoint = getPointerMidpoint(first, second);
  return {
    initialDistance: Math.max(10, getPointerDistance(first, second)),
    initialMidpointX: midpoint.x - viewportRect.left,
    initialMidpointY: midpoint.y - viewportRect.top,
    originTransform: { ...currentTransform },
  };
}

/**
 * Computes the next canvas transform during a two-finger pinch gesture so the
 * world coordinate under the initial pinch midpoint tracks the live midpoint.
 */
export function computePinchTransform(
  pinchOrigin: PinchOrigin,
  first: ScreenPoint,
  second: ScreenPoint,
  viewportRect: { left: number; top: number },
  minScale: number,
  maxScale: number,
): CanvasTransform {
  const currentDistance = Math.max(10, getPointerDistance(first, second));
  const scaleRatio = currentDistance / pinchOrigin.initialDistance;
  const nextScale = Number(
    clampNumber(pinchOrigin.originTransform.scale * scaleRatio, minScale, maxScale).toFixed(3),
  );

  const liveMidpoint = getPointerMidpoint(first, second);
  const liveLocalX = liveMidpoint.x - viewportRect.left;
  const liveLocalY = liveMidpoint.y - viewportRect.top;

  const worldAnchorX =
    (pinchOrigin.initialMidpointX - pinchOrigin.originTransform.x) /
    pinchOrigin.originTransform.scale;
  const worldAnchorY =
    (pinchOrigin.initialMidpointY - pinchOrigin.originTransform.y) /
    pinchOrigin.originTransform.scale;

  return {
    scale: nextScale,
    x: Math.round(liveLocalX - worldAnchorX * nextScale),
    y: Math.round(liveLocalY - worldAnchorY * nextScale),
  };
}

/**
 * Progressive rubber-band resistance for upward overscroll on a bottom sheet.
 */
export function applyRubberband(overshoot: number, dimension = 320, constant = 0.45): number {
  if (overshoot === 0) {
    return 0;
  }
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

/**
 * Projects release velocity using iOS exponential deceleration to decide whether
 * a dragged bottom sheet should dismiss.
 */
export function shouldDismissSheet(
  dragOffsetY: number,
  velocityPxPerSec: number,
  sheetHeight: number,
): boolean {
  const projectedDelta = (velocityPxPerSec / 1000) * (0.99 / (1 - 0.99));
  const projectedOffset = dragOffsetY + Math.max(0, projectedDelta);
  const dismissThreshold = Math.min(180, Math.max(88, sheetHeight * 0.28));
  return dragOffsetY > dismissThreshold || projectedOffset > dismissThreshold * 1.15;
}
